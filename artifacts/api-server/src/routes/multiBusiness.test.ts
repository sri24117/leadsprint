import express, { type Express } from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import {
  businessAgentsTable,
  businessesTable,
  businessIntegrationsTable,
  businessMembershipsTable,
  usersTable,
} from "@workspace/db/schema";
import { createTestDb, pilotBusiness, type TestDb } from "../test/testDb";
import leadsprintRouter, {
  __resetLeadsprintDb,
  __setLeadsprintDb,
} from "./leadsprint";
import { validateSafeWebhookUrl } from "./multiBusiness";

let db: TestDb;

function buildApp(ctx: {
  businessId: string;
  userId: string;
  role: "owner" | "admin" | "operator" | "viewer";
}): Express {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.leadSprintBusinessId = ctx.businessId;
    req.leadSprintUserId = ctx.userId;
    req.leadSprintUserRole = ctx.role;
    next();
  });
  app.use("/api", leadsprintRouter);
  return app;
}

beforeEach(async () => {
  process.env.CREDENTIALS_ENCRYPTION_KEY = "test-multibiz-encryption-key-32bytes";
  db = await createTestDb();
  __setLeadsprintDb(db as never);
  await db.insert(businessesTable).values(pilotBusiness({ id: "biz_primary" }) as never);
  await db.insert(usersTable).values({
    id: "user_owner",
    businessId: "biz_primary",
    name: "Owner",
    email: "owner@example.com",
    role: "owner",
  });
});

afterEach(() => {
  __resetLeadsprintDb();
  delete process.env.CREDENTIALS_ENCRYPTION_KEY;
});

