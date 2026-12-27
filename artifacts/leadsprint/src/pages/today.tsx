import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link } from 'wouter';
import {
  Activity as ActivityIcon,
  AlertTriangle,
  ArrowUpRight,
  CalendarDays,
  CheckCircle2,
  ChevronRight,
  CircleDot,
  Flame,
  Loader2,
  MessageSquare,
  PhoneCall,
  RotateCcw,
  UsersRound,
} from 'lucide-react';
import {
  getGetActivityQueryKey,
  getGetTodayQueryKey,
  useGetActivity,
  useGetToday,
  useReopenActivity,
  useResolveActivity,
} from '@workspace/api-client-react';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  MetricCard,
  PageHeader,
  Section,
  formatTime,
  relativeTime,
  statusTone,
} from '@/components/common';
import { SetupChecklist } from '@/components/setup-checklist';

function errorMessage(err: unknown, fallback: string): string {
  return (
    (err as { data?: { error?: string }; message?: string })?.data?.error ||
    (err as { message?: string })?.message ||
    fallback
  );
}

export default function TodayPage() {
  const queryClient = useQueryClient();
  const today = useGetToday();
  const activity = useGetActivity({ limit: 8 });
  const unresolvedMessages = useGetActivity({ type: 'message', unresolved: true, limit: 20 });
  const resolveActivity = useResolveActivity();
  const reopenActivity = useReopenActivity();
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const refreshActivityQueries = () => {
    queryClient.invalidateQueries({ queryKey: getGetTodayQueryKey() });
    queryClient.invalidateQueries({ queryKey: getGetActivityQueryKey({ limit: 8 }) });
    queryClient.invalidateQueries({
      queryKey: getGetActivityQueryKey({ type: 'message', unresolved: true, limit: 20 }),
    });
  };

  const handleResolve = (id: string) => {
    setActionError(null);
    setPendingId(id);
    resolveActivity.mutate(
      { id },
      {
        onSuccess: () => refreshActivityQueries(),
        onError: (err) => setActionError(errorMessage(err, 'Could not mark message as resolved.')),
        onSettled: () => setPendingId(null),
      },
    );
  };

  const handleReopen = (id: string) => {
    setActionError(null);
    setPendingId(id);
    reopenActivity.mutate(
      { id },
      {
        onSuccess: () => refreshActivityQueries(),
        onError: (err) => setActionError(errorMessage(err, 'Could not reopen message.')),
        onSettled: () => setPendingId(null),
      },
    );
  };

  if (today.isLoading) {
    return (
      <div className="space-y-5">
        <PageHeader
          eyebrow="Console"
          title="Dashboard"
          description="Loading your desk view…"
        />
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {[1, 2, 3, 4, 5, 6].map((n) => (
            <MetricCard
              key={n}
              label="—"
              value="—"
              detail="—"
              icon={UsersRound}
            />
          ))}
        </div>
      </div>
    );
  }

  if (today.isError || !today.data) {
    return (
      <div className="space-y-5">
        <PageHeader eyebrow="Console" title="Dashboard" />
        <ErrorState retry={() => today.refetch()} />
      </div>
    );
  }

  const { metrics, setup_warnings, upcoming, recent_activity } = today.data;
  const events = activity.data?.length ? activity.data : recent_activity;
  const openMessages = unresolvedMessages.data ?? [];

  return (
    <div className="animate-rise-in space-y-6">
      <PageHeader
        title="Dashboard"
        description={today.data.date_label}
        action={
          <Link
            href="/workspace/leads"
            data-testid="link-review-leads"
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-gradient-to-b from-[#5b52f0] to-[#4f46e5] px-3.5 text-sm font-medium text-white shadow-[0_1px_2px_rgba(15,23,42,0.08),0_3px_10px_rgba(79,70,229,0.22)] transition-all hover:from-[#4f46e5] hover:to-[#4338ca]"
          >
            Review leads <ChevronRight size={14} />
          </Link>
        }
      />

      {/* Setup banner leads above KPIs so new users immediately see what blocks live calling */}
      <SetupChecklist />

      {/* Single flat 4-column KPI strip instead of 6 heavy floating cards */}
      <div className="grid grid-cols-2 divide-y divide-[hsl(var(--border))] overflow-hidden rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] sm:grid-cols-4 sm:divide-x sm:divide-y-0">
        <Link
          href="/workspace/leads"
          className="p-4 transition-colors hover:bg-[hsl(var(--muted))]/50"
          data-testid="link-metric-new-leads"
        >
          <p className="text-xs font-medium text-[hsl(var(--muted-foreground))]">New leads</p>
          <p className="mt-1.5 text-2xl font-bold tracking-tight text-[hsl(var(--foreground))] tabular-nums">
            {metrics.new_leads}
          </p>
          <p className="mt-0.5 text-xs text-[hsl(var(--muted-foreground))]">
            {metrics.hot_leads > 0 ? `${metrics.hot_leads} hot` : 'awaiting touch'}
          </p>
        </Link>
        <Link
          href="/workspace/calls"
          className="p-4 transition-colors hover:bg-[hsl(var(--muted))]/50"
          data-testid="link-metric-calls-in-progress"
        >
          <p className="text-xs font-medium text-[hsl(var(--muted-foreground))]">Active calls</p>
          <p className="mt-1.5 text-2xl font-bold tracking-tight text-[hsl(var(--foreground))] tabular-nums">
            {metrics.calls_in_progress}
          </p>
          <p className="mt-0.5 text-xs text-[hsl(var(--muted-foreground))]">
            {metrics.failed_calls > 0 ? `${metrics.failed_calls} failed` : 'live right now'}
          </p>
        </Link>
        <Link
          href="/workspace/appointments"
          className="p-4 transition-colors hover:bg-[hsl(var(--muted))]/50"
          data-testid="link-metric-appointments-today"
        >
          <p className="text-xs font-medium text-[hsl(var(--muted-foreground))]">Appointments</p>
          <p className="mt-1.5 text-2xl font-bold tracking-tight text-[hsl(var(--foreground))] tabular-nums">
            {metrics.appointments_today}
          </p>
          <p className="mt-0.5 text-xs text-[hsl(var(--muted-foreground))]">today</p>
        </Link>
        <button
          type="button"
          onClick={() => document.getElementById('unresolved-messages')?.scrollIntoView({ behavior: 'smooth' })}
          className="p-4 text-left transition-colors hover:bg-[hsl(var(--muted))]/50 cursor-pointer"
          data-testid="card-unresolved-messages"
        >
          <p className="text-xs font-medium text-[hsl(var(--muted-foreground))]">Needs attention</p>
          <p
            className={`mt-1.5 text-2xl font-bold tracking-tight tabular-nums ${
              metrics.unresolved_messages + metrics.failed_calls > 0
                ? 'text-amber-700'
                : 'text-[hsl(var(--foreground))]'
            }`}
          >
            {metrics.unresolved_messages + metrics.failed_calls}
          </p>
          <p className="mt-0.5 text-xs text-[hsl(var(--muted-foreground))]">
            {metrics.unresolved_messages} msg · {metrics.failed_calls} failed
          </p>
        </button>
      </div>

      {actionError && (
        <p
          role="alert"
          className="rounded-lg border border-[hsl(var(--destructive))/0.4] bg-[hsl(var(--destructive))/0.08] px-4 py-3 text-sm text-[hsl(var(--destructive))]"
          data-testid="text-activity-error"
        >
          {actionError}
        </p>
      )}

      <div id="unresolved-messages" data-testid="section-unresolved-messages">
        <Section
          title="Unresolved messages"
          description="Caller questions, escalation notes, and callback requests awaiting a human reply."
          action={
            <Badge className={openMessages.length > 0 ? 'border-[#b36b00]/30 bg-[#b36b00]/10 text-[#b36b00]' : ''}>
              {openMessages.length} open
            </Badge>
          }
        >
          {openMessages.length === 0 ? (
            <div className="flex items-center gap-3 rounded-lg border border-dashed border-[hsl(var(--border))] px-4 py-4 text-sm text-[hsl(var(--muted-foreground))]">
              <CheckCircle2 size={18} className="shrink-0 text-[hsl(var(--success))]" />
              <span>No unresolved caller messages. Any escalated question or callback request will appear here.</span>
            </div>
          ) : (
            <div className="divide-y divide-[hsl(var(--border))]">
              {openMessages.map((msg) => {
                const isBusy = pendingId === msg.id;
                return (
                  <div
                    key={msg.id}
                    className="flex flex-col gap-3 px-2 py-3.5 sm:flex-row sm:items-center sm:justify-between"
                    data-testid={`row-unresolved-message-${msg.id}`}
                  >
                    <div className="flex min-w-0 items-start gap-3">
                      <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#b36b00]/10 text-[#b36b00]">
                        <MessageSquare size={15} />
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-[hsl(var(--foreground))]">
                          {msg.title}
                        </p>
                        <p className="mt-0.5 text-xs leading-5 text-[hsl(var(--muted-foreground))]">
                          {msg.detail}
                        </p>
                        <p className="mt-1 font-mono text-xs text-[hsl(var(--muted-foreground))]">
                          {relativeTime(msg.created_at)}
                        </p>
                      </div>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="primary"
                      disabled={isBusy}
                      onClick={() => handleResolve(msg.id)}
                      className="shrink-0"
                      data-testid={`button-resolve-message-${msg.id}`}
                    >
                      {isBusy ? <Loader2 size={13} className="animate-spin" /> : <CheckCircle2 size={13} />}
                      Mark resolved
                    </Button>
                  </div>
                );
              })}
            </div>
          )}
        </Section>
      </div>

      {setup_warnings.length > 0 && (
        <Section
          title="Setup checks before you dial"
          description="Open settings to clear these items."
          action={
            <Link
              href="/workspace/business-settings"
              className="text-xs font-bold text-[hsl(var(--primary))] hover:underline"
              data-testid="link-fix-settings"
            >
              Open settings <ArrowUpRight size={13} className="ml-1 inline" />
            </Link>
          }
        >
          <div className="grid gap-2 sm:grid-cols-2">
            {setup_warnings.map((warning) => (
              <div key={warning} className="flex items-start gap-2.5 text-sm text-[hsl(var(--muted-foreground))]">
                <span className="mt-[3px] h-1.5 w-1.5 shrink-0 rounded-full bg-[hsl(var(--muted-foreground))]" />
                {warning}
              </div>
            ))}
          </div>
        </Section>
      )}

      <div className="grid gap-5 xl:grid-cols-[1.15fr_0.85fr]">
        <Section
          title="Upcoming handoffs"
          description="Confirmed meetings on the calendar"
          action={
            <Link
              href="/workspace/appointments"
              className="text-xs font-bold text-[hsl(var(--primary))] hover:underline"
              data-testid="link-all-appointments"
            >
              View all
            </Link>
          }
        >
          {upcoming.length === 0 ? (
            <EmptyState
              icon={CalendarDays}
              title="No appointments on deck"
              description="Verified bookings will appear here once a lead chooses a slot."
            />
          ) : (
            <div className="divide-y divide-[hsl(var(--border))]">
              {upcoming.slice(0, 5).map((appointment) => (
                <div key={appointment.id} className="flex items-center gap-3 px-4 py-3.5">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-[hsl(var(--muted))] font-mono text-xs text-[hsl(var(--primary))]">
                    {formatTime(appointment.start_time)}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-[hsl(var(--foreground))]">
                      {appointment.lead_name}
                    </p>
                    <p className="truncate text-xs text-[hsl(var(--muted-foreground))]">
                      {appointment.service_or_property} · {appointment.calendar_provider}
                    </p>
                  </div>
                  <Badge className={statusTone(appointment.status)}>
                    {appointment.status}
                  </Badge>
                </div>
              ))}
            </div>
          )}
        </Section>

        <Section
          title="Recent activity"
          description="The last few desk movements"
        >
          {!events?.length ? (
            <EmptyState
              icon={ActivityIcon}
              title="The desk is quiet"
              description="Lead, call, booking, and import events will land here."
            />
          ) : (
            <div className="divide-y divide-[hsl(var(--border))]">
              {events.slice(0, 6).map((event) => {
                const isMessage = event.type === 'message';
                const isResolved = Boolean(event.resolved_at);
                const isBusy = pendingId === event.id;
                return (
                  <div key={event.id} className="flex items-start gap-3 px-4 py-3.5">
                    <div className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[hsl(var(--muted))] text-[hsl(var(--primary))]">
                      <CircleDot size={12} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-sm font-semibold text-[hsl(var(--foreground))]">
                          {event.title}
                        </p>
                        {isMessage && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => (isResolved ? handleReopen(event.id) : handleResolve(event.id))}
                            className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[hsl(var(--border))] px-2 py-0.5 text-xs font-semibold text-[hsl(var(--foreground))] hover:bg-[hsl(var(--muted))] disabled:opacity-50"
                            data-testid={`button-activity-toggle-${event.id}`}
                          >
                            {isBusy ? (
                              <Loader2 size={11} className="animate-spin" />
                            ) : isResolved ? (
                              <RotateCcw size={11} />
                            ) : (
                              <CheckCircle2 size={11} />
                            )}
                            {isResolved ? 'Reopen' : 'Resolve'}
                          </button>
                        )}
                      </div>
                      <p className="mt-0.5 text-xs leading-5 text-[hsl(var(--muted-foreground))]">
                        {event.detail}
                      </p>
                      <p className="mt-1 font-mono text-xs text-[hsl(var(--muted-foreground))]">
                        {relativeTime(event.created_at)}
                        {isResolved && event.resolved_by ? ` · Resolved by ${event.resolved_by}` : ''}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Section>
      </div>
    </div>
  );
}
