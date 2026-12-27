/**
 * Missed-call SMS follow-up.
 *
 * When an AI call goes unanswered (voicemail, no answer, answering machine),
 * LeadSprint texts the lead a short "we just tried calling" message a couple
 * of minutes later.
 *
 * This used to be a `setTimeout` inside the Retell webhook handler. That had
 * three problems, all of which fail in the direction of contacting someone
 * who should not be contacted:
 *
 *   1. It skipped the safety gate. Consent, the suppression list, quiet hours
 *      and the kill switch were never checked, so a lead who opted out
 *      during the call could still be texted.
 *   2. It fired once per terminal Retell event, and Retell reports one call
 *      as both `call_ended` and `call_analyzed`, so one missed call could
 *      send two texts.
 *   3. The timer lived in process memory, so a restart dropped it silently.
 *
 * Now the webhook only *enqueues* a `missed_call_sms` job. The job's
 * idempotency key is the call row id, and the (business_id, idempotency_key)
 * unique index makes a second enqueue for the same call a no-op. The job is
 * worked by the same queue drain as calls (`processQueuedJobs`), claimed
 * atomically, and re-checks the safety gate at send time, not at enqueue
 * time.
 *
 * A text is never retried: if Twilio errors we cannot know whether the
 * message went out, and a second text is worse than none.
 */

import crypto from "node:crypto";
import { and, asc, eq, lte } from "drizzle-orm";
import {
  db as defaultDb,
  activitiesTable,
  businessesTable,
  callsTable,
  contactsTable,
  workflowJobsTable,
} from "@workspace/db";
import { evaluateCallPolicy } from "./policy";
import { isPhoneSuppressed } from "./suppression";
import { hasTwilioSmsConfig, sendTwilioSms } from "./providers";
import { logger } from "./logger";

type Database = typeof defaultDb;

export const MISSED_CALL_SMS_JOB = "missed_call_sms";

/** How long after the missed call the text goes out. */
export const MISSED_CALL_SMS_DELAY_MS = 2 * 60 * 1000;

/** Retell disconnection reasons that mean nobody picked up. */
export const MISSED_CALL_REASONS = ["voicemail_reached", "dial_no_answer", "machine_detected"];

const KEY_PREFIX = "missed_call_sms_";

export function missedCallSmsKey(callRowId: string): string {
  return `${KEY_PREFIX}${callRowId}`;
}

/**
 * Queue one follow-up text for a missed call. Safe to call on every terminal
 * webhook for the call: only the first call creates a job.
 */
export async function enqueueMissedCallSms(
  handle: Database,
  input: { businessId: string; callRowId: string; now?: Date },
): Promise<void> {
  const now = input.now ?? new Date();
  await handle
    .insert(workflowJobsTable)
    .values({
      id: `job_${crypto.randomUUID().slice(0, 12)}`,
      businessId: input.businessId,
      type: MISSED_CALL_SMS_JOB,
      idempotencyKey: missedCallSmsKey(input.callRowId),
      status: "queued",
      availableAt: new Date(now.getTime() + MISSED_CALL_SMS_DELAY_MS),
    })
    .onConflictDoNothing();
}

export interface MissedCallSmsSummary {
  sent: number;
  skipped: number;
  failed: number;
}

async function finishJob(
  handle: Database,
  jobId: string,
  attempts: number,
  status: "completed" | "skipped" | "failed",
  lastError?: string,
): Promise<void> {
  await handle
    .update(workflowJobsTable)
    .set({ status, attempts: attempts + 1, lockedAt: null, lastError: lastError ?? null })
    .where(eq(workflowJobsTable.id, jobId));
}

async function logActivity(
  handle: Database,
  businessId: string,
  title: string,
  detail: string,
): Promise<void> {
  await handle.insert(activitiesTable).values({
    id: `activity_${crypto.randomUUID().slice(0, 12)}`,
    businessId,
    type: "message",
    title,
    detail,
  });
}

/**
 * Work every due missed-call text. Called from `processQueuedJobs`, so it
 * runs on the same schedule as call dispatch (internal worker or cron).
 */
