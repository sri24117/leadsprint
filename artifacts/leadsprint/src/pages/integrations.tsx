import { useState } from "react";
import { Link } from "wouter";
import {
  ArrowUpRight,
  Bot,
  CalendarDays,
  Check,
  CheckCircle2,
  Code2,
  Copy,
  KeyRound,
  Loader2,
  Play,
  Plug,
  Settings2,
  ShieldCheck,
  Unplug,
  Webhook,
  Wrench,
  X,
} from "lucide-react";
import { useGetBusinessSettings } from "@workspace/api-client-react";
import {
  useDisconnectIntegration,
  useIntegrations,
  useSaveIntegration,
  useSimulateIntake,
  useTestIntegration,
  type BusinessIntegration,
  type SimulateIntakeResult,
} from "@/lib/multiBusinessApi";
import {
  Badge,
  Button,
  ErrorState,
  Field,
  Input,
  PageHeader,
  Section,
  Skeleton,
  StatusBadge,
} from "@/components/common";

interface WebhookTemplate {
  id: string;
  name: string;
  category: string;
  verticalHint: string;
  authMode: string;
  summary: string;
  steps: string[];
  buildPayload: (businessId: string, projectName: string) => Record<string, unknown>;
}

const WEBHOOK_TEMPLATES: WebhookTemplate[] = [
  {
    id: "meta_lead_ads",
    name: "Meta Lead Ads",
    category: "Paid Ads",
    verticalHint: "Real Estate & Home Services",
    authMode: "HMAC signature (or x-leadsprint-key via Zapier/Make)",
    summary:
      "Capture instant Facebook & Instagram Lead Ad submissions with verbatim TCPA disclaimer evidence and form ID verification.",
    steps: [
      "In Meta Business Suite, add an explicit TCPA phone consent checkbox to your Instant Form.",
      "Route new leadgen events via Zapier, Make, or your Meta Graph webhook bridge to the intake endpoint below.",
      "Include form_id, consent_given: true, and the verbatim consent_text shown on the form — LeadSprint stores it in your TCPA consent audit log.",
    ],
    buildPayload: (businessId, projectName) => ({
      business_id: businessId,
      source: "meta_lead_ads",
      campaign: projectName,
      form_id: "meta_form_2026_spring",
      consent_given: true,
      consent_text:
        "By submitting, I agree to receive automated and AI-assisted calls from this business regarding my enquiry.",
      field_data: [
        { name: "full_name", values: ["Jordan Alvarez"] },
        { name: "phone_number", values: ["+15125550144"] },
        { name: "email", values: ["jordan@example.com"] },
        { name: "zip_code", values: ["78701"] },
        { name: "service_needed", values: ["AC not cooling"] },
      ],
    }),
  },
  {
    id: "google_lsa",
    name: "Google LSA",
    category: "Paid Ads",
    verticalHint: "Home Services & Local SMBs",
    authMode: "HMAC signature + x-webhook-timestamp + x-event-id",
    summary:
      "Connect Google Local Services Ads message & booking leads for sub-60-second speed-to-lead qualification.",
    steps: [
      "Connect Google Local Services Ads via Zapier, Make, or your LSA API poller.",
      "Map lead_id to event_id (or x-event-id header) so duplicate polls are safely deduplicated.",
      "Pass customer_name, phone_number, job_type, and postal_code — LeadSprint automatically checks your service-area ZIPs.",
    ],
    buildPayload: (businessId) => ({
      business_id: businessId,
      source: "google_lsa",
      lead_id: "lsa_987654321",
      customer_name: "Taylor Brooks",
      phone_number: "+15125550172",
      job_type: "ac_repair",
      postal_code: "78704",
      notes: "Upstairs AC blowing warm air since this morning",
      consent_status: "valid",
      consent_source: "google_lsa:message_lead",
    }),
  },
  {
    id: "zapier_make",
    name: "Zapier & Make",
    category: "No-Code Automation",
    verticalHint: "Any Web Form / CRM",
    authMode: "x-leadsprint-signature (or x-leadsprint-key when enabled)",
    summary:
      "Drop-in Webhooks by Zapier / Make HTTP module template for Typeform, Webflow, Gravity Forms, or custom landing pages.",
    steps: [
      "Add a Webhooks by Zapier 'POST' action (or Make HTTP 'Make a request' module) pointing to the Intake URL.",
      "Set Payload Type to JSON and include headers x-webhook-timestamp (current UNIX timestamp) and x-event-id (unique submission ID).",
      "Sign the JSON body with your workspace intake secret (or pass x-leadsprint-key when key auth is enabled for no-code senders).",
    ],
    buildPayload: (businessId, projectName) => ({
      business_id: businessId,
      source: "zapier",
      campaign: projectName,
      first_name: "Casey",
      last_name: "Morgan",
      phone: "+19175550166",
      email: "casey.morgan@example.com",
      location: "Brooklyn",
      consent_status: "valid",
      consent_source: "webflow:contact_form",
      consent_text: "I consent to receive follow-up phone calls regarding my enquiry.",
    }),
  },
  {
    id: "hubspot",
    name: "HubSpot",
    category: "CRM",
    verticalHint: "Real Estate & Home Services",
    authMode: "HMAC signature + HubSpot Workflow Webhook",
    summary:
      "Trigger LeadSprint directly from a HubSpot Contact Workflow when a new inbound enquiry arrives.",
    steps: [
      "Create a HubSpot Contact-based Workflow triggered by form submission or lead status = New.",
      "Add a 'Send a webhook' (POST) action targeting the Intake URL below.",
      "Send the native HubSpot properties object alongside your business_id and consent_source property.",
    ],
    buildPayload: (businessId) => ({
      business_id: businessId,
      source: "hubspot",
      objectId: "40192831",
      properties: {
        firstname: "Alex",
        lastname: "Rivera",
        phone: "+16465550155",
        email: "alex.rivera@example.com",
        city: "Austin",
        zip: "78702",
        message: "Looking for a 3-bed townhome in East Austin",
      },
      consent_status: "valid",
      consent_source: "hubspot:inbound_form",
    }),
  },
  {
    id: "follow_up_boss",
    name: "Follow Up Boss",
    category: "Real Estate CRM",
    verticalHint: "Real Estate",
    authMode: "HMAC signature + FUB / Zapier Bridge",
    summary:
      "Receive real-estate buyer and seller enquiries directly from Follow Up Boss person + property payloads.",
    steps: [
      "Forward Follow Up Boss 'peopleCreated' webhook events (or Zillow/Realtor.com leads routed through FUB) to the Intake URL.",
      "LeadSprint natively extracts person.name, person.phones[0].value, person.emails[0].value, and property details (street, city, price, type).",
      "Ensure consent_status and consent_source reflect your portal lead disclosure before live calling.",
    ],
    buildPayload: (businessId) => ({
      business_id: businessId,
      source: "follow_up_boss",
      campaign: "Zillow Premier Agent",
      person: {
        firstName: "Morgan",
        lastName: "Chen",
        phones: [{ value: "+19175550133", type: "mobile" }],
        emails: [{ value: "morgan.chen@example.com" }],
      },
      property: {
        street: "245 Berry St",
        city: "Brooklyn",
        type: "Condo",
        price: 975000,
      },
      consent_status: "valid",
      consent_source: "follow_up_boss:zillow_inquiry",
    }),
  },
  {
    id: "servicetitan_hcp",
    name: "ServiceTitan & Housecall Pro",
    category: "Home Services FSM",
    verticalHint: "HVAC, Plumbing & Electrical",
    authMode: "HMAC signature + FSM Webhook / Zapier",
    summary:
      "Connect ServiceTitan or Housecall Pro customer intake events with automatic emergency classification and ZIP service-area checks.",
    steps: [
      "Configure a webhook or Zapier/Make flow on new ServiceTitan booking/lead requests or Housecall Pro lead events.",
      "LeadSprint natively parses customer, address/location ZIP, jobType, and summary/work_description fields.",
      "Emergency keywords (no cooling, gas smell, burst pipe) automatically notify your Emergency Alert Email and prioritize callback.",
    ],
    buildPayload: (businessId) => ({
      business_id: businessId,
      source: "servicetitan",
      jobType: "plumbing",
      summary: "Main water shutoff leaking under kitchen sink",
      customer: {
        name: "Samira Patel",
        phone: "+15125550188",
        email: "samira.patel@example.com",
      },
      address: {
        street: "1408 Congress Ave",
        city: "Austin",
        zip: "78701",
      },
      consent_status: "valid",
      consent_source: "servicetitan:web_booking_request",
    }),
  },
];

