import crypto from "node:crypto";
import { Router, type IRouter, type Request, type Response } from "express";
import { and, desc, eq, gte, ilike, isNull, or, sql } from "drizzle-orm";
import { db as defaultDb } from "@workspace/db";
import {
  activitiesTable,
  appointmentsTable,
  businessAgentsTable,
  businessesTable,
  businessIntegrationsTable,
  businessMembershipsTable,
  callsTable,
  contactsTable,
  leadsTable,
  providerEventsTable,
  suppressionsTable,
  usageTable,
  usersTable,
  workflowJobsTable,
  workspaceInvitationsTable,
} from "@workspace/db";
import {
  CreateBillingCheckoutBody,
  CreateBillingCheckoutResponse,
  CreateBillingPortalResponse,
  GetActivityQueryParams,
  GetActivityResponse,
  GetAppointmentsResponse,
  GetAuthMeResponse,
  GetAvailabilityBody,
  GetAvailabilityResponse,
  GetBillingResponse,
  GetBusinessSettingsResponse,
  GetCallParams,
  GetCallResponse,
  GetCallsQueryParams,
  GetCallsResponse,
  GetConsentAuditResponse,
  GetLeadParams,
  GetLeadResponse,
  GetLeadsQueryParams,
  GetLeadsResponse,
  GetTeamResponse,
  GetTodayResponse,
  GetUsageResponse,
  GetWeeklyReportResponse,
  ImportLeadsBody,
  ImportLeadsResponse,
  InviteTeamMemberBody,
  InviteTeamMemberResponse,
  RemoveTeamMemberParams,
  ReopenActivityParams,
  ReopenActivityResponse,
  ResolveActivityParams,
  ResolveActivityResponse,
  RevokeTeamInvitationParams,
  RotateIntakeWebhookSecretResponse,
  StartCallBody,
  StartCallResponse,
  SuppressLeadBody,
  SuppressLeadParams,
  SuppressLeadResponse,
  UpdateBillingLimitsBody,
  UpdateBillingLimitsResponse,
  UpdateBusinessSettingsBody,
  UpdateBusinessSettingsResponse,
  UpdateLeadBody,
  UpdateLeadParams,
  UpdateLeadResponse,
  UpdateTeamMemberRoleBody,
  UpdateTeamMemberRoleParams,
  UpdateTeamMemberRoleResponse,
  BookAppointmentBody,
  BookAppointmentResponse,
} from "@workspace/api-zod";
import {
  hasRetellConfigForMarket,
  hasTwilioRoute,
  providerConfig,
  startRetellCall,
} from "../lib/providers";
import { evaluateCallPolicy, validateQuietHours } from "../lib/policy";
import { getProfile, toApiProfile } from "../lib/verticals";
import { demoVerticalIsHomeServices, seedHomeServicesDemo } from "../lib/demoSeedHomeServices";
import { normalizePhone, samePhone, suppressContact } from "../lib/suppression";
import { timezoneForUSPhoneNumber } from "../lib/areaCodeTimezones";
import {
  ConsentEvidenceError,
  describeConsent,
  normalizeConsentEvidence,
} from "../lib/consent";
import {
  buildOnboardingChecklist,
  liveCallingBlockedReason,
} from "../lib/onboarding";
import {
  dispatchQueuedCall,
  enqueueCallForLead,
  isRetryableBlock,
} from "../lib/callQueue";
import { getCurrentUsageRow, periodLabel, voiceCostPerMinute } from "../lib/usage";
import {
  AvailabilityError,
  BookingError,
  bookAppointmentForLead,
  getAvailabilityForBusiness,
  hasCalConfig,
} from "../lib/appointments";
import { sendBusinessAlertEmail } from "../lib/mailer";
import {
  PLAN_INCLUDED_MINUTES,
  createStripeCheckoutSession,
  createStripePortalSession,
  generateIntakeSecret,
  hasStripeConfig,
  maskIntakeSecret,
  normalizeBillingStatus,
  normalizePlanTier,
  overageRateForTier,
  safeHttpsUrl,
} from "../lib/stripe";
import {
  decryptCredential,
  encryptCredential,
  hashSecret,
  maskSecretValue,
} from "../lib/secrets";
import { normalizeRole, type WorkspaceRole } from "../middlewares/auth";
import { logger } from "../lib/logger";
import {
  __resetMultiBusinessDb,
  __setMultiBusinessDb,
  createMultiBusinessRouter,
  ensureStarterAgentsForBusiness,
} from "./multiBusiness";

const router: IRouter = Router();

// Overridable database handle — see lib/callQueue.ts for why the
// acceptance tests run against a real embedded PostgreSQL rather than a
// mock.
let db: typeof defaultDb = defaultDb;

export function __setLeadsprintDb(next: typeof defaultDb): void {
  db = next;
  __setMultiBusinessDb(next);
}

export function __resetLeadsprintDb(): void {
  db = defaultDb;
  __resetMultiBusinessDb();
}

const BUSINESS_ID = "business_demo";
const USER_ID = "user_demo";

// Exported so the demo-auth shortcut in routes/index.ts scopes requests to
// exactly the same seeded workspace the console falls back to.
export const DEMO_BUSINESS_ID = BUSINESS_ID;
export const DEMO_USER_ID = USER_ID;

/**
 * Demo seeding is now opt-in. Previously `ensureSeedData()` ran at import
 * time against ANY database — including production — writing a fake
 * "Northstar Realty" workspace with four fake leads and two fake calls.
 * A pilot customer must never see invented leads in their console, and a
 * production database must never contain a workspace nobody created.
 *
 * Requires an explicit flag AND a non-production NODE_ENV.
 */
export function demoSeedEnabled(): boolean {
  const requested = process.env["LEADSPRINT_DEMO_SEED"]?.trim().toLowerCase() === "true";
  return requested && process.env["NODE_ENV"] !== "production";
}

function id(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
}

function iso(value: Date | null): string | null {
  return value?.toISOString() ?? null;
}

/**
 * A request with no resolved workspace is a bug or an auth failure — it is
 * never "the demo business". The old silent fallback to `business_demo`
 * meant a misconfigured production deployment served (and mutated) the
 * seeded demo workspace's leads, calls and appointments. Fail closed.
 */
export class WorkspaceScopeError extends Error {
  readonly statusCode = 401;
  constructor() {
    super(
      "No workspace is associated with this request. Sign in again; LeadSprint no longer falls back to the demo workspace.",
    );
  }
}

function scopedBusinessId(req: { leadSprintBusinessId?: string }): string {
  const businessId = req.leadSprintBusinessId;
  if (businessId) return businessId;
  if (demoSeedEnabled()) return BUSINESS_ID;
  throw new WorkspaceScopeError();
}

async function resolveRole(req: Request): Promise<WorkspaceRole> {
  if (req.leadSprintUserRole) return req.leadSprintUserRole;
  if (req.leadSprintUserId) {
    const [row] = await db
      .select({ role: usersTable.role })
      .from(usersTable)
      .where(eq(usersTable.id, req.leadSprintUserId))
      .limit(1);
    if (row) return normalizeRole(row.role);
  }
  return "owner";
}

async function requireRoles(
  req: Request,
  res: Response,
  allowed: WorkspaceRole[],
): Promise<WorkspaceRole | null> {
  const role = await resolveRole(req);
  if (!allowed.includes(role)) {
    res.status(403).json({
      error: allowed.includes("operator")
        ? "Viewer role is read-only and cannot modify workspace records."
        : "Only workspace owners and admins can manage this setting.",
    });
    return null;
  }
  return role;
}

function resolveReturnBaseUrl(req: Request): string {
  const configured = process.env["APP_URL"]?.trim();
  if (configured) {
    try {
      return new URL(configured).origin;
    } catch {
      // Fall through to host header
    }
  }
  const proto = req.get("x-forwarded-proto")?.split(",")[0]?.trim() || req.protocol || "https";
  const host = req.get("x-forwarded-host")?.split(",")[0]?.trim() || req.get("host") || "localhost:3000";
  return `${proto}://${host}`;
}

