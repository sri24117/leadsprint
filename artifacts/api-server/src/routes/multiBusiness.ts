import crypto from "node:crypto";
import { Router, type IRouter, type Request, type Response } from "express";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import {
  activitiesTable,
  businessAgentsTable,
  businessesTable,
  businessIntegrationsTable,
  businessMembershipsTable,
  contactsTable,
  db as defaultDb,
  leadsTable,
  usageTable,
  usersTable,
} from "@workspace/db";
import {
  AGENT_TEMPLATES,
  BUSINESS_BLUEPRINTS,
  INTEGRATION_CATALOG,
  getBlueprintByKey,
  getCatalogItem,
} from "../lib/businessBlueprints";
import { decryptCredential, encryptCredential, maskSecretValue } from "../lib/secrets";
import { classifyUrgency, getProfile, isOutOfArea, validateDetails } from "../lib/verticals";
import { hasRetellConfigForMarket } from "../lib/providers";
import { hasCalConfig } from "../lib/appointments";
import { normalizeIntakePayload } from "../lib/intakeAdapters";
import { normalizePhone, samePhone } from "../lib/suppression";
import { timezoneForUSPhoneNumber } from "../lib/areaCodeTimezones";
import {
  deliverSingleWebhook,
  dispatchBusinessWebhooks,
  validateSafeWebhookUrl,
} from "../lib/outboundWebhooks";
import { normalizeRole, type WorkspaceRole } from "../middlewares/auth";
import { PLAN_LIMITS, normalizePlanTier, planLimitsEnforced } from "../lib/stripe";

export { validateSafeWebhookUrl };

let db: typeof defaultDb = defaultDb;

export function __setMultiBusinessDb(next: typeof defaultDb): void {
  db = next;
}

export function __resetMultiBusinessDb(): void {
  db = defaultDb;
}

