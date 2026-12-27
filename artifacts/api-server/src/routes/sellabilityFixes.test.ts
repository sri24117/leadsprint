import crypto from "node:crypto";
import express, { type Express } from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import {
  activitiesTable,
  businessAgentsTable,
  businessesTable,
  callsTable,
  contactsTable,
  leadsTable,
  suppressionsTable,
  usersTable,
  workflowJobsTable,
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
import { encryptCredential } from "../lib/secrets";
import { MISSED_CALL_SMS_JOB, processMissedCallSmsJobs } from "../lib/missedCallSms";
import { processQueuedJobs } from "../lib/scheduler";

const GLOBAL_INTAKE_SECRET = "global_intake_secret_1234567890";
const GLOBAL_RETELL_KEY = "global_retell_key";
const TENANT_RETELL_KEY = "tenant_retell_secret_key";
const TWILIO_WEBHOOK_SECRET = "twilio_sms_secret_xyz";

let db: TestDb;

function buildApp(ctx: {
  businessId?: string;
  userId?: string;
  role?: "owner" | "admin" | "operator" | "viewer";
} = {}): Express {
  const app = express();
  app.use(
    express.json({
      verify: (req, _res, buffer) => {
        (req as typeof req & { rawBody?: Buffer }).rawBody = Buffer.from(buffer);
      },
    }),
  );
  app.use(
    express.urlencoded({
      extended: true,
      verify: (req, _res, buffer) => {
        (req as typeof req & { rawBody?: Buffer }).rawBody = Buffer.from(buffer);
      },
    }),
  );
  app.use("/api", webhooksRouter);
  app.use((req, _res, next) => {
    req.leadSprintBusinessId = ctx.businessId ?? "business_a";
    req.leadSprintUserId = ctx.userId ?? "user_owner";
    req.leadSprintUserRole = ctx.role ?? "owner";
    next();
  });
  app.use("/api", leadsprintRouter);
  return app;
}

function signHmac(body: string | object, secret: string): string {
  const raw = typeof body === "string" ? body : JSON.stringify(body);
  return `sha256=${crypto.createHmac("sha256", secret).update(raw).digest("hex")}`;
}

function signRetell(body: object, apiKey: string): string {
  const ts = String(Date.now());
  const raw = JSON.stringify(body);
  const digest = crypto.createHmac("sha256", apiKey).update(raw + ts).digest("hex");
  return `v=${ts},d=${digest}`;
}

beforeEach(async () => {
  process.env.CREDENTIALS_ENCRYPTION_KEY = "test-sellability-encryption-key-32b";
  process.env.LEAD_INTAKE_WEBHOOK_SECRET = GLOBAL_INTAKE_SECRET;
  process.env.RETELL_API_KEY = GLOBAL_RETELL_KEY;
  process.env.TWILIO_WEBHOOK_SECRET = TWILIO_WEBHOOK_SECRET;
  process.env.TWILIO_ACCOUNT_SID = "AC_test";
  process.env.TWILIO_AUTH_TOKEN = "twilio_token_test";
  process.env.TWILIO_FROM_NUMBER_US = "+12125550100";

  db = await createTestDb();
  __setLeadsprintDb(db as never);
  __setWebhooksDb(db as never);
  __setCallQueueDb(db as never);

  await db.insert(businessesTable).values(
    pilotBusiness({
      id: "business_a",
      name: "Alpha Realty",
      planTier: "pilot",
      monthlyMinuteCap: 300,
      enforceMinuteCap: true,
      billingStatus: "active",
    }) as never,
  );
  await db.insert(usersTable).values({
    id: "user_owner",
    businessId: "business_a",
    name: "Owner",
    email: "owner@alpha.test",
    role: "owner",
  });
});

afterEach(() => {
  __resetLeadsprintDb();
  __resetWebhooksDb();
  __resetCallQueueDb();
  delete process.env.CREDENTIALS_ENCRYPTION_KEY;
  delete process.env.LEAD_INTAKE_WEBHOOK_SECRET;
  delete process.env.RETELL_API_KEY;
  delete process.env.TWILIO_WEBHOOK_SECRET;
  delete process.env.TWILIO_ACCOUNT_SID;
  delete process.env.TWILIO_AUTH_TOKEN;
  delete process.env.TWILIO_FROM_NUMBER_US;
  delete process.env.ENFORCE_PLAN_LIMITS;
  vi.unstubAllGlobals();
});

describe("Billing limits & plan entitlements", () => {
  it("prevents raising minute cap above plan allocation or disabling hard stop", async () => {
    const app = buildApp();

    const overCap = await request(app).patch("/api/billing/limits").send({ monthly_minute_cap: 5000 });
    expect(overCap.status).toBe(403);

    const disableHardStop = await request(app).patch("/api/billing/limits").send({ enforce_minute_cap: false });
    expect(disableHardStop.status).toBe(403);

    const lowerCap = await request(app).patch("/api/billing/limits").send({ monthly_minute_cap: 150 });
    expect(lowerCap.status).toBe(200);
    expect(lowerCap.body.monthly_minute_cap).toBe(150);
    expect(lowerCap.body.overage_rate_per_minute).toBe(0.22);
  });

  it("enforces Pilot business and agent caps when plan enforcement is active", async () => {
    process.env.ENFORCE_PLAN_LIMITS = "true";
    const app = buildApp();

    const extraBiz = await request(app).post("/api/businesses").send({ name: "Second Biz" });
    expect(extraBiz.status).toBe(402);

    for (let i = 1; i <= 3; i++) {
      const ok = await request(app).post("/api/agents").send({ name: `Agent ${i}`, provider: "retell" });
      expect(ok.status).toBe(201);
    }
    const fourth = await request(app).post("/api/agents").send({ name: "Agent 4", provider: "retell" });
    expect(fourth.status).toBe(402);

    const count = await db
      .select({ id: businessAgentsTable.id })
      .from(businessAgentsTable)
      .where(eq(businessAgentsTable.businessId, "business_a"));
    expect(count).toHaveLength(3);
  });
});

describe("Webhook validation ordering, per-tenant Retell verification & SMS opt-out", () => {
  it("does not burn x-event-id when intake payload fails validation", async () => {
    const app = buildApp();
    const ts = String(Math.floor(Date.now() / 1000));
    const eventId = "evt_retryable_001";

    const invalidPayload = {
      business_id: "business_a",
      name: "Retry Tester",
      phone: "+19175550144",
      consent_status: "valid", // missing consent_source -> 400
    };
    const badRes = await request(app)
      .post("/api/webhooks/intake")
      .set("x-leadsprint-signature", signHmac(invalidPayload, GLOBAL_INTAKE_SECRET))
      .set("x-webhook-timestamp", ts)
      .set("x-event-id", eventId)
      .send(invalidPayload);
    expect(badRes.status).toBe(400);

    const fixedPayload = {
      ...invalidPayload,
      consent_source: "web_form:contact-us",
    };
    const okRes = await request(app)
      .post("/api/webhooks/intake")
      .set("x-leadsprint-signature", signHmac(fixedPayload, GLOBAL_INTAKE_SECRET))
      .set("x-webhook-timestamp", ts)
      .set("x-event-id", eventId)
      .send(fixedPayload);
    expect(okRes.status).toBe(201);
    expect(okRes.body.accepted).toBe(true);
  });

  it("verifies Retell webhooks against the tenant's encrypted API key", async () => {
    await db
      .update(businessesTable)
      .set({ retellApiKeyEncrypted: encryptCredential(TENANT_RETELL_KEY) })
      .where(eq(businessesTable.id, "business_a"));

    await db.insert(contactsTable).values({
      id: "contact_t1",
      businessId: "business_a",
      name: "Tenant Caller",
      phone: "+19175550177",
      timezone: "America/New_York",
      consentStatus: "valid",
      consentSource: "web_form:test",
      consentAt: new Date(),
    });
    await db.insert(leadsTable).values({
      id: "lead_t1",
      businessId: "business_a",
      contactId: "contact_t1",
      project: "Alpha",
      propertyType: "Condo",
      budgetLabel: "$800k",
      location: "NYC",
      timeline: "0-3m",
    });
    await db.insert(callsTable).values({
      id: "call_t1",
      businessId: "business_a",
      contactId: "contact_t1",
      leadId: "lead_t1",
      provider: "Retell",
      providerCallId: "retell_tenant_call_1",
      idempotencyKey: "k_t1",
      status: "in_progress",
    });

    const app = buildApp();
    const body = {
      event: "call_ended",
      call: {
        call_id: "retell_tenant_call_1",
        call_status: "ended",
        duration_ms: 42_000,
        metadata: { business_id: "business_a" },
      },
    };

    const forged = await request(app)
      .post("/api/webhooks/retell")
      .set("x-retell-signature", signRetell(body, "wrong_key"))
      .send(body);
    expect(forged.status).toBe(401);

    const validTenant = await request(app)
      .post("/api/webhooks/retell")
      .set("x-retell-signature", signRetell(body, TENANT_RETELL_KEY))
      .send(body);
    expect(validTenant.status).toBe(202);
    expect(validTenant.body.accepted).toBe(true);
  });

  it("handles inbound Twilio SMS STOP opt-outs and logs normal replies", async () => {
    await db.insert(contactsTable).values({
      id: "contact_sms",
      businessId: "business_a",
      name: "SMS Lead",
      phone: "+19175550166",
      timezone: "America/New_York",
      consentStatus: "valid",
      consentSource: "web_form:sms",
      consentAt: new Date(),
    });
    await db.insert(leadsTable).values({
      id: "lead_sms",
      businessId: "business_a",
      contactId: "contact_sms",
      project: "Alpha",
      propertyType: "Condo",
      budgetLabel: "$750k",
      location: "NYC",
      timeline: "0-3m",
    });

    const app = buildApp();
    const unsigned = await request(app)
      .post("/api/webhooks/twilio/sms?businessId=business_a")
      .send({ From: "+19175550166", Body: "STOP", MessageSid: "SM_1" });
    expect(unsigned.status).toBe(401);

    const replyBody = { From: "+19175550166", Body: "Call me tomorrow morning", MessageSid: "SM_reply_1" };
    const replyRes = await request(app)
      .post("/api/webhooks/twilio/sms?businessId=business_a")
      .set("x-leadsprint-signature", signHmac(replyBody, TWILIO_WEBHOOK_SECRET))
      .send(replyBody);
    expect(replyRes.status).toBe(200);
    expect(replyRes.headers["content-type"]).toContain("xml");
    const acts = await db
      .select()
      .from(activitiesTable)
      .where(and(eq(activitiesTable.businessId, "business_a"), eq(activitiesTable.type, "message")));
    expect(acts.some((a) => a.detail.includes("tomorrow morning"))).toBe(true);

    const stopBody = { From: "+19175550166", Body: "STOP", MessageSid: "SM_stop_1" };
    const stopRes = await request(app)
      .post("/api/webhooks/twilio/sms?businessId=business_a")
      .set("x-leadsprint-signature", signHmac(stopBody, TWILIO_WEBHOOK_SECRET))
      .send(stopBody);
    expect(stopRes.status).toBe(200);
    expect(stopRes.text).toContain("unsubscribed");

    const [suppressed] = await db
      .select()
      .from(suppressionsTable)
      .where(eq(suppressionsTable.businessId, "business_a"));
    expect(suppressed?.source).toBe("sms_stop");

    const [contact] = await db
      .select()
      .from(contactsTable)
      .where(eq(contactsTable.id, "contact_sms"));
    expect(contact?.consentStatus).toBe("revoked");
    expect(contact?.suppressedAt).not.toBeNull();
  });
});

describe("Missed-call SMS compliance & stale-claim safety", () => {
  it("includes STOP opt-out text and never retries stale dispatching SMS jobs", async () => {
    await db.insert(contactsTable).values({
      id: "contact_m1",
      businessId: "business_a",
      name: "Jordan Lee",
      phone: "+19175550155",
      timezone: "America/New_York",
      consentStatus: "valid",
      consentSource: "web_form:m1",
      consentAt: new Date(),
    });
    await db.insert(leadsTable).values({
      id: "lead_m1",
      businessId: "business_a",
      contactId: "contact_m1",
      project: "Alpha",
      propertyType: "Condo",
      budgetLabel: "$700k",
      location: "NYC",
      timeline: "0-3m",
    });
    await db.insert(callsTable).values({
      id: "call_m1",
      businessId: "business_a",
      contactId: "contact_m1",
      leadId: "lead_m1",
      provider: "Retell",
      idempotencyKey: "k_m1",
      status: "completed",
    });

    // 1. Stale dispatching SMS job must become "failed", never "queued"
    await db.insert(workflowJobsTable).values({
      id: "job_stale_sms",
      businessId: "business_a",
      type: MISSED_CALL_SMS_JOB,
      idempotencyKey: "missed_call_sms_stale",
      status: "dispatching",
      lockedAt: new Date(Date.now() - 10 * 60 * 1000),
      availableAt: new Date(Date.now() - 10 * 60 * 1000),
    });
    await processQueuedJobs(db as never);
    const [staleJob] = await db
      .select()
      .from(workflowJobsTable)
      .where(eq(workflowJobsTable.id, "job_stale_sms"));
    expect(staleJob?.status).toBe("failed");

    // 2. Outgoing SMS body includes STOP opt-out disclosure
    await db.insert(workflowJobsTable).values({
      id: "job_due_sms",
      businessId: "business_a",
      type: MISSED_CALL_SMS_JOB,
      idempotencyKey: "missed_call_sms_call_m1",
      status: "queued",
      availableAt: new Date("2030-01-15T14:59:00Z"),
    });
    let sentBody = "";
    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      sentBody = String(init?.body ?? "");
      return new Response(JSON.stringify({ sid: "SM_ok" }), { status: 201 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const summary = await processMissedCallSmsJobs(db as never, new Date("2030-01-15T15:00:00Z"));
    expect(summary).toEqual({ sent: 1, skipped: 0, failed: 0 });
    expect(decodeURIComponent(sentBody.replace(/\+/g, " "))).toContain("Reply STOP to opt out");
  });
});
