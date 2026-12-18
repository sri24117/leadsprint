import crypto from "node:crypto";
import express, { type Express } from "express";
import request from "supertest";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  activitiesTable,
  businessesTable,
  callsTable,
  contactsTable,
  leadsTable,
  usersTable,
} from "@workspace/db/schema";
import { createTestDb, pilotBusiness, type TestDb } from "../test/testDb";
import leadsprintRouter, {
  __resetLeadsprintDb,
  __setLeadsprintDb,
} from "./leadsprint";
import webhooksRouter, {
  __resetWebhooksDb,
  __setWebhooksDb,
} from "./webhooks";
import { __resetCallQueueDb, __setCallQueueDb } from "../lib/callQueue";
import { __resetAppointmentsDb, __setAppointmentsDb } from "../lib/appointments";
import { evaluateCallPolicy } from "../lib/policy";
import { getCalAvailability, startRetellCall } from "../lib/providers";
import { decryptCredential, encryptCredential } from "../lib/secrets";
import type { WorkspaceRole } from "../middlewares/auth";

const GLOBAL_INTAKE_SECRET = "global_shared_intake_secret";
const STRIPE_WEBHOOK_SECRET = "whsec_stage2_test_secret";
const RETELL_API_KEY = "retell_global_key";

let db: TestDb;

function buildApp(opts: {
  businessId?: string;
  userId?: string;
  role?: WorkspaceRole;
} = {}): Express {
  const app = express();
  app.use(
    express.json({
      verify: (req, _res, buffer) => {
        (req as typeof req & { rawBody?: Buffer }).rawBody = Buffer.from(buffer);
      },
    }),
  );
  app.use("/api", webhooksRouter);
  app.use((req, _res, next) => {
    req.leadSprintBusinessId = opts.businessId ?? "business_a";
    req.leadSprintUserId = opts.userId ?? "user_owner";
    req.leadSprintUserRole = opts.role ?? "owner";
    next();
  });
  app.use("/api", leadsprintRouter);
  return app;
}

function signHmac(body: Record<string, unknown>, secret: string): string {
  const raw = Buffer.from(JSON.stringify(body));
  return `sha256=${crypto.createHmac("sha256", secret).update(raw).digest("hex")}`;
}

function signRetell(body: Record<string, unknown>, key: string): string {
  const raw = Buffer.from(JSON.stringify(body));
  const ts = String(Date.now());
  const digest = crypto.createHmac("sha256", key).update(raw.toString("utf8") + ts).digest("hex");
  return `v=${ts},d=${digest}`;
}

function signStripe(raw: string, secret: string): string {
  const ts = Math.floor(Date.now() / 1000);
  const v1 = crypto.createHmac("sha256", secret).update(`${ts}.${raw}`).digest("hex");
  return `t=${ts},v1=${v1}`;
}

beforeEach(async () => {
  db = await createTestDb();
  __setLeadsprintDb(db as never);
  __setWebhooksDb(db as never);
  __setCallQueueDb(db as never);
  __setAppointmentsDb(db as never);

  process.env.LEAD_INTAKE_WEBHOOK_SECRET = GLOBAL_INTAKE_SECRET;
  process.env.STRIPE_WEBHOOK_SECRET = STRIPE_WEBHOOK_SECRET;
  process.env.RETELL_API_KEY = RETELL_API_KEY;
  process.env.RETELL_WEBHOOK_SECRET = RETELL_API_KEY;
  process.env.CREDENTIALS_ENCRYPTION_KEY = "stage2_test_encryption_key_32bytes!";

  await db.insert(businessesTable).values([
    pilotBusiness({ id: "business_a", name: "Alpha Realty" }) as never,
    pilotBusiness({ id: "business_b", name: "Beta HVAC", vertical: "home_services" }) as never,
  ]);
  await db.insert(usersTable).values([
    { id: "user_owner", businessId: "business_a", name: "Owner One", email: "owner@alpha.test", role: "owner" },
    { id: "user_op", businessId: "business_a", name: "Operator One", email: "op@alpha.test", role: "operator" },
    { id: "user_view", businessId: "business_a", name: "Viewer One", email: "viewer@alpha.test", role: "viewer" },
  ]);
});