async function ensureSeedData(): Promise<void> {
  // `pnpm demo --vertical home_services` seeds the trades demo instead of the
  // real-estate one. Same gate as below: only runs where demo seeding does.
  if (demoVerticalIsHomeServices()) {
    await seedHomeServicesDemo(db, { businessId: BUSINESS_ID, userId: USER_ID });
    return;
  }
  let [business] = await db.select().from(businessesTable).where(eq(businessesTable.id, BUSINESS_ID));
  if (!business) {
    await db.insert(businessesTable).values({
      id: BUSINESS_ID,
      name: "Northstar Realty",
      market: "US",
      timezone: "America/New_York",
      phoneNumber: "+1 (212) 555-0148",
      transferNumber: "+1 (212) 555-0199",
      projectName: "Northstar Realty — Spring buyer campaign",
      servicesOrPropertyTypes: ["Condos", "Townhomes", "Single-family homes"],
      approvedFaq: "Northstar Realty helps buyers and renters find homes in Manhattan and Brooklyn. Share only configured project information, then offer a human handoff.",
      qualificationQuestions: ["What area are you looking in?", "What is your target budget?", "When are you hoping to move?", "Would you like to schedule a showing?"],
      escalationRules: "Do not answer legal, lending, appraisal, fair-housing, or availability questions outside approved information. Transfer or take a message.",
      calEventTypeId: "cal_demo_showing",
      retellAgentId: "retell_demo_agent",
    }).onConflictDoNothing();
  }

  let [user] = await db.select().from(usersTable).where(eq(usersTable.id, USER_ID));
  if (!user) {
    await db.insert(usersTable).values({ id: USER_ID, businessId: BUSINESS_ID, name: "Maya Patel", email: "maya@northstarrealty.example", role: "owner" }).onConflictDoNothing();
  }

  const existingLeads = await db.select({ id: leadsTable.id }).from(leadsTable).where(eq(leadsTable.businessId, BUSINESS_ID)).limit(1);
  if (existingLeads.length > 0) {
    // Backfill newly introduced demo transcript and unresolved message on upgraded local DBs.
    await db
      .update(callsTable)
      .set({
        transcript: [
          "Agent: Hi Ava, this is the AI assistant calling on behalf of Northstar Realty about your Williamsburg condo enquiry. Just so you know, this call is recorded.",
          "Caller: Hi! Yes, I submitted the form on Zillow about 2-bedroom condos.",
          "Agent: Great — are you aiming for a particular budget range and move-in timeline?",
          "Caller: Around $850k to $1.1M, and we're hoping to close within the next three months.",
          "Agent: Wonderful. Would you like me to connect you with a buyer specialist now or schedule a private showing this weekend?",
          "Caller: If someone is free now, please transfer me — we can tour Saturday morning.",
          "Agent: Connecting you to our Williamsburg desk now.",
        ].join("\n"),
      })
      .where(and(eq(callsTable.id, "call_ava_latest"), isNull(callsTable.transcript)));
    await db
      .insert(activitiesTable)
      .values({
        id: "activity_message_hoa",
        businessId: BUSINESS_ID,
        type: "message",
        title: "Callback requested — HOA pet policy",
        detail: "Ava Williams asked whether the Williamsburg building allows dogs over 40 lbs. Needs human confirmation.",
        createdAt: new Date(Date.now() - 12 * 60 * 1000),
      })
      .onConflictDoNothing();
    return;
  }

  const seed = [
    { id: "contact_ava", name: "Ava Williams", phone: "+1 917 555 0184", email: "ava.williams@example.com", preferredLanguage: "en", propertyType: "Condo", budgetLabel: "$850k – $1.1M", location: "Williamsburg", timeline: "0–3 months", score: "hot", intentScore: 92, status: "new", nextAction: "Call within 15 minutes", source: "Zillow", campaign: "Spring buyer campaign" },
    { id: "contact_rohan", name: "Rohan Mehta", phone: "+1 646 555 0130", email: "rohan.mehta@example.com", preferredLanguage: "en", propertyType: "Townhome", budgetLabel: "$1.2M – $1.5M", location: "Park Slope", timeline: "3–6 months", score: "warm", intentScore: 74, status: "contacted", nextAction: "Confirm showing interest", source: "Website", campaign: "Spring buyer campaign" },
    { id: "contact_priya", name: "Priya Shah", phone: "+1 347 555 0162", email: "priya.shah@example.com", preferredLanguage: "en", propertyType: "Single-family home", budgetLabel: "Under $900k", location: "Queens", timeline: "6–12 months", score: "warm", intentScore: 61, status: "qualified", nextAction: "Send curated options", source: "Referral", campaign: "Spring buyer campaign" },
    { id: "contact_marcus", name: "Marcus Green", phone: "+1 718 555 0177", email: "marcus.green@example.com", preferredLanguage: "en", propertyType: "Condo", budgetLabel: "$650k – $800k", location: "Crown Heights", timeline: "Just browsing", score: "cold", intentScore: 38, status: "new", nextAction: "Follow up next week", source: "Instagram", campaign: "Spring buyer campaign" },
  ];

  for (const item of seed) {
    await db.insert(contactsTable).values({
      id: item.id,
      businessId: BUSINESS_ID,
      name: item.name,
      phone: item.phone,
      email: item.email,
      preferredLanguage: item.preferredLanguage,
      timezone: timezoneForUSPhoneNumber(item.phone),
      consentStatus: "valid",
      consentSource: `demo_seed:${item.source.toLowerCase()} enquiry form`,
      consentAt: new Date(),
    }).onConflictDoNothing();
    await db.insert(leadsTable).values({
      id: id("lead"),
      businessId: BUSINESS_ID,
      contactId: item.id,
      source: item.source,
      campaign: item.campaign,
      project: "Northstar Realty",
      propertyType: item.propertyType,
      budgetLabel: item.budgetLabel,
      location: item.location,
      timeline: item.timeline,
      qualificationStatus: item.status === "qualified" ? "Qualified" : item.status === "contacted" ? "Contacted" : "New enquiry",
      intentScore: item.intentScore,
      score: item.score,
      status: item.status,
      nextAction: item.nextAction,
    }).onConflictDoNothing();
  }

  const seededLeads = await db.select().from(leadsTable).where(eq(leadsTable.businessId, BUSINESS_ID)).orderBy(leadsTable.createdAt);
  const now = new Date();
  const ava = seededLeads[0];
  const rohan = seededLeads[1];
  if (ava && rohan) {
    await db.insert(callsTable).values({
      id: "call_ava_latest",
      businessId: BUSINESS_ID,
      contactId: ava.contactId,
      leadId: ava.id,
      provider: "Retell",
      idempotencyKey: "seed_call_ava",
      status: "completed",
      startedAt: new Date(now.getTime() - 36 * 60 * 1000),
      endedAt: new Date(now.getTime() - 31 * 60 * 1000),
      durationSeconds: 296,
      summary: "Buyer is looking for a 2-bed condo in Williamsburg and is ready to view this weekend.",
      outcome: "Qualified — showing requested",
      transcript: [
        "Agent: Hi Ava, this is the AI assistant calling on behalf of Northstar Realty about your Williamsburg condo enquiry. Just so you know, this call is recorded.",
        "Caller: Hi! Yes, I submitted the form on Zillow about 2-bedroom condos.",
        "Agent: Great — are you aiming for a particular budget range and move-in timeline?",
        "Caller: Around $850k to $1.1M, and we're hoping to close within the next three months.",
        "Agent: Wonderful. Would you like me to connect you with a buyer specialist now or schedule a private showing this weekend?",
        "Caller: If someone is free now, please transfer me — we can tour Saturday morning.",
        "Agent: Connecting you to our Williamsburg desk now.",
      ].join("\n"),
      transferred: true,
      booked: false,
    }).onConflictDoNothing();
    await db.insert(callsTable).values({
      id: "call_rohan_active",
      businessId: BUSINESS_ID,
      contactId: rohan.contactId,
      leadId: rohan.id,
      provider: "Retell",
      idempotencyKey: "seed_call_rohan",
      status: "in_progress",
      startedAt: new Date(now.getTime() - 2 * 60 * 1000),
      summary: "Live qualification call in progress.",
      outcome: "In progress",
    }).onConflictDoNothing();
    await db.insert(appointmentsTable).values({
      id: "appointment_priya",
      businessId: BUSINESS_ID,
      contactId: seededLeads[2]?.contactId ?? rohan.contactId,
      leadId: seededLeads[2]?.id ?? rohan.id,
      serviceOrProperty: "Northstar Realty buyer consultation",
      startTime: new Date(now.getTime() + 2 * 60 * 60 * 1000),
      endTime: new Date(now.getTime() + 2.5 * 60 * 60 * 1000),
      timezone: "America/New_York",
      externalId: "cal_booking_priya",
    }).onConflictDoNothing();
  }
  await db.insert(activitiesTable).values([
    { id: "activity_import", businessId: BUSINESS_ID, type: "import", title: "4 leads imported", detail: "Spring buyer campaign · Zillow + website", createdAt: new Date(now.getTime() - 45 * 60 * 1000) },
    { id: "activity_call", businessId: BUSINESS_ID, type: "call", title: "Ava Williams qualified", detail: "Showing interest captured by Retell", createdAt: new Date(now.getTime() - 32 * 60 * 1000) },
    { id: "activity_booking", businessId: BUSINESS_ID, type: "booking", title: "Buyer consultation booked", detail: "Today at 4:00 PM · Cal.com verified", createdAt: new Date(now.getTime() - 20 * 60 * 1000) },
    { id: "activity_message_hoa", businessId: BUSINESS_ID, type: "message", title: "Callback requested — HOA pet policy", detail: "Ava Williams asked whether the Williamsburg building allows dogs over 40 lbs. Needs human confirmation.", createdAt: new Date(now.getTime() - 12 * 60 * 1000) },
  ]).onConflictDoNothing();
  await db.insert(usageTable).values({
    id: "usage_demo",
    businessId: BUSINESS_ID,
    periodStart: new Date(now.getFullYear(), now.getMonth(), 1),
    periodEnd: new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59),
    voiceMinutes: "18.4",
    smsCount: 0,
    bookingCount: 1,
    estimatedCost: "4.76",
  }).onConflictDoNothing();
}

const DEMO_HVAC_BUSINESS_ID = "business_demo_hvac";

async function ensureMultiBusinessDemoSetup(): Promise<void> {
  // Link primary demo user to the primary demo business in business_memberships
  const [primaryBiz] = await db.select().from(businessesTable).where(eq(businessesTable.id, BUSINESS_ID)).limit(1);
  if (primaryBiz) {
    await db
      .insert(businessMembershipsTable)
      .values({
        id: `mem_${USER_ID}_${BUSINESS_ID}`,
        userId: USER_ID,
        businessId: BUSINESS_ID,
        role: "owner",
      })
      .onConflictDoNothing();
    await ensureStarterAgentsForBusiness(db, primaryBiz, ["re_speed_to_lead", "missed_lead_reactivator"]);
    await db
      .insert(businessIntegrationsTable)
      .values([
        {
          id: `int_${BUSINESS_ID}_retell`,
          businessId: BUSINESS_ID,
          providerKey: "retell",
          category: "voice_agent",
          displayName: "Retell AI Voice",
          direction: "bidirectional",
          status: "connected",
          externalAccountId: primaryBiz.retellAgentId ?? "retell_demo_agent",
          configJson: { market: primaryBiz.market },
          lastSyncedAt: new Date(),
        },
        {
          id: `int_${BUSINESS_ID}_calcom`,
          businessId: BUSINESS_ID,
          providerKey: "calcom",
          category: "calendar",
          displayName: "Cal.com Scheduling",
          direction: "bidirectional",
          status: "connected",
          externalAccountId: primaryBiz.calEventTypeId ?? "cal_demo_showing",
          configJson: { timezone: primaryBiz.timezone },
          lastSyncedAt: new Date(),
        },
        {
          id: `int_${BUSINESS_ID}_fub`,
          businessId: BUSINESS_ID,
          providerKey: "follow_up_boss",
          category: "crm",
          displayName: "Follow Up Boss",
          direction: "bidirectional",
          status: "connected",
          externalAccountId: "northstar-realty",
          configJson: { sync_outcomes: true },
          lastSyncedAt: new Date(),
        },
      ])
      .onConflictDoNothing();
  }

  // Seed a second business (Frostline HVAC & Plumbing) so multi-business switching is immediately functional
  if (!demoVerticalIsHomeServices()) {
    await seedHomeServicesDemo(db, { businessId: DEMO_HVAC_BUSINESS_ID, userId: USER_ID });
    const [hvacBiz] = await db
      .select()
      .from(businessesTable)
      .where(eq(businessesTable.id, DEMO_HVAC_BUSINESS_ID))
      .limit(1);
    if (hvacBiz) {
      await db
        .insert(businessMembershipsTable)
        .values({
          id: `mem_${USER_ID}_${DEMO_HVAC_BUSINESS_ID}`,
          userId: USER_ID,
          businessId: DEMO_HVAC_BUSINESS_ID,
          role: "owner",
        })
        .onConflictDoNothing();
      await ensureStarterAgentsForBusiness(db, hvacBiz, ["hs_speed_to_lead", "hs_after_hours_emergency"]);
      await db
        .insert(businessIntegrationsTable)
        .values([
          {
            id: `int_${DEMO_HVAC_BUSINESS_ID}_retell`,
            businessId: DEMO_HVAC_BUSINESS_ID,
            providerKey: "retell",
            category: "voice_agent",
            displayName: "Retell AI Voice",
            direction: "bidirectional",
            status: "connected",
            externalAccountId: hvacBiz.retellAgentId ?? "retell_demo_agent",
            configJson: { market: hvacBiz.market },
            lastSyncedAt: new Date(),
          },
          {
            id: `int_${DEMO_HVAC_BUSINESS_ID}_servicetitan`,
            businessId: DEMO_HVAC_BUSINESS_ID,
            providerKey: "servicetitan",
            category: "crm",
            displayName: "ServiceTitan",
            direction: "bidirectional",
            status: "connected",
            externalAccountId: "st_frostline_austin",
            configJson: { emergency_dispatch: true },
            lastSyncedAt: new Date(),
          },
          {
            id: `int_${DEMO_HVAC_BUSINESS_ID}_google_lsa`,
            businessId: DEMO_HVAC_BUSINESS_ID,
            providerKey: "google_lsa",
            category: "lead_source",
            displayName: "Google Local Services Ads",
            direction: "inbound",
            status: "connected",
            externalAccountId: "512-904-2201",
            configJson: { zip_check: true },
            lastSyncedAt: new Date(),
          },
        ])
        .onConflictDoNothing();
    }
  }
}

