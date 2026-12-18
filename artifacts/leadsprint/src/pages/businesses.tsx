import { useState } from "react";
import { useLocation } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  Bot,
  Building2,
  CheckCircle2,
  Globe,
  Loader2,
  Phone,
  Plug,
  Plus,
  Sparkles,
  UsersRound,
  X,
} from "lucide-react";
import { setActiveBusinessId } from "@workspace/api-client-react";
import {
  useBusinesses,
  useCreateBusiness,
  type BusinessBlueprint,
} from "@/lib/multiBusinessApi";
import {
  Badge,
  Button,
  ErrorState,
  Field,
  Input,
  MetricCard,
  PageHeader,
  Section,
  Select,
  Skeleton,
  StatusBadge,
} from "@/components/common";

const TIMEZONES = [
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles",
  "America/Phoenix",
  "Asia/Kolkata",
];

function errorMessage(err: unknown, fallback: string): string {
  const data = (err as { data?: { error?: string; detail?: string } })?.data;
  if (data?.error) return data.error;
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}

export default function BusinessesPage() {
  const [, setLocation] = useLocation();
  const queryClient = useQueryClient();
  const businessesQuery = useBusinesses();
  const createBusiness = useCreateBusiness();

  const [createOpen, setCreateOpen] = useState(false);
  const [selectedBlueprint, setSelectedBlueprint] = useState<string>("real_estate_team");
  const [name, setName] = useState("");
  const [timezone, setTimezone] = useState("America/New_York");
  const [market, setMarket] = useState<"US" | "IN">("US");
  const [phoneNumber, setPhoneNumber] = useState("");
  const [transferNumber, setTransferNumber] = useState("");
  const [projectName, setProjectName] = useState("");
  const [notifyEmail, setNotifyEmail] = useState("");
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  if (businessesQuery.isLoading) {
    return (
      <div className="space-y-4">
        <PageHeader eyebrow="Portfolio" title="Businesses" />
        <div className="grid gap-4 sm:grid-cols-4">
          <Skeleton className="h-24" />
          <Skeleton className="h-24" />
          <Skeleton className="h-24" />
          <Skeleton className="h-24" />
        </div>
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (businessesQuery.isError || !businessesQuery.data) {
    return (
      <div className="space-y-5">
        <PageHeader eyebrow="Portfolio" title="Businesses" />
        <ErrorState retry={() => businessesQuery.refetch()} />
      </div>
    );
  }

  const { businesses, blueprints, active_business_id } = businessesQuery.data;
  const activeBlueprint: BusinessBlueprint | undefined =
    blueprints.find((b) => b.key === selectedBlueprint) ?? blueprints[0];

  const totalAgents = businesses.reduce((sum, b) => sum + b.active_agent_count, 0);
  const totalIntegrations = businesses.reduce((sum, b) => sum + b.connected_integrations, 0);
  const totalLeads = businesses.reduce((sum, b) => sum + b.lead_count, 0);

  const switchToBusiness = (businessId: string, destination?: string) => {
    setActiveBusinessId(businessId);
    queryClient.clear();
    if (destination) {
      setLocation(destination);
    } else {
      businessesQuery.refetch();
    }
  };

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    if (!name.trim()) {
      setFeedback({ type: "err", text: "Enter a business name to create a workspace." });
      return;
    }
    createBusiness.mutate(
      {
        name: name.trim(),
        blueprint_key: selectedBlueprint,
        vertical: activeBlueprint?.vertical ?? "real_estate",
        market,
        timezone,
        phone_number: phoneNumber.trim(),
        transfer_number: transferNumber.trim(),
        project_name: projectName.trim() || activeBlueprint?.default_project_name,
        notify_email: notifyEmail.trim() || undefined,
      },
      {
        onSuccess: (created) => {
          setCreateOpen(false);
          setName("");
          setPhoneNumber("");
          setTransferNumber("");
          setProjectName("");
          setNotifyEmail("");
          setFeedback({
            type: "ok",
            text: `Created "${created.name}" with industry blueprint, starter AI agents, and recommended integrations.`,
          });
          switchToBusiness(created.id);
        },
        onError: (err) => {
          setFeedback({ type: "err", text: errorMessage(err, "Could not create business.") });
        },
      },
    );
  };

  return (
    <div className="animate-rise-in space-y-6">
      <PageHeader
        eyebrow="Multi-Business"
        title="Business Workspaces"
        description="Manage multiple client businesses from one console — each with its own isolated AI voice agents, caller ID, calendar, CRM integrations, leads, and billing caps."
        action={
          <Button
            type="button"
            variant="primary"
            onClick={() => {
              setFeedback(null);
              setCreateOpen((open) => !open);
            }}
            data-testid="button-new-business"
          >
            {createOpen ? <X size={15} /> : <Plus size={15} />}
            {createOpen ? "Close builder" : "Add business"}
          </Button>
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

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <MetricCard label="Managed Businesses" value={String(businesses.length)} detail="Isolated tenant workspaces" icon={Building2} />
        <MetricCard label="Active AI Agents" value={String(totalAgents)} detail="Across all businesses" icon={Bot} />
        <MetricCard label="Connected Integrations" value={String(totalIntegrations)} detail="Voice, calendar & CRM" icon={Plug} />
        <MetricCard label="Total Portfolio Leads" value={String(totalLeads)} detail="Captured across workspaces" icon={UsersRound} />
      </div>

      {createOpen && (
        <Section
          title="Launch a new business workspace"
          description="Pick an industry blueprint to pre-load vertical qualification scripts, escalation rules, starter AI voice agents, and recommended CRM/calendar integrations."
        >
          <form onSubmit={handleCreate} className="mt-4 space-y-5">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-[hsl(var(--muted-foreground))]">
                1. Choose industry blueprint
              </p>
              <div className="mt-2.5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {blueprints.map((bp) => {
                  const selected = bp.key === selectedBlueprint;
                  return (
                    <button
                      key={bp.key}
                      type="button"
                      onClick={() => setSelectedBlueprint(bp.key)}
                      data-testid={`blueprint-${bp.key}`}
                      className={`rounded-xl border p-3.5 text-left transition-all ${
                        selected
                          ? "border-[hsl(var(--primary))] bg-[hsl(var(--primary))/0.06] shadow-sm"
                          : "border-[hsl(var(--border))] bg-[hsl(var(--card))] hover:bg-[hsl(var(--muted))/0.4]"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-[hsl(var(--foreground))]">
                          {bp.label}
                        </span>
                        <Badge>{bp.vertical === "home_services" ? "Trades / Clinic" : "Advisory / RE"}</Badge>
                      </div>
                      <p className="mt-1.5 text-xs leading-4 text-[hsl(var(--muted-foreground))]">
                        {bp.tagline}
                      </p>
                      <p className="mt-2 flex items-center gap-1 text-xs font-semibold text-[hsl(var(--primary))]">
                        <Sparkles size={11} />
                        {bp.starter_agents.length} starter agents · {bp.recommended_integrations.length} recommended apps
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <Field label="Business name" required>
                <Input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Summit Peak HVAC"
                  data-testid="input-business-name"
                />
              </Field>
              <Field label="Primary campaign / desk name">
                <Input
                  value={projectName}
                  onChange={(e) => setProjectName(e.target.value)}
                  placeholder={activeBlueprint?.default_project_name ?? "Inbound Lead Desk"}
                />
              </Field>
              <Field label="Timezone">
                <Select value={timezone} onChange={(e) => setTimezone(e.target.value)}>
                  {TIMEZONES.map((tz) => (
                    <option key={tz} value={tz}>
                      {tz}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Market">
                <Select
                  value={market}
                  onChange={(e) => setMarket(e.target.value === "IN" ? "IN" : "US")}
                >
                  <option value="US">United States (US)</option>
                  <option value="IN">India (IN)</option>
                </Select>
              </Field>
              <Field label="Business phone (optional)">
                <Input
                  value={phoneNumber}
                  onChange={(e) => setPhoneNumber(e.target.value)}
                  placeholder="+1 (512) 555-0190"
                />
              </Field>
              <Field label="Human transfer number (optional)">
                <Input
                  value={transferNumber}
                  onChange={(e) => setTransferNumber(e.target.value)}
                  placeholder="+1 (512) 555-0199"
                />
              </Field>
              <Field label="Alert / dispatch email (optional)">
                <Input
                  type="email"
                  value={notifyEmail}
                  onChange={(e) => setNotifyEmail(e.target.value)}
                  placeholder="dispatch@business.com"
                />
              </Field>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[hsl(var(--border))] pt-4">
              <Button type="button" variant="secondary" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button
                type="submit"
                variant="primary"
                disabled={createBusiness.isPending}
                data-testid="button-submit-business"
              >
                {createBusiness.isPending ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}
                Create & switch to business
              </Button>
            </div>
          </form>
        </Section>
      )}

      <Section
        title="Your businesses"
        description="Switch active context to view and configure a specific business's AI agents, integrations, leads, calls, and settings."
      >
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          {businesses.map((biz) => {
            const isActive = biz.id === active_business_id;
            return (
              <article
                key={biz.id}
                data-testid={`business-card-${biz.id}`}
                className={`flex flex-col justify-between rounded-xl border p-5 transition-all ${
                  isActive
                    ? "border-[hsl(var(--primary))] bg-[hsl(var(--primary))/0.04] shadow-sm"
                    : "border-[hsl(var(--border))] bg-[hsl(var(--card))]"
                }`}
              >
                <div>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="text-base font-bold text-[hsl(var(--foreground))]">
                          {biz.name}
                        </h3>
                        {isActive && <StatusBadge status="success" label="Active workspace" />}
                      </div>
                      <p className="mt-1 text-xs text-[hsl(var(--muted-foreground))]">
                        {biz.project_name}
                      </p>
                    </div>
                    <Badge>{biz.vertical_label}</Badge>
                  </div>

                  <div className="mt-4 grid grid-cols-3 gap-2 rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--muted))/0.3] p-3 text-center">
                    <div>
                      <p className="text-xs font-bold uppercase tracking-wider text-[hsl(var(--muted-foreground))]">
                        AI Agents
                      </p>
                      <p className="mt-0.5 text-sm font-bold">
                        {biz.active_agent_count}/{biz.agent_count}
                      </p>
                    </div>
                    <div>
                      <p className="text-xs font-bold uppercase tracking-wider text-[hsl(var(--muted-foreground))]">
                        Integrations
                      </p>
                      <p className="mt-0.5 text-sm font-bold">{biz.connected_integrations}</p>
                    </div>
                    <div>
                      <p className="text-xs font-bold uppercase tracking-wider text-[hsl(var(--muted-foreground))]">
                        Leads
                      </p>
                      <p className="mt-0.5 text-sm font-bold">{biz.lead_count}</p>
                    </div>
                  </div>

                  <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[hsl(var(--muted-foreground))]">
                    <span className="inline-flex items-center gap-1">
                      <Globe size={12} /> {biz.market} · {biz.timezone}
                    </span>
                    {biz.phone_number && (
                      <span className="inline-flex items-center gap-1 font-mono">
                        <Phone size={12} /> {biz.phone_number}
                      </span>
                    )}
                    <span className="capitalize">
                      Plan: <strong>{biz.plan_tier}</strong> ({biz.monthly_minute_cap} min/mo)
                    </span>
                  </div>
                </div>

                <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-[hsl(var(--border))] pt-4">
                  {isActive ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="primary"
                      onClick={() => setLocation("/workspace")}
                    >
                      Open Dashboard <ArrowRight size={13} />
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      size="sm"
                      variant="primary"
                      onClick={() => switchToBusiness(biz.id)}
                      data-testid={`button-switch-${biz.id}`}
                    >
                      Switch to workspace
                    </Button>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => switchToBusiness(biz.id, "/workspace/agents")}
                  >
                    <Bot size={13} /> Agents
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => switchToBusiness(biz.id, "/workspace/integrations")}
                  >
                    <Plug size={13} /> Integrations
                  </Button>
                </div>
              </article>
            );
          })}
        </div>
      </Section>
    </div>
  );
}
