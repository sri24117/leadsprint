import crypto from "node:crypto";
import { globalIntakeSecretAllowed } from "../lib/productionConfig";
import { Router, type IRouter, type Request } from "express";
import { and, eq } from "drizzle-orm";
import {
  activitiesTable,
  appointmentsTable,
  businessesTable,
  callsTable,
  contactsTable,
  db as defaultDb,
  leadsTable,
  providerEventsTable,
} from "@workspace/db";
import { normalizePhone, samePhone, suppressContact } from "../lib/suppression";
import {
  extractRetellCall,
  providerConfig,
  verifyCalSignature,
  verifyRetellSignature,
  verifyTwilioSignature,
  verifyWebhookSignature,
} from "../lib/providers";
import { timezoneForUSPhoneNumber } from "../lib/areaCodeTimezones";
import {
  ConsentEvidenceError,
  describeConsent,
  normalizeConsentEvidence,
} from "../lib/consent";
import {
  dispatchQueuedCall,
  enqueueCallForLead,
  intakeIdempotencyKey,
} from "../lib/callQueue";
import { recordVoiceUsage, voiceCostPerMinute } from "../lib/usage";
import { createWebhookLimiter } from "../middlewares/rateLimit";
import { classifyUrgency, getProfile, isOutOfArea, validateDetails } from "../lib/verticals";
import { sendBusinessAlertEmail } from "../lib/mailer";
import {
  PLAN_INCLUDED_MINUTES,
  normalizePlanTier,
  safeHttpsUrl,
  verifyStripeSignature,
} from "../lib/stripe";
import { decryptCredential, verifySecretHash } from "../lib/secrets";
import { normalizeIntakePayload } from "../lib/intakeAdapters";
import { dispatchBusinessWebhooks } from "../lib/outboundWebhooks";
import { enqueueMissedCallSms, MISSED_CALL_REASONS } from "../lib/missedCallSms";

const router: IRouter = Router();

// Provider callbacks arrive without an operator session, so the limiter
// runs before any signature check — a flood must be shed cheaply.
// Scoped to /webhooks: this router is mounted at the /api root, so a bare
// router.use(limiter) would also throttle every operator-console request.
router.use("/webhooks", createWebhookLimiter());

/**
 * Validates timestamp freshness to prevent webhook replay attacks.
 * Accepts Date, ISO string, or numeric epoch timestamp (seconds or milliseconds).
 * Returns true if the timestamp is within maxAgeSeconds (default 300s = 5m) of now.
 */
export function isTimestampFresh(
  timestamp: Date | string | number | undefined | null,
  maxAgeSeconds = 300,
): boolean {
  if (timestamp === undefined || timestamp === null || timestamp === "") {
    return false;
  }
  let time: number;
  if (typeof timestamp === "number") {
    time = timestamp > 1e11 ? timestamp : timestamp * 1000;
  } else if (timestamp instanceof Date) {
    time = timestamp.getTime();
  } else if (typeof timestamp === "string") {
    if (/^\d+$/.test(timestamp.trim())) {
      const num = Number(timestamp.trim());
      time = num > 1e11 ? num : num * 1000;
    } else {
      time = new Date(timestamp).getTime();
    }
  } else {
    return false;
  }

  if (!Number.isFinite(time) || Number.isNaN(time)) {
    return false;
  }

  const skewMs = Math.abs(Date.now() - time);
  return skewMs <= maxAgeSeconds * 1000;
}

// Overridable database handle — see lib/callQueue.ts for why the
// acceptance tests run against a real embedded PostgreSQL rather than a mock.
let db: typeof defaultDb = defaultDb;

export function __setWebhooksDb(next: typeof defaultDb): void {
  db = next;
}

export function __resetWebhooksDb(): void {
  db = defaultDb;
}

function rawBody(req: Request): Buffer {
  return (req as Request & { rawBody?: Buffer }).rawBody ?? Buffer.from(JSON.stringify(req.body ?? {}));
}

function eventId(req: Request, body: Record<string, unknown>): string {
  const candidate =
    (typeof body.event_id === "string" && body.event_id) ||
    (typeof body.id === "string" && body.id) ||
    req.get("x-event-id") ||
    undefined;
  return candidate ?? crypto.createHash("sha256").update(rawBody(req)).digest("hex");
}

async function acceptProviderEvent(input: {
  businessId: string;
  provider: string;
  externalEventId: string;
  eventType: string;
  payload: Record<string, unknown>;
}): Promise<boolean> {
  const payloadHash = crypto
    .createHash("sha256")
    .update(JSON.stringify(input.payload))
    .digest("hex");
  const [created] = await db
    .insert(providerEventsTable)
    .values({
      id: `event_${crypto.randomUUID().slice(0, 12)}`,
      businessId: input.businessId,
      provider: input.provider,
      externalEventId: input.externalEventId,
      payloadHash,
      eventType: input.eventType,
      payload: input.payload,
      processedAt: new Date(),
    })
    .onConflictDoNothing({
      target: [
        providerEventsTable.businessId,
        providerEventsTable.provider,
        providerEventsTable.externalEventId,
      ],
    })
    .returning({ id: providerEventsTable.id });
  return Boolean(created);
}

function signatureFor(req: Request): string | undefined {
  return req.get("x-retell-signature") ?? req.get("x-leadsprint-signature");
}

