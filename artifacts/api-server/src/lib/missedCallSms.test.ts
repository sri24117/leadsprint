/**
 * Missed-call follow-up texts.
 *
 * The text used to be a setTimeout in the Retell webhook: it skipped the
 * safety gate, fired once per terminal event (so call_ended + call_analyzed
 * sent two texts), and was lost on restart. These tests pin the queued
 * replacement: one job per call, sent at most once, and only when the same
 * gate that guards calls would allow contact right now.
 */

import crypto from "node:crypto";
import express, { type Express } from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import {
  activitiesTable,
  businessesTable,
  callsTable,
  contactsTable,
  leadsTable,
  suppressionsTable,
  workflowJobsTable,
} from "@workspace/db/schema";
import { createTestDb, pilotBusiness, type TestDb } from "../test/testDb";
import webhooksRouter, { __resetWebhooksDb, __setWebhooksDb } from "../routes/webhooks";
import { __resetCallQueueDb, __setCallQueueDb } from "./callQueue";
import {
  MISSED_CALL_SMS_JOB,
  missedCallSmsKey,
  processMissedCallSmsJobs,
} from "./missedCallSms";
import { processQueuedJobs } from "./scheduler";

const RETELL_KEY = "test_retell_webhook_key";
const BUSINESS_ID = "business_pilot";
const PROVIDER_CALL_ID = "retell_call_missed";
const CALL_ROW_ID = "call_row_missed";

// 10:00 in New York: inside the calling window, and later than any job
// the webhook queues while the test runs.
const DAYTIME = new Date("2030-01-15T15:00:00Z");
// 22:00 in New York: quiet hours.
const NIGHT = new Date("2030-01-16T03:00:00Z");

const ENV: Record<string, string> = {
  RETELL_WEBHOOK_SECRET: RETELL_KEY,
  TWILIO_ACCOUNT_SID: "AC_test",
  TWILIO_AUTH_TOKEN: "twilio_test_token",
  TWILIO_FROM_NUMBER_US: "+12125550100",
};

let db: TestDb;
let fetchMock: ReturnType<typeof vi.fn>;

function buildApp(): Express {
  const app = express();
  app.use(
    express.json({
      verify: (req, _res, buffer) => {
        (req as typeof req & { rawBody?: Buffer }).rawBody = Buffer.from(buffer);
      },
    }),
  );
  app.use("/api", webhooksRouter);
  return app;
}

async function postRetell(event: string, overrides: Record<string, unknown> = {}) {
  const body = {
    event,
    call: {
      call_id: PROVIDER_CALL_ID,
      call_status: "ended",
      duration_ms: 25_000,
      disconnection_reason: "dial_no_answer",
      metadata: { business_id: BUSINESS_ID, lead_id: "lead_missed", call_id: CALL_ROW_ID },
      ...(event === "call_analyzed" ? { call_analysis: "No answer." } : {}),
      ...overrides,
    },
  };
  const raw = JSON.stringify(body);
  const timestamp = String(Date.now());
  const digest = crypto.createHmac("sha256", RETELL_KEY).update(raw + timestamp).digest("hex");
  return request(buildApp())
    .post("/api/webhooks/retell")
    .set("content-type", "application/json")
    .set("x-retell-signature", `v=${timestamp},d=${digest}`)
    .send(raw);
}

async function smsJobs() {
  return db
    .select()
    .from(workflowJobsTable)
    .where(and(eq(workflowJobsTable.businessId, BUSINESS_ID), eq(workflowJobsTable.type, MISSED_CALL_SMS_JOB)));
}

function twilioCalls() {
  return fetchMock.mock.calls.filter(([url]) => String(url).includes("api.twilio.com"));
}

beforeEach(async () => {
  db = await createTestDb();
  await db.insert(businessesTable).values(pilotBusiness() as never);
  await db.insert(contactsTable).values({
    id: "contact_missed",
    businessId: BUSINESS_ID,
    name: "Ava Williams",
    phone: "+19175550184",
    consentStatus: "valid",
    consentSource: "web_form:listing-enquiry",
    consentAt: new Date(),
    timezone: "America/New_York",
  });
  await db.insert(leadsTable).values({
    id: "lead_missed",
    businessId: BUSINESS_ID,
    contactId: "contact_missed",
    project: "Spring buyer campaign",
    propertyType: "Condo",
    budgetLabel: "$850k – $1.1M",
    location: "Williamsburg",
    timeline: "0–3 months",
  });
  await db.insert(callsTable).values({
    id: CALL_ROW_ID,
    businessId: BUSINESS_ID,
    contactId: "contact_missed",
    leadId: "lead_missed",
    provider: "Retell",
    providerCallId: PROVIDER_CALL_ID,
    idempotencyKey: "intake_lead_missed",
    status: "in_progress",
  });
  __setWebhooksDb(db as never);
  __setCallQueueDb(db as never);
  for (const [key, value] of Object.entries(ENV)) process.env[key] = value;
  fetchMock = vi.fn(async () => new Response(JSON.stringify({ sid: "SM_test_1" }), {
    status: 201,
    headers: { "content-type": "application/json" },
  }));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  __resetWebhooksDb();
  __resetCallQueueDb();
  for (const key of Object.keys(ENV)) delete process.env[key];
  delete process.env["LEADSPRINT_KILL_SWITCH"];
  vi.unstubAllGlobals();
});