let seedInFlight: Promise<void> | null = null;
let seedLoggedOnce = false;

/**
 * Serialized, idempotent demo seeder. Called from index.ts AFTER migrations
 * complete (never at module import time) and safely awaited by bootstrap
 * routes so cold-start requests never race into a 503.
 */
export async function ensureDemoSeedIfEnabled(forceForDemoBusiness = false): Promise<void> {
  const allowed =
    demoSeedEnabled() ||
    (forceForDemoBusiness && process.env["NODE_ENV"] !== "production");
  if (!allowed) return;
  if (!seedLoggedOnce && demoSeedEnabled()) {
    seedLoggedOnce = true;
    logger.warn(
      "LEADSPRINT_DEMO_SEED is enabled: ensuring seeded demo workspaces exist. Never enable this on a customer deployment.",
    );
  }
  if (seedInFlight) return seedInFlight;
  seedInFlight = (async () => {
    await ensureSeedData();
    await ensureMultiBusinessDemoSetup();
  })().finally(() => {
    seedInFlight = null;
  });
  return seedInFlight;
}

async function getBusiness(businessId = BUSINESS_ID) {
  const [business] = await db.select().from(businessesTable).where(eq(businessesTable.id, businessId));
  return business;
}

async function getLeadDto(leadId: string, businessId = BUSINESS_ID) {
  const [row] = await db.select({ lead: leadsTable, contact: contactsTable }).from(leadsTable).innerJoin(contactsTable, eq(leadsTable.contactId, contactsTable.id)).where(and(eq(leadsTable.id, leadId), eq(leadsTable.businessId, businessId)));
  if (!row) return undefined;
  const [lastCall] = await db.select({ endedAt: callsTable.endedAt, startedAt: callsTable.startedAt }).from(callsTable).where(eq(callsTable.leadId, leadId)).orderBy(desc(callsTable.createdAt)).limit(1);
  return {
    id: row.lead.id, name: row.contact.name, phone: row.contact.phone, email: row.contact.email,
    timezone: row.contact.timezone ?? null,
    preferred_language: row.contact.preferredLanguage, source: row.lead.source, campaign: row.lead.campaign,
    project: row.lead.project, property_type: row.lead.propertyType, budget_min: row.lead.budgetMin ? Number(row.lead.budgetMin) : null,
    budget_max: row.lead.budgetMax ? Number(row.lead.budgetMax) : null, budget_label: row.lead.budgetLabel,
    location: row.lead.location, timeline: row.lead.timeline, qualification_status: row.lead.qualificationStatus,
    intent_score: row.lead.intentScore, score: row.lead.score, next_action: row.lead.nextAction, status: row.lead.status,
    suppressed: Boolean(row.contact.suppressedAt), last_call: iso(lastCall?.endedAt ?? lastCall?.startedAt ?? null), created_at: row.lead.createdAt.toISOString(),
    // Consent state is operator-visible on every lead: a lead that cannot
    // lawfully be called must look different in the console, not just fail
    // silently at call time.
    consent_status: row.contact.consentStatus,
    consent_source: row.contact.consentSource ?? null,
    consent_at: iso(row.contact.consentAt ?? null),
    consent_detail: describeConsent({
      consentStatus: row.contact.consentStatus,
      consentSource: row.contact.consentSource,
      consentAt: row.contact.consentAt,
    }),
    callable: row.contact.consentStatus === "valid" && !row.contact.suppressedAt,
    // Industry-specific answers and the wording the person consented to.
    details: row.lead.details ?? {},
    urgency: row.lead.urgency ?? null,
    consent_evidence: row.contact.consentEvidence ?? null,
  };
}

async function getAppointmentDto(row: typeof appointmentsTable.$inferSelect, businessId = BUSINESS_ID) {
  const [lead] = await db.select({ lead: leadsTable, contact: contactsTable }).from(leadsTable).innerJoin(contactsTable, eq(leadsTable.contactId, contactsTable.id)).where(and(eq(leadsTable.id, row.leadId), eq(leadsTable.businessId, businessId)));
  return {
    id: row.id, lead_id: row.leadId, lead_name: lead?.contact.name ?? "Unknown lead",
    service_or_property: row.serviceOrProperty, start_time: row.startTime.toISOString(), end_time: row.endTime.toISOString(),
    timezone: row.timezone, calendar_provider: row.calendarProvider, external_id: row.externalId, status: row.status,
  };
}

async function getCallDto(row: typeof callsTable.$inferSelect) {
  const [contact] = await db.select().from(contactsTable).where(eq(contactsTable.id, row.contactId));
  return {
    id: row.id, lead_id: row.leadId, lead_name: contact?.name ?? "Unknown lead", phone: contact?.phone ?? "",
    provider: row.provider, status: row.status, started_at: iso(row.startedAt), ended_at: iso(row.endedAt),
    duration_seconds: row.durationSeconds, summary: row.summary, outcome: row.outcome,
    transcript: row.transcript ?? null, recording_url: safeHttpsUrl(row.recordingUrl),
    transferred: row.transferred, booked: row.booked, error_state: row.errorState,
  };
}

function activityDto(row: typeof activitiesTable.$inferSelect) {
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    detail: row.detail,
    resolved_at: iso(row.resolvedAt),
    resolved_by: row.resolvedBy ?? null,
    created_at: row.createdAt.toISOString(),
  };
}

function businessSettingsDto(business: typeof businessesTable.$inferSelect) {
  const hint =
    business.intakeWebhookSecretHint ??
    maskSecretValue(decryptCredential(business.intakeWebhookSecret)) ??
    maskIntakeSecret(business.intakeWebhookSecret);
  return {
    id: business.id,
    name: business.name,
    market: business.market,
    timezone: business.timezone,
    phone_number: business.phoneNumber,
    transfer_number: business.transferNumber,
    recording_disclosure: business.recordingDisclosure,
    ai_disclosure: business.aiDisclosure,
    quiet_hours: business.quietHours,
    max_call_attempts: business.maxCallAttempts,
    suppression_enabled: business.suppressionEnabled,
    project_name: business.projectName,
    services_or_property_types: business.servicesOrPropertyTypes,
    approved_faq: business.approvedFaq,
    qualification_questions: business.qualificationQuestions,
    escalation_rules: business.escalationRules,
    cal_event_type_id: business.calEventTypeId,
    cal_booking_url: safeHttpsUrl(business.calBookingUrl),
    cal_api_key_configured: Boolean(business.calApiKeyEncrypted?.trim()),
    retell_agent_id: business.retellAgentId,
    outbound_from_number: business.outboundFromNumber ?? null,
    retell_api_key_configured: Boolean(business.retellApiKeyEncrypted?.trim()),
    vertical: getProfile(business.vertical).id,
    notify_email: business.notifyEmail,
    service_area_zips: business.serviceAreaZips,
    pricing_policy: business.pricingPolicy,
    intake_webhook_secret_configured: Boolean(
      business.intakeWebhookSecretHash?.trim() || business.intakeWebhookSecret?.trim(),
    ),
    intake_webhook_secret_hint: hint,
    intake_webhook_secret_updated_at: iso(business.intakeWebhookSecretUpdatedAt),
  };
}

function escapeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? "" : String(value);
  // Neutralize spreadsheet formula injection (=, +, -, @, tab, CR)
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

async function buildBillingOverview(businessId: string, role: WorkspaceRole) {
  const business = await getBusiness(businessId);
  if (!business) return null;
  const currentUsage = await getCurrentUsageRow(db, businessId);
  const historyRows = await db
    .select()
    .from(usageTable)
    .where(eq(usageTable.businessId, businessId))
    .orderBy(desc(usageTable.periodStart))
    .limit(12);

  const planTier = normalizePlanTier(business.planTier);
  const used = Number(currentUsage?.voiceMinutes ?? 0);
  const cap = business.monthlyMinuteCap ?? PLAN_INCLUDED_MINUTES[planTier];
  const remaining = Math.max(0, Number((cap - used).toFixed(2)));
  const capReached = Boolean(business.enforceMinuteCap && cap > 0 && used >= cap);

  return {
    plan_tier: planTier,
    billing_status: normalizeBillingStatus(business.billingStatus),
    monthly_minute_cap: cap,
    enforce_minute_cap: Boolean(business.enforceMinuteCap),
    cap_reached: capReached,
    voice_minutes_used: Number(used.toFixed(2)),
    minutes_remaining: remaining,
    overage_rate_per_minute: overageRateForTier(planTier),
    current_period_label: periodLabel(currentUsage.periodStart),
    estimated_cost: Number(currentUsage?.estimatedCost ?? 0),
    stripe_configured: hasStripeConfig(),
    stripe_connected: Boolean(business.stripeCustomerId),
    can_manage_billing: role === "owner" || role === "admin",
    history: historyRows.map((row) => ({
      id: row.id,
      period_label: periodLabel(row.periodStart),
      period_start: row.periodStart.toISOString(),
      period_end: row.periodEnd.toISOString(),
      voice_minutes: Number(row.voiceMinutes ?? 0),
      sms_count: row.smsCount ?? 0,
      booking_count: row.bookingCount ?? 0,
      estimated_cost: Number(row.estimatedCost ?? 0),
    })),
  };
}