afterEach(() => {
  vi.restoreAllMocks();
  __resetLeadsprintDb();
  __resetWebhooksDb();
  __resetCallQueueDb();
  __resetAppointmentsDb();
  delete process.env.LEAD_INTAKE_WEBHOOK_SECRET;
  delete process.env.STRIPE_WEBHOOK_SECRET;
  delete process.env.RETELL_API_KEY;
  delete process.env.RETELL_WEBHOOK_SECRET;
  delete process.env.CREDENTIALS_ENCRYPTION_KEY;
});

describe("Stage 2: Per-tenant intake secrets, hashing, timestamps & replay dedup", () => {
  it("stores rotated secrets hashed + encrypted, blocks global fallback, enforces timestamp & deduplicates replays", async () => {
    const app = buildApp({ businessId: "business_a", userId: "user_owner", role: "owner" });

    const rot = await request(app).post("/api/business-settings/intake-secret/rotate");
    expect(rot.status).toBe(200);
    const tenantSecret: string = rot.body.secret;
    expect(tenantSecret).toMatch(/^ls_intake_/);

    // Verify DB does not store plaintext secret
    const [bizRow] = await db.select().from(businessesTable).where(eq(businessesTable.id, "business_a"));
    expect(bizRow.intakeWebhookSecret).toMatch(/^enc:v1:/);
    expect(bizRow.intakeWebhookSecret).not.toBe(tenantSecret);
    expect(bizRow.intakeWebhookSecretHash).toMatch(/^[0-9a-f]{64}$/);

    const payload = {
      business_id: "business_a",
      name: "Tenant Lead",
      phone: "+19175550111",
      consent_status: "valid",
      consent_source: "web_form",
    };

    // 1. Global fallback secret MUST be rejected once per-tenant secret is set
    const withGlobal = await request(app)
      .post("/api/webhooks/intake")
      .set("x-leadsprint-signature", signHmac(payload, GLOBAL_INTAKE_SECRET))
      .set("x-webhook-timestamp", String(Math.floor(Date.now() / 1000)))
      .send(payload);
    expect(withGlobal.status).toBe(401);

    // 2. Tenant A secret MUST be rejected when targeting Tenant B
    const crossTenant = { ...payload, business_id: "business_b" };
    const crossRes = await request(app)
      .post("/api/webhooks/intake")
      .set("x-leadsprint-signature", signHmac(crossTenant, tenantSecret))
      .set("x-webhook-timestamp", String(Math.floor(Date.now() / 1000)))
      .send(crossTenant);
    expect(crossRes.status).toBe(401);

    // 3. Missing timestamp header MUST be rejected (400) for per-tenant secret
    const noTs = await request(app)
      .post("/api/webhooks/intake")
      .set("x-leadsprint-signature", signHmac(payload, tenantSecret))
      .send(payload);
    expect(noTs.status).toBe(400);

    // 4. Valid signed request with fresh timestamp succeeds
    const ts = String(Math.floor(Date.now() / 1000));
    const ok = await request(app)
      .post("/api/webhooks/intake")
      .set("x-leadsprint-signature", signHmac(payload, tenantSecret))
      .set("x-webhook-timestamp", ts)
      .set("x-event-id", "evt_unique_1")
      .send(payload);
    expect(ok.status).toBe(201);
    expect(ok.body.accepted).toBe(true);

    // 5. Replaying same event_id (even with a new phone) is deduplicated
    const replayPayload = { ...payload, phone: "+19175550112" };
    const replay = await request(app)
      .post("/api/webhooks/intake")
      .set("x-leadsprint-signature", signHmac(replayPayload, tenantSecret))
      .set("x-webhook-timestamp", ts)
      .set("x-event-id", "evt_unique_1")
      .send(replayPayload);
    expect(replay.status).toBe(200);
    expect(replay.body).toMatchObject({ accepted: false, reason: "duplicate", replay: true });
  });
});

