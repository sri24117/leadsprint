import crypto from "node:crypto";
import express, { type Express } from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { businessesTable } from "@workspace/db/schema";
import { createTestDb, pilotBusiness, type TestDb } from "../test/testDb";
import webhooksRouter, { __resetWebhooksDb, __setWebhooksDb } from "./webhooks";
import { __resetCallQueueDb, __setCallQueueDb } from "../lib/callQueue";

const SECRET = "shared_global_intake_secret_for_tests";
let db: TestDb;
const saved = { NODE_ENV: process.env["NODE_ENV"] };

function buildApp(): Express {
  const app = express();
  app.use(express.json({ verify: (req, _res, buf) => { (req as typeof req & { rawBody?: Buffer }).rawBody = Buffer.from(buf); } }));
  app.use("/api", webhooksRouter);
  return app;
}
const sign = (body: object) =>
  `sha256=${crypto.createHmac("sha256", SECRET).update(Buffer.from(JSON.stringify(body))).digest("hex")}`;
const payload = () => ({
  business_id: "business_pilot",
  name: "Global Secret Lead",
  phone: "+19175550301",
  consent_status: "valid",
  consent_source: "web_form",
  timestamp: new Date().toISOString(),
});

describe("shared intake secret in production", () => {
  beforeEach(async () => {
    db = await createTestDb();
    __setWebhooksDb(db as never);
    __setCallQueueDb(db as never);
    process.env["LEAD_INTAKE_WEBHOOK_SECRET"] = SECRET;
    await db.insert(businessesTable).values(pilotBusiness() as never);
  });
  afterEach(() => {
    __resetWebhooksDb();
    __resetCallQueueDb();
    delete process.env["LEAD_INTAKE_WEBHOOK_SECRET"];
    delete process.env["INTAKE_ALLOW_GLOBAL_SECRET"];
    process.env["NODE_ENV"] = saved.NODE_ENV;
  });

  it("refuses a correctly signed lead for a workspace without its own secret", async () => {
    process.env["NODE_ENV"] = "production";
    const body = payload();
    const res = await request(buildApp()).post("/api/webhooks/intake").set("x-leadsprint-signature", sign(body)).send(body);
    expect(res.status).toBe(401);
    expect(res.body.error).toMatch(/no intake secret yet/);
  });

  it("accepts it when the operator explicitly opts in", async () => {
    process.env["NODE_ENV"] = "production";
    process.env["INTAKE_ALLOW_GLOBAL_SECRET"] = "true";
    const body = payload();
    const res = await request(buildApp()).post("/api/webhooks/intake").set("x-leadsprint-signature", sign(body)).send(body);
    expect(res.status).toBeLessThan(300);
  });

  it("still accepts it outside production (local and staging)", async () => {
    const body = payload();
    const res = await request(buildApp()).post("/api/webhooks/intake").set("x-leadsprint-signature", sign(body)).send(body);
    expect(res.status).toBeLessThan(300);
  });
});