router.get("/auth/me", async (_req, res): Promise<void> => {
  const req = _req;
  const businessId = scopedBusinessId(req);
  if (demoSeedEnabled() || businessId === BUSINESS_ID) {
    try {
      await ensureDemoSeedIfEnabled(businessId === BUSINESS_ID);
    } catch (err) {
      logger.error({ err }, "Failed to ensure seed data in /auth/me");
    }
  }
  let [user] = await db.select().from(usersTable).where(eq(usersTable.id, req.leadSprintUserId ?? USER_ID));
  let business = await getBusiness(businessId);
  if ((!user || !business) && businessId === BUSINESS_ID && process.env["NODE_ENV"] !== "production") {
    try {
      await ensureDemoSeedIfEnabled(true);
      [user] = await db.select().from(usersTable).where(eq(usersTable.id, req.leadSprintUserId ?? USER_ID));
      business = await getBusiness(businessId);
    } catch (err) {
      logger.error({ err }, "Retry ensure seed data in /auth/me failed");
    }
  }
  if (!user || !business) { res.status(503).json({ error: "Operator setup is not ready" }); return; }
  res.json(GetAuthMeResponse.parse({
    user: { id: user.id, name: user.name, email: user.email, role: req.leadSprintUserRole ?? user.role },
    business: { id: business.id, name: business.name, market: business.market, timezone: business.timezone, phone_number: business.phoneNumber, transfer_number: business.transferNumber, recording_disclosure: business.recordingDisclosure, ai_disclosure: business.aiDisclosure, quiet_hours: business.quietHours, max_call_attempts: business.maxCallAttempts, suppression_enabled: business.suppressionEnabled, vertical: getProfile(business.vertical).id },
    profile: toApiProfile(getProfile(business.vertical)),
  }));
});

router.post("/auth/logout", async (_req, res): Promise<void> => { res.sendStatus(204); });

router.get("/leads", async (req, res): Promise<void> => {
  const BUSINESS_ID = scopedBusinessId(req);
  const query = GetLeadsQueryParams.safeParse(req.query);
  if (!query.success) { res.status(400).json({ error: query.error.message }); return; }
  const filters = [eq(leadsTable.businessId, BUSINESS_ID)];
  if (query.data.status) filters.push(eq(leadsTable.status, query.data.status));
  if (query.data.score) filters.push(eq(leadsTable.score, query.data.score));
  if (query.data.search) {
    filters.push(or(ilike(contactsTable.name, `%${query.data.search}%`), ilike(contactsTable.phone, `%${query.data.search}%`), ilike(leadsTable.location, `%${query.data.search}%`), sql`${leadsTable.details}::text ilike ${`%${query.data.search}%`}`)!);
  }
  const rows = await db.select({ id: leadsTable.id }).from(leadsTable).innerJoin(contactsTable, eq(leadsTable.contactId, contactsTable.id)).where(and(...filters)).orderBy(desc(leadsTable.createdAt));
  const result = await Promise.all(rows.map((row) => getLeadDto(row.id, BUSINESS_ID)));
  res.json(GetLeadsResponse.parse(result.filter(Boolean)));
});

router.get("/leads/:id", async (req, res): Promise<void> => {
  const BUSINESS_ID = scopedBusinessId(req);
  const params = GetLeadParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: params.error.message }); return; }
  const lead = await getLeadDto(params.data.id, BUSINESS_ID);
  if (!lead) { res.status(404).json({ error: "Lead not found" }); return; }
  res.json(GetLeadResponse.parse(lead));
});

router.patch("/leads/:id", async (req, res): Promise<void> => {
  const BUSINESS_ID = scopedBusinessId(req);
  if (!(await requireRoles(req, res, ["owner", "admin", "operator"]))) return;
  const params = UpdateLeadParams.safeParse(req.params);
  const body = UpdateLeadBody.safeParse(req.body);
  if (!params.success) { res.status(400).json({ error: params.error.message }); return; }
  if (!body.success) { res.status(400).json({ error: body.error.message }); return; }
  const [updated] = await db.update(leadsTable).set({
    status: body.data.status, nextAction: body.data.next_action, qualificationStatus: body.data.qualification_status,
    updatedAt: new Date(),
  }).where(and(eq(leadsTable.id, params.data.id), eq(leadsTable.businessId, BUSINESS_ID))).returning({ id: leadsTable.id });
  if (!updated) { res.status(404).json({ error: "Lead not found" }); return; }
  const lead = await getLeadDto(updated.id, BUSINESS_ID);
  res.json(UpdateLeadResponse.parse(lead));
});

router.post("/leads/:id/suppress", async (req, res): Promise<void> => {
  const BUSINESS_ID = scopedBusinessId(req);
  if (!(await requireRoles(req, res, ["owner", "admin", "operator"]))) return;
  const params = SuppressLeadParams.safeParse(req.params);
  const body = SuppressLeadBody.safeParse(req.body ?? {});
  if (!params.success || !body.success) { res.status(400).json({ error: "Invalid suppression request" }); return; }
  const [row] = await db.select({ contact: contactsTable }).from(leadsTable).innerJoin(contactsTable, eq(leadsTable.contactId, contactsTable.id)).where(and(eq(leadsTable.id, params.data.id), eq(leadsTable.businessId, BUSINESS_ID)));
  if (!row) { res.status(404).json({ error: "Lead not found" }); return; }
  // Previously wrote consent_status "suppressed", which is not a valid
  // ConsentStatus — every later read of this lead (and the whole leads list)
  // failed response validation with a 500. suppressContact revokes consent
  // instead and records the number on the do-not-call list.
  await suppressContact(db, { businessId: BUSINESS_ID, contactId: row.contact.id, phone: row.contact.phone, reason: body.data.reason ?? "Suppressed by operator", source: "operator" });
  const lead = await getLeadDto(params.data.id, BUSINESS_ID);
  res.json(SuppressLeadResponse.parse(lead));
});

router.post("/leads/import", async (req, res): Promise<void> => {
  const BUSINESS_ID = scopedBusinessId(req);
  if (!(await requireRoles(req, res, ["owner", "admin", "operator"]))) return;
  const body = ImportLeadsBody.safeParse(req.body);
  if (!body.success) { res.status(400).json({ error: body.error.message }); return; }

  // Launch gate: an import must say where consent for this batch came
  // from. Without it every imported contact lands as "unknown" and is
  // never callable — which is safe, but silently useless. Make the
  // operator state it up front instead.
  let batchConsent;
  try {
    batchConsent = normalizeConsentEvidence({
      status: body.data.consent_status ?? "unknown",
      source: body.data.consent_source,
      at: body.data.consent_at,
    });
  } catch (error) {
    if (error instanceof ConsentEvidenceError) { res.status(error.statusCode).json({ error: error.message }); return; }
    throw error;
  }

  let imported = 0;
  let skipped = 0;
  for (const row of body.data.rows) {
    const phone = normalizePhone(row.phone);
    const existing = await db.select({ id: contactsTable.id }).from(contactsTable).where(and(eq(contactsTable.businessId, BUSINESS_ID), samePhone(contactsTable.phone, row.phone))).limit(1);
    if (existing[0]) { skipped += 1; continue; }
    const contactId = id("contact");
    const leadId = id("lead");
    await db.insert(contactsTable).values({ id: contactId, businessId: BUSINESS_ID, name: row.name, phone, email: row.email ?? null, timezone: timezoneForUSPhoneNumber(phone), consentStatus: batchConsent.consentStatus, consentSource: batchConsent.consentSource, consentAt: batchConsent.consentAt });
    await db.insert(leadsTable).values({ id: leadId, businessId: BUSINESS_ID, contactId, source: row.source ?? "CSV import", campaign: row.campaign ?? "Pilot campaign", project: row.project ?? (await getBusiness(BUSINESS_ID))?.projectName ?? "Configured project", propertyType: row.property_type ?? "Not specified", budgetLabel: row.budget_label ?? "Not specified", location: row.location ?? "Not specified", timeline: row.timeline ?? "Not specified", intentScore: 50, score: "warm", status: "new", nextAction: "Call lead" });
    imported += 1;
  }
  await db.insert(activitiesTable).values({ id: id("activity"), businessId: BUSINESS_ID, type: "import", title: `${imported} leads imported`, detail: `CSV import completed with duplicate checks · consent: ${describeConsent(batchConsent)}` });
  const leads = await db.select({ id: leadsTable.id }).from(leadsTable).where(eq(leadsTable.businessId, BUSINESS_ID)).orderBy(desc(leadsTable.createdAt));
  const result = await Promise.all(leads.slice(0, imported).map((lead) => getLeadDto(lead.id, BUSINESS_ID)));
  res.json(ImportLeadsResponse.parse({ imported, skipped, leads: result.filter(Boolean) }));
});

router.get("/calls", async (req, res): Promise<void> => {
  const BUSINESS_ID = scopedBusinessId(req);
  const query = GetCallsQueryParams.safeParse(req.query);
  if (!query.success) { res.status(400).json({ error: query.error.message }); return; }
  const rows = await db.select().from(callsTable).where(and(eq(callsTable.businessId, BUSINESS_ID), query.data.status ? eq(callsTable.status, query.data.status) : undefined)).orderBy(desc(callsTable.createdAt));
  res.json(GetCallsResponse.parse(await Promise.all(rows.map(getCallDto))));
});

router.get("/calls/:id", async (req, res): Promise<void> => {
  const BUSINESS_ID = scopedBusinessId(req);
  const params = GetCallParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: params.error.message }); return; }
  const [row] = await db.select().from(callsTable).where(and(eq(callsTable.id, params.data.id), eq(callsTable.businessId, BUSINESS_ID)));
  if (!row) { res.status(404).json({ error: "Call not found" }); return; }
  res.json(GetCallResponse.parse(await getCallDto(row)));
});