describe("Multi-business workspaces, AI Agents Studio & Integrations Hub", () => {
  it("creates an isolated business from a blueprint with starter agents and recommended integrations", async () => {
    const app = buildApp({ businessId: "biz_primary", userId: "user_owner", role: "owner" });

    const created = await request(app).post("/api/businesses").send({
      name: "Apex Comfort HVAC",
      blueprint_key: "hvac_plumbing",
      timezone: "America/Chicago",
      phone_number: "+15125550191",
    });
    expect(created.status).toBe(201);
    expect(created.body.name).toBe("Apex Comfort HVAC");
    expect(created.body.vertical).toBe("home_services");

    const newBizId: string = created.body.id;
    const list = await request(app).get("/api/businesses");
    expect(list.status).toBe(200);
    expect(list.body.businesses.map((b: { id: string }) => b.id)).toContain(newBizId);

    const memberships = await db
      .select()
      .from(businessMembershipsTable)
      .where(eq(businessMembershipsTable.businessId, newBizId));
    expect(memberships).toHaveLength(1);
    expect(memberships[0].role).toBe("owner");

    const agents = await db
      .select()
      .from(businessAgentsTable)
      .where(eq(businessAgentsTable.businessId, newBizId));
    expect(agents.length).toBeGreaterThanOrEqual(2);
  });

  it("supports per-business AI agent CRUD and blocks viewers from mutating", async () => {
    const ownerApp = buildApp({ businessId: "biz_primary", userId: "user_owner", role: "owner" });
    const viewerApp = buildApp({ businessId: "biz_primary", userId: "user_viewer", role: "viewer" });

    const created = await request(ownerApp).post("/api/agents").send({
      name: "VIP Seller Concierge",
      role_type: "speed_to_lead",
      provider: "retell",
      external_agent_id: "agent_vip_001",
      outbound_from_number: "+12125550188",
      is_default: true,
      routing_sources: ["zillow", "follow_up_boss"],
    });
    expect(created.status).toBe(201);
    expect(created.body.external_agent_id).toBe("agent_vip_001");

    const [biz] = await db
      .select()
      .from(businessesTable)
      .where(eq(businessesTable.id, "biz_primary"));
    expect(biz.retellAgentId).toBe("agent_vip_001");
    expect(biz.outboundFromNumber).toBe("+12125550188");

    const viewerBlocked = await request(viewerApp).post("/api/agents").send({
      name: "Unauthorized Agent",
    });
    expect(viewerBlocked.status).toBe(403);

    const patched = await request(ownerApp)
      .patch(`/api/agents/${created.body.id}`)
      .send({ status: "paused" });
    expect(patched.status).toBe(200);
    expect(patched.body.status).toBe("paused");

    const del = await request(ownerApp).delete(`/api/agents/${created.body.id}`);
    expect(del.status).toBe(204);
  });

  it("encrypts integration secrets at rest, mirrors Retell/Cal.com, and blocks unsafe webhook URLs", async () => {
    const app = buildApp({ businessId: "biz_primary", userId: "user_owner", role: "owner" });

    // SSRF guard rejects localhost, private IPs, metadata endpoint, and plain http
    expect(() => validateSafeWebhookUrl("http://hooks.example.com/test")).toThrow();
    expect(() => validateSafeWebhookUrl("https://127.0.0.1/hook")).toThrow();
    expect(() => validateSafeWebhookUrl("https://169.254.169.254/latest/meta-data")).toThrow();
    expect(() => validateSafeWebhookUrl("https://10.0.0.5/internal")).toThrow();
    expect(validateSafeWebhookUrl("https://hooks.zapier.com/hooks/catch/123/abc")).toBe(
      "https://hooks.zapier.com/hooks/catch/123/abc",
    );

    const badUrl = await request(app).put("/api/integrations/hubspot").send({
      webhook_url: "https://127.0.0.1/evil",
    });
    expect(badUrl.status).toBe(400);

    const saved = await request(app).put("/api/integrations/retell").send({
      external_account_id: "agent_retell_tenant_99",
      api_secret: "retell_secret_key_abcdef1234",
    });
    expect(saved.status).toBe(200);
    expect(saved.body.status).toBe("connected");
    expect(saved.body.has_secret).toBe(true);
    expect(JSON.stringify(saved.body)).not.toContain("retell_secret_key_abcdef1234");

    const [row] = await db
      .select()
      .from(businessIntegrationsTable)
      .where(eq(businessIntegrationsTable.businessId, "biz_primary"));
    expect(row.secretEncrypted).toMatch(/^enc:v1:/);

    const [biz] = await db
      .select()
      .from(businessesTable)
      .where(eq(businessesTable.id, "biz_primary"));
    expect(biz.retellAgentId).toBe("agent_retell_tenant_99");
    expect(biz.retellApiKeyEncrypted).toMatch(/^enc:v1:/);
  });

  it("signs outbound webhooks, records delivery status, and simulates live intake safely", async () => {
    const { dispatchBusinessWebhooks, signOutboundWebhookPayload } = await import(
      "../lib/outboundWebhooks"
    );
    const ownerApp = buildApp({ businessId: "biz_primary", userId: "user_owner", role: "owner" });
    const viewerApp = buildApp({ businessId: "biz_primary", userId: "user_viewer", role: "viewer" });

    // Connect Slack webhook with encrypted signing secret
    const saveSlack = await request(ownerApp).put("/api/integrations/slack_alerts").send({
      webhook_url: "https://hooks.slack.com/services/T000/B000/XXXX",
      api_secret: "slack_signing_secret_xyz",
    });
    expect(saveSlack.status).toBe(200);

    let capturedBody = "";
    let capturedHeaders: Record<string, string> = {};
    const dispatchRes = await dispatchBusinessWebhooks({
      db: db as never,
      businessId: "biz_primary",
      eventType: "appointment.booked",
      payload: { appointment_id: "apt_123", contact_name: "Maya Lin" },
      fetchFn: async (_url, init) => {
        capturedBody = String(init.body ?? "");
        capturedHeaders = (init.headers as Record<string, string>) ?? {};
        return { ok: true, status: 200 };
      },
    });
    expect(dispatchRes.delivered).toBe(1);
    expect(dispatchRes.failed).toBe(0);
    expect(capturedHeaders["X-LeadSprint-Event"]).toBe("appointment.booked");
    expect(capturedHeaders["X-LeadSprint-Signature"]).toBe(
      signOutboundWebhookPayload(capturedBody, "slack_signing_secret_xyz"),
    );

    // Embedded credentials in URL are rejected
    expect(() =>
      validateSafeWebhookUrl("https://user:pass@hooks.example.com/webhook"),
    ).toThrow();

    // Test Retell credentials check endpoint
    const testRetell = await request(ownerApp).post("/api/integrations/retell/test");
    expect(testRetell.status).toBe(200);
    expect(testRetell.body.mode).toBe("credentials");

    // Viewer cannot simulate intake
    const viewerSim = await request(viewerApp)
      .post("/api/integrations/test-intake")
      .send({ template_id: "meta_lead_ads" });
    expect(viewerSim.status).toBe(403);

    // Owner/operator simulates a Meta Lead Ads payload through the real adapter
    const sim = await request(ownerApp)
      .post("/api/integrations/test-intake")
      .send({
        template_id: "meta_lead_ads",
        payload: {
          source: "meta_lead_ads",
          form_id: "form_live_test",
          consent_given: true,
          consent_text: "I agree to receive automated follow-up calls.",
          field_data: [
            { name: "full_name", values: ["Jordan Alvarez"] },
            { name: "phone_number", values: ["+15125550199"] },
            { name: "email", values: ["jordan@example.com"] },
          ],
        },
      });
    expect(sim.status).toBe(201);
    expect(sim.body.ok).toBe(true);
    expect(sim.body.normalized_name).toContain("Jordan Alvarez");
    expect(sim.body.normalized_phone).toBe("+15125550199");
    expect(sim.body.source).toBe("meta_lead_ads");
    expect(sim.body.consent_status).toBe("valid");
  });
});