/**
 * Optional second way to authenticate intake, for no-code senders (Zapier,
 * Make, Meta's CRM link) that cannot compute an HMAC: send the intake secret
 * itself in `x-leadsprint-key`. OFF unless INTAKE_ALLOW_KEY_AUTH=true. It is
 * weaker than the signature (a captured request can be replayed), so TLS is
 * required and HMAC stays the recommended method. Compared in constant time.
 */
function intakeKeyAccepted(req: Request, secret: string | undefined): boolean {
  if (process.env["INTAKE_ALLOW_KEY_AUTH"] !== "true" || !secret) return false;
  const provided = req.get("x-leadsprint-key");
  if (!provided) return false;
  const digest = (value: string) => crypto.createHash("sha256").update(value).digest();
  return crypto.timingSafeEqual(digest(provided), digest(secret));
}

type IntakeConsent = ReturnType<typeof normalizeConsentEvidence> & { evidenceText: string | null };

/**
 * Consent for an incoming lead. For Meta lead-ad leads a sender cannot simply
 * assert `consent_status: "valid"`: consent is valid only when the form's
 * explicit consent was given AND its wording and form id are present, and that
 * wording is kept as evidence. Anything less stays "unknown" and the safety
 * gate refuses to call. A source may still REVOKE. Every other source behaves
 * exactly as it always has.
 */
function resolveIntakeConsent(body: Record<string, unknown>, formId: string, consentText: string): IntakeConsent {
  if (body.source === "meta_lead_ads" && body.consent_status !== "revoked") {
    const source = formId ? `meta_lead_form:${formId}` : null;
    if (body.consent_given === true && consentText && formId) {
      return { consentStatus: "valid", consentSource: source, consentAt: new Date(), evidenceText: consentText };
    }
    return { consentStatus: "unknown", consentSource: source, consentAt: null, evidenceText: null };
  }
  return {
    ...normalizeConsentEvidence({ status: body.consent_status, source: body.consent_source, at: body.consent_at }),
    evidenceText: null,
  };
}

/**
 * Fire-and-forget: tells the client's owner about an emergency lead the moment
 * it arrives. Never awaited by intake and never allowed to fail it.
 */
function notifyEmergencyLead(
  req: Request,
  input: {
    to: string;
    businessName: string;
    name: string;
    phone: string;
    source: string;
    details: Record<string, string | number | boolean>;
    consentStatus: string;
    outOfArea: boolean;
  },
): void {
  const { details } = input;
  const place = [details.address, details.zip].filter((v) => v !== undefined && v !== "").join(" · ");
  const status = input.outOfArea
    ? "OUT OF SERVICE AREA: the AI will not call this lead. Please decide how to respond."
    : input.consentStatus === "valid"
      ? "The AI assistant is calling this lead now, or as soon as legal calling hours allow."
      : "No valid consent is recorded, so the AI will not call. Please contact the customer yourself.";
  const lines = [
    `EMERGENCY lead for ${input.businessName}`,
    `Name: ${input.name}`,
    `Phone: ${input.phone}`,
    `Problem: ${details.problem ?? "not provided"}`,
    `Service: ${details.service_type ?? "not provided"}`,
    `Where: ${place || "not provided"}`,
    `Source: ${input.source}`,
    status,
  ];
  Promise.resolve()
    .then(() => sendBusinessAlertEmail(input.to, `EMERGENCY lead: ${input.name}`, lines))
    .catch((err) => req.log?.warn?.({ err }, "Emergency lead email could not be sent"));
}