router.post("/calls/start", async (req, res): Promise<void> => {
  const BUSINESS_ID = scopedBusinessId(req);
  if (!(await requireRoles(req, res, ["owner", "admin", "operator"]))) return;
  const body = StartCallBody.safeParse(req.body);
  if (!body.success) { res.status(400).json({ error: body.error.message }); return; }
  const lead = await getLeadDto(body.data.lead_id, BUSINESS_ID);
  if (!lead) { res.status(404).json({ error: "Lead not found" }); return; }

  // Already talking to this person — don't start a second call.
  const [existing] = await db.select().from(callsTable).where(and(eq(callsTable.leadId, body.data.lead_id), eq(callsTable.businessId, BUSINESS_ID), eq(callsTable.status, "in_progress"))).limit(1);
  if (existing) { res.json(StartCallResponse.parse(await getCallDto(existing))); return; }

  const business = await getBusiness(BUSINESS_ID);

  // Setup gate: refuse to place live calls from a half-configured
  // workspace, before any row is written, so an unfinished onboarding is
  // an obvious error in the console rather than a mystery failure on a
  // real prospect's phone.
  const setupBlocked = liveCallingBlockedReason(business);
  if (setupBlocked) {
    res.status(409).json({ error: setupBlocked, code: "SETUP_INCOMPLETE" });
    return;
  }

  // One shared implementation with the intake path and the cron worker
  // (lib/callQueue.ts): enqueue idempotently, then dispatch — with the
  // safety policy gate re-evaluated immediately before the provider
  // request.
  //
  // The idempotency key identifies "an operator's call attempt for this
  // lead", bucketed to the minute: two clicks (or a flaky-network retry)
  // inside the same minute collapse onto one call row, while a genuine
  // retry a minute later is a new attempt and really does re-dispatch.
  //
  // The key must not be permanent. It used to be `console_<leadId>` for
  // the life of the lead, so once the first attempt ended `policy_blocked`
  // — quiet hours, most commonly — every later click resolved to that same
  // blocked row, no dispatch ran, and the route still answered 201. The
  // operator was told a call had gone out when nothing had.
  const queued = await enqueueCallForLead({
    businessId: BUSINESS_ID,
    leadId: body.data.lead_id,
    idempotencyKey: `console_${body.data.lead_id}_${Math.floor(Date.now() / 60_000)}`,
    source: "console",
  });
  if (!queued) { res.status(404).json({ error: "Lead not found" }); return; }

  const dispatch = await dispatchQueuedCall({ businessId: BUSINESS_ID, callId: queued.call.id });
  const current = dispatch.call ?? queued.call;

  if (dispatch.outcome === "setup_incomplete") {
    res.status(409).json({ error: dispatch.message, code: "SETUP_INCOMPLETE" });
    return;
  }
  // Only a call the provider actually accepted is a success. Everything
  // else — blocked, uncertain, not configured — is reported as an error so
  // the console can never tell an operator a call went out when it did not.
  if (dispatch.outcome !== "started") {
    res.status(409).json({
      ...StartCallResponse.parse(await getCallDto(current)),
      outcome_detail: dispatch.outcome,
      error: dispatch.message ?? "The call could not be started.",
    });
    return;
  }
  res.status(201).json(StartCallResponse.parse(await getCallDto(current)));
});

/**
 * POST /calls/:id/retry — operator recovery for a call whose provider
 * state definitely failed, or which was delayed by quiet hours. An uncertain
 * provider submission must be reconciled with Retell before another attempt.
 * Re-queues under a stable key so repeated clicks cannot multiply calls. The
 * policy gate runs again on dispatch, so a retry can still be blocked.
 */
router.post("/calls/:id/retry", async (req, res): Promise<void> => {
  const BUSINESS_ID = scopedBusinessId(req);
  if (!(await requireRoles(req, res, ["owner", "admin", "operator"]))) return;
  const callId = typeof req.params.id === "string" ? req.params.id : "";
  const [row] = await db.select().from(callsTable).where(and(eq(callsTable.id, callId), eq(callsTable.businessId, BUSINESS_ID)));
  if (!row) { res.status(404).json({ error: "Call not found" }); return; }
  if (row.status === "uncertain") {
    res.status(409).json({
      error: "Retell may have accepted this call. Check the provider call log and reconcile its outcome before making another attempt.",
      code: "PROVIDER_RECONCILIATION_REQUIRED",
    });
    return;
  }
  if (!["failed", "policy_blocked"].includes(row.status)) {
    res.status(409).json({ error: `Only failed or quiet-hours-blocked calls can be retried; this one is ${row.status}.` });
    return;
  }
  // A blocked call is only worth retrying if the block can clear. Consent,
  // suppression, an unknown location, the attempt budget and the kill
  // switch are decisions — re-dispatching them places a call that must not
  // happen, or burns an attempt to prove the same answer.
  if (row.status === "policy_blocked" && !isRetryableBlock(row.errorState ?? undefined)) {
    res.status(409).json({
      error: `This call was blocked by ${row.errorState ?? "policy"} — that is a decision, not a delay. Resolve it (record consent, clear suppression, raise the attempt limit) before retrying.`,
      code: "POLICY_NOT_RETRYABLE",
    });
    return;
  }

  const queued = await enqueueCallForLead({
    businessId: BUSINESS_ID,
    leadId: row.leadId,
    idempotencyKey: `retry_${row.id}`,
    source: "console",
  });
  if (!queued) { res.status(404).json({ error: "Lead not found" }); return; }
  const dispatch = await dispatchQueuedCall({ businessId: BUSINESS_ID, callId: queued.call.id });
  const current = dispatch.call ?? queued.call;
  if (dispatch.outcome !== "started") {
    res.status(409).json({
      ...StartCallResponse.parse(await getCallDto(current)),
      outcome_detail: dispatch.outcome,
      error: dispatch.message ?? "The retry could not be started.",
    });
    return;
  }
  res.status(201).json(StartCallResponse.parse(await getCallDto(current)));
});

router.get("/appointments", async (_req, res): Promise<void> => {
  const req = _req;
  const BUSINESS_ID = scopedBusinessId(req);
  const rows = await db.select().from(appointmentsTable).where(and(eq(appointmentsTable.businessId, BUSINESS_ID), eq(appointmentsTable.status, "confirmed"))).orderBy(appointmentsTable.startTime);
  res.json(GetAppointmentsResponse.parse(await Promise.all(rows.map((row) => getAppointmentDto(row, BUSINESS_ID)))));
});

router.post("/appointments/availability", async (req, res): Promise<void> => {
  const BUSINESS_ID = scopedBusinessId(req);
  const body = GetAvailabilityBody.safeParse(req.body);
  if (!body.success) { res.status(400).json({ error: body.error.message }); return; }
  try {
    const slots = await getAvailabilityForBusiness(BUSINESS_ID, body.data.date.toISOString().slice(0, 10));
    res.json(GetAvailabilityResponse.parse(slots));
  } catch (error) {
    if (error instanceof AvailabilityError) {
      req.log.error({ err: error.message }, "Cal.com availability failed");
      res.status(error.statusCode).json({ error: error.message });
      return;
    }
    throw error;
  }
});

router.post("/appointments/book", async (req, res): Promise<void> => {
  const BUSINESS_ID = scopedBusinessId(req);
  if (!(await requireRoles(req, res, ["owner", "admin", "operator"]))) return;
  const body = BookAppointmentBody.safeParse(req.body);
  if (!body.success) { res.status(400).json({ error: body.error.message }); return; }
  try {
    const created = await bookAppointmentForLead({
      businessId: BUSINESS_ID,
      leadId: body.data.lead_id,
      slotStart: new Date(body.data.slot_start),
      slotEnd: new Date(body.data.slot_end),
      source: "console",
    });
    res.status(201).json(BookAppointmentResponse.parse(await getAppointmentDto(created, BUSINESS_ID)));
  } catch (error) {
    if (error instanceof BookingError) {
      req.log.error({ err: error.message, leadId: body.data.lead_id }, "Cal.com booking failed");
      res.status(error.statusCode).json({ error: error.message });
      return;
    }
    throw error;
  }
});

/**
 * Pilot setup checklist. The console shows this on the Today screen and a
 * dedicated setup panel; `ready_for_live_calls: false` means POST
 * /calls/start and the automatic intake path both refuse to dial.
 */
router.get("/onboarding/checklist", async (req, res): Promise<void> => {
  const BUSINESS_ID = scopedBusinessId(req);
  const business = await getBusiness(BUSINESS_ID);
  res.json(buildOnboardingChecklist(business));
});

router.get("/business-settings", async (_req, res): Promise<void> => {
  const req = _req;
  const BUSINESS_ID = scopedBusinessId(req);
  let business = await getBusiness(BUSINESS_ID);
  if (!business && demoSeedEnabled()) {
    await ensureDemoSeedIfEnabled();
    business = await getBusiness(BUSINESS_ID);
  }
  if (!business) { res.status(503).json({ error: "Business setup is not ready" }); return; }
  res.json(GetBusinessSettingsResponse.parse(businessSettingsDto(business)));
});