describe("missed-call follow-up text", () => {
  it("queues one text per missed call, even when Retell reports it twice", async () => {
    expect((await postRetell("call_ended")).status).toBe(202);
    expect((await postRetell("call_analyzed")).status).toBe(202);

    const jobs = await smsJobs();
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.idempotencyKey).toBe(missedCallSmsKey(CALL_ROW_ID));
    expect(jobs[0]?.availableAt.getTime()).toBeGreaterThan(Date.now());
    // Nothing is sent from the webhook itself.
    expect(twilioCalls()).toHaveLength(0);
  });

  it("does not queue a text for an answered call", async () => {
    await postRetell("call_ended", { disconnection_reason: "agent_hangup" });
    expect(await smsJobs()).toHaveLength(0);
  });

  it("waits until the job is due, then sends exactly once", async () => {
    await postRetell("call_ended");
    await postRetell("call_analyzed");

    expect(await processMissedCallSmsJobs(db as never, new Date())).toEqual({ sent: 0, skipped: 0, failed: 0 });
    expect(twilioCalls()).toHaveLength(0);

    expect(await processMissedCallSmsJobs(db as never, DAYTIME)).toEqual({ sent: 1, skipped: 0, failed: 0 });
    expect(await processMissedCallSmsJobs(db as never, DAYTIME)).toEqual({ sent: 0, skipped: 0, failed: 0 });
    expect(twilioCalls()).toHaveLength(1);

    const [job] = await smsJobs();
    expect(job?.status).toBe("completed");
    const activities = await db.select().from(activitiesTable).where(eq(activitiesTable.businessId, BUSINESS_ID));
    expect(activities.some((row) => row.title === "SMS follow-up sent to Ava Williams")).toBe(true);
  });

  it("is worked by the normal queue drain", async () => {
    await postRetell("call_ended");
    // Make the job due now, so the drain (which uses the real clock) picks it up.
    await db.update(workflowJobsTable).set({ availableAt: new Date(0) }).where(eq(workflowJobsTable.type, MISSED_CALL_SMS_JOB));
    const summary = await processQueuedJobs(db as never);
    // Whether it sends depends on the wall-clock hour in New York; either
    // way the drain must have claimed and finished it.
    expect(summary.sms_sent + summary.sms_skipped).toBe(1);
    const [job] = await smsJobs();
    expect(["completed", "skipped"]).toContain(job?.status);
  });

  it("does not text a number on the suppression list", async () => {
    await postRetell("call_ended");
    await db.insert(suppressionsTable).values({
      id: "suppression_1",
      businessId: BUSINESS_ID,
      phone: "+19175550184",
      reason: "Asked not to be contacted",
    } as never);

    expect(await processMissedCallSmsJobs(db as never, DAYTIME)).toEqual({ sent: 0, skipped: 1, failed: 0 });
    expect(twilioCalls()).toHaveLength(0);
    const [job] = await smsJobs();
    expect(job?.status).toBe("skipped");
    const activities = await db.select().from(activitiesTable).where(eq(activitiesTable.businessId, BUSINESS_ID));
    expect(activities.some((row) => row.title === "SMS follow-up not sent to Ava Williams")).toBe(true);
  });

  it("does not text a contact whose consent was revoked after the call", async () => {
    await postRetell("call_ended");
    await db.update(contactsTable).set({ consentStatus: "revoked" }).where(eq(contactsTable.id, "contact_missed"));
    expect(await processMissedCallSmsJobs(db as never, DAYTIME)).toEqual({ sent: 0, skipped: 1, failed: 0 });
    expect(twilioCalls()).toHaveLength(0);
  });

  it("does not text during the recipient's quiet hours", async () => {
    await postRetell("call_ended");
    expect(await processMissedCallSmsJobs(db as never, NIGHT)).toEqual({ sent: 0, skipped: 1, failed: 0 });
    expect(twilioCalls()).toHaveLength(0);
  });

  it("does not text while the kill switch is on", async () => {
    await postRetell("call_ended");
    process.env["LEADSPRINT_KILL_SWITCH"] = "true";
    expect(await processMissedCallSmsJobs(db as never, DAYTIME)).toEqual({ sent: 0, skipped: 1, failed: 0 });
    expect(twilioCalls()).toHaveLength(0);
  });

  it("never retries a text that errored, because it may have gone out", async () => {
    await postRetell("call_ended");
    fetchMock.mockImplementation(async () => new Response("upstream error", { status: 502 }));
    expect(await processMissedCallSmsJobs(db as never, DAYTIME)).toEqual({ sent: 0, skipped: 0, failed: 1 });
    expect(await processMissedCallSmsJobs(db as never, DAYTIME)).toEqual({ sent: 0, skipped: 0, failed: 0 });
    expect(twilioCalls()).toHaveLength(1);
  });

  it("skips quietly when Twilio is not configured", async () => {
    delete process.env["TWILIO_ACCOUNT_SID"];
    await postRetell("call_ended");
    expect(await processMissedCallSmsJobs(db as never, DAYTIME)).toEqual({ sent: 0, skipped: 1, failed: 0 });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
