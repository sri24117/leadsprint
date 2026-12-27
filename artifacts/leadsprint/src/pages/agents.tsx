import { useState } from "react";
import {
  Bot,
  CheckCircle2,
  Loader2,
  Pause,
  Pencil,
  Phone,
  Play,
  Plus,
  Sparkles,
  Star,
  Trash2,
  X,
} from "lucide-react";
import {
  useAgents,
  useCreateAgent,
  useDeleteAgent,
  useUpdateAgent,
  type AgentTemplate,
  type BusinessAgent,
} from "@/lib/multiBusinessApi";
import {
  Badge,
  Button,
  ErrorState,
  Field,
  Input,
  PageHeader,
  Section,
  Select,
  Skeleton,
  StatusBadge,
  TextArea,
} from "@/components/common";

const ROLE_LABELS: Record<BusinessAgent["role_type"], string> = {
  speed_to_lead: "Speed-to-Lead Qualifier",
  after_hours_dispatch: "After-Hours Emergency Dispatch",
  reactivation: "Stale Lead Reactivation",
  appointment_reminder: "Appointment Reminder",
  inbound_receptionist: "Inbound Receptionist (Coming soon)",
};

const PROVIDER_LABELS: Record<BusinessAgent["provider"], string> = {
  retell: "Retell AI (Live)",
  vapi: "Vapi Voice (Coming soon)",
  elevenlabs: "ElevenLabs Agents (Coming soon)",
  bland: "Bland AI (Coming soon)",
  twilio: "Twilio Voice (Coming soon)",
};

function errorMessage(err: unknown, fallback: string): string {
  const data = (err as { data?: { error?: string } })?.data;
  if (data?.error) return data.error;
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}

interface AgentFormState {
  id: string | null;
  template_key: string;
  name: string;
  role_type: BusinessAgent["role_type"];
  provider: BusinessAgent["provider"];
  external_agent_id: string;
  voice_id: string;
  outbound_from_number: string;
  language: string;
  status: BusinessAgent["status"];
  is_default: boolean;
  routing_sources: string;
  greeting_script: string;
  system_prompt: string;
  qualification_questions: string;
  escalation_trigger: string;
  cal_event_type_id: string;
  max_attempts: number;
}

const EMPTY_FORM: AgentFormState = {
  id: null,
  template_key: "",
  name: "",
  role_type: "speed_to_lead",
  provider: "retell",
  external_agent_id: "",
  voice_id: "11labs-Adrian",
  outbound_from_number: "",
  language: "en-US",
  status: "active",
  is_default: false,
  routing_sources: "meta_lead_ads, website",
  greeting_script:
    "Hi {{lead_name}}, this is the AI assistant calling on behalf of {{business_name}}. This call may be recorded.",
  system_prompt: "",
  qualification_questions: "",
  escalation_trigger: "Transfer to a human specialist for pricing, legal, or urgent safety requests.",
  cal_event_type_id: "",
  max_attempts: 2,
};