router.post("/webhooks/intake", async (req, res): Promise<void> => {
  const config = providerConfig();
  const rawPayload = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
  const body = normalizeIntakePayload(rawPayload);
  const businessId = typeof body.business_id === "string" ? body.business_id.trim() : "";

  // Per-tenant intake secret isolation: once a workspace has generated its own
  // intake secret (stored hashed + AES-256-GCM encrypted in DB), requests
  // targeting that business MUST authenticate with that workspace's secret —
  // never the shared global fallback — and MUST provide a fresh timestamp.
  const [business] = businessId
    ? await db.select().from(businessesTable).where(eq(businessesTable.id, businessId)).limit(1)
    : [];
  const hasTenantSecret = Boolean(
    business?.intakeWebhookSecretHash?.trim() || business?.intakeWebhookSecret?.trim(),
  );
  const tenantSecretPlain = hasTenantSecret
    ? decryptCredential(business?.intakeWebhookSecret) ?? undefined
    : undefined;
  // In production the shared LEAD_INTAKE_WEBHOOK_SECRET would let anyone who
  // holds it write leads into every workspace, so a workspace must generate
  // its own secret first (Settings -> Lead intake) unless an operator has
  // explicitly opted in with INTAKE_ALLOW_GLOBAL_SECRET=true.
  if (business && !hasTenantSecret && !globalIntakeSecretAllowed()) {
    res.status(401).json({
      error: "This workspace has no intake secret yet. Generate one in Settings > Lead intake webhook secret and use it to sign requests.",
    });
    return;
  }
  const expectedHmacSecret = hasTenantSecret ? tenantSecretPlain : config.intakeWebhookSecret;

  const signed = verifyWebhookSignature(rawBody(req), signatureFor(req), expectedHmacSecret);
  const keyAuthenticated = hasTenantSecret
    ? process.env["INTAKE_ALLOW_KEY_AUTH"] === "true" &&
      (business?.intakeWebhookSecretHash
        ? verifySecretHash(req.get("x-leadsprint-key"), business.intakeWebhookSecretHash)
        : intakeKeyAccepted(req, tenantSecretPlain))
    : intakeKeyAccepted(req, config.intakeWebhookSecret);

  if (!signed && !keyAuthenticated) {
    res.status(401).json({ error: "Invalid intake signature" });
    return;
  }

  const rawTimestamp = req.get("x-webhook-timestamp") ?? body.timestamp;
  const hasTimestamp = rawTimestamp !== undefined && rawTimestamp !== null && rawTimestamp !== "";
  if (hasTenantSecret && !hasTimestamp) {
    res.status(400).json({ error: "Missing webhook timestamp header (x-webhook-timestamp)" });
    return;
  }
  if (hasTimestamp) {
    if (!isTimestampFresh(rawTimestamp as string | number | Date, 300)) {
      res.status(400).json({ error: "Webhook timestamp expired" });
      return;
    }
  }

  const name = typeof body.name === "string" ? body.name.trim() : "";
  // Stored and compared in one canonical form (E.164), so "(213) 555-0111"
  // and "+12135550111" are recognised as the same person.
  const phone = typeof body.phone === "string" ? normalizePhone(body.phone) : "";
  if (!businessId || !name || !phone) {
    res.status(400).json({ error: "business_id, name, and phone are required" });
    return;
  }
  if (!business) {
    res.status(404).json({ error: "Business not found" });
    return;
  }

  // Industry fields and consent wording. Validated BEFORE recording the
  // provider event so a sender fixing a 400 payload can safely retry with
  // the same x-event-id instead of having it swallowed as a duplicate.
  const detailsResult = validateDetails(body.details);
  if (!detailsResult.ok) {
    res.status(400).json({ error: detailsResult.error });
    return;
  }
  const details = detailsResult.details;
  if (body.consent_text !== undefined && (typeof body.consent_text !== "string" || body.consent_text.length > 1000)) {
    res.status(400).json({ error: "consent_text must be a string of at most 1000 characters." });
    return;
  }
  const consentText = typeof body.consent_text === "string" ? body.consent_text.trim() : "";
  const formId = typeof body.form_id === "string" ? body.form_id.trim().slice(0, 100) : "";

  const [existing] = await db.select({ id: contactsTable.id, phone: contactsTable.phone }).from(contactsTable).where(and(eq(contactsTable.businessId, businessId), samePhone(contactsTable.phone, body.phone as string))).limit(1);

  // Validate consent evidence before claiming the replay-dedupe event ID.
  let consent: IntakeConsent | null = null;
  if (!existing) {
    try {
      consent = resolveIntakeConsent(body, formId, consentText);
    } catch (error) {
      if (error instanceof ConsentEvidenceError) {
        res.status(error.statusCode).json({ error: error.message });
        return;
      }
      throw error;
    }
  }

  // Replay deduplication: identical signed deliveries or reused x-event-id /
  // event_id values for the same workspace are rejected idempotently before
  // touching contacts, leads, or the call queue.
  const freshEvent = await acceptProviderEvent({
    businessId,
    provider: "intake",
    externalEventId: eventId(req, body),
    eventType: "lead_intake",
    payload: body,
  });
  if (!freshEvent) {
    res.status(200).json({ accepted: false, reason: "duplicate", replay: true });
    return;
  }

  if (existing) {
    // A lead source revoking consent for someone we already hold must take
    // effect. Previously the duplicate check returned first, so a
    // "consent_status: revoked" update was silently dropped and the person
    // stayed callable.
    if (body.consent_status === "revoked") {
      await suppressContact(db, { businessId, contactId: existing.id, phone: existing.phone, reason: "Consent revoked by lead source", source: "intake_revoked" });
      res.status(200).json({ accepted: true, reason: "consent_revoked", contact_id: existing.id });
      return;
    }
    res.status(200).json({ accepted: false, reason: "duplicate" });
    return;
  }
  const resolvedConsent = consent!;

  const contactId = `contact_${crypto.randomUUID().slice(0, 12)}`;
  const leadId = `lead_${crypto.randomUUID().slice(0, 12)}`;
  await db.insert(contactsTable).values({ id: contactId, businessId, name, phone, email: typeof body.email === "string" ? body.email : null, timezone: timezoneForUSPhoneNumber(phone), consentStatus: resolvedConsent.consentStatus, consentSource: resolvedConsent.consentSource, consentAt: resolvedConsent.consentAt, consentEvidence: resolvedConsent.evidenceText });
  // Urgency and the service-area decision are made here, once, from the
  // workspace's profile; the engine itself never branches on an industry.
  const urgency = classifyUrgency(getProfile(business.vertical), { urgency: body.urgency, problem: details.problem });
  const outOfArea = isOutOfArea(business.serviceAreaZips ?? [], details);
  await db.insert(leadsTable).values({
    id: leadId,
    businessId,
    contactId,
    source: typeof body.source === "string" ? body.source : "webhook",
    campaign: typeof body.campaign === "string" ? body.campaign : "Inbound enquiry",
    project: typeof body.project === "string" ? body.project : "Configured project",
    propertyType: typeof body.property_type === "string" ? body.property_type : "Not specified",
    budgetLabel: typeof body.budget_label === "string" ? body.budget_label : "Not specified",
    location: typeof body.location === "string" ? body.location : "Not specified",
    timeline: typeof body.timeline === "string" ? body.timeline : "Not specified",
    intentScore: 50,
    score: "warm",
    status: "new",
    nextAction: outOfArea ? "Out of service area — review" : "Call lead",
    details,
    urgency,
  });
  await db.insert(activitiesTable).values({ id: `activity_${crypto.randomUUID().slice(0, 12)}`, businessId, type: "intake", title: `New lead received for ${name}`, detail: `Authenticated intake webhook accepted · ${describeConsent(resolvedConsent)}` });
  if (outOfArea) {
    await db.insert(activitiesTable).values({
      id: `activity_${crypto.randomUUID().slice(0, 12)}`,
      businessId,
      type: "intake",
      title: `${name} is outside the service area`,
      detail: `ZIP ${String(details.zip ?? "from address")} is not in this business's service area, so no call was placed.`,
    });
  }
  if (urgency === "emergency" && business.notifyEmail) {
    notifyEmergencyLead(req, {
      to: business.notifyEmail,
      businessName: business.name,
      name,
      phone,
      source: typeof body.source === "string" ? body.source : "webhook",
      details,
      consentStatus: resolvedConsent.consentStatus,
      outOfArea,
    });
  }
  void dispatchBusinessWebhooks({
    db,
    businessId,
    eventType: urgency === "emergency" ? "lead.emergency" : "lead.created",
    payload: {
      lead_id: leadId,
      contact_id: contactId,
      name,
      phone,
      source: typeof body.source === "string" ? body.source : "webhook",
      urgency,
      out_of_area: outOfArea,
      consent_status: resolvedConsent.consentStatus,
      details,
    },
  });

  // THE speed-to-lead step. Previously this webhook stopped at "lead
  // created" and a human had to open the console and press Call, which
  // makes the product an operator-assisted response desk, not LeadSprint.
  // Intake now creates one idempotent call job and dispatches it
  // immediately; the safety policy gate still runs inside
  // dispatchQueuedCall, so consent/suppression/quiet hours/attempt limits
  // and the kill switch are all enforced before any provider request.
  // A lead outside the business's service area is kept for review but never
  // queued: calling someone the company cannot serve wastes provider minutes.
  const queued = outOfArea
    ? null
    : await enqueueCallForLead({
        businessId,
        leadId,
        idempotencyKey: intakeIdempotencyKey(leadId),
        source: "intake",
      });

  let callState: { call_id?: string; status: string; detail?: string } = {
    status: "not_queued",
    ...(outOfArea ? { detail: "Outside the service area" } : {}),
  };
  if (queued) {
    const dispatch = await dispatchQueuedCall({ businessId, callId: queued.call.id });
    callState = {
      call_id: queued.call.id,
      status: dispatch.outcome,
      detail: dispatch.message,
    };
    if (dispatch.outcome !== "started") {
      // A call that could not be placed right now is not lost: the
      // workflow job stays queued and POST /api/cron/process-jobs retries
      // it under the same idempotency key. Non-retryable outcomes (e.g.
      // revoked consent) are already recorded as policy_blocked and are
      // operator-visible.
      req.log?.warn?.(
        { businessId, leadId, callId: queued.call.id, outcome: dispatch.outcome },
        "Intake call was not started immediately",
      );
    }
  }

  res.status(201).json({
    accepted: true,
    lead_id: leadId,
    consent_status: resolvedConsent.consentStatus,
    urgency,
    call: callState,
  });
});