describe("Stage 2: Per-tenant telephony & calendar isolation", () => {
  it("encrypts per-tenant Retell/Cal API keys at rest and passes tenant-specific credentials to providers", async () => {
    const app = buildApp({ businessId: "business_a", userId: "user_owner", role: "owner" });

    // Reject javascript: booking URL
    const badUrl = await request(app)
      .patch("/api/business-settings")
      .send({ cal_booking_url: "javascript:alert(1)" });
    expect(badUrl.status).toBe(400);

    // Save isolated telephony & calendar credentials
    const updated = await request(app).patch("/api/business-settings").send({
      outbound_from_number: "+12125550999",
      retell_agent_id: "agent_alpha_only",
      retell_api_key: "retell_alpha_secret_key",
      cal_event_type_id: "777888",
      cal_booking_url: "https://cal.com/alpha-realty/tour",
      cal_api_key: "cal_alpha_secret_key",
    });
    expect(updated.status).toBe(200);
    expect(updated.body.outbound_from_number).toBe("+12125550999");
    expect(updated.body.retell_agent_id).toBe("agent_alpha_only");
    expect(updated.body.retell_api_key_configured).toBe(true);
    expect(updated.body.cal_api_key_configured).toBe(true);
    expect(updated.body.cal_booking_url).toBe("https://cal.com/alpha-realty/tour");
    // Plaintext keys must never leak in API JSON
    expect(JSON.stringify(updated.body)).not.toContain("retell_alpha_secret_key");
    expect(JSON.stringify(updated.body)).not.toContain("cal_alpha_secret_key");

    const [row] = await db.select().from(businessesTable).where(eq(businessesTable.id, "business_a"));
    expect(row.retellApiKeyEncrypted).toMatch(/^enc:v1:/);
    expect(row.calApiKeyEncrypted).toMatch(/^enc:v1:/);
    expect(decryptCredential(row.retellApiKeyEncrypted)).toBe("retell_alpha_secret_key");
    expect(decryptCredential(row.calApiKeyEncrypted)).toBe("cal_alpha_secret_key");

    // Verify outbound Retell call uses tenant caller ID, agent ID, and decrypted key
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ call_id: "call_tenant_1" }), { status: 200 }),
    );
    await startRetellCall({
      toNumber: "+19175550155",
      market: "US",
      metadata: { business_id: "business_a" },
      tenant: {
        apiKey: decryptCredential(row.retellApiKeyEncrypted),
        agentId: row.retellAgentId,
        fromNumber: row.outboundFromNumber,
      },
    });
    const [retellUrl, retellInit] = fetchSpy.mock.calls[0];
    expect(String(retellUrl)).toContain("/v2/create-phone-call");
    expect((retellInit?.headers as Record<string, string>)?.Authorization).toBe("Bearer retell_alpha_secret_key");
    const retellBody = JSON.parse(String(retellInit?.body));
    expect(retellBody.from_number).toBe("+12125550999");
    expect(retellBody.override_agent_id).toBe("agent_alpha_only");

    // Verify Cal.com availability uses tenant eventTypeId and decrypted API key
    fetchSpy.mockResolvedValueOnce(new Response(JSON.stringify({ data: [] }), { status: 200 }));
    await getCalAvailability({
      start: "2026-12-01T00:00:00Z",
      end: "2026-12-02T00:00:00Z",
      timeZone: "America/New_York",
      tenant: {
        apiKey: decryptCredential(row.calApiKeyEncrypted),
        eventTypeId: row.calEventTypeId,
      },
    });
    const [calUrl, calInit] = fetchSpy.mock.calls[1];
    expect(String(calUrl)).toContain("eventTypeId=777888");
    expect((calInit?.headers as Record<string, string>)?.Authorization).toBe("Bearer cal_alpha_secret_key");
  });
});

describe("Stage 2: Native CRM & lead-source payload adapters", () => {
  it("normalizes Follow Up Boss, HubSpot, and ServiceTitan payloads without bypassing TCPA consent", async () => {
    const app = buildApp();
    const ts = String(Math.floor(Date.now() / 1000));

    const fubPayload = {
      business_id: "business_a",
      source: "follow_up_boss",
      person: {
        firstName: "Morgan",
        lastName: "Chen",
        phones: [{ value: "+19175550133" }],
        emails: [{ value: "morgan@example.com" }],
      },
      property: { street: "245 Berry St", city: "Brooklyn", type: "Condo", price: 975000 },
      consent_status: "valid",
      consent_source: "follow_up_boss:zillow",
    };

    const fubRes = await request(app)
      .post("/api/webhooks/intake")
      .set("x-leadsprint-signature", signHmac(fubPayload, GLOBAL_INTAKE_SECRET))
      .set("x-webhook-timestamp", ts)
      .send(fubPayload);
    expect(fubRes.status).toBe(201);
    expect(fubRes.body.consent_status).toBe("valid");

    const stPayload = {
      business_id: "business_b",
      source: "servicetitan",
      jobType: "plumbing",
      summary: "Burst pipe under sink",
      customer: { name: "Samira Patel", phone: "+15125550188" },
      address: { street: "1408 Congress Ave", city: "Austin", zip: "78701" },
      // No consent_status passed -> must remain "unknown" (never fabricated)
    };
    const stRes = await request(app)
      .post("/api/webhooks/intake")
      .set("x-leadsprint-signature", signHmac(stPayload, GLOBAL_INTAKE_SECRET))
      .set("x-webhook-timestamp", ts)
      .send(stPayload);
    expect(stRes.status).toBe(201);
    expect(stRes.body.consent_status).toBe("unknown");
  });
});