router.patch("/business-settings", async (req, res): Promise<void> => {
  const BUSINESS_ID = scopedBusinessId(req);
  if (!(await requireRoles(req, res, ["owner", "admin"]))) return;
  const body = UpdateBusinessSettingsBody.safeParse(req.body);
  if (!body.success) { res.status(400).json({ error: body.error.message }); return; }
  // A quiet-hours value the gate can't parse used to be saved and then
  // silently ignored, so "9pm-8am" meant "call at any hour". Reject it here.
  if (body.data.quiet_hours !== undefined) {
    const problem = validateQuietHours(body.data.quiet_hours);
    if (problem) { res.status(400).json({ error: problem }); return; }
  }
  // An email the alert sender cannot deliver to is worse than none: reject it
  // here. An empty string means "clear it", same as null.
  let notifyEmail: string | null | undefined;
  if (body.data.notify_email !== undefined) {
    const trimmed = body.data.notify_email === null ? "" : body.data.notify_email.trim();
    if (trimmed && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      res.status(400).json({ error: "notify_email must be a valid email address." });
      return;
    }
    notifyEmail = trimmed || null;
  }
  let businessName: string | undefined;
  if (body.data.name !== undefined) {
    const trimmedName = body.data.name.trim();
    if (!trimmedName) {
      res.status(400).json({ error: "Business name cannot be empty." });
      return;
    }
    businessName = trimmedName;
  }
  const escalationRules =
    body.data.escalation_rules !== undefined ? body.data.escalation_rules.trim() : undefined;

  let calBookingUrl: string | null | undefined;
  if (body.data.cal_booking_url !== undefined) {
    const trimmedUrl = body.data.cal_booking_url === null ? "" : body.data.cal_booking_url.trim();
    if (trimmedUrl) {
      const validated = safeHttpsUrl(trimmedUrl);
      if (!validated) {
        res.status(400).json({ error: "Cal.com booking link must be a valid https:// URL." });
        return;
      }
      calBookingUrl = validated;
    } else {
      calBookingUrl = null;
    }
  }

  let retellApiKeyEncrypted: string | null | undefined;
  if (body.data.retell_api_key !== undefined) {
    const trimmedKey = body.data.retell_api_key === null ? "" : body.data.retell_api_key.trim();
    retellApiKeyEncrypted = trimmedKey ? encryptCredential(trimmedKey) : null;
  }

  let calApiKeyEncrypted: string | null | undefined;
  if (body.data.cal_api_key !== undefined) {
    const trimmedKey = body.data.cal_api_key === null ? "" : body.data.cal_api_key.trim();
    calApiKeyEncrypted = trimmedKey ? encryptCredential(trimmedKey) : null;
  }

  const normalizeOptionalText = (value: string | null | undefined) => {
    if (value === undefined) return undefined;
    if (value === null) return null;
    const trimmed = value.trim();
    return trimmed || null;
  };

  const [updated] = await db.update(businessesTable).set({
    name: businessName,
    market: body.data.market,
    timezone: body.data.timezone,
    phoneNumber: body.data.phone_number !== undefined ? body.data.phone_number.trim() : undefined,
    transferNumber: body.data.transfer_number,
    outboundFromNumber: normalizeOptionalText(body.data.outbound_from_number),
    retellAgentId: normalizeOptionalText(body.data.retell_agent_id),
    retellApiKeyEncrypted,
    calEventTypeId: normalizeOptionalText(body.data.cal_event_type_id),
    calBookingUrl,
    calApiKeyEncrypted,
    projectName: body.data.project_name,
    approvedFaq: body.data.approved_faq,
    qualificationQuestions: body.data.qualification_questions,
    escalationRules,
    recordingDisclosure: body.data.recording_disclosure,
    aiDisclosure: body.data.ai_disclosure,
    quietHours: body.data.quiet_hours,
    maxCallAttempts: body.data.max_call_attempts,
    vertical: body.data.vertical,
    notifyEmail,
    serviceAreaZips: body.data.service_area_zips,
    pricingPolicy: body.data.pricing_policy,
    updatedAt: new Date(),
  }).where(eq(businessesTable.id, BUSINESS_ID)).returning();
  if (!updated) { res.status(404).json({ error: "Business not found" }); return; }
  res.json(UpdateBusinessSettingsResponse.parse(businessSettingsDto(updated)));
});

router.post("/business-settings/intake-secret/rotate", async (req, res): Promise<void> => {
  const BUSINESS_ID = scopedBusinessId(req);
  if (!(await requireRoles(req, res, ["owner", "admin"]))) return;
  const secret = generateIntakeSecret();
  const hint = maskSecretValue(secret) ?? "••••••••";
  const rotatedAt = new Date();
  const [updated] = await db
    .update(businessesTable)
    .set({
      intakeWebhookSecret: encryptCredential(secret),
      intakeWebhookSecretHash: hashSecret(secret),
      intakeWebhookSecretHint: hint,
      intakeWebhookSecretUpdatedAt: rotatedAt,
      updatedAt: rotatedAt,
    })
    .where(eq(businessesTable.id, BUSINESS_ID))
    .returning();
  if (!updated) { res.status(404).json({ error: "Business not found" }); return; }
  await db.insert(activitiesTable).values({
    id: id("activity"),
    businessId: BUSINESS_ID,
    type: "policy",
    title: "Intake webhook secret rotated",
    detail: "A new workspace-scoped lead intake secret was generated (hashed & encrypted at rest). Previous secrets for this workspace are no longer accepted.",
  });
  res.json(
    RotateIntakeWebhookSecretResponse.parse({
      secret,
      hint,
      updated_at: rotatedAt.toISOString(),
      business_id: updated.id,
      webhook_path: "/api/webhooks/intake",
    }),
  );
});

router.get("/contacts/consent-audit", async (req, res): Promise<void> => {
  const BUSINESS_ID = scopedBusinessId(req);
  const business = await getBusiness(BUSINESS_ID);
  if (!business) { res.status(404).json({ error: "Business not found" }); return; }

  const [contacts, leads, suppressions] = await Promise.all([
    db.select().from(contactsTable).where(eq(contactsTable.businessId, BUSINESS_ID)),
    db
      .select({
        contactId: leadsTable.contactId,
        source: leadsTable.source,
        createdAt: leadsTable.createdAt,
      })
      .from(leadsTable)
      .where(eq(leadsTable.businessId, BUSINESS_ID))
      .orderBy(desc(leadsTable.createdAt)),
    db
      .select({
        phone: suppressionsTable.phone,
        reason: suppressionsTable.reason,
        createdAt: suppressionsTable.createdAt,
      })
      .from(suppressionsTable)
      .where(eq(suppressionsTable.businessId, BUSINESS_ID))
      .orderBy(desc(suppressionsTable.createdAt)),
  ]);

  const leadSourceByContact = new Map<string, string>();
  for (const l of leads) {
    if (!leadSourceByContact.has(l.contactId)) {
      leadSourceByContact.set(l.contactId, l.source);
    }
  }
  const suppressionByPhone = new Map<string, string>();
  for (const s of suppressions) {
    const norm = normalizePhone(s.phone);
    if (!suppressionByPhone.has(norm)) {
      suppressionByPhone.set(norm, s.reason);
    }
  }

  const records = contacts.map((c) => {
    const status =
      c.consentStatus === "valid" || c.consentStatus === "revoked"
        ? c.consentStatus
        : ("unknown" as const);
    return {
      contact_id: c.id,
      name: c.name,
      phone: c.phone,
      email: c.email ?? null,
      timezone: c.timezone ?? null,
      consent_status: status,
      consent_source: c.consentSource ?? null,
      consent_at: iso(c.consentAt ?? null),
      consent_evidence: c.consentEvidence ?? null,
      suppressed_at: iso(c.suppressedAt ?? null),
      suppression_reason: suppressionByPhone.get(normalizePhone(c.phone)) ?? null,
      lead_source: leadSourceByContact.get(c.id) ?? null,
    };
  });

  const generatedAt = new Date().toISOString();
  const report = GetConsentAuditResponse.parse({
    business_id: business.id,
    business_name: business.name,
    generated_at: generatedAt,
    total_contacts: records.length,
    valid_consent_count: records.filter((r) => r.consent_status === "valid").length,
    revoked_count: records.filter((r) => r.consent_status === "revoked").length,
    unknown_count: records.filter((r) => r.consent_status === "unknown").length,
    records,
  });

  if (req.query.format === "csv") {
    const headers = [
      "contact_id",
      "name",
      "phone",
      "email",
      "timezone",
      "consent_status",
      "consent_source",
      "consent_at_utc",
      "consent_evidence",
      "suppressed_at_utc",
      "suppression_reason",
      "lead_source",
    ];
    const lines = [
      headers.join(","),
      ...report.records.map((row) =>
        [
          row.contact_id,
          row.name,
          row.phone,
          row.email,
          row.timezone,
          row.consent_status,
          row.consent_source,
          row.consent_at,
          row.consent_evidence,
          row.suppressed_at,
          row.suppression_reason,
          row.lead_source,
        ]
          .map(escapeCsvCell)
          .join(","),
      ),
    ];
    const dayStamp = generatedAt.slice(0, 10);
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="leadsprint-tcpa-consent-audit-${dayStamp}.csv"`,
    );
    res.send(lines.join("\r\n"));
    return;
  }

  res.json(report);
});

router.get("/team", async (req, res): Promise<void> => {
  const BUSINESS_ID = scopedBusinessId(req);
  const business = await getBusiness(BUSINESS_ID);
  if (!business) { res.status(404).json({ error: "Business not found" }); return; }
  const currentUserRole = await resolveRole(req);
  const members = await db
    .select()
    .from(usersTable)
    .where(eq(usersTable.businessId, BUSINESS_ID));
  const invitations = await db
    .select()
    .from(workspaceInvitationsTable)
    .where(eq(workspaceInvitationsTable.businessId, BUSINESS_ID))
    .orderBy(desc(workspaceInvitationsTable.createdAt));

  res.json(
    GetTeamResponse.parse({
      business_id: business.id,
      business_name: business.name,
      clerk_org_id: business.clerkOrgId ?? null,
      current_user_role: currentUserRole,
      members: members.map((member) => ({
        id: member.id,
        name: member.name,
        email: member.email,
        role: normalizeRole(member.role),
        last_login_at: iso(member.lastLoginAt),
        is_current_user: member.id === (req.leadSprintUserId ?? USER_ID),
      })),
      invitations: invitations.map((inv) => ({
        id: inv.id,
        email: inv.email,
        role: normalizeRole(inv.role),
        status: inv.status === "accepted" || inv.status === "revoked" ? inv.status : "pending",
        invited_by: inv.invitedBy,
        created_at: inv.createdAt.toISOString(),
      })),
    }),
  );
});

router.post("/team/invitations", async (req, res): Promise<void> => {
  const BUSINESS_ID = scopedBusinessId(req);
  if (!(await requireRoles(req, res, ["owner", "admin"]))) return;
  const body = InviteTeamMemberBody.safeParse(req.body);
  if (!body.success) { res.status(400).json({ error: body.error.message }); return; }
  const normalizedEmail = body.data.email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
    res.status(400).json({ error: "Please enter a valid email address." });
    return;
  }
  const [existingMember] = await db
    .select({ id: usersTable.id })
    .from(usersTable)
    .where(and(eq(usersTable.businessId, BUSINESS_ID), sql`lower(${usersTable.email}) = ${normalizedEmail}`))
    .limit(1);
  if (existingMember) {
    res.status(409).json({ error: "This email is already an active member of this workspace." });
    return;
  }

  const inviterId = req.leadSprintUserId ?? USER_ID;
  const [inviter] = await db
    .select({ name: usersTable.name, email: usersTable.email })
    .from(usersTable)
    .where(eq(usersTable.id, inviterId))
    .limit(1);
  const invitedBy = inviter?.name || inviter?.email || "Workspace admin";

  const [existingInvite] = await db
    .select()
    .from(workspaceInvitationsTable)
    .where(
      and(
        eq(workspaceInvitationsTable.businessId, BUSINESS_ID),
        sql`lower(${workspaceInvitationsTable.email}) = ${normalizedEmail}`,
      ),
    )
    .limit(1);

  let invitation: typeof workspaceInvitationsTable.$inferSelect;
  if (existingInvite) {
    const [updated] = await db
      .update(workspaceInvitationsTable)
      .set({
        role: body.data.role,
        status: "pending",
        invitedBy,
        createdAt: new Date(),
        acceptedAt: null,
      })
      .where(eq(workspaceInvitationsTable.id, existingInvite.id))
      .returning();
    invitation = updated;
  } else {
    const [created] = await db
      .insert(workspaceInvitationsTable)
      .values({
        id: id("invite"),
        businessId: BUSINESS_ID,
        email: normalizedEmail,
        role: body.data.role,
        invitedBy,
        status: "pending",
      })
      .returning();
    invitation = created;
  }

  const business = await getBusiness(BUSINESS_ID);
  const signUpUrl = `${resolveReturnBaseUrl(req)}/sign-up`;
  Promise.resolve()
    .then(() =>
      sendBusinessAlertEmail(
        normalizedEmail,
        `You're invited to ${business?.name ?? "LeadSprint"} as ${body.data.role}`,
        [
          `${invitedBy} invited you to join ${business?.name ?? "LeadSprint"} as a workspace ${body.data.role}.`,
          `Sign in or create your account with ${normalizedEmail} at ${signUpUrl} to join automatically.`,
        ],
      ),
    )
    .catch((err) => req.log?.warn?.({ err }, "Team invitation email could not be sent"));

  res.status(201).json(
    InviteTeamMemberResponse.parse({
      id: invitation.id,
      email: invitation.email,
      role: normalizeRole(invitation.role),
      status: "pending",
      invited_by: invitation.invitedBy,
      created_at: invitation.createdAt.toISOString(),
    }),
  );
});