router.post("/webhooks/retell", async (req, res): Promise<void> => {
  const config = providerConfig();
  const body = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
  // Retell's real envelope is { event, call: {...} } — pull call fields
  // from the nested object, not the top level.
  const call = extractRetellCall(body);
  const callId = typeof call.call_id === "string" ? call.call_id : "";
  const metadata = (call.metadata && typeof call.metadata === "object" ? call.metadata : {}) as Record<string, unknown>;
  const businessId = typeof metadata.business_id === "string" ? metadata.business_id : "";

  const sigHeader = req.get("x-retell-signature");
  const globalWebhookKey = config.retell.webhookSecret ?? config.retell.apiKey;
  let signatureValid = verifyRetellSignature(rawBody(req), sigHeader, globalWebhookKey);

  // Per-tenant Retell API key support: if the workspace uses its own Retell
  // account key, Retell signs webhooks with that tenant key rather than the
  // platform-wide RETELL_API_KEY. Look up the tenant key only when the global
  // signature check did not match, and verify using the same HMAC scheme.
  let business: { id: string; retellApiKeyEncrypted: string | null } | undefined;
  if (businessId) {
    [business] = await db
      .select({ id: businessesTable.id, retellApiKeyEncrypted: businessesTable.retellApiKeyEncrypted })
      .from(businessesTable)
      .where(eq(businessesTable.id, businessId))
      .limit(1);
    if (!signatureValid && business?.retellApiKeyEncrypted) {
      const tenantRetellKey = decryptCredential(business.retellApiKeyEncrypted) ?? undefined;
      signatureValid = verifyRetellSignature(rawBody(req), sigHeader, tenantRetellKey);
    }
  }

  if (!signatureValid) {
    res.status(401).json({ error: "Invalid Retell signature" });
    return;
  }
  if (!callId || !businessId) {
    res.status(400).json({ error: "call.call_id and call.metadata.business_id are required" });
    return;
  }
  if (!business) {
    // Without this check, an unknown business_id (malformed payload, stale
    // metadata, or a bad-faith request that got past signature verification
    // some other way) hits the providerEventsTable foreign-key constraint
    // and throws a raw 500 instead of a clean rejection.
    res.status(404).json({ error: "Unknown business_id" });
    return;
  }
  const eventType = typeof body.event === "string" ? body.event : "call_update";
  // Read the call row BEFORE archiving the event, so the usage accrual
  // below can tell "this is the first terminal report for this call" from
  // "this is a duplicate report of the same call".
  const [callBefore] = await db
    .select()
    .from(callsTable)
    .where(and(eq(callsTable.businessId, businessId), eq(callsTable.providerCallId, callId)));
  const accepted = await acceptProviderEvent({ businessId, provider: "Retell", externalEventId: eventId(req, body), eventType, payload: body });
  if (accepted) {
    // Real Retell call_status values: registered | ongoing | ended | error.
    // call_analyzed is a separate event (post-call analysis complete) that
    // arrives after call_ended and carries the transcript/summary.
    const status = typeof call.call_status === "string" ? call.call_status : "ended";
    const terminal = eventType === "call_ended" || eventType === "call_analyzed" || status === "ended" || status === "error";
    const duration = typeof call.duration_ms === "number" ? Math.round(call.duration_ms / 1000) : null;
    const disconnectionReason = typeof call.disconnection_reason === "string" ? call.disconnection_reason : undefined;

    // A transfer was attempted if the agent's tool call requested one; Retell
    // reports the outcome either as an explicit boolean or via disconnection
    // reason. Treat ambiguous/failed transfer outcomes as "transfer failed",
    // never as a silent success — per the safety rule that a failed transfer
    // must become a message capture rather than disappear.
    const transferAttempted = call.transfer_attempted === true || typeof call.transfer_to_number === "string";
    const transferSucceeded = call.transferred === true || call.transfer_successful === true;
    const failedTransferReasons = ["dial_failed", "dial_no_answer", "dial_busy", "voicemail_reached", "transfer_failed"];
    const transferFailed = transferAttempted && !transferSucceeded && (disconnectionReason ? failedTransferReasons.includes(disconnectionReason) : true);

    // A duration is billed exactly once per call. Retell reports the same
    // talk time on `call_ended` AND again on `call_analyzed`, and those two
    // payloads differ, so provider-event dedupe (keyed on the event hash)
    // cannot collapse them — accruing on every event that carried a
    // duration billed every call twice. Only the first terminal report for
    // a call we actually placed may write usage.
    const firstReportedDuration =
      terminal && duration != null && callBefore != null && callBefore.durationSeconds == null;

    const extractTranscript = (): string | undefined => {
      if (typeof call.transcript === "string" && call.transcript.trim()) {
        return call.transcript.trim();
      }
      if (Array.isArray(call.transcript_object)) {
        const lines = call.transcript_object
          .map((turn) => {
            if (!turn || typeof turn !== "object") return null;
            const entry = turn as { role?: unknown; content?: unknown };
            const text = typeof entry.content === "string" ? entry.content.trim() : "";
            if (!text) return null;
            const roleLabel =
              entry.role === "agent"
                ? "Agent"
                : entry.role === "user"
                  ? "Caller"
                  : typeof entry.role === "string"
                    ? entry.role
                    : "Speaker";
            return `${roleLabel}: ${text}`;
          })
          .filter((line): line is string => Boolean(line));
        if (lines.length > 0) return lines.join("\n");
      }
      return undefined;
    };

    const extractSummary = (): string | undefined => {
      if (typeof call.call_analysis === "string" && call.call_analysis.trim()) {
        return call.call_analysis.trim();
      }
      if (call.call_analysis && typeof call.call_analysis === "object") {
        const analysis = call.call_analysis as { call_summary?: unknown };
        if (typeof analysis.call_summary === "string" && analysis.call_summary.trim()) {
          return analysis.call_summary.trim();
        }
      }
      return undefined;
    };

    const transcript = extractTranscript();
    const recordingUrl = safeHttpsUrl(call.recording_url);
    const summaryText = extractSummary();

    await db.update(callsTable).set({
      status: terminal ? (status === "error" ? "failed" : "completed") : "in_progress",
      endedAt: terminal ? new Date() : undefined,
      durationSeconds: duration ?? undefined,
      providerCallId: callId,
      transferred: transferAttempted ? transferSucceeded : undefined,
      summary: summaryText,
      transcript: transcript ?? undefined,
      recordingUrl: recordingUrl ?? undefined,
      outcome: transferFailed
        ? "Transfer failed — message captured for manual follow-up"
        : disconnectionReason,
      errorState: status === "error" ? "Retell reported a failed call" : transferFailed ? "transfer_failed" : undefined,
    }).where(and(eq(callsTable.businessId, businessId), eq(callsTable.providerCallId, callId)));

    if (firstReportedDuration) {
      // Attributed to the current month's usage row (created on demand),
      // never spread across periods by a bare business-wide update.
      await recordVoiceUsage(db, businessId, duration / 60, voiceCostPerMinute());
    }

    if (terminal) {
      void dispatchBusinessWebhooks({
        db,
        businessId,
        eventType: "call.completed",
        payload: {
          call_id: callId,
          lead_id: callBefore?.leadId ?? null,
          status: status === "error" ? "failed" : "completed",
          duration_seconds: duration,
          outcome: disconnectionReason ?? null,
          transferred: transferAttempted ? transferSucceeded : false,
          summary: summaryText ?? null,
          recording_url: recordingUrl ?? null,
        },
      });
    }

    if (transferFailed && callBefore) {
      // Never expose the failure to the caller or silently drop it: log an
      // operator-visible activity and flip the lead to a manual follow-up
      // state so someone calls the person back.
      await db.insert(activitiesTable).values({
        id: `activity_${crypto.randomUUID().slice(0, 12)}`,
        businessId,
        type: "message",
        title: "Transfer failed — message captured",
        detail: `Call ${callId}: human transfer did not connect (${disconnectionReason ?? "unknown reason"}). Caller's message/callback request needs manual follow-up.`,
      });
      await db.update(leadsTable).set({
        nextAction: "Call back — transfer to human did not connect",
        updatedAt: new Date(),
      }).where(and(eq(leadsTable.id, callBefore.leadId), eq(leadsTable.businessId, businessId)));
    }

    // Speed-to-lead SMS: when the lead didn't answer (voicemail or no-answer),
    // queue one follow-up text for ~2 minutes later. The job is keyed on the
    // call row, so call_ended and call_analyzed for the same call queue it
    // once, and the safety gate (consent, suppression, quiet hours, kill
    // switch) runs again when it is sent. See lib/missedCallSms.ts.
    const wasMissedCall =
      terminal &&
      disconnectionReason != null &&
      MISSED_CALL_REASONS.includes(disconnectionReason) &&
      callBefore != null;

    if (wasMissedCall) {
      await enqueueMissedCallSms(db, { businessId, callRowId: callBefore!.id });
    }
  }
  res.status(202).json({ accepted: true, duplicate: !accepted });
});

