import { useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link } from 'wouter';
import {
  AlertTriangle,
  CalendarDays,
  Check,
  CheckCircle2,
  Copy,
  KeyRound,
  Loader2,
  Lock,
  PhoneCall,
  RefreshCw,
  ShieldCheck,
  Webhook,
} from 'lucide-react';
import {
  getGetAuthMeQueryKey,
  getGetBusinessSettingsQueryKey,
  getGetCallsQueryKey,
  getGetLeadsQueryKey,
  getGetOnboardingChecklistQueryKey,
  getLeads,
  useGetBusinessSettings,
  useImportLeads,
  useRotateIntakeWebhookSecret,
  useStartCall,
  useUpdateBusinessSettings,
  type IntakeSecretRotation,
} from '@workspace/api-client-react';
import {
  Badge,
  Button,
  ErrorState,
  Input,
  PageHeader,
  Section,
  Select,
  Skeleton,
  StatusBadge,
  TextArea,
  Toggle,
  formatDate,
} from '@/components/common';
import { SetupChecklist } from '@/components/setup-checklist';

function phonesMatch(a: string, b: string): boolean {
  const digitsA = a.replace(/\D/g, '');
  const digitsB = b.replace(/\D/g, '');
  if (!digitsA || !digitsB) return false;
  if (digitsA === digitsB) return true;
  return digitsA.length >= 10 && digitsB.length >= 10 && digitsA.slice(-10) === digitsB.slice(-10);
}

function errorMessage(err: unknown, fallback: string): string {
  return (
    (err as { data?: { error?: string }; message?: string })?.data?.error ||
    (err as { message?: string })?.message ||
    fallback
  );
}

function Field({
  label,
  value,
  onChange,
  disabled,
  testId,
  hint,
  placeholder,
  type = 'text',
}: {
  label: string;
  value: string;
  onChange?: (value: string) => void;
  disabled?: boolean;
  testId: string;
  hint?: string;
  placeholder?: string;
  type?: string;
}) {
  return (
    <div className="space-y-2">
      <label className="block text-xs font-semibold text-[hsl(var(--muted-foreground))]">
        {label}
      </label>
      <Input
        type={type}
        value={value || ''}
        onChange={(event) => onChange?.(event.target.value)}
        disabled={disabled}
        placeholder={placeholder}
        className="w-full"
        data-testid={testId}
      />
      {hint && <p className="text-xs text-[hsl(var(--muted-foreground))]">{hint}</p>}
    </div>
  );
}