function id(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().slice(0, 10)}`;
}

function iso(value: Date | null | undefined): string | null {
  return value ? value.toISOString() : null;
}

const VALID_VERTICALS = new Set(["real_estate", "home_services"] as const);
const VALID_MARKETS = new Set(["US", "IN"] as const);
const VALID_ROLE_TYPES = new Set([
  "speed_to_lead",
  "after_hours_dispatch",
  "reactivation",
  "appointment_reminder",
  "inbound_receptionist",
] as const);
const VALID_PROVIDERS = new Set(["retell", "vapi", "elevenlabs", "bland", "twilio"] as const);
const VALID_AGENT_STATUSES = new Set(["active", "paused", "draft"] as const);
const VALID_INT_STATUSES = new Set(["connected", "paused", "disconnected"] as const);

function optString(v: unknown, max: number): string | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== "string") throw new Error("Expected a text value.");
  const trimmed = v.trim();
  if (trimmed.length > max) throw new Error(`Value exceeds ${max} characters.`);
  return trimmed;
}

function optNullableString(v: unknown, max: number): string | null | undefined {
  if (v === undefined) return undefined;
  if (v === null) return null;
  if (typeof v !== "string") throw new Error("Expected a text value.");
  const trimmed = v.trim();
  if (trimmed.length > max) throw new Error(`Value exceeds ${max} characters.`);
  return trimmed || null;
}

function optStringArray(v: unknown, maxItems: number, maxLen: number): string[] | undefined {
  if (v === undefined) return undefined;
  if (!Array.isArray(v)) throw new Error("Expected an array of text values.");
  if (v.length > maxItems) throw new Error(`At most ${maxItems} items allowed.`);
  return v
    .map((item) => {
      if (typeof item !== "string") throw new Error("Expected text items in array.");
      const t = item.trim();
      if (t.length > maxLen) throw new Error(`Item exceeds ${maxLen} characters.`);
      return t;
    })
    .filter(Boolean);
}

interface ParsedCreateBusiness {
  name: string;
  blueprint_key?: string;
  vertical?: "real_estate" | "home_services";
  market?: "US" | "IN";
  timezone?: string;
  phone_number?: string;
  transfer_number?: string;
  project_name?: string;
  notify_email?: string;
}

function parseCreateBusiness(raw: unknown): ParsedCreateBusiness {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Request body must be an object.");
  }
  const obj = raw as Record<string, unknown>;
  const name = optString(obj.name, 120);
  if (!name || name.length < 2) throw new Error("Business name must be at least 2 characters.");
  const vertical = optString(obj.vertical, 40);
  if (vertical && !VALID_VERTICALS.has(vertical as "real_estate" | "home_services")) {
    throw new Error("Invalid business vertical.");
  }
  const market = optString(obj.market, 10);
  if (market && !VALID_MARKETS.has(market as "US" | "IN")) {
    throw new Error("Market must be US or IN.");
  }
  const notifyEmail = optString(obj.notify_email, 160);
  if (notifyEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(notifyEmail)) {
    throw new Error("Notify email must be a valid email address.");
  }
  return {
    name,
    blueprint_key: optString(obj.blueprint_key, 60) || undefined,
    vertical: vertical as "real_estate" | "home_services" | undefined,
    market: market as "US" | "IN" | undefined,
    timezone: optString(obj.timezone, 80) || undefined,
    phone_number: optString(obj.phone_number, 40),
    transfer_number: optString(obj.transfer_number, 40),
    project_name: optString(obj.project_name, 140),
    notify_email: notifyEmail,
  };
}

interface ParsedAgentBody {
  template_key?: string;
  name?: string;
  role_type?: "speed_to_lead" | "after_hours_dispatch" | "reactivation" | "appointment_reminder" | "inbound_receptionist";
  provider?: "retell" | "vapi" | "elevenlabs" | "bland" | "twilio";
  external_agent_id?: string | null;
  voice_id?: string | null;
  outbound_from_number?: string | null;
  language?: string;
  status?: "active" | "paused" | "draft";
  is_default?: boolean;
  routing_sources?: string[];
  greeting_script?: string;
  system_prompt?: string;
  qualification_questions?: string[];
  escalation_trigger?: string;
  cal_event_type_id?: string | null;
  max_attempts?: number;
}

function parseAgentBody(raw: unknown, requireName: boolean): ParsedAgentBody {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Request body must be an object.");
  }
  const obj = raw as Record<string, unknown>;
  const name = optString(obj.name, 120);
  if (requireName && (!name || name.length < 2)) {
    throw new Error("Agent name must be at least 2 characters.");
  }
  if (name !== undefined && name.length < 2) {
    throw new Error("Agent name must be at least 2 characters.");
  }
  const roleType = optString(obj.role_type, 40);
  if (roleType && !VALID_ROLE_TYPES.has(roleType as never)) {
    throw new Error("Invalid agent role type.");
  }
  const provider = optString(obj.provider, 40);
  if (provider && !VALID_PROVIDERS.has(provider as never)) {
    throw new Error("Invalid voice AI provider.");
  }
  const status = optString(obj.status, 20);
  if (status && !VALID_AGENT_STATUSES.has(status as never)) {
    throw new Error("Invalid agent status.");
  }
  let maxAttempts: number | undefined;
  if (obj.max_attempts !== undefined) {
    const n = Number(obj.max_attempts);
    if (!Number.isInteger(n) || n < 1 || n > 5) {
      throw new Error("max_attempts must be an integer between 1 and 5.");
    }
    maxAttempts = n;
  }
  if (obj.is_default !== undefined && typeof obj.is_default !== "boolean") {
    throw new Error("is_default must be a boolean.");
  }
  return {
    template_key: optString(obj.template_key, 60) || undefined,
    name,
    role_type: roleType as ParsedAgentBody["role_type"],
    provider: provider as ParsedAgentBody["provider"],
    external_agent_id: optNullableString(obj.external_agent_id, 120),
    voice_id: optNullableString(obj.voice_id, 100),
    outbound_from_number: optNullableString(obj.outbound_from_number, 40),
    language: optString(obj.language, 20) || undefined,
    status: status as ParsedAgentBody["status"],
    is_default: obj.is_default as boolean | undefined,
    routing_sources: optStringArray(obj.routing_sources, 20, 60),
    greeting_script: optString(obj.greeting_script, 2000),
    system_prompt: optString(obj.system_prompt, 6000),
    qualification_questions: optStringArray(obj.qualification_questions, 15, 300),
    escalation_trigger: optString(obj.escalation_trigger, 1000),
    cal_event_type_id: optNullableString(obj.cal_event_type_id, 120),
    max_attempts: maxAttempts,
  };
}

interface ParsedIntegrationBody {
  status?: "connected" | "paused" | "disconnected";
  webhook_url?: string | null;
  external_account_id?: string | null;
  api_secret?: string;
  clear_secret?: boolean;
  config?: Record<string, string | number | boolean>;
}

function parseUpsertIntegration(raw: unknown): ParsedIntegrationBody {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Request body must be an object.");
  }
  const obj = raw as Record<string, unknown>;
  const status = optString(obj.status, 20);
  if (status && !VALID_INT_STATUSES.has(status as never)) {
    throw new Error("Invalid integration status.");
  }
  if (obj.clear_secret !== undefined && typeof obj.clear_secret !== "boolean") {
    throw new Error("clear_secret must be a boolean.");
  }
  let config: Record<string, string | number | boolean> | undefined;
  if (obj.config !== undefined) {
    if (!obj.config || typeof obj.config !== "object" || Array.isArray(obj.config)) {
      throw new Error("config must be an object.");
    }
    config = {};
    for (const [k, v] of Object.entries(obj.config as Record<string, unknown>)) {
      if (typeof v === "string") config[k] = v.slice(0, 400);
      else if (typeof v === "number" && Number.isFinite(v)) config[k] = v;
      else if (typeof v === "boolean") config[k] = v;
      else throw new Error(`Invalid config value for "${k}".`);
    }
  }
  return {
    status: status as ParsedIntegrationBody["status"],
    webhook_url: optNullableString(obj.webhook_url, 500),
    external_account_id: optNullableString(obj.external_account_id, 200),
    api_secret: optString(obj.api_secret, 500),
    clear_secret: obj.clear_secret as boolean | undefined,
    config,
  };
}

async function resolveRoleForBusiness(req: Request, businessId: string): Promise<WorkspaceRole> {
  if (req.leadSprintUserRole) return req.leadSprintUserRole;
  const userId = req.leadSprintUserId;
  if (userId) {
    const [membership] = await db
      .select({ role: businessMembershipsTable.role })
      .from(businessMembershipsTable)
      .where(
        and(
          eq(businessMembershipsTable.userId, userId),
          eq(businessMembershipsTable.businessId, businessId),
        ),
      )
      .limit(1);
    if (membership) return normalizeRole(membership.role);
    const [user] = await db
      .select({ role: usersTable.role })
      .from(usersTable)
      .where(eq(usersTable.id, userId))
      .limit(1);
    if (user) return normalizeRole(user.role);
  }
  return "owner";
}

async function requireAdmin(
  req: Request,
  res: Response,
  businessId: string,
): Promise<WorkspaceRole | null> {
  const role = await resolveRoleForBusiness(req, businessId);
  if (role !== "owner" && role !== "admin") {
    res.status(403).json({
      error: "Only workspace owners and admins can manage businesses, agents, or integrations.",
    });
    return null;
  }
  return role;
}

function agentDto(row: typeof businessAgentsTable.$inferSelect) {
  return {
    id: row.id,
    business_id: row.businessId,
    name: row.name,
    role_type: row.roleType,
    provider: row.provider,
    external_agent_id: row.externalAgentId ?? null,
    voice_id: row.voiceId ?? null,
    outbound_from_number: row.outboundFromNumber ?? null,
    language: row.language,
    status: row.status,
    is_default: row.isDefault,
    routing_sources: row.routingSources ?? [],
    greeting_script: row.greetingScript,
    system_prompt: row.systemPrompt,
    qualification_questions: row.qualificationQuestions ?? [],
    escalation_trigger: row.escalationTrigger,
    cal_event_type_id: row.calEventTypeId ?? null,
    max_attempts: row.maxAttempts,
    created_at: iso(row.createdAt),
    updated_at: iso(row.updatedAt),
  };
}

/**
 * Ensures the given business has at least one starter AI agent if none exist yet.
 */
export async function ensureStarterAgentsForBusiness(
  targetDb: typeof defaultDb,
  business: typeof businessesTable.$inferSelect,
  templateKeys?: string[],
): Promise<void> {
  const existing = await targetDb
    .select({ id: businessAgentsTable.id })
    .from(businessAgentsTable)
    .where(eq(businessAgentsTable.businessId, business.id))
    .limit(1);
  if (existing.length > 0) return;

  const keys =
    templateKeys && templateKeys.length > 0
      ? templateKeys
      : business.vertical === "home_services"
        ? ["hs_speed_to_lead", "hs_after_hours_emergency"]
        : ["re_speed_to_lead", "missed_lead_reactivator"];

  let first = true;
  for (const key of keys) {
    const tpl = AGENT_TEMPLATES.find((t) => t.template_key === key);
    if (!tpl) continue;
    await targetDb
      .insert(businessAgentsTable)
      .values({
        id: id("agent"),
        businessId: business.id,
        name: tpl.name,
        roleType: tpl.role_type,
        provider: tpl.provider,
        externalAgentId: first ? business.retellAgentId ?? null : null,
        voiceId: tpl.voice_id,
        outboundFromNumber: first ? business.outboundFromNumber ?? business.phoneNumber ?? null : null,
        language: tpl.language,
        status: "active",
        isDefault: first,
        routingSources: tpl.routing_sources,
        greetingScript: tpl.greeting_script,
        systemPrompt: tpl.system_prompt,
        qualificationQuestions:
          first && business.qualificationQuestions.length > 0
            ? business.qualificationQuestions
            : tpl.qualification_questions,
        escalationTrigger: business.escalationRules || tpl.escalation_trigger,
        calEventTypeId: business.calEventTypeId ?? null,
        maxAttempts: business.maxCallAttempts ?? tpl.max_attempts,
      })
      .onConflictDoNothing();
    first = false;
  }
}

export function createMultiBusinessRouter(deps: {
  scopedBusinessId: (req: { leadSprintBusinessId?: string }) => string;
  ensureDemoSeedIfEnabled: () => Promise<void>;
}): IRouter {
  const router: IRouter = Router();

  // -------------------------------------------------------------------------
  // Multi-Business Portfolio & Creation
  // -------------------------------------------------------------------------
  router.get("/businesses", async (req, res): Promise<void> => {
    await deps.ensureDemoSeedIfEnabled();
    const activeBusinessId = deps.scopedBusinessId(req);
    const userId = req.leadSprintUserId;

    // Ensure the active user's primary business is represented in business_memberships
    if (userId) {
      await db
        .insert(businessMembershipsTable)
        .values({
          id: `mem_${userId}_${activeBusinessId}`,
          userId,
          businessId: activeBusinessId,
          role: req.leadSprintUserRole ?? "owner",
        })
        .onConflictDoNothing();
    }

    const memberships = userId
      ? await db
          .select()
          .from(businessMembershipsTable)
          .where(eq(businessMembershipsTable.userId, userId))
      : [];

    const businessIds = Array.from(
      new Set([activeBusinessId, ...memberships.map((m) => m.businessId)]),
    );

    const businesses =
      businessIds.length > 0
        ? await db
            .select()
            .from(businessesTable)
            .where(inArray(businessesTable.id, businessIds))
            .orderBy(businessesTable.createdAt)
        : [];

    const roleByBusiness = new Map<string, WorkspaceRole>();
    for (const m of memberships) {
      roleByBusiness.set(m.businessId, normalizeRole(m.role));
    }

    const [agentCounts, integrationCounts, leadCounts] =
      businessIds.length > 0
        ? await Promise.all([
            db
              .select({
                businessId: businessAgentsTable.businessId,
                total: sql<number>`count(*)::int`,
                active: sql<number>`count(*) filter (where ${businessAgentsTable.status} = 'active')::int`,
              })
              .from(businessAgentsTable)
              .where(inArray(businessAgentsTable.businessId, businessIds))
              .groupBy(businessAgentsTable.businessId),
            db
              .select({
                businessId: businessIntegrationsTable.businessId,
                connected: sql<number>`count(*) filter (where ${businessIntegrationsTable.status} = 'connected')::int`,
              })
              .from(businessIntegrationsTable)
              .where(inArray(businessIntegrationsTable.businessId, businessIds))
              .groupBy(businessIntegrationsTable.businessId),
            db
              .select({
                businessId: leadsTable.businessId,
                total: sql<number>`count(*)::int`,
              })
              .from(leadsTable)
              .where(inArray(leadsTable.businessId, businessIds))
              .groupBy(leadsTable.businessId),
          ])
        : [[], [], []];

    const agentMap = new Map(agentCounts.map((r) => [r.businessId, r]));
    const intMap = new Map(integrationCounts.map((r) => [r.businessId, r.connected]));
    const leadMap = new Map(leadCounts.map((r) => [r.businessId, r.total]));

    res.json({
      active_business_id: activeBusinessId,
      businesses: businesses.map((b) => {
        const agents = agentMap.get(b.id);
        const profile = getProfile(b.vertical);
        return {
          id: b.id,
          name: b.name,
          vertical: profile.id,
          vertical_label: profile.label,
          market: b.market,
          timezone: b.timezone,
          phone_number: b.phoneNumber,
          outbound_from_number: b.outboundFromNumber ?? null,
          project_name: b.projectName,
          plan_tier: b.planTier,
          billing_status: b.billingStatus,
          monthly_minute_cap: b.monthlyMinuteCap,
          role: roleByBusiness.get(b.id) ?? "owner",
          is_active: b.id === activeBusinessId,
          agent_count: agents?.total ?? 0,
          active_agent_count: agents?.active ?? 0,
          connected_integrations: intMap.get(b.id) ?? 0,
          lead_count: leadMap.get(b.id) ?? 0,
          created_at: iso(b.createdAt),
        };
      }),
      blueprints: BUSINESS_BLUEPRINTS,
    });
  });

  router.post("/businesses", async (req, res): Promise<void> => {
    await deps.ensureDemoSeedIfEnabled();
    const userId = req.leadSprintUserId;
    if (!userId) {
      res.status(401).json({ error: "Authentication required" });
      return;
    }

    let data: ParsedCreateBusiness;
    try {
      data = parseCreateBusiness(req.body);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Invalid business payload" });
      return;
    }
    const activeBizId = deps.scopedBusinessId(req);
    if (planLimitsEnforced()) {
      const [activeBiz] = await db
        .select({ planTier: businessesTable.planTier })
        .from(businessesTable)
        .where(eq(businessesTable.id, activeBizId))
        .limit(1);
      const tier = normalizePlanTier(activeBiz?.planTier);
      const maxBusinesses = PLAN_LIMITS[tier].maxBusinesses;
      if (maxBusinesses !== null) {
        const ownedMemberships = await db
          .select({ businessId: businessMembershipsTable.businessId })
          .from(businessMembershipsTable)
          .where(eq(businessMembershipsTable.userId, userId));
        const [userRow] = await db
          .select({ businessId: usersTable.businessId })
          .from(usersTable)
          .where(eq(usersTable.id, userId))
          .limit(1);
        const accessibleIds = new Set(ownedMemberships.map((m) => m.businessId));
        if (userRow?.businessId) accessibleIds.add(userRow.businessId);
        if (accessibleIds.size >= maxBusinesses) {
          res.status(402).json({
            error: `Your ${tier} plan allows up to ${maxBusinesses} business workspace${maxBusinesses === 1 ? "" : "s"}. Upgrade in Billing to add more.`,
          });
          return;
        }
      }
    }

    const blueprint = getBlueprintByKey(data.blueprint_key);
    const vertical = data.vertical ?? blueprint?.vertical ?? "real_estate";
    const profile = getProfile(vertical);
    const businessId = id("biz");

    const [created] = await db
      .insert(businessesTable)
      .values({
        id: businessId,
        name: data.name,
        market: data.market ?? "US",
        timezone: data.timezone ?? "America/New_York",
        phoneNumber: data.phone_number ?? "",
        transferNumber: data.transfer_number ?? "",
        projectName: data.project_name || blueprint?.default_project_name || `${data.name} — Lead Desk`,
        servicesOrPropertyTypes: blueprint?.default_services ?? [],
        approvedFaq: blueprint?.default_faq ?? "",
        qualificationQuestions:
          blueprint?.default_qualification_questions ?? profile.defaultQualificationQuestions,
        escalationRules:
          blueprint?.default_escalation_rules ??
          "Transfer questions outside approved business information to a human.",
        vertical,
        notifyEmail: data.notify_email?.trim() || null,
        pricingPolicy: blueprint?.default_pricing_policy ?? null,
        quietHours: blueprint?.default_quiet_hours ?? "21:00–08:00",
      })
      .returning();

    await db
      .insert(businessMembershipsTable)
      .values({
        id: id("mem"),
        userId,
        businessId,
        role: "owner",
      })
      .onConflictDoNothing();

    const now = new Date();
    await db
      .insert(usageTable)
      .values({
        id: `usage_${businessId}_${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`,
        businessId,
        periodStart: new Date(now.getFullYear(), now.getMonth(), 1),
        periodEnd: new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59),
      })
      .onConflictDoNothing();

    // Provision starter AI agents tailored to the selected business blueprint
    await ensureStarterAgentsForBusiness(db, created, blueprint?.starter_agents);

    // Pre-populate recommended integrations in ready-to-connect state
    for (const providerKey of blueprint?.recommended_integrations ?? ["retell", "calcom", "meta_lead_ads"]) {
      const item = getCatalogItem(providerKey);
      if (!item) continue;
      await db
        .insert(businessIntegrationsTable)
        .values({
          id: id("int"),
          businessId,
          providerKey: item.provider_key,
          category: item.category,
          displayName: item.display_name,
          direction: item.direction,
          status: "disconnected",
          configJson: { recommended: true, blueprint: blueprint?.key ?? vertical },
        })
        .onConflictDoNothing();
    }

    await db.insert(activitiesTable).values({
      id: id("activity"),
      businessId,
      type: "system",
      title: `Workspace created — ${created.name}`,
      detail: blueprint
        ? `Provisioned with the ${blueprint.label} blueprint, starter AI agents, and recommended integrations.`
        : `Provisioned a new isolated ${profile.label} workspace.`,
    });

    res.status(201).json({
      id: created.id,
      name: created.name,
      vertical: profile.id,
      vertical_label: profile.label,
      market: created.market,
      timezone: created.timezone,
      project_name: created.projectName,
      role: "owner",
    });
  });

  // -------------------------------------------------------------------------
  // AI Agents Studio (per active business)
  // -------------------------------------------------------------------------
  router.get("/agents", async (req, res): Promise<void> => {
    await deps.ensureDemoSeedIfEnabled();
    const businessId = deps.scopedBusinessId(req);
    const [business] = await db
      .select()
      .from(businessesTable)
      .where(eq(businessesTable.id, businessId))
      .limit(1);
    if (!business) {
      res.status(404).json({ error: "Business workspace not found" });
      return;
    }

    await ensureStarterAgentsForBusiness(db, business);
    const rows = await db
      .select()
      .from(businessAgentsTable)
      .where(eq(businessAgentsTable.businessId, businessId))
      .orderBy(desc(businessAgentsTable.isDefault), businessAgentsTable.createdAt);

    const role = await resolveRoleForBusiness(req, businessId);
    res.json({
      business_id: business.id,
      business_name: business.name,
      vertical: getProfile(business.vertical).id,
      can_manage: role === "owner" || role === "admin",
      agents: rows.map(agentDto),
      templates: AGENT_TEMPLATES,
    });
  });

  router.post("/agents", async (req, res): Promise<void> => {
    const businessId = deps.scopedBusinessId(req);
    if (!(await requireAdmin(req, res, businessId))) return;

    let body: ParsedAgentBody;
    try {
      body = parseAgentBody(req.body, true);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Invalid agent payload" });
      return;
    }
    const tpl = body.template_key
      ? AGENT_TEMPLATES.find((t) => t.template_key === body.template_key)
      : undefined;

    const existing = await db
      .select({ id: businessAgentsTable.id })
      .from(businessAgentsTable)
      .where(eq(businessAgentsTable.businessId, businessId));

    if (planLimitsEnforced()) {
      const [activeBiz] = await db
        .select({ planTier: businessesTable.planTier })
        .from(businessesTable)
        .where(eq(businessesTable.id, businessId))
        .limit(1);
      const tier = normalizePlanTier(activeBiz?.planTier);
      const maxAgents = PLAN_LIMITS[tier].maxAgents;
      if (maxAgents !== null && existing.length >= maxAgents) {
        res.status(402).json({
          error: `Your ${tier} plan allows up to ${maxAgents} AI agents per workspace. Upgrade in Billing for unlimited agents.`,
        });
        return;
      }
    }

    const makeDefault = body.is_default ?? existing.length === 0;
    if (makeDefault) {
      await db
        .update(businessAgentsTable)
        .set({ isDefault: false })
        .where(eq(businessAgentsTable.businessId, businessId));
    }

    const [created] = await db
      .insert(businessAgentsTable)
      .values({
        id: id("agent"),
        businessId,
        name: body.name!,
        roleType: body.role_type ?? tpl?.role_type ?? "speed_to_lead",
        provider: body.provider ?? tpl?.provider ?? "retell",
        externalAgentId: body.external_agent_id?.trim() || null,
        voiceId: body.voice_id?.trim() || tpl?.voice_id || null,
        outboundFromNumber: body.outbound_from_number?.trim() || null,
        language: body.language ?? tpl?.language ?? "en-US",
        status: body.status ?? "active",
        isDefault: makeDefault,
        routingSources: body.routing_sources ?? tpl?.routing_sources ?? [],
        greetingScript: body.greeting_script ?? tpl?.greeting_script ?? "",
        systemPrompt: body.system_prompt ?? tpl?.system_prompt ?? "",
        qualificationQuestions: body.qualification_questions ?? tpl?.qualification_questions ?? [],
        escalationTrigger:
          body.escalation_trigger ??
          tpl?.escalation_trigger ??
          "Transfer to a human specialist when pricing, legal, or urgent safety topics come up.",
        calEventTypeId: body.cal_event_type_id?.trim() || null,
        maxAttempts: body.max_attempts ?? tpl?.max_attempts ?? 2,
      })
      .returning();

    if (makeDefault && created.provider === "retell" && (created.externalAgentId || created.outboundFromNumber)) {
      await db
        .update(businessesTable)
        .set({
          ...(created.externalAgentId ? { retellAgentId: created.externalAgentId } : {}),
          ...(created.outboundFromNumber ? { outboundFromNumber: created.outboundFromNumber } : {}),
        })
        .where(eq(businessesTable.id, businessId));
    }

    await db.insert(activitiesTable).values({
      id: id("activity"),
      businessId,
      type: "system",
      title: `AI agent created — ${created.name}`,
      detail: `${created.provider.toUpperCase()} · ${created.roleType.replaceAll("_", " ")}`,
    });

    res.status(201).json(agentDto(created));
  });

  router.patch("/agents/:id", async (req, res): Promise<void> => {
    const businessId = deps.scopedBusinessId(req);
    if (!(await requireAdmin(req, res, businessId))) return;

    const agentId = req.params["id"];
    if (!agentId) {
      res.status(400).json({ error: "Missing agent ID" });
      return;
    }

    let body: ParsedAgentBody;
    try {
      body = parseAgentBody(req.body, false);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Invalid agent update" });
      return;
    }

    const [existing] = await db
      .select()
      .from(businessAgentsTable)
      .where(and(eq(businessAgentsTable.id, agentId), eq(businessAgentsTable.businessId, businessId)))
      .limit(1);
    if (!existing) {
      res.status(404).json({ error: "Agent not found in this business" });
      return;
    }

    if (body.is_default === true) {
      await db
        .update(businessAgentsTable)
        .set({ isDefault: false })
        .where(eq(businessAgentsTable.businessId, businessId));
    }

    const updates: Partial<typeof businessAgentsTable.$inferInsert> = {};
    if (body.name !== undefined) updates.name = body.name;
    if (body.role_type !== undefined) updates.roleType = body.role_type;
    if (body.provider !== undefined) updates.provider = body.provider;
    if (body.external_agent_id !== undefined) updates.externalAgentId = body.external_agent_id?.trim() || null;
    if (body.voice_id !== undefined) updates.voiceId = body.voice_id?.trim() || null;
    if (body.outbound_from_number !== undefined) updates.outboundFromNumber = body.outbound_from_number?.trim() || null;
    if (body.language !== undefined) updates.language = body.language;
    if (body.status !== undefined) updates.status = body.status;
    if (body.is_default !== undefined) updates.isDefault = body.is_default;
    if (body.routing_sources !== undefined) updates.routingSources = body.routing_sources;
    if (body.greeting_script !== undefined) updates.greetingScript = body.greeting_script;
    if (body.system_prompt !== undefined) updates.systemPrompt = body.system_prompt;
    if (body.qualification_questions !== undefined) updates.qualificationQuestions = body.qualification_questions;
    if (body.escalation_trigger !== undefined) updates.escalationTrigger = body.escalation_trigger;
    if (body.cal_event_type_id !== undefined) updates.calEventTypeId = body.cal_event_type_id?.trim() || null;
    if (body.max_attempts !== undefined) updates.maxAttempts = body.max_attempts;

    const [updated] = await db
      .update(businessAgentsTable)
      .set(updates)
      .where(and(eq(businessAgentsTable.id, agentId), eq(businessAgentsTable.businessId, businessId)))
      .returning();

    if (updated.isDefault && updated.provider === "retell") {
      const bizSync: Partial<typeof businessesTable.$inferInsert> = {};
      if (updated.externalAgentId) bizSync.retellAgentId = updated.externalAgentId;
      if (updated.outboundFromNumber) bizSync.outboundFromNumber = updated.outboundFromNumber;
      if (Object.keys(bizSync).length > 0) {
        await db.update(businessesTable).set(bizSync).where(eq(businessesTable.id, businessId));
      }
    }

    res.json(agentDto(updated));
  });

  router.delete("/agents/:id", async (req, res): Promise<void> => {
    const businessId = deps.scopedBusinessId(req);
    if (!(await requireAdmin(req, res, businessId))) return;

    const agentId = req.params["id"];
    if (!agentId) {
      res.status(400).json({ error: "Missing agent ID" });
      return;
    }

    const deleted = await db
      .delete(businessAgentsTable)
      .where(and(eq(businessAgentsTable.id, agentId), eq(businessAgentsTable.businessId, businessId)))
      .returning({ id: businessAgentsTable.id });
    if (deleted.length === 0) {
      res.status(404).json({ error: "Agent not found in this business" });
      return;
    }
    res.sendStatus(204);
  });

  // -------------------------------------------------------------------------
  // Per-Business Integrations Hub (Voice, Calendar, CRM, Lead Sources, Automation)
  // -------------------------------------------------------------------------
  router.get("/integrations", async (req, res): Promise<void> => {
    await deps.ensureDemoSeedIfEnabled();
    const businessId = deps.scopedBusinessId(req);
    const [business] = await db
      .select()
      .from(businessesTable)
      .where(eq(businessesTable.id, businessId))
      .limit(1);
    if (!business) {
      res.status(404).json({ error: "Business workspace not found" });
      return;
    }

    const savedRows = await db
      .select()
      .from(businessIntegrationsTable)
      .where(eq(businessIntegrationsTable.businessId, businessId));
    const savedByProvider = new Map(savedRows.map((row) => [row.providerKey, row]));
    const role = await resolveRoleForBusiness(req, businessId);
    const market = business.market === "IN" ? "IN" : "US";

    const items = INTEGRATION_CATALOG.map((catalog) => {
      const saved = savedByProvider.get(catalog.provider_key);
      // Mirror live Retell / Cal.com tenant settings automatically so status stays accurate
      let derivedStatus = saved?.status ?? "disconnected";
      let derivedAccountId = saved?.externalAccountId ?? null;
      let derivedHasSecret = Boolean(saved?.secretEncrypted);
      let derivedSecretHint = saved?.secretHint ?? null;

      if (catalog.provider_key === "retell") {
        if (!derivedAccountId && business.retellAgentId) derivedAccountId = business.retellAgentId;
        if (!derivedHasSecret && business.retellApiKeyEncrypted) {
          derivedHasSecret = true;
          derivedSecretHint = "encrypted";
        }
        if (derivedStatus === "disconnected" && (business.retellAgentId || business.retellApiKeyEncrypted || hasRetellConfigForMarket(market))) {
          derivedStatus = business.retellApiKeyEncrypted || business.retellAgentId ? "connected" : derivedStatus;
        }
      } else if (catalog.provider_key === "calcom") {
        if (!derivedAccountId && business.calEventTypeId) derivedAccountId = business.calEventTypeId;
        if (!derivedHasSecret && business.calApiKeyEncrypted) {
          derivedHasSecret = true;
          derivedSecretHint = "encrypted";
        }
        if (derivedStatus === "disconnected" && (business.calEventTypeId || business.calApiKeyEncrypted || hasCalConfig(business))) {
          derivedStatus = business.calEventTypeId || business.calApiKeyEncrypted ? "connected" : derivedStatus;
        }
      }

      return {
        ...catalog,
        id: saved?.id ?? null,
        status: derivedStatus,
        webhook_url: saved?.webhookUrl ?? null,
        external_account_id: derivedAccountId,
        config: saved?.configJson ?? {},
        has_secret: derivedHasSecret,
        secret_hint: derivedSecretHint,
        last_synced_at: iso(saved?.lastSyncedAt),
        last_error: saved?.lastError ?? null,
      };
    });

    res.json({
      business_id: business.id,
      business_name: business.name,
      vertical: getProfile(business.vertical).id,
      can_manage: role === "owner" || role === "admin",
      connected_count: items.filter((item) => item.status === "connected").length,
      integrations: items,
    });
  });

  router.put("/integrations/:providerKey", async (req, res): Promise<void> => {
    const businessId = deps.scopedBusinessId(req);
    if (!(await requireAdmin(req, res, businessId))) return;

    const providerKey = req.params["providerKey"];
    const catalog = providerKey ? getCatalogItem(providerKey) : undefined;
    if (!catalog) {
      res.status(404).json({ error: `Unknown integration provider: ${providerKey}` });
      return;
    }

    let body: ParsedIntegrationBody;
    try {
      body = parseUpsertIntegration(req.body);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Invalid integration configuration" });
      return;
    }
    let safeWebhookUrl: string | null | undefined = undefined;
    if (body.webhook_url !== undefined) {
      try {
        safeWebhookUrl = validateSafeWebhookUrl(body.webhook_url);
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : "Invalid webhook URL" });
        return;
      }
    }

    const [existing] = await db
      .select()
      .from(businessIntegrationsTable)
      .where(
        and(
          eq(businessIntegrationsTable.businessId, businessId),
          eq(businessIntegrationsTable.providerKey, catalog.provider_key),
        ),
      )
      .limit(1);

    let secretEncrypted = existing?.secretEncrypted ?? null;
    let secretHint = existing?.secretHint ?? null;
    if (body.clear_secret) {
      secretEncrypted = null;
      secretHint = null;
    } else if (body.api_secret && body.api_secret.trim()) {
      secretEncrypted = encryptCredential(body.api_secret.trim());
      secretHint = maskSecretValue(body.api_secret.trim());
    }

    const nextStatus = body.status ?? "connected";
    const nextAccountId =
      body.external_account_id !== undefined
        ? body.external_account_id?.trim() || null
        : existing?.externalAccountId ?? null;
    const nextWebhookUrl =
      safeWebhookUrl !== undefined ? safeWebhookUrl : existing?.webhookUrl ?? null;
    const nextConfig = body.config !== undefined ? body.config : existing?.configJson ?? {};

    let saved: typeof businessIntegrationsTable.$inferSelect;
    if (existing) {
      [saved] = await db
        .update(businessIntegrationsTable)
        .set({
          status: nextStatus,
          webhookUrl: nextWebhookUrl,
          externalAccountId: nextAccountId,
          configJson: nextConfig,
          secretEncrypted,
          secretHint,
          lastSyncedAt: nextStatus === "connected" ? new Date() : existing.lastSyncedAt,
          lastError: null,
        })
        .where(eq(businessIntegrationsTable.id, existing.id))
        .returning();
    } else {
      [saved] = await db
        .insert(businessIntegrationsTable)
        .values({
          id: id("int"),
          businessId,
          providerKey: catalog.provider_key,
          category: catalog.category,
          displayName: catalog.display_name,
          direction: catalog.direction,
          status: nextStatus,
          webhookUrl: nextWebhookUrl,
          externalAccountId: nextAccountId,
          configJson: nextConfig,
          secretEncrypted,
          secretHint,
          lastSyncedAt: nextStatus === "connected" ? new Date() : null,
        })
        .returning();
    }

    // Mirror Retell & Cal.com settings onto the businesses table so live calls & bookings use them immediately
    if (catalog.provider_key === "retell") {
      const bizUpdates: Partial<typeof businessesTable.$inferInsert> = {};
      if (nextAccountId !== null) bizUpdates.retellAgentId = nextAccountId;
      if (body.clear_secret) bizUpdates.retellApiKeyEncrypted = null;
      else if (body.api_secret?.trim()) bizUpdates.retellApiKeyEncrypted = secretEncrypted;
      if (Object.keys(bizUpdates).length > 0) {
        await db.update(businessesTable).set(bizUpdates).where(eq(businessesTable.id, businessId));
      }
    } else if (catalog.provider_key === "calcom") {
      const bizUpdates: Partial<typeof businessesTable.$inferInsert> = {};
      if (nextAccountId !== null) bizUpdates.calEventTypeId = nextAccountId;
      if (body.clear_secret) bizUpdates.calApiKeyEncrypted = null;
      else if (body.api_secret?.trim()) bizUpdates.calApiKeyEncrypted = secretEncrypted;
      if (Object.keys(bizUpdates).length > 0) {
        await db.update(businessesTable).set(bizUpdates).where(eq(businessesTable.id, businessId));
      }
    }

    await db.insert(activitiesTable).values({
      id: id("activity"),
      businessId,
      type: "system",
      title: `Integration updated — ${catalog.display_name}`,
      detail: `Status: ${nextStatus}${nextAccountId ? ` · Account: ${nextAccountId}` : ""}`,
    });

    res.json({
      ...catalog,
      id: saved.id,
      status: saved.status,
      webhook_url: saved.webhookUrl ?? null,
      external_account_id: saved.externalAccountId ?? null,
      config: saved.configJson ?? {},
      has_secret: Boolean(saved.secretEncrypted),
      secret_hint: saved.secretHint ?? null,
      last_synced_at: iso(saved.lastSyncedAt),
      last_error: saved.lastError ?? null,
    });
  });

  router.post("/integrations/:providerKey/disconnect", async (req, res): Promise<void> => {
    const businessId = deps.scopedBusinessId(req);
    if (!(await requireAdmin(req, res, businessId))) return;

    const providerKey = req.params["providerKey"];
    const catalog = providerKey ? getCatalogItem(providerKey) : undefined;
    if (!catalog) {
      res.status(404).json({ error: "Unknown integration provider" });
      return;
    }

    await db
      .update(businessIntegrationsTable)
      .set({
        status: "disconnected",
        secretEncrypted: null,
        secretHint: null,
        webhookUrl: null,
        lastError: null,
      })
      .where(
        and(
          eq(businessIntegrationsTable.businessId, businessId),
          eq(businessIntegrationsTable.providerKey, catalog.provider_key),
        ),
      );

    if (catalog.provider_key === "retell") {
      await db
        .update(businessesTable)
        .set({ retellApiKeyEncrypted: null })
        .where(eq(businessesTable.id, businessId));
    } else if (catalog.provider_key === "calcom") {
      await db
        .update(businessesTable)
        .set({ calApiKeyEncrypted: null })
        .where(eq(businessesTable.id, businessId));
    }

    res.json({ ok: true, provider_key: catalog.provider_key, status: "disconnected" });
  });

  // -------------------------------------------------------------------------
  // Live Integration Health Test & Signed Outbound Webhook Ping
  // -------------------------------------------------------------------------
  router.post("/integrations/:providerKey/test", async (req, res): Promise<void> => {
    const businessId = deps.scopedBusinessId(req);
    if (!(await requireAdmin(req, res, businessId))) return;

    const providerKey = req.params["providerKey"];
    const catalog = providerKey ? getCatalogItem(providerKey) : undefined;
    if (!catalog) {
      res.status(404).json({ error: "Unknown integration provider" });
      return;
    }

    const [business] = await db
      .select()
      .from(businessesTable)
      .where(eq(businessesTable.id, businessId))
      .limit(1);
    if (!business) {
      res.status(404).json({ error: "Business workspace not found" });
      return;
    }

    const [saved] = await db
      .select()
      .from(businessIntegrationsTable)
      .where(
        and(
          eq(businessIntegrationsTable.businessId, businessId),
          eq(businessIntegrationsTable.providerKey, catalog.provider_key),
        ),
      )
      .limit(1);

    if (saved?.webhookUrl) {
      const secret = decryptCredential(saved.secretEncrypted);
      const delivery = await deliverSingleWebhook({
        url: saved.webhookUrl,
        secret,
        eventType: "integration.test",
        businessId,
        payload: {
          provider_key: catalog.provider_key,
          business_name: business.name,
          message: `LeadSprint test webhook for ${catalog.display_name}`,
        },
      });
      await db
        .update(businessIntegrationsTable)
        .set({
          lastSyncedAt: delivery.ok ? new Date() : saved.lastSyncedAt,
          lastError: delivery.ok ? null : delivery.error,
        })
        .where(eq(businessIntegrationsTable.id, saved.id));

      res.status(delivery.ok ? 200 : 502).json({
        ok: delivery.ok,
        mode: "webhook",
        provider_key: catalog.provider_key,
        status_code: delivery.statusCode,
        latency_ms: delivery.latencyMs,
        message: delivery.ok
          ? `Signed test event delivered to ${catalog.display_name} (HTTP ${delivery.statusCode}, ${delivery.latencyMs}ms).`
          : `Test delivery to ${catalog.display_name} failed: ${delivery.error ?? "request failed"}`,
      });
      return;
    }

    if (catalog.provider_key === "retell") {
      const market = business.market === "IN" ? "IN" : "US";
      const hasAgent = Boolean(saved?.externalAccountId || business.retellAgentId);
      const hasKey = Boolean(saved?.secretEncrypted || business.retellApiKeyEncrypted || hasRetellConfigForMarket(market));
      const ok = hasAgent && hasKey;
      res.json({
        ok,
        mode: "credentials",
        provider_key: "retell",
        message: ok
          ? `Retell AI credentials and agent ID (${saved?.externalAccountId || business.retellAgentId}) are ready for ${business.name}.`
          : !hasAgent
            ? "Retell AI needs an Agent ID before live calls can be placed."
            : "Retell AI needs a tenant API key (or platform RETELL_API_KEY) configured.",
      });
      return;
    }

    if (catalog.provider_key === "calcom") {
      const hasEvent = Boolean(saved?.externalAccountId || business.calEventTypeId);
      const hasKey = Boolean(saved?.secretEncrypted || business.calApiKeyEncrypted || hasCalConfig(business));
      const ok = hasEvent && hasKey;
      res.json({
        ok,
        mode: "credentials",
        provider_key: "calcom",
        message: ok
          ? `Cal.com booking credentials and Event Type (${saved?.externalAccountId || business.calEventTypeId}) are ready for ${business.name}.`
          : !hasEvent
            ? "Cal.com needs an Event Type ID configured to verify availability and book slots."
            : "Cal.com needs a tenant API key (or platform CALCOM_API_KEY) configured.",
      });
      return;
    }

    if (!saved || saved.status !== "connected") {
      res.status(400).json({
        ok: false,
        mode: "config",
        provider_key: catalog.provider_key,
        message: `${catalog.display_name} is not connected yet. Save credentials or a webhook URL first.`,
      });
      return;
    }

    await db
      .update(businessIntegrationsTable)
      .set({ lastSyncedAt: new Date(), lastError: null })
      .where(eq(businessIntegrationsTable.id, saved.id));

    res.json({
      ok: true,
      mode: "config",
      provider_key: catalog.provider_key,
      message: `${catalog.display_name} configuration verified for ${business.name}${saved.externalAccountId ? ` (Account: ${saved.externalAccountId})` : ""}.`,
    });
  });

  // -------------------------------------------------------------------------
  // One-Click Safe Live Intake Simulator (runs real normalization + routing)
  // -------------------------------------------------------------------------
  router.post("/integrations/test-intake", async (req, res): Promise<void> => {
    const businessId = deps.scopedBusinessId(req);
    const role = await resolveRoleForBusiness(req, businessId);
    if (role === "viewer") {
      res.status(403).json({ error: "Viewers cannot simulate inbound leads." });
      return;
    }

    const [business] = await db
      .select()
      .from(businessesTable)
      .where(eq(businessesTable.id, businessId))
      .limit(1);
    if (!business) {
      res.status(404).json({ error: "Business workspace not found" });
      return;
    }

    const rawBody = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
    const templateId = typeof rawBody.template_id === "string" ? rawBody.template_id.trim().slice(0, 60) : "meta_lead_ads";
    const sampleRaw =
      rawBody.payload && typeof rawBody.payload === "object" && !Array.isArray(rawBody.payload)
        ? ({ ...(rawBody.payload as Record<string, unknown>), business_id: businessId } as Record<string, unknown>)
        : {
            business_id: businessId,
            source: templateId,
            name: "Jordan Alvarez (Test Lead)",
            phone: `+1512555${String(Math.floor(1000 + Math.random() * 8999))}`,
            email: "test.lead@example.com",
            campaign: `${business.projectName || business.name} — Test`,
            consent_status: "valid",
            consent_source: `console_simulator:${templateId}`,
          };

    const normalized = normalizeIntakePayload(sampleRaw);
    const baseName = typeof normalized.name === "string" && normalized.name.trim() ? normalized.name.trim() : "Test Prospect";
    const name = baseName.includes("(Test)") ? baseName : `${baseName} (Test)`;
    const requestedPhone = typeof normalized.phone === "string" ? normalizePhone(normalized.phone) : "";
    let phone = requestedPhone || `+1512555${String(Math.floor(1000 + Math.random() * 8999))}`;

    // Avoid colliding with an existing contact so repeated 1-click tests always work cleanly
    const [existingContact] = await db
      .select({ id: contactsTable.id })
      .from(contactsTable)
      .where(and(eq(contactsTable.businessId, businessId), samePhone(contactsTable.phone, phone)))
      .limit(1);
    if (existingContact) {
      const areaPrefix = phone.startsWith("+1") && phone.length >= 6 ? phone.slice(0, 5) : "+1512";
      phone = `${areaPrefix}555${String(Math.floor(1000 + Math.random() * 8999))}`;
    }

    const detailsRes = validateDetails(normalized.details);
    const details = detailsRes.ok ? detailsRes.details : {};
    const source = typeof normalized.source === "string" && normalized.source.trim() ? normalized.source.trim() : templateId;
    const urgency = classifyUrgency(getProfile(business.vertical), {
      urgency: normalized.urgency,
      problem: details.problem,
    });
    const outOfArea = isOutOfArea(business.serviceAreaZips ?? [], details);

    // Match the active AI agent that would handle this source
    await ensureStarterAgentsForBusiness(db, business);
    const agents = await db
      .select()
      .from(businessAgentsTable)
      .where(and(eq(businessAgentsTable.businessId, businessId), eq(businessAgentsTable.status, "active")));
    const lowerSource = source.toLowerCase();
    const routedAgent =
      agents.find((a) =>
        (a.routingSources ?? []).some((s) => s.toLowerCase() === lowerSource || s.toLowerCase() === "*"),
      ) ??
      agents.find((a) => a.isDefault) ??
      agents[0];

    const contactId = id("contact");
    const leadId = id("lead");

    await db.insert(contactsTable).values({
      id: contactId,
      businessId,
      name,
      phone,
      email: typeof normalized.email === "string" ? normalized.email : null,
      timezone: timezoneForUSPhoneNumber(phone),
      consentStatus: "valid",
      consentSource: `console_simulator:${templateId}`,
      consentAt: new Date(),
      consentEvidence:
        typeof normalized.consent_text === "string" && normalized.consent_text.trim()
          ? normalized.consent_text.trim().slice(0, 1000)
          : `Simulated lead test triggered from Integrations console (${templateId}).`,
    });

    await db.insert(leadsTable).values({
      id: leadId,
      businessId,
      contactId,
      source,
      campaign: typeof normalized.campaign === "string" ? normalized.campaign : `${templateId} test`,
      project: typeof normalized.project === "string" ? normalized.project : business.projectName || "Test enquiry",
      propertyType: typeof normalized.property_type === "string" ? normalized.property_type : "Not specified",
      budgetLabel: typeof normalized.budget_label === "string" ? normalized.budget_label : "Not specified",
      location: typeof normalized.location === "string" ? normalized.location : "Not specified",
      timeline: typeof normalized.timeline === "string" ? normalized.timeline : "Immediate",
      intentScore: urgency === "emergency" ? 92 : 74,
      score: urgency === "emergency" ? "hot" : "warm",
      status: "new",
      nextAction: outOfArea
        ? "Out of service area — review"
        : routedAgent
          ? `Ready for ${routedAgent.name}`
          : "Call lead",
      details,
      urgency,
    });

    await db.insert(activitiesTable).values({
      id: id("activity"),
      businessId,
      type: "intake",
      title: `Simulated lead received for ${name}`,
      detail: `Normalized ${templateId} payload · urgency: ${urgency}${outOfArea ? " · outside service area" : ""}${routedAgent ? ` · matched agent: ${routedAgent.name}` : ""} (no external call placed).`,
    });

    void dispatchBusinessWebhooks({
      db,
      businessId,
      eventType: urgency === "emergency" ? "lead.emergency" : "lead.created",
      payload: {
        lead_id: leadId,
        contact_id: contactId,
        name,
        phone,
        source,
        urgency,
        out_of_area: outOfArea,
        simulated: true,
        routed_agent: routedAgent?.name ?? null,
      },
    });

    res.status(201).json({
      ok: true,
      lead_id: leadId,
      contact_id: contactId,
      normalized_name: name,
      normalized_phone: phone,
      source,
      urgency,
      out_of_area: outOfArea,
      consent_status: "valid",
      routed_agent_name: routedAgent?.name ?? null,
    });
  });

  return router;
}
