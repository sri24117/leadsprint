import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { customFetch } from "@workspace/api-client-react";

export interface BusinessSummary {
  id: string;
  name: string;
  vertical: string;
  vertical_label: string;
  market: string;
  timezone: string;
  phone_number: string;
  outbound_from_number: string | null;
  project_name: string;
  plan_tier: string;
  billing_status: string;
  monthly_minute_cap: number;
  role: string;
  is_active: boolean;
  agent_count: number;
  active_agent_count: number;
  connected_integrations: number;
  lead_count: number;
  created_at: string | null;
}

export interface BusinessBlueprint {
  key: string;
  label: string;
  vertical: "real_estate" | "home_services";
  tagline: string;
  default_project_name: string;
  default_services: string[];
  default_faq: string;
  default_qualification_questions: string[];
  default_escalation_rules: string;
  default_pricing_policy: string;
  default_quiet_hours: string;
  recommended_integrations: string[];
  starter_agents: string[];
}

export interface BusinessesResponse {
  active_business_id: string;
  businesses: BusinessSummary[];
  blueprints: BusinessBlueprint[];
}

export interface CreateBusinessInput {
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

export interface BusinessAgent {
  id: string;
  business_id: string;
  name: string;
  role_type:
    | "speed_to_lead"
    | "after_hours_dispatch"
    | "reactivation"
    | "appointment_reminder"
    | "inbound_receptionist";
  provider: "retell" | "vapi" | "elevenlabs" | "bland" | "twilio";
  external_agent_id: string | null;
  voice_id: string | null;
  outbound_from_number: string | null;
  language: string;
  status: "active" | "paused" | "draft";
  is_default: boolean;
  routing_sources: string[];
  greeting_script: string;
  system_prompt: string;
  qualification_questions: string[];
  escalation_trigger: string;
  cal_event_type_id: string | null;
  max_attempts: number;
  created_at: string | null;
  updated_at: string | null;
}

export interface AgentTemplate {
  template_key: string;
  name: string;
  role_type: BusinessAgent["role_type"];
  provider: BusinessAgent["provider"];
  verticals: string[];
  summary: string;
  voice_id: string;
  language: string;
  routing_sources: string[];
  greeting_script: string;
  system_prompt: string;
  qualification_questions: string[];
  escalation_trigger: string;
  max_attempts: number;
}

export interface AgentsResponse {
  business_id: string;
  business_name: string;
  vertical: string;
  can_manage: boolean;
  agents: BusinessAgent[];
  templates: AgentTemplate[];
}

export interface BusinessIntegration {
  id: string | null;
  provider_key: string;
  display_name: string;
  category: "voice_agent" | "calendar" | "crm" | "lead_source" | "automation";
  direction: "inbound" | "outbound" | "bidirectional";
  vertical_hint: string;
  description: string;
  supports_secret: boolean;
  supports_webhook_url: boolean;
  supports_account_id: boolean;
  account_id_label: string;
  account_id_placeholder: string;
  secret_label: string;
  docs_hint: string;
  status: "connected" | "paused" | "disconnected";
  webhook_url: string | null;
  external_account_id: string | null;
  config: Record<string, string | number | boolean>;
  has_secret: boolean;
  secret_hint: string | null;
  last_synced_at: string | null;
  last_error: string | null;
}

export interface IntegrationsResponse {
  business_id: string;
  business_name: string;
  vertical: string;
  can_manage: boolean;
  connected_count: number;
  integrations: BusinessIntegration[];
}

export const BUSINESSES_QUERY_KEY = ["/api/businesses"] as const;
export const AGENTS_QUERY_KEY = ["/api/agents"] as const;
export const INTEGRATIONS_QUERY_KEY = ["/api/integrations"] as const;

export function useBusinesses(enabled = true) {
  return useQuery({
    queryKey: BUSINESSES_QUERY_KEY,
    queryFn: () => customFetch<BusinessesResponse>("/api/businesses", { method: "GET" }),
    enabled,
  });
}

export function useCreateBusiness() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: CreateBusinessInput) =>
      customFetch<{ id: string; name: string }>("/api/businesses", {
        method: "POST",
        body: JSON.stringify(payload),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: BUSINESSES_QUERY_KEY });
    },
  });
}