router.post("/webhooks/twilio/status", async (req, res): Promise<void> => {
  const config = providerConfig();
  const twilioSignatureValid = verifyTwilioSignature(
    `${req.protocol}://${req.get("host")}${req.originalUrl}`,
    req.body as Record<string, unknown>,
    req.get("x-twilio-signature"),
    config.twilio.authToken,
  );
  const signedBodyValid = verifyWebhookSignature(rawBody(req), signatureFor(req), config.twilio.webhookSecret);
  if (!twilioSignatureValid && !signedBodyValid) {
    res.status(401).json({ error: "Invalid Twilio signature" });
    return;
  }
  const body = req.body as Record<string, unknown>;
  const callId = typeof body.CallSid === "string" ? body.CallSid : "";
  // Tenant identity must travel WITH the webhook: a `businessId` query
  // parameter on the configured status-callback URL, or a `BusinessId` field
  // from an internal gateway. Looking the tenant up by `provider_call_id`
  // across all businesses would let one tenant's signed status webhook land
  // on another tenant's call, so it is deliberately not done — an unscoped
  // callback is rejected, never guessed.
  const businessId =
    (typeof body.BusinessId === "string" && body.BusinessId) ||
    (typeof req.query.businessId === "string" && req.query.businessId) ||
    "";
  if (!callId || !businessId) {
    res.status(400).json({ error: "CallSid and a business-scoped callback (businessId) are required" });
    return;
  }
  // Calls are persisted before any provider work, so the CallSid must
  // already exist for THIS business. Rejecting unknown pairs keeps a
  // misconfigured (or foreign) callback from writing provider events or
  // call state into the wrong tenant.
  const [callRow] = await db
    .select({ id: callsTable.id })
    .from(callsTable)
    .where(and(eq(callsTable.businessId, businessId), eq(callsTable.providerCallId, callId)))
    .limit(1);
  if (!callRow) {
    res.status(400).json({ error: "CallSid must match a known LeadSprint call for this business" });
    return;
  }
  const accepted = await acceptProviderEvent({ businessId, provider: "Twilio", externalEventId: eventId(req, body), eventType: typeof body.CallStatus === "string" ? body.CallStatus : "status", payload: body });
  if (accepted) {
    const status = typeof body.CallStatus === "string" ? body.CallStatus : "unknown";
    await db.update(callsTable).set({
      providerCallId: callId,
      status: status === "completed" ? "completed" : status === "failed" || status === "busy" || status === "no-answer" ? "failed" : "in_progress",
      endedAt: status === "completed" || status === "failed" || status === "busy" || status === "no-answer" ? new Date() : undefined,
      errorState: status === "failed" || status === "busy" || status === "no-answer" ? `Twilio reported ${status}` : undefined,
    }).where(and(eq(callsTable.businessId, businessId), eq(callsTable.providerCallId, callId)));
  }
  res.status(202).json({ accepted: true, duplicate: !accepted });
});