export async function processMissedCallSmsJobs(
  handle: Database = defaultDb,
  now: Date = new Date(),
): Promise<MissedCallSmsSummary> {
  const summary: MissedCallSmsSummary = { sent: 0, skipped: 0, failed: 0 };

  const jobs = await handle
    .select()
    .from(workflowJobsTable)
    .where(
      and(
        eq(workflowJobsTable.type, MISSED_CALL_SMS_JOB),
        eq(workflowJobsTable.status, "queued"),
        lte(workflowJobsTable.availableAt, now),
      ),
    )
    .orderBy(asc(workflowJobsTable.availableAt))
    .limit(25);

  for (const job of jobs) {
    // Same atomic claim as call jobs: only one drain can move it out of
    // `queued`, so only one drain can send the text.
    const [claimed] = await handle
      .update(workflowJobsTable)
      .set({ status: "dispatching", lockedAt: now })
      .where(and(eq(workflowJobsTable.id, job.id), eq(workflowJobsTable.status, "queued")))
      .returning();
    if (!claimed) continue;

    const callRowId = job.idempotencyKey.startsWith(KEY_PREFIX)
      ? job.idempotencyKey.slice(KEY_PREFIX.length)
      : "";

    const [call] = await handle
      .select()
      .from(callsTable)
      .where(and(eq(callsTable.businessId, job.businessId), eq(callsTable.id, callRowId)))
      .limit(1);
    const [contact] = call
      ? await handle
          .select()
          .from(contactsTable)
          .where(and(eq(contactsTable.businessId, job.businessId), eq(contactsTable.id, call.contactId)))
          .limit(1)
      : [];
    const [business] = await handle
      .select()
      .from(businessesTable)
      .where(eq(businessesTable.id, job.businessId))
      .limit(1);

    if (!call || !contact || !business) {
      summary.failed += 1;
      await finishJob(handle, job.id, job.attempts, "failed", "Call, contact or business not found");
      continue;
    }

    // The safety gate, evaluated now, with the same rules as a call.
    // The attempt budget is a calling rule, not a texting one, so it is
    // left out; everything else (consent, suppression, recipient
    // timezone, quiet hours, billing pause, kill switch) applies.
    const onSuppressionList = await isPhoneSuppressed(handle, job.businessId, contact.phone);
    const decision = evaluateCallPolicy({
      business: {
        timezone: business.timezone,
        quietHours: business.quietHours,
        maxCallAttempts: Number.MAX_SAFE_INTEGER,
        billingStatus: business.billingStatus,
      },
      contact: {
        consentStatus: contact.consentStatus,
        suppressedAt: contact.suppressedAt,
        onSuppressionList,
        timezone: contact.timezone,
      },
      attemptsSoFar: 0,
      now,
    });

    if (!decision.allowed) {
      // Not deferred: a "we just tried calling" text the next morning is
      // misleading, and the call itself is retried by its own job.
      summary.skipped += 1;
      await finishJob(handle, job.id, job.attempts, "skipped", decision.message);
      await logActivity(
        handle,
        job.businessId,
        `SMS follow-up not sent to ${contact.name}`,
        `Missed-call text held back by the safety policy (${decision.reason}): ${decision.message}`,
      );
      continue;
    }

    const market = business.market === "IN" ? "IN" : "US";
    if (!hasTwilioSmsConfig(market)) {
      summary.skipped += 1;
      await finishJob(handle, job.id, job.attempts, "skipped", "Twilio SMS is not configured for this market");
      continue;
    }

    const firstName = contact.name.split(" ")[0] || contact.name;
    const body =
      `Hi ${firstName}, we just tried calling about your enquiry for ${business.projectName}. ` +
      `Reply to this message or just call back when you're free — we'd love to help.`;

    try {
      const { messageSid } = await sendTwilioSms({ to: contact.phone, body, market });
      summary.sent += 1;
      await finishJob(handle, job.id, job.attempts, "completed");
      await logActivity(
        handle,
        job.businessId,
        `SMS follow-up sent to ${contact.name}`,
        `Missed-call SMS dispatched (sid: ${messageSid}). Message: "${body.slice(0, 100)}…"`,
      );
    } catch (err) {
      // Never retried: Twilio may have accepted it before the error.
      summary.failed += 1;
      const message = err instanceof Error ? err.message : String(err);
      await finishJob(handle, job.id, job.attempts, "failed", message);
      logger.warn({ businessId: job.businessId, callId: call.id, err }, "Missed-call SMS failed to send");
    }
  }

  return summary;
}