router.delete("/team/invitations/:id", async (req, res): Promise<void> => {
  const BUSINESS_ID = scopedBusinessId(req);
  if (!(await requireRoles(req, res, ["owner", "admin"]))) return;
  const params = RevokeTeamInvitationParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: params.error.message }); return; }
  const [updated] = await db
    .update(workspaceInvitationsTable)
    .set({ status: "revoked" })
    .where(
      and(
        eq(workspaceInvitationsTable.id, params.data.id),
        eq(workspaceInvitationsTable.businessId, BUSINESS_ID),
      ),
    )
    .returning({ id: workspaceInvitationsTable.id });
  if (!updated) { res.status(404).json({ error: "Invitation not found" }); return; }
  res.sendStatus(204);
});

router.patch("/team/members/:id", async (req, res): Promise<void> => {
  const BUSINESS_ID = scopedBusinessId(req);
  const callerRole = await requireRoles(req, res, ["owner", "admin"]);
  if (!callerRole) return;
  const params = UpdateTeamMemberRoleParams.safeParse(req.params);
  const body = UpdateTeamMemberRoleBody.safeParse(req.body);
  if (!params.success) { res.status(400).json({ error: params.error.message }); return; }
  if (!body.success) { res.status(400).json({ error: body.error.message }); return; }

  const [target] = await db
    .select()
    .from(usersTable)
    .where(and(eq(usersTable.id, params.data.id), eq(usersTable.businessId, BUSINESS_ID)))
    .limit(1);
  if (!target) { res.status(404).json({ error: "Team member not found" }); return; }

  if (body.data.role === "owner" && callerRole !== "owner") {
    res.status(403).json({ error: "Only an existing workspace owner can grant the owner role." });
    return;
  }
  if (target.role === "owner" && body.data.role !== "owner") {
    const owners = await db
      .select({ id: usersTable.id })
      .from(usersTable)
      .where(and(eq(usersTable.businessId, BUSINESS_ID), eq(usersTable.role, "owner")));
    if (owners.length <= 1) {
      res.status(400).json({ error: "Workspace must keep at least one owner." });
      return;
    }
  }

  const [updated] = await db
    .update(usersTable)
    .set({ role: body.data.role })
    .where(and(eq(usersTable.id, params.data.id), eq(usersTable.businessId, BUSINESS_ID)))
    .returning();

  res.json(
    UpdateTeamMemberRoleResponse.parse({
      id: updated.id,
      name: updated.name,
      email: updated.email,
      role: normalizeRole(updated.role),
      last_login_at: iso(updated.lastLoginAt),
      is_current_user: updated.id === (req.leadSprintUserId ?? USER_ID),
    }),
  );
});

router.delete("/team/members/:id", async (req, res): Promise<void> => {
  const BUSINESS_ID = scopedBusinessId(req);
  if (!(await requireRoles(req, res, ["owner", "admin"]))) return;
  const params = RemoveTeamMemberParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: params.error.message }); return; }

  if (params.data.id === (req.leadSprintUserId ?? USER_ID)) {
    res.status(400).json({ error: "You cannot remove your own account from the workspace." });
    return;
  }
  const [target] = await db
    .select()
    .from(usersTable)
    .where(and(eq(usersTable.id, params.data.id), eq(usersTable.businessId, BUSINESS_ID)))
    .limit(1);
  if (!target) { res.status(404).json({ error: "Team member not found" }); return; }
  if (target.role === "owner") {
    res.status(400).json({ error: "Demote this owner before removing them from the workspace." });
    return;
  }

  await db
    .delete(usersTable)
    .where(and(eq(usersTable.id, params.data.id), eq(usersTable.businessId, BUSINESS_ID)));
  res.sendStatus(204);
});

router.get("/billing", async (req, res): Promise<void> => {
  const BUSINESS_ID = scopedBusinessId(req);
  const role = await resolveRole(req);
  const overview = await buildBillingOverview(BUSINESS_ID, role);
  if (!overview) { res.status(404).json({ error: "Business not found" }); return; }
  res.json(GetBillingResponse.parse(overview));
});

router.patch("/billing/limits", async (req, res): Promise<void> => {
  const BUSINESS_ID = scopedBusinessId(req);
  const role = await requireRoles(req, res, ["owner", "admin"]);
  if (!role) return;
  const body = UpdateBillingLimitsBody.safeParse(req.body);
  if (!body.success) { res.status(400).json({ error: body.error.message }); return; }

  const business = await getBusiness(BUSINESS_ID);
  if (!business) { res.status(404).json({ error: "Business not found" }); return; }

  const planTier = normalizePlanTier(business.planTier);
  const planMaxMinutes = PLAN_INCLUDED_MINUTES[planTier];

  if (body.data.monthly_minute_cap !== undefined) {
    const requestedCap = Math.round(body.data.monthly_minute_cap);
    if (requestedCap > planMaxMinutes) {
      res.status(403).json({
        error: `Your ${planTier} plan includes up to ${planMaxMinutes.toLocaleString()} voice minutes/month. Upgrade your plan in Billing to raise the cap.`,
      });
      return;
    }
  }
  if (body.data.enforce_minute_cap === false) {
    res.status(403).json({
      error: `Hard minute stops cannot be disabled on self-managed plans (${planTier}). Upgrade your plan to increase your monthly allocation.`,
    });
    return;
  }

  const updates: Partial<typeof businessesTable.$inferInsert> = { updatedAt: new Date() };
  if (body.data.monthly_minute_cap !== undefined) {
    updates.monthlyMinuteCap = Math.round(body.data.monthly_minute_cap);
  }
  if (body.data.enforce_minute_cap !== undefined) {
    updates.enforceMinuteCap = body.data.enforce_minute_cap;
  }
  const [updated] = await db
    .update(businessesTable)
    .set(updates)
    .where(eq(businessesTable.id, BUSINESS_ID))
    .returning({ id: businessesTable.id });
  if (!updated) { res.status(404).json({ error: "Business not found" }); return; }

  const overview = await buildBillingOverview(BUSINESS_ID, role);
  res.json(UpdateBillingLimitsResponse.parse(overview));
});

router.post("/billing/checkout", async (req, res): Promise<void> => {
  const BUSINESS_ID = scopedBusinessId(req);
  if (!(await requireRoles(req, res, ["owner", "admin"]))) return;
  const body = CreateBillingCheckoutBody.safeParse(req.body);
  if (!body.success) { res.status(400).json({ error: body.error.message }); return; }
  const business = await getBusiness(BUSINESS_ID);
  if (!business) { res.status(404).json({ error: "Business not found" }); return; }
  if (!hasStripeConfig()) {
    res.status(409).json({
      error: "Stripe billing is not configured on this server yet. Set STRIPE_SECRET_KEY and STRIPE_PRICE_* environment variables to enable checkout.",
    });
    return;
  }
  const [user] = await db
    .select({ email: usersTable.email })
    .from(usersTable)
    .where(eq(usersTable.id, req.leadSprintUserId ?? USER_ID))
    .limit(1);
  try {
    const session = await createStripeCheckoutSession({
      businessId: business.id,
      businessName: business.name,
      customerEmail: user?.email,
      stripeCustomerId: business.stripeCustomerId,
      planTier: body.data.plan_tier,
      returnBaseUrl: resolveReturnBaseUrl(req),
    });
    res.json(CreateBillingCheckoutResponse.parse(session));
  } catch (err) {
    const message = err instanceof Error ? err.message : "Could not create Stripe checkout session.";
    res.status(502).json({ error: message });
  }
});

router.post("/billing/portal", async (req, res): Promise<void> => {
  const BUSINESS_ID = scopedBusinessId(req);
  if (!(await requireRoles(req, res, ["owner", "admin"]))) return;
  const business = await getBusiness(BUSINESS_ID);
  if (!business) { res.status(404).json({ error: "Business not found" }); return; }
  if (!hasStripeConfig()) {
    res.status(409).json({
      error: "Stripe billing is not configured on this server yet. Set STRIPE_SECRET_KEY to enable the Stripe Customer Portal.",
    });
    return;
  }
  if (!business.stripeCustomerId) {
    res.status(400).json({
      error: "No Stripe customer record is linked to this workspace yet. Complete checkout for a plan first.",
    });
    return;
  }
  try {
    const session = await createStripePortalSession({
      stripeCustomerId: business.stripeCustomerId,
      returnBaseUrl: resolveReturnBaseUrl(req),
    });
    res.json(CreateBillingPortalResponse.parse(session));
  } catch (err) {
    const message = err instanceof Error ? err.message : "Could not open Stripe customer portal.";
    res.status(502).json({ error: message });
  }
});