router.post("/webhooks/calcom", async (req, res): Promise<void> => {
  const config = providerConfig();
  if (!verifyCalSignature(rawBody(req), req.get("x-cal-signature-256"), config.calcom.webhookSecret)) {
    res.status(401).json({ error: "Invalid Cal.com signature" });
    return;
  }
  const body = req.body as Record<string, unknown>;
  if (body.createdAt !== undefined && body.createdAt !== null && !isTimestampFresh(body.createdAt as string, 300)) {
    res.status(401).json({ error: "Stale Cal.com webhook timestamp" });
    return;
  }
  // Cal.com's real webhook envelope is { triggerEvent, createdAt, payload }.
  const payload = (body.payload && typeof body.payload === "object" ? body.payload : {}) as Record<string, unknown>;
  const metadata = (payload.metadata && typeof payload.metadata === "object" ? payload.metadata : {}) as Record<string, unknown>;
  const businessId = typeof metadata.business_id === "string" ? metadata.business_id : "";
  if (!businessId) {
    res.status(400).json({ error: "payload.metadata.business_id is required" });
    return;
  }
  const [business] = await db.select({ id: businessesTable.id }).from(businessesTable).where(eq(businessesTable.id, businessId)).limit(1);
  if (!business) {
    res.status(404).json({ error: "Unknown business_id" });
    return;
  }
  const triggerEvent = typeof body.triggerEvent === "string" ? body.triggerEvent : "booking";
  const accepted = await acceptProviderEvent({ businessId, provider: "Cal.com", externalEventId: eventId(req, body), eventType: triggerEvent, payload: body });
  if (accepted) {
    // A webhook that only archives the event never updates the console —
    // the appointment row itself has to reflect cancellation/reschedule,
    // or the operator keeps seeing a confirmed appointment that no longer
    // exists on the actual calendar.
    const externalId = typeof payload.uid === "string" ? payload.uid : typeof payload.bookingId !== "undefined" ? String(payload.bookingId) : "";
    if (externalId) {
      if (triggerEvent === "BOOKING_CANCELLED") {
        await db.update(appointmentsTable).set({ status: "cancelled" }).where(and(eq(appointmentsTable.businessId, businessId), eq(appointmentsTable.externalId, externalId)));
      } else if (triggerEvent === "BOOKING_RESCHEDULED") {
        const startTime = typeof payload.startTime === "string" ? new Date(payload.startTime) : undefined;
        const endTime = typeof payload.endTime === "string" ? new Date(payload.endTime) : undefined;
        await db.update(appointmentsTable).set({
          startTime,
          endTime,
          // If Cal.com didn't include the new times in this payload, don't
          // silently keep showing the old time as confirmed — force a look.
          status: startTime && endTime ? "confirmed" : "needs_review",
        }).where(and(eq(appointmentsTable.businessId, businessId), eq(appointmentsTable.externalId, externalId)));
      }
    }
  }
  res.status(202).json({ accepted: true, duplicate: !accepted });
});