const CATEGORY_TABS: Array<{ id: string; label: string }> = [
  { id: "all", label: "All Connectors" },
  { id: "voice_agent", label: "Voice & AI Agents" },
  { id: "calendar", label: "Calendar & Booking" },
  { id: "crm", label: "CRM & Field Service" },
  { id: "lead_source", label: "Lead Sources" },
  { id: "automation", label: "Automation & Alerts" },
];

const CATEGORY_LABELS: Record<BusinessIntegration["category"], string> = {
  voice_agent: "Voice & AI",
  calendar: "Calendar",
  crm: "CRM / FSM",
  lead_source: "Lead Source",
  automation: "Automation",
};

function errorMessage(err: unknown, fallback: string): string {
  const data = (err as { data?: { error?: string } })?.data;
  if (data?.error) return data.error;
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}

export default function IntegrationsPage() {
  const settings = useGetBusinessSettings();
  const integrationsQuery = useIntegrations();
  const saveIntegration = useSaveIntegration();
  const disconnectIntegration = useDisconnectIntegration();
  const testIntegration = useTestIntegration();
  const simulateIntake = useSimulateIntake();

  const [viewMode, setViewMode] = useState<"connectors" | "webhooks">("connectors");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [editing, setEditing] = useState<BusinessIntegration | null>(null);
  const [accountIdDraft, setAccountIdDraft] = useState("");
  const [webhookUrlDraft, setWebhookUrlDraft] = useState("");
  const [apiSecretDraft, setApiSecretDraft] = useState("");
  const [clearSecret, setClearSecret] = useState(false);
  const [testingKey, setTestingKey] = useState<string | null>(null);
  const [simResult, setSimResult] = useState<SimulateIntakeResult | null>(null);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const [selectedTemplateId, setSelectedTemplateId] = useState<string>(WEBHOOK_TEMPLATES[0].id);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  if (settings.isLoading || integrationsQuery.isLoading) {
    return (
      <div className="space-y-4">
        <PageHeader eyebrow="Manage" title="Integrations & Agent Connectors" />
        <Skeleton className="h-28 w-full" />
        <Skeleton className="h-80 w-full" />
      </div>
    );
  }

  if (settings.isError || !settings.data || integrationsQuery.isError || !integrationsQuery.data) {
    return (
      <div className="space-y-5">
        <PageHeader eyebrow="Manage" title="Integrations & Agent Connectors" />
        <ErrorState
          retry={() => {
            settings.refetch();
            integrationsQuery.refetch();
          }}
        />
      </div>
    );
  }

  const business = settings.data;
  const { integrations, connected_count, can_manage } = integrationsQuery.data;

  const filteredIntegrations =
    categoryFilter === "all"
      ? integrations
      : integrations.filter((item) => item.category === categoryFilter);

  const openConnector = (item: BusinessIntegration) => {
    setFeedback(null);
    setEditing(item);
    setAccountIdDraft(item.external_account_id ?? "");
    setWebhookUrlDraft(item.webhook_url ?? "");
    setApiSecretDraft("");
    setClearSecret(false);
  };

  const handleSaveConnector = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setFeedback(null);
    saveIntegration.mutate(
      {
        providerKey: editing.provider_key,
        data: {
          status: "connected",
          external_account_id: accountIdDraft.trim() || null,
          webhook_url: editing.supports_webhook_url ? webhookUrlDraft.trim() || null : undefined,
          api_secret: apiSecretDraft.trim() || undefined,
          clear_secret: clearSecret || undefined,
        },
      },
      {
        onSuccess: (saved) => {
          setEditing(null);
          setFeedback({
            type: "ok",
            text: `Connected ${saved.display_name} for ${business.name}.`,
          });
          settings.refetch();
        },
        onError: (err) => {
          setFeedback({ type: "err", text: errorMessage(err, "Could not save integration.") });
        },
      },
    );
  };

  const handleDisconnect = (item: BusinessIntegration) => {
    setFeedback(null);
    disconnectIntegration.mutate(item.provider_key, {
      onSuccess: () => {
        if (editing?.provider_key === item.provider_key) setEditing(null);
        setFeedback({ type: "ok", text: `Disconnected ${item.display_name}.` });
        settings.refetch();
      },
      onError: (err) => {
        setFeedback({ type: "err", text: errorMessage(err, "Could not disconnect integration.") });
      },
    });
  };

  const handleTestConnector = (item: BusinessIntegration) => {
    setFeedback(null);
    setTestingKey(item.provider_key);
    testIntegration.mutate(item.provider_key, {
      onSuccess: (res) => {
        setFeedback({ type: res.ok ? "ok" : "err", text: res.message });
      },
      onError: (err) => {
        setFeedback({
          type: "err",
          text: errorMessage(err, `Could not test ${item.display_name}.`),
        });
      },
      onSettled: () => setTestingKey(null),
    });
  };

  const handleSimulateLead = () => {
    setFeedback(null);
    setSimResult(null);
    const samplePayload = activeTemplate.buildPayload(
      business.id,
      business.project_name || "Inbound Campaign",
    );
    simulateIntake.mutate(
      { template_id: activeTemplate.id, payload: samplePayload },
      {
        onSuccess: (res) => {
          setSimResult(res);
          setFeedback({
            type: "ok",
            text: `Simulated ${activeTemplate.name} lead "${res.normalized_name}" (${res.normalized_phone}) — routed to ${res.routed_agent_name ?? "default queue"}.`,
          });
        },
        onError: (err) => {
          setFeedback({
            type: "err",
            text: errorMessage(err, "Could not run live intake simulation."),
          });
        },
      },
    );
  };

  const activeTemplate =
    WEBHOOK_TEMPLATES.find((item) => item.id === selectedTemplateId) ?? WEBHOOK_TEMPLATES[0];
  const webhookUrl = `${window.location.origin}/api/webhooks/intake`;
  const payloadJson = JSON.stringify(
    activeTemplate.buildPayload(business.id, business.project_name || "Inbound Campaign"),
    null,
    2,
  );
  const compactJson = JSON.stringify(
    activeTemplate.buildPayload(business.id, business.project_name || "Inbound Campaign"),
  );
  const curlExample = `TS=$(date +%s)
BODY='${compactJson}'
SIG=$(printf '%s' "$BODY" | openssl dgst -sha256 -hmac "YOUR_WORKSPACE_INTAKE_SECRET" | awk '{print $2}')
curl -X POST "${webhookUrl}" \\
  -H "Content-Type: application/json" \\
  -H "x-webhook-timestamp: $TS" \\
  -H "x-event-id: ${activeTemplate.id}_$TS" \\
  -H "x-leadsprint-signature: sha256=$SIG" \\
  -d "$BODY"`;

  const copyText = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((curr) => (curr === key ? null : curr)), 2000);
    } catch {
      // Clipboard unavailable
    }
  };

  return (
    <div className="animate-rise-in space-y-6">
      <PageHeader
        eyebrow={business.name}
        title="Integrations & Agent Connectors"
        description="Connect each business's voice AI engines, calendars, CRMs, field-service platforms, and lead-source webhooks in complete tenant isolation."
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href="/workspace/agents"
              className="inline-flex items-center gap-2 rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--card))] px-3.5 py-2 text-xs font-bold hover:bg-[hsl(var(--muted))]"
            >
              <Bot size={14} /> AI Agents Studio
            </Link>
            <Link
              href="/workspace/business-settings"
              className="inline-flex items-center gap-2 rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--card))] px-3.5 py-2 text-xs font-bold hover:bg-[hsl(var(--muted))]"
              data-testid="link-manage-intake-secret"
            >
              <KeyRound size={14} /> Manage intake secret
            </Link>
          </div>
        }
      />

      {feedback && (
        <div
          role={feedback.type === "err" ? "alert" : "status"}
          className={`flex items-center gap-2 rounded-xl border px-4 py-3 text-sm font-medium ${
            feedback.type === "err"
              ? "border-[hsl(var(--destructive))/0.4] bg-[hsl(var(--destructive))/0.08] text-[hsl(var(--destructive))]"
              : "border-[#23875b]/35 bg-[#23875b]/10 text-[#23875b]"
          }`}
        >
          <CheckCircle2 size={15} className="shrink-0" />
          <span>{feedback.text}</span>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[hsl(var(--border))] pb-3">
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Integrations sections">
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === "connectors"}
            onClick={() => setViewMode("connectors")}
            data-testid="tab-view-connectors"
            className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-bold transition-colors ${
              viewMode === "connectors"
                ? "bg-[hsl(var(--primary))] text-[hsl(var(--primary-foreground))]"
                : "border border-[hsl(var(--border))] bg-[hsl(var(--card))] text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]"
            }`}
          >
            <Plug size={14} />
            Connected Stack ({connected_count}/{integrations.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === "webhooks"}
            onClick={() => setViewMode("webhooks")}
            data-testid="tab-view-webhooks"
            className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-bold transition-colors ${
              viewMode === "webhooks"
                ? "bg-[hsl(var(--primary))] text-[hsl(var(--primary-foreground))]"
                : "border border-[hsl(var(--border))] bg-[hsl(var(--card))] text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]"
            }`}
          >
            <Webhook size={14} />
            Inbound Webhook Templates (6)
          </button>
        </div>
        <span className="text-xs text-[hsl(var(--muted-foreground))]">
          Tenant ID: <code className="font-mono font-semibold text-[hsl(var(--foreground))]">{business.id}</code>
        </span>
      </div>

      {viewMode === "connectors" ? (
        <div className="space-y-5">
          {editing && (
            <Section
              title={`Configure ${editing.display_name}`}
              description={`${editing.description} ${editing.docs_hint}`}
              action={
                <Button type="button" size="sm" variant="quiet" onClick={() => setEditing(null)}>
                  <X size={14} /> Close
                </Button>
              }
            >
              <form onSubmit={handleSaveConnector} className="mt-4 space-y-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  {editing.supports_account_id && (
                    <Field label={editing.account_id_label}>
                      <Input
                        value={accountIdDraft}
                        onChange={(e) => setAccountIdDraft(e.target.value)}
                        placeholder={editing.account_id_placeholder}
                        data-testid="input-integration-account-id"
                      />
                    </Field>
                  )}
                  {editing.supports_webhook_url && (
                    <Field label="Outbound HTTPS Webhook URL (optional)">
                      <Input
                        type="url"
                        value={webhookUrlDraft}
                        onChange={(e) => setWebhookUrlDraft(e.target.value)}
                        placeholder="https://hooks.example.com/leadsprint"
                        data-testid="input-integration-webhook-url"
                      />
                    </Field>
                  )}
                  {editing.supports_secret && (
                    <Field
                      label={
                        editing.has_secret
                          ? `${editing.secret_label} (saved: ${editing.secret_hint ?? "encrypted"})`
                          : editing.secret_label
                      }
                    >
                      <Input
                        type="password"
                        value={apiSecretDraft}
                        onChange={(e) => {
                          setApiSecretDraft(e.target.value);
                          setClearSecret(false);
                        }}
                        placeholder={
                          editing.has_secret
                            ? "Leave blank to keep existing encrypted key"
                            : "Paste API key or token (encrypted at rest)"
                        }
                        data-testid="input-integration-secret"
                      />
                    </Field>
                  )}
                </div>

                {editing.supports_secret && editing.has_secret && (
                  <label className="flex items-center gap-2 text-xs text-[hsl(var(--muted-foreground))]">
                    <input
                      type="checkbox"
                      checked={clearSecret}
                      onChange={(e) => setClearSecret(e.target.checked)}
                    />
                    Clear stored encrypted credential
                  </label>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[hsl(var(--border))] pt-4">
                  {editing.status === "connected" ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="quiet"
                      className="text-[hsl(var(--destructive))]"
                      onClick={() => handleDisconnect(editing)}
                      disabled={disconnectIntegration.isPending}
                    >
                      <Unplug size={13} /> Disconnect
                    </Button>
                  ) : (
                    <span className="text-xs text-[hsl(var(--muted-foreground))]">
                      Credentials are encrypted with AES-256-GCM and isolated to {business.name}.
                    </span>
                  )}
                  <div className="flex gap-2">
                    <Button type="button" variant="secondary" onClick={() => setEditing(null)}>
                      Cancel
                    </Button>
                    <Button
                      type="submit"
                      variant="primary"
                      disabled={saveIntegration.isPending}
                      data-testid="button-save-integration"
                    >
                      {saveIntegration.isPending ? (
                        <Loader2 size={14} className="animate-spin" />
                      ) : (
                        <Plug size={14} />
                      )}
                      Save & connect
                    </Button>
                  </div>
                </div>
              </form>
            </Section>
          )}

          <div className="flex flex-wrap gap-2">
            {CATEGORY_TABS.map((tab) => {
              const active = categoryFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setCategoryFilter(tab.id)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                    active
                      ? "bg-[hsl(var(--primary))/0.12] text-[hsl(var(--primary))]"
                      : "border border-[hsl(var(--border))] bg-[hsl(var(--card))] text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]"
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {filteredIntegrations.map((item) => {
              const isConnected = item.status === "connected";
              return (
                <article
                  key={item.provider_key}
                  data-testid={`connector-card-${item.provider_key}`}
                  className={`flex flex-col justify-between rounded-xl border p-4 transition-all ${
                    isConnected
                      ? "border-[#23875b]/40 bg-[hsl(var(--card))]"
                      : "border-[hsl(var(--border))] bg-[hsl(var(--card))]"
                  }`}
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-bold text-[hsl(var(--foreground))]">
                          {item.display_name}
                        </h3>
                        <p className="mt-0.5 text-xs font-medium text-[hsl(var(--primary))]">
                          {item.vertical_hint}
                        </p>
                      </div>
                      <StatusBadge
                        status={isConnected ? "success" : "neutral"}
                        label={isConnected ? "Connected" : "Not connected"}
                      />
                    </div>

                    <p className="mt-2.5 text-xs leading-5 text-[hsl(var(--muted-foreground))]">
                      {item.description}
                    </p>

                    <div className="mt-3 flex flex-wrap items-center gap-1.5">
                      <Badge>{CATEGORY_LABELS[item.category]}</Badge>
                      <Badge>{item.direction}</Badge>
                      {item.has_secret && (
                        <span className="inline-flex items-center gap-1 rounded-md border border-[hsl(var(--border))] px-2 py-0.5 font-mono text-xs text-[hsl(var(--muted-foreground))]">
                          <KeyRound size={10} /> {item.secret_hint ?? "encrypted"}
                        </span>
                      )}
                    </div>

                    {item.external_account_id && (
                      <p className="mt-2.5 truncate font-mono text-xs text-[hsl(var(--muted-foreground))]">
                        ID: {item.external_account_id}
                      </p>
                    )}
                  </div>

                  <div className="mt-4 flex items-center justify-between gap-2 border-t border-[hsl(var(--border))] pt-3">
                    <span className="inline-flex items-center gap-1 text-xs text-[hsl(var(--muted-foreground))]">
                      {item.category === "calendar" ? (
                        <CalendarDays size={12} />
                      ) : item.category === "voice_agent" ? (
                        <Bot size={12} />
                      ) : (
                        <ShieldCheck size={12} />
                      )}
                      Per-business isolated
                    </span>
                    {can_manage && (
                      <div className="flex items-center gap-1.5">
                        {isConnected && (
                          <Button
                            type="button"
                            size="sm"
                            variant="quiet"
                            disabled={testingKey === item.provider_key}
                            onClick={() => handleTestConnector(item)}
                            data-testid={`button-test-${item.provider_key}`}
                          >
                            {testingKey === item.provider_key ? (
                              <Loader2 size={12} className="animate-spin" />
                            ) : (
                              <Play size={11} />
                            )}
                            Test
                          </Button>
                        )}
                        <Button
                          type="button"
                          size="sm"
                          variant={isConnected ? "secondary" : "primary"}
                          onClick={() => openConnector(item)}
                          data-testid={`button-configure-${item.provider_key}`}
                        >
                          <Settings2 size={12} />
                          {isConnected ? "Configure" : "Connect"}
                        </Button>
                      </div>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          <Section
            title="Workspace intake endpoint"
            description="All inbound lead sources post to this single tenant-isolated endpoint with HMAC-SHA256 signing, fresh timestamp verification (±5 min), and replay deduplication."
            action={
              business.intake_webhook_secret_configured ? (
                <StatusBadge
                  status="success"
                  label={`Secret active (${business.intake_webhook_secret_hint ?? "set"})`}
                />
              ) : (
                <StatusBadge status="warning" label="Generate secret in Settings" />
              )
            }
          >
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <div className="flex items-center justify-between gap-2 rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--muted))/0.35] px-3 py-2.5">
                <div className="min-w-0">
                  <p className="text-xs font-bold uppercase tracking-wider text-[hsl(var(--muted-foreground))]">
                    POST Endpoint
                  </p>
                  <code className="block truncate font-mono text-xs font-semibold" data-testid="text-integrations-url">
                    {webhookUrl}
                  </code>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => copyText("url", webhookUrl)}
                  data-testid="button-copy-integrations-url"
                >
                  {copiedKey === "url" ? <Check size={12} /> : <Copy size={12} />}
                  {copiedKey === "url" ? "Copied" : "Copy"}
                </Button>
              </div>
              <div className="flex items-center justify-between gap-2 rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--muted))/0.35] px-3 py-2.5">
                <div className="min-w-0">
                  <p className="text-xs font-bold uppercase tracking-wider text-[hsl(var(--muted-foreground))]">
                    Tenant business_id
                  </p>
                  <code className="block truncate font-mono text-xs font-semibold">{business.id}</code>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => copyText("bid", business.id)}
                >
                  {copiedKey === "bid" ? <Check size={12} /> : <Copy size={12} />}
                  {copiedKey === "bid" ? "Copied" : "Copy"}
                </Button>
              </div>
            </div>
          </Section>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" role="tablist" aria-label="Lead source integrations">
            {WEBHOOK_TEMPLATES.map((item) => {
              const isSelected = item.id === activeTemplate.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => setSelectedTemplateId(item.id)}
                  data-testid={`tab-integration-${item.id}`}
                  className={`rounded-xl border p-4 text-left transition-all ${
                    isSelected
                      ? "border-[hsl(var(--primary))] bg-[hsl(var(--primary))/0.06] shadow-sm"
                      : "border-[hsl(var(--border))] bg-[hsl(var(--card))] hover:bg-[hsl(var(--muted))/0.4]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-[hsl(var(--foreground))]">{item.name}</span>
                    <Badge>{item.category}</Badge>
                  </div>
                  <p className="mt-1.5 text-xs font-medium text-[hsl(var(--primary))]">
                    {item.verticalHint}
                  </p>
                  <p className="mt-1.5 text-xs leading-5 text-[hsl(var(--muted-foreground))]">
                    {item.summary}
                  </p>
                </button>
              );
            })}
          </div>

          <Section
            title={`${activeTemplate.name} setup guide`}
            description={activeTemplate.summary}
            action={
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[hsl(var(--muted-foreground))]">
                  <ShieldCheck size={14} className="text-[#23875b]" />
                  Native adapter active
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="primary"
                  disabled={simulateIntake.isPending}
                  onClick={handleSimulateLead}
                  data-testid="button-simulate-intake"
                >
                  {simulateIntake.isPending ? (
                    <Loader2 size={13} className="animate-spin" />
                  ) : (
                    <Play size={12} />
                  )}
                  Send live test lead
                </Button>
              </div>
            }
          >
            <div className="mt-4 space-y-5">
              {simResult && (
                <div
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#23875b]/35 bg-[#23875b]/8 px-4 py-3 text-xs"
                  data-testid="panel-sim-result"
                >
                  <div className="space-y-0.5">
                    <p className="font-bold text-[#142b36]">
                      Test lead created: {simResult.normalized_name} ({simResult.normalized_phone})
                    </p>
                    <p className="text-[hsl(var(--muted-foreground))]">
                      Source: <code className="font-mono">{simResult.source}</code> · Urgency:{" "}
                      <strong className="capitalize">{simResult.urgency}</strong> · Consent:{" "}
                      <strong>{simResult.consent_status}</strong>
                      {simResult.routed_agent_name ? ` · Agent: ${simResult.routed_agent_name}` : ""}
                      {simResult.out_of_area ? " · Flagged out of service area" : ""}
                    </p>
                  </div>
                  <Link
                    href="/workspace/leads"
                    className="inline-flex items-center gap-1 font-bold text-[hsl(var(--primary))] hover:underline"
                  >
                    Open in Leads <ArrowUpRight size={13} />
                  </Link>
                </div>
              )}
              <div className="rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--muted))/0.25] p-4">
                <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[hsl(var(--muted-foreground))]">
                  <Wrench size={13} /> Configuration steps
                </p>
                <ol className="mt-2.5 list-decimal space-y-2 pl-5 text-sm text-[hsl(var(--foreground))]">
                  {activeTemplate.steps.map((step) => (
                    <li key={step} className="leading-6">
                      {step}
                    </li>
                  ))}
                </ol>
                <p className="mt-3 text-xs text-[hsl(var(--muted-foreground))]">
                  <strong>Auth headers:</strong> {activeTemplate.authMode} · Required timestamp header:{" "}
                  <code className="font-mono">x-webhook-timestamp</code> · Replay dedup header:{" "}
                  <code className="font-mono">x-event-id</code>
                </p>
              </div>

              <div className="grid gap-4 lg:grid-cols-2">
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[hsl(var(--muted-foreground))]">
                      <Webhook size={13} /> Native JSON payload template
                    </p>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => copyText("payload", payloadJson)}
                      data-testid="button-copy-payload-template"
                    >
                      {copiedKey === "payload" ? <Check size={12} /> : <Copy size={12} />}
                      {copiedKey === "payload" ? "Copied JSON" : "Copy JSON"}
                    </Button>
                  </div>
                  <pre
                    className="max-h-80 overflow-auto rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--muted))/0.5] p-3.5 font-mono text-xs leading-5 text-[hsl(var(--foreground))]"
                    data-testid="code-payload-template"
                  >
                    {payloadJson}
                  </pre>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[hsl(var(--muted-foreground))]">
                      <Code2 size={13} /> Signed cURL test command
                    </p>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => copyText("curl", curlExample)}
                      data-testid="button-copy-curl-template"
                    >
                      {copiedKey === "curl" ? <Check size={12} /> : <Copy size={12} />}
                      {copiedKey === "curl" ? "Copied cURL" : "Copy cURL"}
                    </Button>
                  </div>
                  <pre
                    className="max-h-80 overflow-auto rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--muted))/0.5] p-3.5 font-mono text-xs leading-5 text-[hsl(var(--foreground))]"
                    data-testid="code-curl-template"
                  >
                    {curlExample}
                  </pre>
                </div>
              </div>
            </div>
          </Section>
        </div>
      )}
    </div>
  );
}