export default function SettingsPage() {
  const settings = useGetBusinessSettings();
  const update = useUpdateBusinessSettings();
  const rotateSecret = useRotateIntakeWebhookSecret();
  const importLeads = useImportLeads();
  const startCall = useStartCall();
  const queryClient = useQueryClient();

  const [draft, setDraft] = useState<any>(null);
  const [savedNotice, setSavedNotice] = useState(false);
  const [testPhone, setTestPhone] = useState('');
  const [testStatus, setTestStatus] = useState<'idle' | 'calling' | 'success' | 'error'>('idle');
  const [testMessage, setTestMessage] = useState<string | null>(null);
  const [zipText, setZipText] = useState<string | null>(null);
  const [questionsText, setQuestionsText] = useState<string | null>(null);

  // Write-only per-tenant encrypted provider credentials
  const [retellApiKeyInput, setRetellApiKeyInput] = useState('');
  const [clearRetellKey, setClearRetellKey] = useState(false);
  const [calApiKeyInput, setCalApiKeyInput] = useState('');
  const [clearCalKey, setClearCalKey] = useState(false);

  // Per-tenant intake webhook secret rotation state
  const [confirmRotate, setConfirmRotate] = useState(false);
  const [rotatedSecret, setRotatedSecret] = useState<IntakeSecretRotation | null>(null);
  const [rotateError, setRotateError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  if (settings.isLoading) {
    return (
      <div className="space-y-4">
        <PageHeader eyebrow="Console" title="Settings" />
        <Skeleton className="h-10 w-1/3" />
        <Skeleton className="mt-4 h-[300px] w-full" />
      </div>
    );
  }

  if (settings.isError || !settings.data) {
    return (
      <div className="space-y-5">
        <PageHeader eyebrow="Console" title="Settings" />
        <ErrorState retry={() => settings.refetch()} />
      </div>
    );
  }

  const data = draft || settings.data;
  const set = (key: string, value: any) => {
    setSavedNotice(false);
    setDraft((current: any) => ({ ...(current || settings.data), [key]: value }));
  };

  const webhookUrl = `${window.location.origin}/api/webhooks/intake`;

  const copyText = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((curr) => (curr === key ? null : curr)), 2000);
    } catch {
      // Clipboard blocked in restricted context
    }
  };

  const handleRotateSecret = () => {
    setRotateError(null);
    rotateSecret.mutate(undefined, {
      onSuccess: (res) => {
        setRotatedSecret(res);
        setConfirmRotate(false);
        queryClient.invalidateQueries({ queryKey: getGetBusinessSettingsQueryKey() });
      },
      onError: (err) => {
        setRotateError(errorMessage(err, 'Could not rotate the intake webhook secret.'));
      },
    });
  };

  const save = (event: FormEvent) => {
    event.preventDefault();
    setSavedNotice(false);
    const qualificationQuestions = (
      questionsText ?? (data.qualification_questions || []).join('\n')
    )
      .split('\n')
      .map((line: string) => line.trim())
      .filter(Boolean);

    const payload: Record<string, unknown> = {
      name: (data.name ?? '').trim(),
      market: data.market,
      timezone: data.timezone,
      phone_number: (data.phone_number ?? '').trim(),
      transfer_number: data.transfer_number,
      outbound_from_number: (data.outbound_from_number ?? '').trim() || null,
      retell_agent_id: (data.retell_agent_id ?? '').trim() || null,
      cal_event_type_id: (data.cal_event_type_id ?? '').trim() || null,
      cal_booking_url: (data.cal_booking_url ?? '').trim() || null,
      project_name: data.project_name,
      approved_faq: data.approved_faq ?? '',
      qualification_questions: qualificationQuestions,
      escalation_rules: data.escalation_rules ?? '',
      recording_disclosure: data.recording_disclosure,
      ai_disclosure: data.ai_disclosure,
      quiet_hours: data.quiet_hours,
      max_call_attempts: Number(data.max_call_attempts),
      vertical: data.vertical,
      notify_email: (data.notify_email ?? '').trim() || null,
      service_area_zips: data.service_area_zips ?? [],
      pricing_policy: (data.pricing_policy ?? '').trim() || null,
    };

    if (clearRetellKey) {
      payload.retell_api_key = null;
    } else if (retellApiKeyInput.trim()) {
      payload.retell_api_key = retellApiKeyInput.trim();
    }

    if (clearCalKey) {
      payload.cal_api_key = null;
    } else if (calApiKeyInput.trim()) {
      payload.cal_api_key = calApiKeyInput.trim();
    }

    update.mutate(
      { data: payload as any },
      {
        onSuccess: (updated) => {
          setDraft(updated);
          setZipText(null);
          setQuestionsText(null);
          setRetellApiKeyInput('');
          setClearRetellKey(false);
          setCalApiKeyInput('');
          setClearCalKey(false);
          setSavedNotice(true);
          queryClient.setQueryData(getGetBusinessSettingsQueryKey(), updated);
          queryClient.invalidateQueries({ queryKey: getGetAuthMeQueryKey() });
          queryClient.invalidateQueries({ queryKey: getGetOnboardingChecklistQueryKey() });
        },
      },
    );
  };

  const dispatchTestCall = (leadId: string, phoneToCall: string) => {
    startCall.mutate(
      { data: { lead_id: leadId } },
      {
        onSuccess: () => {
          setTestStatus('success');
          setTestMessage(`Call dispatched to ${phoneToCall}! Pick up to test the AI voice agent.`);
          queryClient.invalidateQueries({ queryKey: getGetCallsQueryKey() });
          queryClient.invalidateQueries({ queryKey: getGetLeadsQueryKey() });
        },
        onError: (err) => {
          setTestStatus('error');
          setTestMessage(
            errorMessage(err, 'Call blocked: Check quiet hours or whether Retell credentials are configured.'),
          );
        },
      },
    );
  };

  const handleSendTestCall = () => {
    const phoneToCall = testPhone.trim() || data.transfer_number?.trim();
    if (!phoneToCall) {
      setTestStatus('error');
      setTestMessage('Please enter a phone number to test.');
      return;
    }
    setTestStatus('calling');
    setTestMessage('Registering test lead and dispatching call…');

    importLeads.mutate(
      {
        data: {
          rows: [
            {
              name: 'Operator Voice Test',
              phone: phoneToCall,
              project: data.project_name || 'Pilot project',
              property_type: 'Voice quality check',
              budget_label: '$750k',
              timeline: 'Immediate',
              source: 'Settings voice test',
            },
          ],
          consent_status: 'valid',
          consent_source: 'Operator manual voice test authorization',
        },
      },
      {
        onSuccess: async (res: any) => {
          let leadId: string | undefined = res?.leads?.[0]?.id;
          if (!leadId) {
            try {
              const existingLeads = await getLeads();
              const matched = existingLeads.find((lead) => phonesMatch(lead.phone, phoneToCall));
              leadId = matched?.id;
            } catch (lookupErr) {
              setTestStatus('error');
              setTestMessage(errorMessage(lookupErr, 'Could not look up existing test contact.'));
              return;
            }
          }
          if (leadId) {
            dispatchTestCall(leadId, phoneToCall);
          } else {
            setTestStatus('error');
            setTestMessage('Could not register or locate test contact.');
          }
        },
        onError: (err) => {
          setTestStatus('error');
          setTestMessage(errorMessage(err, 'Failed to initiate test call.'));
        },
      },
    );
  };

  const curlSnippet = rotatedSecret
    ? `TS=$(date +%s)\nBODY='{"business_id":"${rotatedSecret.business_id}","name":"Jane Doe","phone":"+15125550199","consent_status":"valid","consent_source":"web_form"}'\nSIG=$(printf '%s' "$BODY" | openssl dgst -sha256 -hmac "${rotatedSecret.secret}" | awk '{print $2}')\ncurl -X POST "${webhookUrl}" \\\n  -H "Content-Type: application/json" \\\n  -H "x-webhook-timestamp: $TS" \\\n  -H "x-event-id: evt_$TS" \\\n  -H "x-leadsprint-signature: sha256=$SIG" \\\n  -d "$BODY"`
    : '';

  return (
    <form onSubmit={save} className="animate-rise-in space-y-6">
      <PageHeader
        eyebrow="Console"
        title="Settings"
        description="Per-tenant telephony, calendar isolation, webhook security, and compliance gates."
        action={
          <Button variant="primary" type="submit" disabled={update.isPending} data-testid="button-save-settings">
            {update.isPending && <Loader2 size={15} className="animate-spin" />}
            {update.isPending ? 'Saving…' : 'Save changes'}
          </Button>
        }
      />
      {update.isError && (
        <p
          role="alert"
          className="rounded-lg border border-[hsl(var(--destructive))/0.4] bg-[hsl(var(--destructive))/0.08] px-4 py-3 text-sm text-[hsl(var(--destructive))]"
          data-testid="text-save-error"
        >
          Not saved: {errorMessage(update.error, 'the server rejected these settings.')}
        </p>
      )}
      {savedNotice && !update.isError && (
        <p
          role="status"
          className="flex items-center gap-2 rounded-lg border border-[hsl(var(--success))/0.35] bg-[hsl(var(--success))/0.08] px-4 py-3 text-sm text-[hsl(var(--success))]"
          data-testid="text-save-success"
        >
          <CheckCircle2 size={15} className="shrink-0" />
          <span>Settings saved.</span>
        </p>
      )}
      <SetupChecklist compact />

      <div className="flex flex-wrap items-center gap-1.5" aria-label="Jump to section">
        {[
          ['settings-business', 'Business'],
          ['settings-providers', 'Providers'],
          ['settings-webhook', 'Webhooks'],
          ['settings-policy', 'Policy & Hours'],
          ['settings-language', 'Approved language'],
        ].map(([id, label]) => (
          <a
            key={id}
            href={`#${id}`}
            className="rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--card))] px-2.5 py-1 text-xs font-medium text-[hsl(var(--muted-foreground))] transition-colors hover:bg-[hsl(var(--muted))] hover:text-[hsl(var(--foreground))]"
          >
            {label}
          </a>
        ))}
      </div>

      <div id="settings-business">
      <Section
        title="Business context"
        description="How LeadSprint speaks for your desk."
      >
        <div className="mt-5 grid gap-4 sm:grid-cols-2">
          <Field
            label="Business name"
            value={data.name}
            onChange={(value) => set('name', value)}
            testId="input-business-name"
          />
          <Field
            label="Project / desk name"
            value={data.project_name}
            onChange={(value) => set('project_name', value)}
            testId="input-project-name"
          />
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-[hsl(var(--muted-foreground))]">Market</label>
            <Select
              value={data.market}
              onChange={(event) => set('market', event.target.value)}
              className="w-full"
              data-testid="select-market"
            >
              <option value="US">United States</option>
              <option value="IN" disabled={data.market !== 'IN'}>
                India (not enabled for US pilot)
              </option>
            </Select>
          </div>
          <Field
            label="Timezone"
            value={data.timezone}
            onChange={(value) => set('timezone', value)}
            testId="input-timezone"
          />
          <Field
            label="Business callback phone"
            value={data.phone_number}
            onChange={(value) => set('phone_number', value)}
            testId="input-business-phone"
          />
          <Field
            label="Human transfer number"
            value={data.transfer_number}
            onChange={(value) => set('transfer_number', value)}
            testId="input-transfer-number"
          />
          <Field
            label="Quiet hours (24h, e.g. 21:00-08:00; calls never before 08:00 or after 20:00)"
            value={data.quiet_hours}
            onChange={(value) => set('quiet_hours', value)}
            testId="input-quiet-hours"
            hint="Outside these hours the assistant will not place outbound calls."
          />
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-[hsl(var(--muted-foreground))]">Industry</label>
            <Select
              value={data.vertical ?? 'real_estate'}
              onChange={(event) => set('vertical', event.target.value)}
              className="w-full"
              data-testid="select-vertical"
            >
              <option value="real_estate">Real estate</option>
              <option value="home_services">Home services (AC &amp; plumbing)</option>
            </Select>
          </div>
          {data.vertical && data.vertical !== 'real_estate' && (
            <>
              <Field
                label="Emergency alert email"
                value={data.notify_email ?? ''}
                onChange={(value) => set('notify_email', value)}
                testId="input-notify-email"
              />
              <Field
                label="Service area ZIPs (comma-separated; 3 to 5 digits, e.g. 787, 78660)"
                value={zipText ?? (data.service_area_zips ?? []).join(', ')}
                onChange={(value) => {
                  setZipText(value);
                  set('service_area_zips', value.split(/[\s,]+/).filter(Boolean));
                }}
                testId="input-service-area"
              />
              <div className="sm:col-span-2">
                <div className="space-y-2">
                  <label className="block text-xs font-semibold text-[hsl(var(--muted-foreground))]">
                    What the assistant may say about cost (leave empty to say a technician will confirm)
                  </label>
                  <TextArea
                    value={data.pricing_policy ?? ''}
                    onChange={(event) => set('pricing_policy', event.target.value)}
                    testId="input-pricing-policy"
                    className="w-full"
                    rows={4}
                  />
                </div>
              </div>
            </>
          )}
        </div>
        <div className="mt-5 grid gap-3 sm:grid-cols-2">
          <Toggle
            label="Recording disclosure"
            detail="Tell the caller when calls are recorded."
            checked={data.recording_disclosure}
            onChange={(value) => set('recording_disclosure', value)}
            testId="toggle-recording"
          />
          <Toggle
            label="AI disclosure"
            detail="Make the assistant identity clear."
            checked={data.ai_disclosure}
            onChange={(value) => set('ai_disclosure', value)}
            testId="toggle-ai"
          />
        </div>
      </Section>

      </div>
      <div id="settings-providers">
      <Section
        title="Telephony & calendar isolation"
        description="Dedicated outbound caller ID, Retell agent, and Cal.com calendar credentials scoped strictly to this business so clients never share a number or calendar."
      >
        <div className="mt-5 grid gap-5 lg:grid-cols-2">
          <div className="space-y-4 rounded-xl border border-[hsl(var(--border))] p-4">
            <div className="flex items-center justify-between gap-2">
              <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[hsl(var(--foreground))]">
                <PhoneCall size={14} className="text-[hsl(var(--primary))]" />
                Retell Voice (per-business)
              </p>
              <StatusBadge
                status={data.retell_agent_id && data.outbound_from_number ? 'success' : 'warning'}
                label={data.retell_agent_id && data.outbound_from_number ? 'Isolated' : 'Using defaults'}
              />
            </div>
            <Field
              label="Outbound caller ID (from_number, E.164)"
              value={data.outbound_from_number ?? ''}
              onChange={(value) => set('outbound_from_number', value)}
              placeholder="+12125550148"
              testId="input-outbound-from-number"
              hint="Dedicated Retell/Twilio number displayed on outbound calls for this workspace."
            />
            <Field
              label="Retell Agent ID"
              value={data.retell_agent_id ?? ''}
              onChange={(value) => set('retell_agent_id', value)}
              placeholder="agent_xxxxxxxxxxxxxxxx"
              testId="input-retell-agent-id"
            />
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label className="flex items-center gap-1.5 text-xs font-semibold text-[hsl(var(--muted-foreground))]">
                  <Lock size={12} /> Dedicated Retell API key (optional, encrypted at rest)
                </label>
                {data.retell_api_key_configured && !clearRetellKey && (
                  <button
                    type="button"
                    onClick={() => {
                      setClearRetellKey(true);
                      setRetellApiKeyInput('');
                      setSavedNotice(false);
                    }}
                    className="text-xs font-semibold text-[hsl(var(--destructive))] hover:underline"
                    data-testid="button-clear-retell-key"
                  >
                    Clear stored key
                  </button>
                )}
              </div>
              <Input
                type="password"
                autoComplete="new-password"
                value={retellApiKeyInput}
                onChange={(e) => {
                  setRetellApiKeyInput(e.target.value);
                  setClearRetellKey(false);
                  setSavedNotice(false);
                }}
                placeholder={
                  clearRetellKey
                    ? 'Will be cleared on save'
                    : data.retell_api_key_configured
                      ? '•••••••••••••••• (encrypted key stored — enter new key to replace)'
                      : 'Leave empty to use deployment default'
                }
                className="w-full"
                data-testid="input-retell-api-key"
              />
            </div>
          </div>

          <div className="space-y-4 rounded-xl border border-[hsl(var(--border))] p-4">
            <div className="flex items-center justify-between gap-2">
              <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[hsl(var(--foreground))]">
                <CalendarDays size={14} className="text-[hsl(var(--primary))]" />
                Cal.com Calendar (per-business)
              </p>
              <StatusBadge
                status={data.cal_event_type_id ? 'success' : 'warning'}
                label={data.cal_event_type_id ? 'Isolated' : 'Not linked'}
              />
            </div>
            <Field
              label="Cal.com Event Type ID"
              value={data.cal_event_type_id ?? ''}
              onChange={(value) => set('cal_event_type_id', value)}
              placeholder="123456"
              testId="input-cal-event-type-id"
              hint="Numeric event type ID used for live slot availability and bookings."
            />
            <Field
              label="Cal.com Booking Link (https://)"
              value={data.cal_booking_url ?? ''}
              onChange={(value) => set('cal_booking_url', value)}
              placeholder="https://cal.com/your-team/consultation"
              testId="input-cal-booking-url"
              hint="Optional public booking link shared with leads for self-scheduling."
            />
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label className="flex items-center gap-1.5 text-xs font-semibold text-[hsl(var(--muted-foreground))]">
                  <Lock size={12} /> Dedicated Cal.com API key (optional, encrypted at rest)
                </label>
                {data.cal_api_key_configured && !clearCalKey && (
                  <button
                    type="button"
                    onClick={() => {
                      setClearCalKey(true);
                      setCalApiKeyInput('');
                      setSavedNotice(false);
                    }}
                    className="text-xs font-semibold text-[hsl(var(--destructive))] hover:underline"
                    data-testid="button-clear-cal-key"
                  >
                    Clear stored key
                  </button>
                )}
              </div>
              <Input
                type="password"
                autoComplete="new-password"
                value={calApiKeyInput}
                onChange={(e) => {
                  setCalApiKeyInput(e.target.value);
                  setClearCalKey(false);
                  setSavedNotice(false);
                }}
                placeholder={
                  clearCalKey
                    ? 'Will be cleared on save'
                    : data.cal_api_key_configured
                      ? '•••••••••••••••• (encrypted key stored — enter new key to replace)'
                      : 'Leave empty to use deployment default'
                }
                className="w-full"
                data-testid="input-cal-api-key"
              />
            </div>
          </div>
        </div>
      </Section>

      </div>
      <div id="settings-webhook">
      <Section
        title="Lead intake webhook secret"
        description="Per-tenant secret for POST /api/webhooks/intake. Once generated, global fallback secrets are disabled for this workspace and fresh timestamps (±5m) + replay deduplication are strictly enforced."
        action={
          <Link
            href="/workspace/integrations"
            className="inline-flex items-center gap-1.5 text-xs font-bold text-[hsl(var(--primary))] hover:underline"
            data-testid="link-open-integrations"
          >
            <Webhook size={13} /> CRM templates
          </Link>
        }
      >
        <div className="mt-4 space-y-4" data-testid="section-intake-secret">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--muted))/0.35] p-3">
              <p className="text-xs font-bold uppercase tracking-wider text-[hsl(var(--muted-foreground))]">
                Workspace business_id
              </p>
              <div className="mt-1.5 flex items-center justify-between gap-2">
                <code className="truncate font-mono text-xs font-semibold" data-testid="text-business-id">
                  {data.id}
                </code>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => copyText('business_id', data.id)}
                  data-testid="button-copy-business-id"
                >
                  {copiedKey === 'business_id' ? <Check size={12} /> : <Copy size={12} />}
                  {copiedKey === 'business_id' ? 'Copied' : 'Copy'}
                </Button>
              </div>
            </div>
            <div className="rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--muted))/0.35] p-3">
              <p className="text-xs font-bold uppercase tracking-wider text-[hsl(var(--muted-foreground))]">
                Intake endpoint URL
              </p>
              <div className="mt-1.5 flex items-center justify-between gap-2">
                <code className="truncate font-mono text-xs font-semibold" data-testid="text-webhook-url">
                  {webhookUrl}
                </code>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => copyText('webhook_url', webhookUrl)}
                  data-testid="button-copy-webhook-url"
                >
                  {copiedKey === 'webhook_url' ? <Check size={12} /> : <Copy size={12} />}
                  {copiedKey === 'webhook_url' ? 'Copied' : 'Copy'}
                </Button>
              </div>
            </div>
          </div>

          <div className="flex flex-col gap-3 rounded-lg border border-[hsl(var(--border))] p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <KeyRound size={15} className="text-[hsl(var(--primary))]" />
                <span className="text-sm font-semibold">Workspace secret status</span>
                {data.intake_webhook_secret_configured ? (
                  <StatusBadge status="success" label="Dedicated secret active" />
                ) : (
                  <StatusBadge status="warning" label="Using global fallback" />
                )}
              </div>
              <p className="text-xs text-[hsl(var(--muted-foreground))]">
                {data.intake_webhook_secret_configured
                  ? `Masked key: ${data.intake_webhook_secret_hint ?? '••••••••'} · Last rotated ${formatDate(data.intake_webhook_secret_updated_at)}. Stored hashed & encrypted in DB.`
                  : 'Generate a dedicated secret before connecting Meta Lead Ads, Zapier, HubSpot, or CRM webhooks so this workspace is isolated from other tenants.'}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {data.intake_webhook_secret_configured && !confirmRotate ? (
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => setConfirmRotate(true)}
                  data-testid="button-confirm-rotate-secret"
                >
                  <RefreshCw size={14} /> Rotate secret
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="primary"
                  disabled={rotateSecret.isPending}
                  onClick={handleRotateSecret}
                  data-testid="button-rotate-intake-secret"
                >
                  {rotateSecret.isPending ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : (
                    <KeyRound size={14} />
                  )}
                  {rotateSecret.isPending
                    ? 'Generating…'
                    : data.intake_webhook_secret_configured
                      ? 'Confirm rotation now'
                      : 'Generate workspace secret'}
                </Button>
              )}
              {confirmRotate && (
                <Button
                  type="button"
                  variant="quiet"
                  onClick={() => setConfirmRotate(false)}
                >
                  Cancel
                </Button>
              )}
            </div>
          </div>

          {rotateError && (
            <p
              role="alert"
              className="rounded-lg border border-[hsl(var(--destructive))/0.4] bg-[hsl(var(--destructive))/0.08] px-4 py-3 text-sm text-[hsl(var(--destructive))]"
              data-testid="text-rotate-secret-error"
            >
              {rotateError}
            </p>
          )}

          {rotatedSecret && (
            <div
              className="space-y-3 rounded-xl border border-[#23875b]/35 bg-[#23875b]/8 p-4"
              data-testid="panel-rotated-secret"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-2">
                  <ShieldCheck size={17} className="mt-0.5 shrink-0 text-[#23875b]" />
                  <div>
                    <p className="text-sm font-bold text-[hsl(var(--foreground))]">
                      Copy your new intake secret now — it will only be shown once
                    </p>
                    <p className="mt-0.5 text-xs text-[hsl(var(--muted-foreground))]">
                      Any previous secret for this workspace has been invalidated immediately. Include an{' '}
                      <code className="font-mono">x-webhook-timestamp</code> header (epoch seconds or ISO) on every delivery.
                    </p>
                  </div>
                </div>
                <Badge>One-time reveal</Badge>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3 py-2">
                <code className="break-all font-mono text-xs font-bold" data-testid="text-revealed-secret">
                  {rotatedSecret.secret}
                </code>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="primary"
                    onClick={() => copyText('secret', rotatedSecret.secret)}
                    data-testid="button-copy-revealed-secret"
                  >
                    {copiedKey === 'secret' ? <Check size={12} /> : <Copy size={12} />}
                    {copiedKey === 'secret' ? 'Copied secret' : 'Copy secret'}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => copyText('curl', curlSnippet)}
                    data-testid="button-copy-curl"
                  >
                    {copiedKey === 'curl' ? <Check size={12} /> : <Copy size={12} />}
                    {copiedKey === 'curl' ? 'Copied cURL' : 'Copy signed cURL'}
                  </Button>
                </div>
              </div>
            </div>
          )}
        </div>
      </Section>

      </div>
      <div id="settings-policy">
      <Section title="Policy controls" description="Guardrails for safe follow-through.">
        <div className="mt-5 space-y-4">
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-[hsl(var(--muted-foreground))]">Maximum call attempts</label>
            <Input
              type="number"
              min="1"
              max="10"
              value={data.max_call_attempts}
              onChange={(event) => set('max_call_attempts', event.target.value)}
              className="w-full"
              data-testid="input-max-attempts"
            />
          </div>

          <div className="rounded-lg border border-[hsl(var(--primary))/0.35] bg-[hsl(var(--primary))/0.06] p-4">
            <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[hsl(var(--primary))]">
              <PhoneCall size={14} /> Test AI voice call
            </p>
            <p className="mt-1 text-xs text-[hsl(var(--muted-foreground))]">
              Dial your personal phone to experience the AI voice quality, response latency, and qualification script.
            </p>
            <div className="mt-3 flex gap-2">
              <input
                type="tel"
                value={testPhone}
                onChange={(e) => {
                  setTestPhone(e.target.value);
                  if (testStatus !== 'idle') setTestStatus('idle');
                }}
                placeholder={data.transfer_number || '+19175550188'}
                className="min-w-0 flex-1 rounded-md border border-[hsl(var(--input))] bg-[hsl(var(--background))] px-3 py-2 text-xs outline-none focus:border-[hsl(var(--primary))] focus:ring-1 focus:ring-[hsl(var(--primary))]"
                data-testid="input-test-phone"
              />
              <Button
                type="button"
                variant="primary"
                onClick={handleSendTestCall}
                disabled={testStatus === 'calling' || importLeads.isPending || startCall.isPending}
                className="shrink-0 text-xs"
                data-testid="button-test-call"
              >
                {testStatus === 'calling' ? (
                  <Loader2 size={13} className="animate-spin" />
                ) : (
                  <PhoneCall size={13} />
                )}
                {testStatus === 'calling' ? 'Calling…' : 'Call my phone'}
              </Button>
            </div>
            {testMessage && (
              <div className={`mt-2.5 flex items-center gap-1.5 text-xs font-medium ${
                testStatus === 'success'
                  ? 'text-[hsl(var(--success))]'
                  : testStatus === 'error'
                    ? 'text-[hsl(var(--destructive))]'
                    : 'text-[hsl(var(--muted-foreground))]'
              }`} data-testid="text-test-call-status">
                {testStatus === 'success' ? (
                  <CheckCircle2 size={13} className="shrink-0" />
                ) : testStatus === 'error' ? (
                  <AlertTriangle size={13} className="shrink-0" />
                ) : null}
                <span>{testMessage}</span>
              </div>
            )}
          </div>
        </div>
      </Section>

      </div>
      <div id="settings-language">
      <Section title="Approved language" description="Keep the assistant inside the lines your team trusts.">
        <div className="mt-5 grid gap-5 lg:grid-cols-2">
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-[hsl(var(--muted-foreground))]">Approved FAQ</label>
            <TextArea
              value={data.approved_faq ?? ''}
              onChange={(event) => set('approved_faq', event.target.value)}
              testId="textarea-approved-faq"
              className="w-full"
              rows={5}
            />
          </div>
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-[hsl(var(--muted-foreground))]">Qualification questions</label>
            <TextArea
              value={questionsText ?? (data.qualification_questions || []).join('\n')}
              onChange={(event) => {
                setSavedNotice(false);
                setQuestionsText(event.target.value);
              }}
              testId="textarea-qualification-questions"
              className="w-full"
              rows={5}
            />
          </div>
        </div>
        <div className="mt-5 space-y-2">
          <label className="block text-xs font-semibold text-[hsl(var(--muted-foreground))]">Escalation rules</label>
          <TextArea
            value={data.escalation_rules ?? ''}
            onChange={(event) => set('escalation_rules', event.target.value)}
            testId="textarea-escalation"
            className="w-full"
            rows={4}
          />
        </div>
      </Section>
      </div>
    </form>
  );
}
