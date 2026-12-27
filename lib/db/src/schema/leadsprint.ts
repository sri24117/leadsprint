import {
  boolean,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const businessesTable = pgTable("businesses", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  market: text("market").notNull().default("US"),
  timezone: text("timezone").notNull().default("America/New_York"),
  phoneNumber: text("phone_number").notNull(),
  transferNumber: text("transfer_number").notNull(),
  recordingDisclosure: boolean("recording_disclosure").notNull().default(true),
  aiDisclosure: boolean("ai_disclosure").notNull().default(true),
  quietHours: text("quiet_hours").notNull().default("21:00–08:00"),
  maxCallAttempts: integer("max_call_attempts").notNull().default(2),
  suppressionEnabled: boolean("suppression_enabled").notNull().default(true),
  projectName: text("project_name").notNull(),
  servicesOrPropertyTypes: text("services_or_property_types").array().notNull().default([]),
  approvedFaq: text("approved_faq").notNull().default(""),
  qualificationQuestions: text("qualification_questions").array().notNull().default([]),
  escalationRules: text("escalation_rules").notNull().default("Transfer questions outside approved business information to a human."),
  calEventTypeId: text("cal_event_type_id"),
  retellAgentId: text("retell_agent_id"),
  // Which industry profile this workspace runs (see the api-server's
  // lib/verticals). Real estate is the original behaviour and the default.
  vertical: text("vertical").notNull().default("real_estate"),
  // Where instant emergency-lead emails go (home services). Optional.
  notifyEmail: text("notify_email"),
  // ZIP entries the business serves: exact 5-digit ZIPs or 3-4 digit
  // prefixes. Empty means "no service-area check".
  serviceAreaZips: jsonb("service_area_zips").$type<string[]>().notNull().default([]),
  // Exact wording the voice agent may use about cost (e.g. a diagnostic fee).
  // When unset the agent says a technician will confirm the cost.
  pricingPolicy: text("pricing_policy"),
  // Per-tenant HMAC/API secret for POST /api/webhooks/intake so multiple pilot
  // clients never share a single global secret. Stored hashed (SHA-256) and
  // AES-256-GCM encrypted in DB; only a masked hint is returned on reads.
  intakeWebhookSecret: text("intake_webhook_secret"),
  intakeWebhookSecretHash: text("intake_webhook_secret_hash"),
  intakeWebhookSecretHint: text("intake_webhook_secret_hint"),
  intakeWebhookSecretUpdatedAt: timestamp("intake_webhook_secret_updated_at", { withTimezone: true }),
  // Per-tenant telephony & calendar isolation so Client A and Client B never
  // share an outbound caller ID, Retell agent, or Cal.com calendar/API key.
  outboundFromNumber: text("outbound_from_number"),
  calBookingUrl: text("cal_booking_url"),
  retellApiKeyEncrypted: text("retell_api_key_encrypted"),
  calApiKeyEncrypted: text("cal_api_key_encrypted"),
  // Optional Clerk Organization ID for multi-user team workspaces.
  clerkOrgId: text("clerk_org_id"),
  // Plan tier, monthly voice minute cap, and Stripe billing state.
  planTier: text("plan_tier").notNull().default("pilot"),
  monthlyMinuteCap: integer("monthly_minute_cap").notNull().default(300),
  enforceMinuteCap: boolean("enforce_minute_cap").notNull().default(true),
  billingStatus: text("billing_status").notNull().default("active"),
  stripeCustomerId: text("stripe_customer_id"),
  stripeSubscriptionId: text("stripe_subscription_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export const usersTable = pgTable("users", {
  id: text("id").primaryKey(),
  businessId: text("business_id").notNull().references(() => businessesTable.id),
  name: text("name").notNull(),
  email: text("email").notNull(),
  role: text("role").notNull().default("owner"),
  lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
});

export const workspaceInvitationsTable = pgTable("workspace_invitations", {
  id: text("id").primaryKey(),
  businessId: text("business_id").notNull().references(() => businessesTable.id),
  email: text("email").notNull(),
  role: text("role").notNull().default("operator"),
  invitedBy: text("invited_by").notNull(),
  status: text("status").notNull().default("pending"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  acceptedAt: timestamp("accepted_at", { withTimezone: true }),
}, (table) => ({
  businessEmailUnique: uniqueIndex("workspace_invitations_business_email_unique").on(table.businessId, table.email),
}));

export const contactsTable = pgTable("contacts", {
  id: text("id").primaryKey(),
  businessId: text("business_id").notNull().references(() => businessesTable.id),
  name: text("name").notNull(),
  phone: text("phone").notNull(),
  email: text("email"),
  preferredLanguage: text("preferred_language").notNull().default("en"),
  // Launch gate: a contact is NOT callable until someone records why it is
  // lawful to call them. The old default ("valid") meant any row created by
  // intake or CSV import became callable with no evidence at all, so the
  // default is now "unknown" and the policy gate blocks it. Valid values:
  // unknown | valid | revoked.
  consentStatus: text("consent_status").notNull().default("unknown"),
  // Evidence for the consent decision: where it came from (e.g.
  // "web_form:listing-enquiry", "csv:2026-09-16 seller list", "verbal") and
  // when it was captured. Both are required before consent may be "valid".
  consentSource: text("consent_source"),
  consentAt: timestamp("consent_at", { withTimezone: true }),
  // The consent wording the person actually saw (for example a Meta lead
  // form's disclaimer), kept as evidence alongside the source and time.
  consentEvidence: text("consent_evidence"),
  suppressedAt: timestamp("suppressed_at", { withTimezone: true }),
  // Called-party IANA timezone, derived from the phone number's area code
  // at intake (see lib/areaCodeTimezones.ts). NULL means "we couldn't
  // determine it" — the policy gate blocks rather than guessing, since
  // quiet-hours law is defined by the recipient's local time, not the
  // business's.
  timezone: text("timezone"),
});

export const leadsTable = pgTable("leads", {
  id: text("id").primaryKey(),
  businessId: text("business_id").notNull().references(() => businessesTable.id),
  contactId: text("contact_id").notNull().references(() => contactsTable.id),
  source: text("source").notNull().default("manual"),
  campaign: text("campaign").notNull().default("Pilot campaign"),
  project: text("project").notNull(),
  propertyType: text("property_type").notNull(),
  budgetMin: numeric("budget_min"),
  budgetMax: numeric("budget_max"),
  budgetLabel: text("budget_label").notNull(),
  location: text("location").notNull(),
  timeline: text("timeline").notNull(),
  qualificationStatus: text("qualification_status").notNull().default("New enquiry"),
  intentScore: integer("intent_score").notNull().default(50),
  score: text("score").notNull().default("warm"),
  nextAction: text("next_action").notNull().default("Call lead"),
  status: text("status").notNull().default("new"),
  // Industry-specific answers (service type, problem, ZIP...). The keys come
  // from the workspace's vertical profile; real estate keeps using the legacy
  // columns above and leaves this empty.
  details: jsonb("details").$type<Record<string, string | number | boolean>>().notNull().default({}),
  // Kept as a column (not inside `details`) so it can be filtered and sorted.
  urgency: text("urgency"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export const callsTable = pgTable("calls", {
  id: text("id").primaryKey(),
  businessId: text("business_id").notNull().references(() => businessesTable.id),
  contactId: text("contact_id").notNull().references(() => contactsTable.id),
  leadId: text("lead_id").notNull().references(() => leadsTable.id),
  provider: text("provider").notNull().default("Retell"),
  providerCallId: text("provider_call_id"),
  idempotencyKey: text("idempotency_key").notNull(),
  status: text("status").notNull().default("queued"),
  startedAt: timestamp("started_at", { withTimezone: true }),
  endedAt: timestamp("ended_at", { withTimezone: true }),
  durationSeconds: integer("duration_seconds"),
  summary: text("summary").notNull().default("Call queued for the approved qualification script."),
  outcome: text("outcome").notNull().default("Queued"),
  transcript: text("transcript"),
  recordingUrl: text("recording_url"),
  transferred: boolean("transferred").notNull().default(false),
  booked: boolean("booked").notNull().default(false),
  errorState: text("error_state"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => ({
  // Provider call ids are only unique within a tenant: two workspaces may
  // legitimately hold the same provider id (separate Twilio subaccounts,
  // stub/dev ids), and a global constraint would make the second business's
  // insert fail — while a global index is exactly what a cross-tenant
  // webhook lookup would scan. Always scope by business_id.
  providerCallUnique: uniqueIndex("calls_provider_call_unique").on(table.businessId, table.provider, table.providerCallId),
  idempotencyUnique: uniqueIndex("calls_business_idempotency_unique").on(table.businessId, table.idempotencyKey),
}));

export const appointmentsTable = pgTable("appointments", {
  id: text("id").primaryKey(),
  businessId: text("business_id").notNull().references(() => businessesTable.id),
  contactId: text("contact_id").notNull().references(() => contactsTable.id),
  leadId: text("lead_id").notNull().references(() => leadsTable.id),
  serviceOrProperty: text("service_or_property").notNull(),
  startTime: timestamp("start_time", { withTimezone: true }).notNull(),
  endTime: timestamp("end_time", { withTimezone: true }).notNull(),
  timezone: text("timezone").notNull(),
  calendarProvider: text("calendar_provider").notNull().default("Cal.com"),
  externalId: text("external_id").notNull(),
  status: text("status").notNull().default("confirmed"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => ({
  calendarExternalUnique: uniqueIndex("appointments_calendar_external_unique").on(table.businessId, table.calendarProvider, table.externalId),
}));

export const activitiesTable = pgTable("activities", {
  id: text("id").primaryKey(),
  businessId: text("business_id").notNull().references(() => businessesTable.id),
  type: text("type").notNull(),
  title: text("title").notNull(),
  detail: text("detail").notNull(),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  resolvedBy: text("resolved_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const usageTable = pgTable("usage", {
  id: text("id").primaryKey(),
  businessId: text("business_id").notNull().references(() => businessesTable.id),
  periodStart: timestamp("period_start", { withTimezone: true }).notNull(),
  periodEnd: timestamp("period_end", { withTimezone: true }).notNull(),
  voiceMinutes: numeric("voice_minutes").notNull().default("0"),
  smsCount: integer("sms_count").notNull().default(0),
  bookingCount: integer("booking_count").notNull().default(0),
  estimatedCost: numeric("estimated_cost").notNull().default("0"),
});

export const suppressionsTable = pgTable("suppressions", {
  id: text("id").primaryKey(),
  businessId: text("business_id").notNull().references(() => businessesTable.id),
  phone: text("phone").notNull(),
  reason: text("reason").notNull(),
  source: text("source").notNull().default("operator"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const workflowJobsTable = pgTable("workflow_jobs", {
  id: text("id").primaryKey(),
  businessId: text("business_id").notNull().references(() => businessesTable.id),
  type: text("type").notNull(),
  idempotencyKey: text("idempotency_key").notNull(),
  status: text("status").notNull().default("queued"),
  attempts: integer("attempts").notNull().default(0),
  availableAt: timestamp("available_at", { withTimezone: true }).notNull().defaultNow(),
  lockedAt: timestamp("locked_at", { withTimezone: true }),
  lastError: text("last_error"),
}, (table) => ({
  jobIdempotencyUnique: uniqueIndex("workflow_jobs_business_idempotency_unique").on(table.businessId, table.idempotencyKey),
}));

export const providerEventsTable = pgTable("provider_events", {
  id: text("id").primaryKey(),
  businessId: text("business_id").notNull().references(() => businessesTable.id),
  provider: text("provider").notNull(),
  externalEventId: text("external_event_id").notNull(),
  payloadHash: text("payload_hash").notNull(),
  eventType: text("event_type").notNull(),
  payload: jsonb("payload").notNull().default({}),
  processedAt: timestamp("processed_at", { withTimezone: true }),
}, (table) => ({
  providerEventUnique: uniqueIndex("provider_events_provider_external_unique").on(table.businessId, table.provider, table.externalEventId),
}));

export const businessMembershipsTable = pgTable("business_memberships", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull(),
  businessId: text("business_id").notNull().references(() => businessesTable.id),
  role: text("role").notNull().default("owner"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => ({
  userBusinessUnique: uniqueIndex("business_memberships_user_business_unique").on(table.userId, table.businessId),
}));

export const businessAgentsTable = pgTable("business_agents", {
  id: text("id").primaryKey(),
  businessId: text("business_id").notNull().references(() => businessesTable.id),
  name: text("name").notNull(),
  roleType: text("role_type").notNull().default("speed_to_lead"),
  provider: text("provider").notNull().default("retell"),
  externalAgentId: text("external_agent_id"),
  voiceId: text("voice_id"),
  outboundFromNumber: text("outbound_from_number"),
  language: text("language").notNull().default("en-US"),
  status: text("status").notNull().default("active"),
  isDefault: boolean("is_default").notNull().default(false),
  routingSources: jsonb("routing_sources").$type<string[]>().notNull().default([]),
  greetingScript: text("greeting_script").notNull().default(""),
  systemPrompt: text("system_prompt").notNull().default(""),
  qualificationQuestions: jsonb("qualification_questions").$type<string[]>().notNull().default([]),
  escalationTrigger: text("escalation_trigger").notNull().default("Transfer to a human specialist when pricing, legal, or urgent safety topics come up."),
  calEventTypeId: text("cal_event_type_id"),
  maxAttempts: integer("max_attempts").notNull().default(2),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export const businessIntegrationsTable = pgTable("business_integrations", {
  id: text("id").primaryKey(),
  businessId: text("business_id").notNull().references(() => businessesTable.id),
  providerKey: text("provider_key").notNull(),
  category: text("category").notNull(),
  displayName: text("display_name").notNull(),
  direction: text("direction").notNull().default("inbound"),
  status: text("status").notNull().default("disconnected"),
  webhookUrl: text("webhook_url"),
  externalAccountId: text("external_account_id"),
  configJson: jsonb("config_json").$type<Record<string, string | number | boolean>>().notNull().default({}),
  secretEncrypted: text("secret_encrypted"),
  secretHint: text("secret_hint"),
  lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
  lastError: text("last_error"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
}, (table) => ({
  businessProviderUnique: uniqueIndex("business_integrations_business_provider_unique").on(table.businessId, table.providerKey),
}));

export const insertBusinessSchema = createInsertSchema(businessesTable);
export const insertUserSchema = createInsertSchema(usersTable);
export const insertWorkspaceInvitationSchema = createInsertSchema(workspaceInvitationsTable);
export const insertContactSchema = createInsertSchema(contactsTable);
export const insertLeadSchema = createInsertSchema(leadsTable);
export const insertCallSchema = createInsertSchema(callsTable);
export const insertAppointmentSchema = createInsertSchema(appointmentsTable);
export const insertActivitySchema = createInsertSchema(activitiesTable);
export const insertUsageSchema = createInsertSchema(usageTable);
export const insertSuppressionSchema = createInsertSchema(suppressionsTable);
export const insertWorkflowJobSchema = createInsertSchema(workflowJobsTable);
export const insertProviderEventSchema = createInsertSchema(providerEventsTable);
export const insertBusinessMembershipSchema = createInsertSchema(businessMembershipsTable);
export const insertBusinessAgentSchema = createInsertSchema(businessAgentsTable);
export const insertBusinessIntegrationSchema = createInsertSchema(businessIntegrationsTable);

export type Business = z.infer<typeof insertBusinessSchema>;
export type User = z.infer<typeof insertUserSchema>;
export type WorkspaceInvitation = z.infer<typeof insertWorkspaceInvitationSchema>;
export type Contact = z.infer<typeof insertContactSchema>;
export type Lead = z.infer<typeof insertLeadSchema>;
export type Call = z.infer<typeof insertCallSchema>;
export type Appointment = z.infer<typeof insertAppointmentSchema>;
export type BusinessMembership = z.infer<typeof insertBusinessMembershipSchema>;
export type BusinessAgent = z.infer<typeof insertBusinessAgentSchema>;
export type BusinessIntegration = z.infer<typeof insertBusinessIntegrationSchema>;