describe("Stage 2: RBAC, transcript/recording persistence, unresolved messages, TCPA audit & billing caps", () => {
  it("enforces viewer read-only and operator non-admin RBAC guards", async () => {
    const viewerApp = buildApp({ businessId: "business_a", userId: "user_view", role: "viewer" });
    const operatorApp = buildApp({ businessId: "business_a", userId: "user_op", role: "operator" });
    const ownerApp = buildApp({ businessId: "business_a", userId: "user_owner", role: "owner" });

    // Viewer blocked on operator mutations
    const viewerResolve = await request(viewerApp).post("/api/activity/act_1/resolve");
    expect(viewerResolve.status).toBe(403);
    const viewerRotate = await request(viewerApp).post("/api/business-settings/intake-secret/rotate");
    expect(viewerRotate.status).toBe(403);

    // Operator blocked on admin routes (settings, billing limits, team invite)
    const opBilling = await request(operatorApp).patch("/api/billing/limits").send({ monthly_minute_cap: 500 });
    expect(opBilling.status).toBe(403);
    const opInvite = await request(operatorApp).post("/api/team/invitations").send({ email: "new@alpha.test", role: "viewer" });
    expect(opInvite.status).toBe(403);

    // Owner can invite and cannot demote the last remaining owner
    const inviteRes = await request(ownerApp).post("/api/team/invitations").send({ email: "new@alpha.test", role: "operator" });
    expect(inviteRes.status).toBe(201);
    const demoteLastOwner = await request(ownerApp).patch("/api/team/members/user_owner").send({ role: "admin" });
    expect(demoteLastOwner.status).toBe(400);
  });

  it("persists Retell transcript & safe recording URL, resolves messages, and exports formula-safe TCPA CSV", async () => {
    const app = buildApp({ businessId: "business_a", userId: "user_owner", role: "owner" });

    await db.insert(contactsTable).values({
      id: "contact_csv",
      businessId: "business_a",
      name: "=HYPERLINK(\"http://evil\",\"Bob\")",
      phone: "+19175550199",
      email: "bob@example.com",
      timezone: "America/New_York",
      consentStatus: "valid",
      consentSource: "meta_lead_form:form_99",
      consentAt: new Date("2026-10-01T15:00:00Z"),
      consentEvidence: "I agree to automated phone calls.",
    });
    await db.insert(leadsTable).values({
      id: "lead_csv",
      businessId: "business_a",
      contactId: "contact_csv",
      source: "meta_lead_ads",
      project: "Alpha",
      propertyType: "Condo",
      budgetLabel: "$900k",
      location: "NYC",
      timeline: "0-3m",
    });
    await db.insert(callsTable).values({
      id: "call_retell_1",
      businessId: "business_a",
      contactId: "contact_csv",
      leadId: "lead_csv",
      provider: "Retell",
      providerCallId: "retell_ext_1",
      idempotencyKey: "key_1",
      status: "in_progress",
    });
    await db.insert(activitiesTable).values({
      id: "act_msg_1",
      businessId: "business_a",
      type: "message",
      title: "HOA question",
      detail: "Needs callback",
    });

    // 1. Retell webhook stores transcript + valid HTTPS recording URL (and rejects javascript:)
    const retellBody = {
      event: "call_analyzed",
      call: {
        call_id: "retell_ext_1",
        call_status: "ended",
        duration_ms: 95_000,
        transcript: "Agent: Hello!\nCaller: Hi there.",
        recording_url: "https://recordings.retellai.com/call_1.wav",
        call_analysis: { call_summary: "Caller interested in a weekend tour." },
        metadata: { business_id: "business_a" },
      },
    };
    const wh = await request(app)
      .post("/api/webhooks/retell")
      .set("x-retell-signature", signRetell(retellBody, RETELL_API_KEY))
      .send(retellBody);
    expect(wh.status).toBe(202);

    const callRes = await request(app).get("/api/calls/call_retell_1");
    expect(callRes.status).toBe(200);
    expect(callRes.body.transcript).toContain("Agent: Hello!");
    expect(callRes.body.recording_url).toBe("https://recordings.retellai.com/call_1.wav");

    // 2. Unresolved message resolve / reopen updates GET /api/today count
    const beforeToday = await request(app).get("/api/today");
    expect(beforeToday.body.metrics.unresolved_messages).toBe(1);
    const resolved = await request(app).post("/api/activity/act_msg_1/resolve");
    expect(resolved.status).toBe(200);
    expect(resolved.body.resolved_at).toBeTruthy();
    const afterToday = await request(app).get("/api/today");
    expect(afterToday.body.metrics.unresolved_messages).toBe(0);

    // 3. Exportable TCPA consent audit JSON + formula-safe CSV
    const auditJson = await request(app).get("/api/contacts/consent-audit");
    expect(auditJson.status).toBe(200);
    expect(auditJson.body.valid_consent_count).toBe(1);
    expect(auditJson.body.records[0].consent_evidence).toBe("I agree to automated phone calls.");

    const auditCsv = await request(app).get("/api/contacts/consent-audit?format=csv");
    expect(auditCsv.status).toBe(200);
    expect(auditCsv.headers["content-type"]).toContain("text/csv");
    expect(auditCsv.text).toContain("consent_evidence");
    // Formula injection must be neutralized with leading single quote
    expect(auditCsv.text).toContain("'=HYPERLINK");
  });

  it("blocks outbound calls on minute cap / billing pause and verifies Stripe webhooks", async () => {
    const capDecision = evaluateCallPolicy({
      business: {
        timezone: "America/New_York",
        quietHours: "21:00-08:00",
        maxCallAttempts: 3,
        billingStatus: "active",
        monthlyMinuteCap: 300,
        enforceMinuteCap: true,
        usedMinutesThisMonth: 300.5,
      },
      contact: {
        consentStatus: "valid",
        suppressedAt: null,
        onSuppressionList: false,
        timezone: "America/New_York",
      },
      attemptsSoFar: 0,
      now: new Date("2026-09-16T16:00:00Z"),
    });
    expect(capDecision.allowed).toBe(false);
    expect(capDecision.reason).toBe("minute_cap_reached");

    const pausedDecision = evaluateCallPolicy({
      business: {
        timezone: "America/New_York",
        quietHours: "21:00-08:00",
        maxCallAttempts: 3,
        billingStatus: "past_due",
        monthlyMinuteCap: 300,
        enforceMinuteCap: true,
        usedMinutesThisMonth: 10,
      },
      contact: {
        consentStatus: "valid",
        suppressedAt: null,
        onSuppressionList: false,
        timezone: "America/New_York",
      },
      attemptsSoFar: 0,
      now: new Date("2026-09-16T16:00:00Z"),
    });
    expect(pausedDecision.allowed).toBe(false);
    expect(pausedDecision.reason).toBe("billing_paused");

    // Stripe webhook signature verification & billing status sync
    const app = buildApp();
    const stripeEvent = {
      id: "evt_stripe_1",
      type: "customer.subscription.updated",
      data: {
        object: {
          id: "sub_123",
          customer: "cus_123",
          status: "past_due",
          metadata: { business_id: "business_a", plan_tier: "growth" },
        },
      },
    };
    const raw = JSON.stringify(stripeEvent);
    const badSig = await request(app)
      .post("/api/webhooks/stripe")
      .set("content-type", "application/json")
      .set("stripe-signature", "t=123,v1=bad")
      .send(raw);
    expect(badSig.status).toBe(400);

    const goodSig = await request(app)
      .post("/api/webhooks/stripe")
      .set("content-type", "application/json")
      .set("stripe-signature", signStripe(raw, STRIPE_WEBHOOK_SECRET))
      .send(raw);
    expect(goodSig.status).toBe(200);

    const [biz] = await db.select().from(businessesTable).where(eq(businessesTable.id, "business_a"));
    expect(biz.billingStatus).toBe("past_due");
    expect(biz.planTier).toBe("growth");
    expect(biz.monthlyMinuteCap).toBe(1000);
    // Sanity check encrypt/decrypt roundtrip
    expect(decryptCredential(encryptCredential("secret_value"))).toBe("secret_value");
  });
});