const SMS_OPT_OUT_KEYWORDS = new Set([
  "stop",
  "stopall",
  "unsubscribe",
  "cancel",
  "end",
  "quit",
  "revoke",
  "optout",
]);

/**
 * Inbound Twilio SMS webhook for A2P 10DLC / TCPA opt-out compliance (STOP)
 * and operator-visible lead replies. Configure your Twilio number's Messaging
 * webhook to: POST https://<your-domain>/api/webhooks/twilio/sms?businessId=<id>
 */
router.post("/webhooks/twilio/sms", async (req, res): Promise<void> => {
  const config = providerConfig();
  const twilioSignatureValid = verifyTwilioSignature(
    `${req.protocol}://${req.get("host")}${req.originalUrl}`,
    req.body as Record<string, unknown>,
    req.get("x-twilio-signature"),
    config.twilio.authToken,
  );
  const signedBodyValid = verifyWebhookSignature(rawBody(req), signatureFor(req), config.twilio.webhookSecret);
  if (!twilioSignatureValid && !signedBodyValid) {
    res.status(401).json({ error: "Invalid Twilio signature" });
    return;
  }

  const body = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
  const fromRaw = typeof body.From === "string" ? body.From.trim() : "";
  const messageBody = typeof body.Body === "string" ? body.Body.trim() : "";
  const businessId =
    (typeof body.BusinessId === "string" && body.BusinessId.trim()) ||
    (typeof req.query.businessId === "string" && req.query.businessId.trim()) ||
    "";
  if (!fromRaw || !businessId) {
    res.status(400).json({ error: "From and a business-scoped callback (businessId) are required" });
    return;
  }

  const [business] = await db
    .select({ id: businessesTable.id })
    .from(businessesTable)
    .where(eq(businessesTable.id, businessId))
    .limit(1);
  if (!business) {
    res.status(404).json({ error: "Unknown business_id" });
    return;
  }

  const messageSid = typeof body.MessageSid === "string" ? body.MessageSid : undefined;
  const accepted = await acceptProviderEvent({
    businessId,
    provider: "TwilioSMS",
    externalEventId: messageSid ?? eventId(req, body),
    eventType: "inbound_sms",
    payload: body,
  });

  if (accepted) {
    const normalizedFrom = normalizePhone(fromRaw);
    const normalizedKeyword = messageBody.toLowerCase().replace(/[^a-z]/g, "");
    const isOptOut = SMS_OPT_OUT_KEYWORDS.has(normalizedKeyword);
    const [contact] = await db
      .select({ id: contactsTable.id, name: contactsTable.name, phone: contactsTable.phone })
      .from(contactsTable)
      .where(and(eq(contactsTable.businessId, businessId), samePhone(contactsTable.phone, fromRaw)))
      .limit(1);

    if (isOptOut) {
      await suppressContact(db, {
        businessId,
        contactId: contact?.id ?? null,
        phone: contact?.phone ?? normalizedFrom,
        reason: `SMS opt-out (${messageBody || "STOP"})`,
        source: "sms_stop",
      });
      res.type("text/xml").status(200).send(
        '<?xml version="1.0" encoding="UTF-8"?><Response><Message>You have been unsubscribed and will no longer receive messages or calls from us.</Message></Response>',
      );
      return;
    }

    await db.insert(activitiesTable).values({
      id: `activity_${crypto.randomUUID().slice(0, 12)}`,
      businessId,
      type: "message",
      title: `Inbound SMS reply from ${contact?.name ?? normalizedFrom}`,
      detail: messageBody ? messageBody.slice(0, 500) : "(empty SMS body)",
    });
  }

  res.type("text/xml").status(200).send('<?xml version="1.0" encoding="UTF-8"?><Response></Response>');
});

