import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Download,
  FileText,
  Phone,
  Printer,
  Search,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import {
  getGetCallsQueryKey,
  useGetConsentAudit,
  useGetLeads,
  useStartCall,
} from '@workspace/api-client-react';
import {
  Button,
  ConsentBadge,
  EmptyState,
  ErrorState,
  PageHeader,
  Section,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  formatDate,
  initials,
} from '@/components/common';

function escapeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export default function ContactsPage() {
  const [search, setSearch] = useState('');
  const [showAuditModal, setShowAuditModal] = useState(false);
  const [callFeedback, setCallFeedback] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const queryClient = useQueryClient();
  const leads = useGetLeads();
  const consentAudit = useGetConsentAudit();
  const startCall = useStartCall();

  if (leads.isLoading) {
    return (
      <div className="space-y-5">
        <PageHeader eyebrow="Console" title="Contacts" />
        {[1, 2, 3, 4, 5].map((n) => (
          <Skeleton key={n} className="h-10 w-full" />
        ))}
      </div>
    );
  }

  if (leads.isError) {
    return (
      <div className="space-y-5">
        <PageHeader eyebrow="Console" title="Contacts" />
        <ErrorState retry={() => leads.refetch()} />
      </div>
    );
  }

  const contactsList = (leads.data || []).filter((item) => {
    return (
      item.name.toLowerCase().includes(search.toLowerCase()) ||
      item.phone.includes(search) ||
      (item.email && item.email.toLowerCase().includes(search.toLowerCase())) ||
      item.location.toLowerCase().includes(search.toLowerCase())
    );
  });

  const handleCallContact = (contact: (typeof contactsList)[number]) => {
    setCallFeedback(null);
    startCall.mutate(
      { data: { lead_id: contact.id } },
      {
        onSuccess: () => {
          setCallFeedback({
            tone: 'success',
            text: `Call queued for ${contact.name} (${contact.phone}). Watch Call History for provider handoff.`,
          });
          queryClient.invalidateQueries({ queryKey: getGetCallsQueryKey() });
        },
        onError: (error) => {
          const detail =
            (error as { data?: { error?: string }; message?: string })?.data?.error ||
            (error as { message?: string })?.message ||
            'The call could not be started.';
          setCallFeedback({
            tone: 'error',
            text: `${contact.name}: ${detail}`,
          });
          queryClient.invalidateQueries({ queryKey: getGetCallsQueryKey() });
        },
      },
    );
  };

  const handleExportCsv = () => {
    const report = consentAudit.data;
    if (!report) return;
    const headers = [
      'contact_id',
      'name',
      'phone',
      'email',
      'timezone',
      'consent_status',
      'consent_source',
      'consent_at_utc',
      'consent_evidence',
      'suppressed_at_utc',
      'suppression_reason',
      'lead_source',
    ];
    const rows = [
      headers.join(','),
      ...report.records.map((rec) =>
        [
          rec.contact_id,
          rec.name,
          rec.phone,
          rec.email,
          rec.timezone,
          rec.consent_status,
          rec.consent_source,
          rec.consent_at,
          rec.consent_evidence,
          rec.suppressed_at,
          rec.suppression_reason,
          rec.lead_source,
        ]
          .map(escapeCsvCell)
          .join(','),
      ),
    ];
    const blob = new Blob([rows.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `leadsprint-tcpa-consent-audit-${report.generated_at.slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="animate-rise-in space-y-6">
      <PageHeader
        eyebrow="Console"
        title="Contacts"
        description="Verified contact records, recipient timezones, and exportable TCPA consent audit logs."
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={consentAudit.isLoading || !consentAudit.data}
              onClick={handleExportCsv}
              data-testid="button-export-consent-csv"
            >
              <Download size={14} /> Export TCPA CSV
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              disabled={consentAudit.isLoading || !consentAudit.data}
              onClick={() => setShowAuditModal(true)}
              data-testid="button-open-consent-pdf"
            >
              <FileText size={14} /> PDF Consent Proof
            </Button>
          </div>
        }
      />

      {callFeedback && (
        <div
          role={callFeedback.tone === 'error' ? 'alert' : 'status'}
          className={`flex items-center gap-2 rounded-lg border px-4 py-3 text-sm ${
            callFeedback.tone === 'success'
              ? 'border-[hsl(var(--success))/0.35] bg-[hsl(var(--success))/0.08] text-[hsl(var(--success))]'
              : 'border-[hsl(var(--destructive))/0.4] bg-[hsl(var(--destructive))/0.08] text-[hsl(var(--destructive))]'
          }`}
          data-testid="banner-contact-call-feedback"
        >
          {callFeedback.tone === 'success' ? (
            <CheckCircle2 size={15} className="shrink-0" />
          ) : (
            <AlertTriangle size={15} className="shrink-0" />
          )}
          <span>{callFeedback.text}</span>
        </div>
      )}

      <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
        <div className="relative flex-1 max-w-md">
          <Search size={16} className="absolute left-3.5 top-[50%] -translate-y-[50%] text-[hsl(var(--muted-foreground))]" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search contacts by name, phone, or email…"
            className="w-full rounded-md border border-[hsl(var(--input))] bg-[hsl(var(--background))] pl-10 pr-4 py-2.5 text-sm text-[hsl(var(--foreground))] placeholder-[hsl(var(--muted-foreground))] outline-none focus:border-[hsl(var(--primary))] focus:ring-1 focus:ring-[hsl(var(--primary))]"
          />
        </div>
        <div className="flex items-center gap-3 text-xs font-mono text-[hsl(var(--muted-foreground))]">
          <span>{contactsList.length} contacts</span>
          {consentAudit.data && (
            <span className="inline-flex items-center gap-1 rounded-md border border-[hsl(var(--border))] px-2 py-1">
              <ShieldCheck size={12} className="text-[#23875b]" />
              {consentAudit.data.valid_consent_count} verified · {consentAudit.data.revoked_count} revoked
            </span>
          )}
        </div>
      </div>

      {contactsList.length === 0 ? (
        <EmptyState
          icon={Users}
          title="No contacts found"
          description="Inbound enquiries automatically create compliant contact profiles here."
        />
      ) : (
        <Section>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-[24%]">Contact</TableHead>
                <TableHead className="w-[18%]">Phone &amp; timezone</TableHead>
                <TableHead className="w-[14%]">Language &amp; area</TableHead>
                <TableHead className="w-[28%]">TCPA consent &amp; evidence</TableHead>
                <TableHead className="w-[10%] text-right">Last activity</TableHead>
                <TableHead className="w-[10%] text-right" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {contactsList.map((contact) => (
                <TableRow key={contact.id}>
                  <TableCell>
                    <div className="flex items-center gap-3">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[hsl(var(--primary))/0.10] font-bold text-xs text-[hsl(var(--primary))]">
                        {initials(contact.name)}
                      </div>
                      <div>
                        <p className="text-sm font-semibold text-[hsl(var(--foreground))]">
                          {contact.name}
                        </p>
                        <p className="mt-0.5 text-xs text-[hsl(var(--muted-foreground))]">
                          {contact.email || 'No email provided'}
                        </p>
                      </div>
                    </div>
                  </TableCell>
                  <TableCell>
                    <p className="font-mono text-xs font-semibold text-[hsl(var(--foreground))]">
                      {contact.phone}
                    </p>
                    <p className="mt-0.5 text-xs text-[hsl(var(--muted-foreground))] flex items-center gap-1">
                      <Clock size={11} /> {contact.timezone || 'Timezone unknown'}
                    </p>
                  </TableCell>
                  <TableCell>
                    <span className="rounded-md border border-[hsl(var(--border))] bg-[hsl(var(--muted))/0.4] px-2 py-0.5 text-xs text-[hsl(var(--muted-foreground))]">
                      {contact.preferred_language === 'es' ? 'Spanish' : 'English'}
                    </span>
                    <p className="mt-1 text-xs text-[hsl(var(--muted-foreground))] font-medium">
                      {contact.location}
                    </p>
                  </TableCell>
                  <TableCell>
                    <ConsentBadge status={contact.consent_status} unknownLabel="Consent unknown" />
                    <p className="mt-1 text-xs text-[hsl(var(--muted-foreground))] truncate max-w-xs">
                      {contact.consent_source || 'No consent source recorded'}
                      {contact.consent_at ? ` · ${formatDate(contact.consent_at)}` : ''}
                    </p>
                    {contact.consent_evidence && (
                      <p className="mt-0.5 text-xs italic text-[hsl(var(--muted-foreground))] line-clamp-1 max-w-xs" title={contact.consent_evidence}>
                        “{contact.consent_evidence}”
                      </p>
                    )}
                  </TableCell>
                  <TableCell className="text-right">
                    <p className="font-mono text-xs text-[hsl(var(--muted-foreground))]">
                      {contact.last_call ? formatDate(contact.last_call) : 'Never dialed'}
                    </p>
                  </TableCell>
                  <TableCell className="text-right">
                    <button
                      type="button"
                      onClick={() => handleCallContact(contact)}
                      disabled={startCall.isPending || !contact.callable}
                      title={!contact.callable ? contact.consent_detail : undefined}
                      className="inline-flex items-center gap-1.5 rounded-md border border-[hsl(var(--border))] bg-[hsl(var(--card))] px-3 py-1.5 text-xs font-semibold text-[hsl(var(--primary))] hover:bg-[hsl(var(--primary))/0.05] disabled:opacity-40"
                    >
                      <Phone size={12} />
                      <span>Call</span>
                    </button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Section>
      )}

      {showAuditModal && consentAudit.data && (
        <div
          role="presentation"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[hsl(var(--foreground))/0.35] p-4 print:static print:bg-white print:p-0"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setShowAuditModal(false);
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-label="TCPA Consent Audit Log"
            className="max-h-[90vh] w-full max-w-5xl overflow-y-auto rounded-2xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-6 shadow-xl print:max-h-none print:border-0 print:shadow-none"
            data-testid="modal-consent-audit-pdf"
          >
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[hsl(var(--border))] pb-4">
              <div>
                <p className="text-xs font-bold uppercase tracking-widest text-[hsl(var(--muted-foreground))]">
                  TCPA Compliance Audit Log
                </p>
                <h2 className="mt-1 text-xl font-bold text-[hsl(var(--foreground))]">
                  {consentAudit.data.business_name} — Consent Proof Certificate
                </h2>
                <p className="mt-1 font-mono text-xs text-[hsl(var(--muted-foreground))]">
                  Workspace ID: {consentAudit.data.business_id} · Generated (UTC): {consentAudit.data.generated_at}
                </p>
              </div>
              <div className="flex items-center gap-2 print:hidden">
                <Button type="button" size="sm" variant="secondary" onClick={handleExportCsv}>
                  <Download size={13} /> CSV
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="primary"
                  onClick={() => window.print()}
                  data-testid="button-print-consent-pdf"
                >
                  <Printer size={13} /> Print / Save PDF
                </Button>
                <button
                  type="button"
                  onClick={() => setShowAuditModal(false)}
                  aria-label="Close audit preview"
                  className="rounded-md p-1.5 text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--muted))]"
                >
                  <X size={18} />
                </button>
              </div>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-lg border border-[hsl(var(--border))] p-3">
                <p className="text-xs font-bold uppercase text-[hsl(var(--muted-foreground))]">Total contacts</p>
                <p className="mt-1 font-mono text-lg font-bold">{consentAudit.data.total_contacts}</p>
              </div>
              <div className="rounded-lg border border-[#23875b]/30 bg-[#23875b]/5 p-3">
                <p className="text-xs font-bold uppercase text-[#23875b]">Verified consent</p>
                <p className="mt-1 font-mono text-lg font-bold text-[#23875b]">{consentAudit.data.valid_consent_count}</p>
              </div>
              <div className="rounded-lg border border-[#d6383e]/30 bg-[#d6383e]/5 p-3">
                <p className="text-xs font-bold uppercase text-[#d6383e]">Revoked / DNC</p>
                <p className="mt-1 font-mono text-lg font-bold text-[#d6383e]">{consentAudit.data.revoked_count}</p>
              </div>
              <div className="rounded-lg border border-[#b36b00]/30 bg-[#b36b00]/5 p-3">
                <p className="text-xs font-bold uppercase text-[#b36b00]">Unknown (blocked)</p>
                <p className="mt-1 font-mono text-lg font-bold text-[#b36b00]">{consentAudit.data.unknown_count}</p>
              </div>
            </div>

            <div className="mt-5 overflow-x-auto rounded-lg border border-[hsl(var(--border))]">
              <table className="w-full border-collapse text-left text-xs">
                <thead className="bg-[hsl(var(--muted))/0.6] text-xs uppercase tracking-wider text-[hsl(var(--muted-foreground))]">
                  <tr>
                    <th className="px-3 py-2.5">Contact</th>
                    <th className="px-3 py-2.5">Phone / TZ</th>
                    <th className="px-3 py-2.5">Status</th>
                    <th className="px-3 py-2.5">Timestamp (UTC)</th>
                    <th className="px-3 py-2.5">Source &amp; Verbatim Evidence</th>
                    <th className="px-3 py-2.5">Suppression Proof</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[hsl(var(--border))]">
                  {consentAudit.data.records.map((rec) => (
                    <tr key={rec.contact_id}>
                      <td className="px-3 py-2.5 align-top">
                        <p className="font-semibold text-[hsl(var(--foreground))]">{rec.name}</p>
                        <p className="font-mono text-xs text-[hsl(var(--muted-foreground))]">{rec.contact_id}</p>
                      </td>
                      <td className="px-3 py-2.5 align-top font-mono">
                        <p>{rec.phone}</p>
                        <p className="text-xs text-[hsl(var(--muted-foreground))]">{rec.timezone || 'Unknown'}</p>
                      </td>
                      <td className="px-3 py-2.5 align-top">
                        <ConsentBadge status={rec.consent_status} />
                      </td>
                      <td className="px-3 py-2.5 align-top font-mono text-xs">
                        {rec.consent_at || '—'}
                      </td>
                      <td className="px-3 py-2.5 align-top max-w-xs">
                        <p className="font-medium">{rec.consent_source || 'None recorded'}</p>
                        {rec.consent_evidence && (
                          <p className="mt-0.5 italic text-[hsl(var(--muted-foreground))]">
                            “{rec.consent_evidence}”
                          </p>
                        )}
                      </td>
                      <td className="px-3 py-2.5 align-top text-xs">
                        {rec.suppressed_at ? (
                          <div>
                            <p className="font-mono text-[#d6383e]">{rec.suppressed_at}</p>
                            {rec.suppression_reason && (
                              <p className="text-[hsl(var(--muted-foreground))]">{rec.suppression_reason}</p>
                            )}
                          </div>
                        ) : (
                          '—'
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