export function useAgents() {
  return useQuery({
    queryKey: AGENTS_QUERY_KEY,
    queryFn: () => customFetch<AgentsResponse>("/api/agents", { method: "GET" }),
  });
}

export function useCreateAgent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      customFetch<BusinessAgent>("/api/agents", {
        method: "POST",
        body: JSON.stringify(payload),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: AGENTS_QUERY_KEY });
      qc.invalidateQueries({ queryKey: BUSINESSES_QUERY_KEY });
    },
  });
}

export function useUpdateAgent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: Record<string, unknown> }) =>
      customFetch<BusinessAgent>(`/api/agents/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: JSON.stringify(data),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: AGENTS_QUERY_KEY });
      qc.invalidateQueries({ queryKey: BUSINESSES_QUERY_KEY });
    },
  });
}

export function useDeleteAgent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      customFetch<null>(`/api/agents/${encodeURIComponent(id)}`, {
        method: "DELETE",
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: AGENTS_QUERY_KEY });
      qc.invalidateQueries({ queryKey: BUSINESSES_QUERY_KEY });
    },
  });
}

export function useIntegrations() {
  return useQuery({
    queryKey: INTEGRATIONS_QUERY_KEY,
    queryFn: () => customFetch<IntegrationsResponse>("/api/integrations", { method: "GET" }),
  });
}

export function useSaveIntegration() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      providerKey,
      data,
    }: {
      providerKey: string;
      data: {
        status?: "connected" | "paused" | "disconnected";
        webhook_url?: string | null;
        external_account_id?: string | null;
        api_secret?: string;
        clear_secret?: boolean;
        config?: Record<string, string | number | boolean>;
      };
    }) =>
      customFetch<BusinessIntegration>(`/api/integrations/${encodeURIComponent(providerKey)}`, {
        method: "PUT",
        body: JSON.stringify(data),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: INTEGRATIONS_QUERY_KEY });
      qc.invalidateQueries({ queryKey: BUSINESSES_QUERY_KEY });
    },
  });
}

export function useDisconnectIntegration() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (providerKey: string) =>
      customFetch<{ ok: boolean }>(`/api/integrations/${encodeURIComponent(providerKey)}/disconnect`, {
        method: "POST",
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: INTEGRATIONS_QUERY_KEY });
      qc.invalidateQueries({ queryKey: BUSINESSES_QUERY_KEY });
    },
  });
}

export interface TestIntegrationResult {
  ok: boolean;
  mode: "webhook" | "credentials" | "config";
  provider_key: string;
  status_code?: number | null;
  latency_ms?: number;
  message: string;
}

export function useTestIntegration() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (providerKey: string) =>
      customFetch<TestIntegrationResult>(`/api/integrations/${encodeURIComponent(providerKey)}/test`, {
        method: "POST",
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: INTEGRATIONS_QUERY_KEY });
    },
  });
}

export interface SimulateIntakeResult {
  ok: boolean;
  lead_id: string;
  contact_id: string;
  normalized_name: string;
  normalized_phone: string;
  source: string;
  urgency: string;
  out_of_area: boolean;
  consent_status: string;
  routed_agent_name: string | null;
}

export function useSimulateIntake() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { template_id: string; payload: Record<string, unknown> }) =>
      customFetch<SimulateIntakeResult>("/api/integrations/test-intake", {
        method: "POST",
        body: JSON.stringify(input),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: BUSINESSES_QUERY_KEY });
      qc.invalidateQueries({ queryKey: ["/api/leads"] });
      qc.invalidateQueries({ queryKey: ["/api/dashboard"] });
      qc.invalidateQueries({ queryKey: ["/api/contacts"] });
    },
  });
}