router.post("/webhooks/stripe", async (req, res): Promise<void> => {
  const webhookSecret = process.env["STRIPE_WEBHOOK_SECRET"]?.trim();
  if (!verifyStripeSignature(rawBody(req), req.get("stripe-signature"), webhookSecret)) {
    res.status(400).json({ error: "Invalid Stripe signature" });
    return;
  }

  const event = (req.body && typeof req.body === "object" ? req.body : {}) as {
    id?: unknown;
    type?: unknown;
    data?: { object?: Record<string, unknown> };
  };
  const stripeEventId = typeof event.id === "string" ? event.id : "";
  const eventType = typeof event.type === "string" ? event.type : "";
  const obj = (event.data?.object && typeof event.data.object === "object"
    ? event.data.object
    : {}) as Record<string, unknown>;
  const metadata = (obj.metadata && typeof obj.metadata === "object"
    ? obj.metadata
    : {}) as Record<string, unknown>;

  const customerId = typeof obj.customer === "string" ? obj.customer : undefined;
  let businessId =
    (typeof metadata.business_id === "string" && metadata.business_id) ||
    (typeof obj.client_reference_id === "string" && obj.client_reference_id) ||
    "";

  if (!businessId && customerId) {
    const [byCustomer] = await db
      .select({ id: businessesTable.id })
      .from(businessesTable)
      .where(eq(businessesTable.stripeCustomerId, customerId))
      .limit(1);
    businessId = byCustomer?.id ?? "";
  }

  if (!businessId) {
    res.status(200).json({ accepted: true, ignored: true });
    return;
  }

  const [business] = await db
    .select()
    .from(businessesTable)
    .where(eq(businessesTable.id, businessId))
    .limit(1);
  if (!business) {
    res.status(200).json({ accepted: true, ignored: true });
    return;
  }

  const accepted = await acceptProviderEvent({
    businessId,
    provider: "Stripe",
    externalEventId: stripeEventId || eventId(req, req.body as Record<string, unknown>),
    eventType: eventType || "stripe_event",
    payload: req.body as Record<string, unknown>,
  });

  if (accepted) {
    if (eventType === "checkout.session.completed") {
      const tier = normalizePlanTier(typeof metadata.plan_tier === "string" ? metadata.plan_tier : business.planTier);
      const subscriptionId = typeof obj.subscription === "string" ? obj.subscription : business.stripeSubscriptionId;
      await db
        .update(businessesTable)
        .set({
          stripeCustomerId: customerId ?? business.stripeCustomerId,
          stripeSubscriptionId: subscriptionId,
          planTier: tier,
          monthlyMinuteCap: PLAN_INCLUDED_MINUTES[tier],
          billingStatus: "active",
          updatedAt: new Date(),
        })
        .where(eq(businessesTable.id, businessId));
    } else if (eventType === "customer.subscription.updated" || eventType === "customer.subscription.created") {
      const rawStatus = typeof obj.status === "string" ? obj.status : "active";
      const mappedStatus =
        rawStatus === "trialing"
          ? "trialing"
          : rawStatus === "past_due" || rawStatus === "unpaid"
            ? "past_due"
            : rawStatus === "canceled"
              ? "canceled"
              : "active";
      const tier =
        typeof metadata.plan_tier === "string"
          ? normalizePlanTier(metadata.plan_tier)
          : normalizePlanTier(business.planTier);
      await db
        .update(businessesTable)
        .set({
          stripeCustomerId: customerId ?? business.stripeCustomerId,
          stripeSubscriptionId: typeof obj.id === "string" ? obj.id : business.stripeSubscriptionId,
          planTier: tier,
          monthlyMinuteCap:
            typeof metadata.plan_tier === "string"
              ? PLAN_INCLUDED_MINUTES[tier]
              : business.monthlyMinuteCap,
          billingStatus: mappedStatus,
          updatedAt: new Date(),
        })
        .where(eq(businessesTable.id, businessId));
    } else if (eventType === "customer.subscription.deleted") {
      await db
        .update(businessesTable)
        .set({ billingStatus: "canceled", updatedAt: new Date() })
        .where(eq(businessesTable.id, businessId));
    } else if (eventType === "invoice.payment_failed") {
      await db
        .update(businessesTable)
        .set({ billingStatus: "past_due", updatedAt: new Date() })
        .where(eq(businessesTable.id, businessId));
    } else if (eventType === "invoice.paid") {
      await db
        .update(businessesTable)
        .set({ billingStatus: "active", updatedAt: new Date() })
        .where(eq(businessesTable.id, businessId));
    }
  }

  res.status(200).json({ accepted: true, duplicate: !accepted });
});

export default router;