router.get("/activity", async (req, res): Promise<void> => {
  const BUSINESS_ID = scopedBusinessId(req);
  const rawQuery: Record<string, unknown> = { ...req.query };
  if (typeof rawQuery.unresolved === "string") {
    rawQuery.unresolved = rawQuery.unresolved === "true";
  }
  const query = GetActivityQueryParams.safeParse(rawQuery);
  if (!query.success) { res.status(400).json({ error: query.error.message }); return; }
  const filters = [eq(activitiesTable.businessId, BUSINESS_ID)];
  if (query.data.type) {
    filters.push(eq(activitiesTable.type, query.data.type));
  }
  if (query.data.unresolved === true) {
    filters.push(isNull(activitiesTable.resolvedAt));
  }
  const rows = await db
    .select()
    .from(activitiesTable)
    .where(and(...filters))
    .orderBy(desc(activitiesTable.createdAt))
    .limit(query.data.limit ?? 8);
  res.json(GetActivityResponse.parse(rows.map(activityDto)));
});

router.post("/activity/:id/resolve", async (req, res): Promise<void> => {
  const BUSINESS_ID = scopedBusinessId(req);
  if (!(await requireRoles(req, res, ["owner", "admin", "operator"]))) return;
  const params = ResolveActivityParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: params.error.message }); return; }

  const [actor] = await db
    .select({ name: usersTable.name, email: usersTable.email })
    .from(usersTable)
    .where(eq(usersTable.id, req.leadSprintUserId ?? USER_ID))
    .limit(1);
  const resolvedBy = actor?.name || actor?.email || "Operator";

  const [updated] = await db
    .update(activitiesTable)
    .set({ resolvedAt: new Date(), resolvedBy })
    .where(and(eq(activitiesTable.id, params.data.id), eq(activitiesTable.businessId, BUSINESS_ID)))
    .returning();
  if (!updated) { res.status(404).json({ error: "Activity not found" }); return; }
  res.json(ResolveActivityResponse.parse(activityDto(updated)));
});

router.post("/activity/:id/reopen", async (req, res): Promise<void> => {
  const BUSINESS_ID = scopedBusinessId(req);
  if (!(await requireRoles(req, res, ["owner", "admin", "operator"]))) return;
  const params = ReopenActivityParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: params.error.message }); return; }

  const [updated] = await db
    .update(activitiesTable)
    .set({ resolvedAt: null, resolvedBy: null })
    .where(and(eq(activitiesTable.id, params.data.id), eq(activitiesTable.businessId, BUSINESS_ID)))
    .returning();
  if (!updated) { res.status(404).json({ error: "Activity not found" }); return; }
  res.json(ReopenActivityResponse.parse(activityDto(updated)));
});

router.get("/today", async (_req, res): Promise<void> => {
  const req = _req;
  const BUSINESS_ID = scopedBusinessId(req);
  const [business] = await db.select().from(businessesTable).where(eq(businessesTable.id, BUSINESS_ID));

  const [leadMetrics] = await db
    .select({
      newLeads: sql<number>`count(*) filter (where ${leadsTable.status} = 'new')::int`,
      hotLeads: sql<number>`count(*) filter (where ${leadsTable.score} = 'hot')::int`,
    })
    .from(leadsTable)
    .where(eq(leadsTable.businessId, BUSINESS_ID));

  const [callMetrics] = await db
    .select({
      callsInProgress: sql<number>`count(*) filter (where ${callsTable.status} = 'in_progress')::int`,
      failedCalls: sql<number>`count(*) filter (where ${callsTable.status} in ('failed', 'uncertain'))::int`,
    })
    .from(callsTable)
    .where(eq(callsTable.businessId, BUSINESS_ID));

  // "Today" means the business's own calendar day, not the last 24 hours
  // and not all of history: the metric below counts only appointments
  // starting inside it, so a booking for next month cannot show up as a
  // booking today.
  const dayLabel = new Intl.DateTimeFormat("en-CA", {
    timeZone: business?.timezone ?? "UTC",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  const [todayAppointments, appointments] = await Promise.all([
    db
      .select({ id: appointmentsTable.id })
      .from(appointmentsTable)
      .where(
        and(
          eq(appointmentsTable.businessId, BUSINESS_ID),
          eq(appointmentsTable.status, "confirmed"),
          sql`to_char(${appointmentsTable.startTime} AT TIME ZONE ${business?.timezone ?? "UTC"}, 'YYYY-MM-DD') = ${dayLabel}`,
        ),
      ),
    db
      .select()
      .from(appointmentsTable)
      .where(and(eq(appointmentsTable.businessId, BUSINESS_ID), eq(appointmentsTable.status, "confirmed")))
      .orderBy(appointmentsTable.startTime),
  ]);

  const activities = await db
    .select()
    .from(activitiesTable)
    .where(eq(activitiesTable.businessId, BUSINESS_ID))
    .orderBy(desc(activitiesTable.createdAt))
    .limit(8);

  const upcoming = await Promise.all(appointments.map((row) => getAppointmentDto(row, BUSINESS_ID)));

  const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  const [recentMessages] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(activitiesTable)
    .where(
      and(
        eq(activitiesTable.businessId, BUSINESS_ID),
        eq(activitiesTable.type, "message"),
        isNull(activitiesTable.resolvedAt),
        gte(activitiesTable.createdAt, weekAgo),
      ),
    );

  const market = business?.market === "IN" ? "IN" : "US";
  const warnings = [
    ...(hasRetellConfigForMarket(market, {
      apiKey: decryptCredential(business?.retellApiKeyEncrypted),
      agentId: business?.retellAgentId,
      fromNumber: business?.outboundFromNumber,
    })
      ? []
      : ["Retell live calling is not configured; calls stay in safe demo mode"]),
    ...(hasCalConfig(business) ? [] : ["Cal.com live booking is not configured; availability stays simulated"]),
    ...(business?.market === "IN" && !hasTwilioRoute("IN") ? ["India telephony route is not configured"] : []),
    ...(business?.market !== "IN" && !hasTwilioRoute("US") ? ["US telephony route is not configured"] : []),
  ];

  res.json(GetTodayResponse.parse({
    date_label: new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: business?.timezone ?? "UTC" }).format(new Date()),
    metrics: {
      new_leads: leadMetrics?.newLeads ?? 0,
      calls_in_progress: callMetrics?.callsInProgress ?? 0,
      hot_leads: leadMetrics?.hotLeads ?? 0,
      appointments_today: todayAppointments.length,
      failed_calls: callMetrics?.failedCalls ?? 0,
      unresolved_messages: recentMessages?.count ?? 0,
    },
    setup_warnings: warnings,
    upcoming,
    recent_activity: activities.map(activityDto),
  }));
});

router.get("/reports/weekly", async (_req, res): Promise<void> => {
  const req = _req;
  const BUSINESS_ID = scopedBusinessId(req);
  const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  const [business] = await db.select().from(businessesTable).where(eq(businessesTable.id, BUSINESS_ID));

  const [callStats] = await db
    .select({
      callsAttempted: sql<number>`count(*)::int`,
      callsConnected: sql<number>`count(*) filter (where ${callsTable.status} in ('completed', 'in_progress'))::int`,
      transferredCount: sql<number>`count(*) filter (where ${callsTable.transferred} = true)::int`,
      failedActions: sql<number>`count(*) filter (where ${callsTable.status} in ('failed', 'uncertain'))::int`,
      totalDurationSeconds: sql<number>`coalesce(sum(${callsTable.durationSeconds}), 0)::int`,
    })
    .from(callsTable)
    .where(and(eq(callsTable.businessId, BUSINESS_ID), gte(callsTable.createdAt, weekAgo)));

  const [leadStats] = await db
    .select({
      leadsReceived: sql<number>`count(*)::int`,
      qualifiedLeads: sql<number>`count(*) filter (where ${leadsTable.status} in ('qualified', 'booked'))::int`,
    })
    .from(leadsTable)
    .where(and(eq(leadsTable.businessId, BUSINESS_ID), gte(leadsTable.createdAt, weekAgo)));

  const [apptStats] = await db
    .select({
      appointmentsBooked: sql<number>`count(*)::int`,
    })
    .from(appointmentsTable)
    .where(and(eq(appointmentsTable.businessId, BUSINESS_ID), gte(appointmentsTable.startTime, weekAgo)));

  const callsAttempted = callStats?.callsAttempted ?? 0;
  const transferredCount = callStats?.transferredCount ?? 0;
  const durationSeconds = callStats?.totalDurationSeconds ?? 0;
  const voiceMinutes = Number((durationSeconds / 60).toFixed(2));
  const transferRate = callsAttempted > 0 ? transferredCount / callsAttempted : 0;

  const windowFmt = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: business?.timezone ?? "UTC" });

  res.json(GetWeeklyReportResponse.parse({
    period_label: `${windowFmt.format(weekAgo)} – ${windowFmt.format(new Date())} · pilot report`,
    leads_received: leadStats?.leadsReceived ?? 0,
    calls_attempted: callsAttempted,
    calls_connected: callStats?.callsConnected ?? 0,
    qualified_leads: leadStats?.qualifiedLeads ?? 0,
    appointments_booked: apptStats?.appointmentsBooked ?? 0,
    transfer_rate: transferRate,
    failed_actions: callStats?.failedActions ?? 0,
    voice_minutes: voiceMinutes,
    estimated_provider_cost: Number((voiceMinutes * voiceCostPerMinute()).toFixed(2)),
  }));
});

router.get("/usage", async (_req, res): Promise<void> => {
  const req = _req;
  const BUSINESS_ID = scopedBusinessId(req);
  // Monthly period row, created at zero on first use — the label comes
  // from the row's own periodStart, so it can never drift from the
  // numbers the way the old hard-coded "September 2026" did.
  const [usage, business] = await Promise.all([
    getCurrentUsageRow(db, BUSINESS_ID),
    getBusiness(BUSINESS_ID),
  ]);
  res.json(GetUsageResponse.parse({ period_label: periodLabel(usage.periodStart), voice_minutes: Number(usage?.voiceMinutes ?? 0), included_minutes: business?.monthlyMinuteCap ?? 300, sms_count: usage?.smsCount ?? 0, booking_count: usage?.bookingCount ?? 0, estimated_cost: Number(usage?.estimatedCost ?? 0) }));
});

router.use(
  createMultiBusinessRouter({
    scopedBusinessId,
    ensureDemoSeedIfEnabled,
  }),
);

export default router;