export default function AgentsPage() {
  const agentsQuery = useAgents();
  const createAgent = useCreateAgent();
  const updateAgent = useUpdateAgent();
  const deleteAgent = useDeleteAgent();

  const [editorOpen, setEditorOpen] = useState(false);
  const [form, setForm] = useState<AgentFormState>(EMPTY_FORM);
  const [notice, setNotice] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  if (agentsQuery.isLoading) {
    return (
      <div className="space-y-4">
        <PageHeader eyebrow="Voice AI" title="AI Agents Studio" />
        <Skeleton className="h-32 w-full" />
        <Skeleton className="h-72 w-full" />
      </div>
    );
  }

  if (agentsQuery.isError || !agentsQuery.data) {
    return (
      <div className="space-y-5">
        <PageHeader eyebrow="Voice AI" title="AI Agents Studio" />
        <ErrorState retry={() => agentsQuery.refetch()} />
      </div>
    );
  }

  const { business_name, can_manage, agents, templates } = agentsQuery.data;

  const openFromTemplate = (tpl: AgentTemplate) => {
    setNotice(null);
    setForm({
      id: null,
      template_key: tpl.template_key,
      name: tpl.name,
      role_type: tpl.role_type,
      provider: tpl.provider,
      external_agent_id: "",
      voice_id: tpl.voice_id,
      outbound_from_number: "",
      language: tpl.language,
      status: "active",
      is_default: agents.length === 0,
      routing_sources: tpl.routing_sources.join(", "),
      greeting_script: tpl.greeting_script,
      system_prompt: tpl.system_prompt,
      qualification_questions: tpl.qualification_questions.join("\n"),
      escalation_trigger: tpl.escalation_trigger,
      cal_event_type_id: "",
      max_attempts: tpl.max_attempts,
    });
    setEditorOpen(true);
  };

  const openEdit = (agent: BusinessAgent) => {
    setNotice(null);
    setForm({
      id: agent.id,
      template_key: "",
      name: agent.name,
      role_type: agent.role_type,
      provider: agent.provider,
      external_agent_id: agent.external_agent_id ?? "",
      voice_id: agent.voice_id ?? "",
      outbound_from_number: agent.outbound_from_number ?? "",
      language: agent.language,
      status: agent.status,
      is_default: agent.is_default,
      routing_sources: (agent.routing_sources ?? []).join(", "),
      greeting_script: agent.greeting_script,
      system_prompt: agent.system_prompt,
      qualification_questions: (agent.qualification_questions ?? []).join("\n"),
      escalation_trigger: agent.escalation_trigger,
      cal_event_type_id: agent.cal_event_type_id ?? "",
      max_attempts: agent.max_attempts,
    });
    setEditorOpen(true);
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    if (!form.name.trim()) {
      setNotice({ type: "err", text: "Agent name is required." });
      return;
    }

    const payload = {
      ...(form.template_key ? { template_key: form.template_key } : {}),
      name: form.name.trim(),
      role_type: form.role_type,
      provider: form.provider,
      external_agent_id: form.external_agent_id.trim() || null,
      voice_id: form.voice_id.trim() || null,
      outbound_from_number: form.outbound_from_number.trim() || null,
      language: form.language.trim() || "en-US",
      status: form.status,
      is_default: form.is_default,
      routing_sources: form.routing_sources
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
      greeting_script: form.greeting_script.trim(),
      system_prompt: form.system_prompt.trim(),
      qualification_questions: form.qualification_questions
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean),
      escalation_trigger: form.escalation_trigger.trim(),
      cal_event_type_id: form.cal_event_type_id.trim() || null,
      max_attempts: Number(form.max_attempts) || 2,
    };

    if (form.id) {
      updateAgent.mutate(
        { id: form.id, data: payload },
        {
          onSuccess: (updated) => {
            setEditorOpen(false);
            setNotice({ type: "ok", text: `Saved changes to "${updated.name}".` });
          },
          onError: (err) => setNotice({ type: "err", text: errorMessage(err, "Could not update agent.") }),
        },
      );
    } else {
      createAgent.mutate(payload, {
        onSuccess: (created) => {
          setEditorOpen(false);
          setNotice({ type: "ok", text: `Deployed AI agent "${created.name}" for ${business_name}.` });
        },
        onError: (err) => setNotice({ type: "err", text: errorMessage(err, "Could not create agent.") }),
      });
    }
  };

  const toggleStatus = (agent: BusinessAgent) => {
    const nextStatus = agent.status === "active" ? "paused" : "active";
    updateAgent.mutate(
      { id: agent.id, data: { status: nextStatus } },
      {
        onSuccess: () =>
          setNotice({
            type: "ok",
            text: `${agent.name} is now ${nextStatus}.`,
          }),
        onError: (err) => setNotice({ type: "err", text: errorMessage(err, "Could not update agent status.") }),
      },
    );
  };

  const makeDefault = (agent: BusinessAgent) => {
    updateAgent.mutate(
      { id: agent.id, data: { is_default: true } },
      {
        onSuccess: () =>
          setNotice({
            type: "ok",
            text: `${agent.name} is now the default outbound agent for ${business_name}.`,
          }),
        onError: (err) => setNotice({ type: "err", text: errorMessage(err, "Could not set default agent.") }),
      },
    );
  };

  const handleDelete = (agent: BusinessAgent) => {
    deleteAgent.mutate(agent.id, {
      onSuccess: () => setNotice({ type: "ok", text: `Removed agent "${agent.name}".` }),
      onError: (err) => setNotice({ type: "err", text: errorMessage(err, "Could not remove agent.") }),
    });
  };

  const isSaving = createAgent.isPending || updateAgent.isPending;

  return (
    <div className="animate-rise-in space-y-6">
      <PageHeader
        eyebrow={business_name}
        title="AI Agents Studio"
        description="Deploy specialized voice AI agents per business — route Meta Ads, Google LSA, after-hours emergencies, or CRM reactivations to dedicated scripts, voices, and caller IDs."
        action={
          can_manage ? (
            <Button
              type="button"
              variant="primary"
              onClick={() => {
                setForm({ ...EMPTY_FORM, is_default: agents.length === 0 });
                setEditorOpen(true);
              }}
              data-testid="button-create-agent"
            >
              <Plus size={15} /> New custom agent
            </Button>
          ) : undefined
        }
      />

      {notice && (
        <div
          role={notice.type === "err" ? "alert" : "status"}
          className={`flex items-center gap-2 rounded-xl border px-4 py-3 text-sm font-medium ${
            notice.type === "err"
              ? "border-[hsl(var(--destructive))/0.4] bg-[hsl(var(--destructive))/0.08] text-[hsl(var(--destructive))]"
              : "border-[#23875b]/35 bg-[#23875b]/10 text-[#23875b]"
          }`}
        >
          <CheckCircle2 size={15} className="shrink-0" />
          <span>{notice.text}</span>
        </div>
      )}

      {editorOpen && (
        <Section
          title={form.id ? `Edit agent — ${form.name}` : "Configure AI agent"}
          description="Agents bound to Retell AI automatically route outbound calls matching their lead sources (or act as the default business agent)."
          action={
            <Button type="button" size="sm" variant="quiet" onClick={() => setEditorOpen(false)}>
              <X size={14} /> Close
            </Button>
          }
        >
          <form onSubmit={handleSave} className="mt-4 space-y-4">
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <Field label="Agent name" required>
                <Input
                  value={form.name}
                  onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                  placeholder="e.g. 60-Second HVAC Dispatch Agent"
                  data-testid="input-agent-name"
                />
              </Field>
              <Field label="Agent role">
                <Select
                  value={form.role_type}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, role_type: e.target.value as BusinessAgent["role_type"] }))
                  }
                >
                  {Object.entries(ROLE_LABELS).map(([val, label]) => (
                    <option key={val} value={val}>
                      {label}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Voice AI provider">
                <Select
                  value={form.provider}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, provider: e.target.value as BusinessAgent["provider"] }))
                  }
                >
                  {Object.entries(PROVIDER_LABELS).map(([val, label]) => (
                    <option key={val} value={val}>
                      {label}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Provider Agent / Assistant ID">
                <Input
                  value={form.external_agent_id}
                  onChange={(e) => setForm((f) => ({ ...f, external_agent_id: e.target.value }))}
                  placeholder="agent_live_123..."
                />
              </Field>
              <Field label="Outbound Caller ID (E.164)">
                <Input
                  value={form.outbound_from_number}
                  onChange={(e) => setForm((f) => ({ ...f, outbound_from_number: e.target.value }))}
                  placeholder="+15125550148"
                />
              </Field>
              <Field label="Lead-source routing tags (comma-separated)">
                <Input
                  value={form.routing_sources}
                  onChange={(e) => setForm((f) => ({ ...f, routing_sources: e.target.value }))}
                  placeholder="google_lsa, meta_lead_ads, servicetitan"
                />
              </Field>
            </div>

            {(form.provider !== "retell" || form.role_type === "inbound_receptionist") && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-800">
                <strong>Preview configuration only:</strong> Live call execution currently supports outbound calling via{" "}
                <strong>Retell AI</strong>. You can save this profile now, and it will not place or answer calls until this provider/role adapter is enabled.
              </div>
            )}

            <details className="rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--muted))/0.25] p-3.5">
              <summary className="cursor-pointer select-none text-xs font-semibold text-[hsl(var(--foreground))]">
                Advanced configuration (prompts, scripts &amp; overrides)
              </summary>
              <div className="mt-4 space-y-4">
                <div className="grid gap-4 sm:grid-cols-3">
                  <Field label="Voice profile ID">
                    <Input
                      value={form.voice_id}
                      onChange={(e) => setForm((f) => ({ ...f, voice_id: e.target.value }))}
                      placeholder="11labs-Maya"
                    />
                  </Field>
                  <Field label="Cal.com Event Type ID (optional override)">
                    <Input
                      value={form.cal_event_type_id}
                      onChange={(e) => setForm((f) => ({ ...f, cal_event_type_id: e.target.value }))}
                      placeholder="123456"
                    />
                  </Field>
                  <Field label="Max call attempts">
                    <Input
                      type="number"
                      min={1}
                      max={5}
                      value={form.max_attempts}
                      onChange={(e) => setForm((f) => ({ ...f, max_attempts: Number(e.target.value) || 2 }))}
                    />
                  </Field>
                </div>

                <Field label="Opening greeting & disclosure script">
                  <TextArea
                    rows={2}
                    value={form.greeting_script}
                    onChange={(e) => setForm((f) => ({ ...f, greeting_script: e.target.value }))}
                  />
                </Field>
                <Field label="System instructions & guardrails">
                  <TextArea
                    rows={3}
                    value={form.system_prompt}
                    onChange={(e) => setForm((f) => ({ ...f, system_prompt: e.target.value }))}
                  />
                </Field>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Qualification questions (one per line)">
                    <TextArea
                      rows={4}
                      value={form.qualification_questions}
                      onChange={(e) => setForm((f) => ({ ...f, qualification_questions: e.target.value }))}
                    />
                  </Field>
                  <Field label="Human escalation trigger">
                    <TextArea
                      rows={4}
                      value={form.escalation_trigger}
                      onChange={(e) => setForm((f) => ({ ...f, escalation_trigger: e.target.value }))}
                    />
                  </Field>
                </div>
              </div>
            </details>

            <label className="flex items-center gap-2 text-xs font-semibold text-[hsl(var(--foreground))]">
              <input
                type="checkbox"
                checked={form.is_default}
                onChange={(e) => setForm((f) => ({ ...f, is_default: e.target.checked }))}
              />
              Set as default outbound agent for {business_name}
            </label>

            <div className="flex justify-end gap-2 border-t border-[hsl(var(--border))] pt-4">
              <Button type="button" variant="secondary" onClick={() => setEditorOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" disabled={isSaving} data-testid="button-save-agent">
                {isSaving ? <Loader2 size={14} className="animate-spin" /> : <Bot size={14} />}
                {form.id ? "Save agent" : "Deploy agent"}
              </Button>
            </div>
          </form>
        </Section>
      )}

      <Section
        title={`Active & configured agents (${agents.length})`}
        description={`Agents scoped exclusively to ${business_name}. Each agent can carry its own provider ID, caller ID, lead-source routing, and qualification prompt.`}
      >
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          {agents.map((agent) => (
            <article
              key={agent.id}
              data-testid={`agent-card-${agent.id}`}
              className="flex flex-col justify-between rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-5"
            >
              <div>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-bold text-[hsl(var(--foreground))]">
                        {agent.name}
                      </h3>
                      {agent.is_default && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-[hsl(var(--primary))/0.12] px-2 py-0.5 text-xs font-bold text-[hsl(var(--primary))]">
                          <Star size={10} /> Default
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-xs text-[hsl(var(--muted-foreground))]">
                      {ROLE_LABELS[agent.role_type]} · {PROVIDER_LABELS[agent.provider]}
                      {agent.voice_id ? ` · ${agent.voice_id}` : ""}
                    </p>
                  </div>
                  <StatusBadge
                    status={agent.status === "active" ? "success" : "warning"}
                    label={agent.status === "active" ? "Active" : agent.status}
                  />
                </div>

                <div className="mt-3 flex flex-wrap gap-1.5">
                  {(agent.routing_sources ?? []).map((src) => (
                    <Badge key={src}>{src}</Badge>
                  ))}
                  {agent.outbound_from_number && (
                    <span className="inline-flex items-center gap-1 rounded-md border border-[hsl(var(--border))] px-2 py-0.5 font-mono text-xs text-[hsl(var(--muted-foreground))]">
                      <Phone size={10} /> {agent.outbound_from_number}
                    </span>
                  )}
                  {agent.external_agent_id && (
                    <span className="inline-flex items-center rounded-md border border-[hsl(var(--border))] px-2 py-0.5 font-mono text-xs text-[hsl(var(--muted-foreground))]">
                      ID: {agent.external_agent_id}
                    </span>
                  )}
                </div>

                {agent.greeting_script && (
                  <p className="mt-3 rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--muted))/0.3] p-3 text-xs leading-5 text-[hsl(var(--foreground))]">
                    “{agent.greeting_script}”
                  </p>
                )}

                {agent.escalation_trigger && (
                  <p className="mt-2.5 text-xs leading-5 text-[hsl(var(--muted-foreground))]">
                    <strong className="text-[hsl(var(--foreground))]">Escalation:</strong>{" "}
                    {agent.escalation_trigger}
                  </p>
                )}
              </div>

              {can_manage && (
                <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-[hsl(var(--border))] pt-3.5">
                  <Button type="button" size="sm" variant="secondary" onClick={() => openEdit(agent)}>
                    <Pencil size={12} /> Configure
                  </Button>
                  <Button type="button" size="sm" variant="secondary" onClick={() => toggleStatus(agent)}>
                    {agent.status === "active" ? <Pause size={12} /> : <Play size={12} />}
                    {agent.status === "active" ? "Pause" : "Activate"}
                  </Button>
                  {!agent.is_default && (
                    <Button type="button" size="sm" variant="quiet" onClick={() => makeDefault(agent)}>
                      <Star size={12} /> Set default
                    </Button>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    variant="quiet"
                    className="ml-auto text-[hsl(var(--destructive))]"
                    onClick={() => handleDelete(agent)}
                  >
                    <Trash2 size={12} /> Remove
                  </Button>
                </div>
              )}
            </article>
          ))}
        </div>
      </Section>

      <Section
        title="Business-ready agent templates"
        description="One-click voice agent playbooks pre-tuned for real estate, HVAC/plumbing, clinics, legal intake, and lead reactivation."
      >
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {templates.map((tpl) => (
            <div
              key={tpl.template_key}
              className="flex flex-col justify-between rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-4"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[hsl(var(--foreground))]">{tpl.name}</span>
                  <Badge>{PROVIDER_LABELS[tpl.provider]}</Badge>
                </div>
                <p className="mt-1.5 text-xs leading-5 text-[hsl(var(--muted-foreground))]">
                  {tpl.summary}
                </p>
              </div>
              {can_manage && (
                <div className="mt-4 pt-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => openFromTemplate(tpl)}
                    data-testid={`button-use-template-${tpl.template_key}`}
                  >
                    <Sparkles size={12} /> Use template
                  </Button>
                </div>
              )}
            </div>
          ))}
        </div>
      </Section>
    </div>
  );
}
