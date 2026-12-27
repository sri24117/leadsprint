import { useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  CheckCircle2,
  CreditCard,
  ExternalLink,
  Gauge,
  Loader2,
  ShieldAlert,
  Sparkles,
} from "lucide-react";
import {
  getGetBillingQueryKey,
  getGetUsageQueryKey,
  useCreateBillingCheckout,
  useCreateBillingPortal,
  useGetBilling,
  useUpdateBillingLimits,
  type BillingPlanTier,
} from "@workspace/api-client-react";
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  Input,
  PageHeader,
  Section,
  Skeleton,
  StatusBadge,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Toggle,
} from "@/components/common";

function errorMessage(err: unknown, fallback: string): string {
  return (
    (err as { data?: { error?: string }; message?: string })?.data?.error ||
    (err as { message?: string })?.message ||
    fallback
  );
}

function safeHttpsRedirect(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:";
  } catch {
    return false;
  }
}

const PLAN_CARDS: Array<{
  tier: BillingPlanTier;
  name: string;
  priceLabel: string;
  minutes: number;
  summary: string;
}> = [
  {
    tier: "pilot",
    name: "Pilot",
    priceLabel: "$499/mo",
    minutes: 300,
    summary: "Single desk rollout with 300 included voice minutes per month.",
  },
  {
    tier: "growth",
    name: "Growth",
    priceLabel: "$1,250/mo",
    minutes: 1000,
    summary: "Multi-operator team with 1,000 included voice minutes per month.",
  },
  {
    tier: "scale",
    name: "Scale",
    priceLabel: "$2,900/mo",
    minutes: 3000,
    summary: "High-volume outbound & multi-business agency stack with 3,000 included minutes per month.",
  },
];

export default function BillingPage() {
  const queryClient = useQueryClient();
  const billing = useGetBilling();
  const updateLimits = useUpdateBillingLimits();
  const createCheckout = useCreateBillingCheckout();
  const createPortal = useCreateBillingPortal();

  const [capDraft, setCapDraft] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [pendingTier, setPendingTier] = useState<BillingPlanTier | null>(null);

  if (billing.isLoading) {
    return (
      <div className="space-y-4">
        <PageHeader eyebrow="Manage" title="Billing & Usage Caps" />
        <Skeleton className="h-36 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (billing.isError || !billing.data) {
    return (
      <div className="space-y-5">
        <PageHeader eyebrow="Manage" title="Billing & Usage Caps" />
        <ErrorState retry={() => billing.refetch()} />
      </div>
    );
  }

  const data = billing.data;
  const planMaxMinutes =
    PLAN_CARDS.find((p) => p.tier === data.plan_tier)?.minutes ?? data.monthly_minute_cap;
  const effectiveCap = capDraft ?? String(data.monthly_minute_cap);
  const effectiveEnforce = data.enforce_minute_cap;
  const usagePct =
    data.monthly_minute_cap > 0
      ? Math.min(100, Math.round((data.voice_minutes_used / data.monthly_minute_cap) * 100))
      : 0;

  const billingTone =
    data.billing_status === "active" || data.billing_status === "trialing"
      ? "success"
      : "danger";

  const handleSaveLimits = (event: FormEvent) => {
    event.preventDefault();
    setNotice(null);
    setErrorBanner(null);
    const parsedCap = Number(effectiveCap);
    if (!Number.isFinite(parsedCap) || parsedCap < 10 || parsedCap > planMaxMinutes) {
      setErrorBanner(
        `Monthly minute cap must be between 10 and ${planMaxMinutes.toLocaleString()} minutes on the ${data.plan_tier} plan. Upgrade your plan to raise the cap.`,
      );
      return;
    }
    updateLimits.mutate(
      {
        data: {
          monthly_minute_cap: Math.round(parsedCap),
          enforce_minute_cap: effectiveEnforce,
        },
      },
      {
        onSuccess: (updated) => {
          setCapDraft(null);
          setNotice("Monthly minute cap settings saved.");
          queryClient.setQueryData(getGetBillingQueryKey(), updated);
          queryClient.invalidateQueries({ queryKey: getGetUsageQueryKey() });
        },
        onError: (err) => {
          setErrorBanner(errorMessage(err, "Could not update minute cap settings."));
        },
      },
    );
  };

  const handleCheckout = (tier: BillingPlanTier) => {
    setNotice(null);
    setErrorBanner(null);
    setPendingTier(tier);
    createCheckout.mutate(
      { data: { plan_tier: tier } },
      {
        onSuccess: (res) => {
          if (safeHttpsRedirect(res.url)) {
            window.location.assign(res.url);
          } else {
            setErrorBanner("Stripe returned an unexpected checkout URL.");
          }
        },
        onError: (err) => {
          setErrorBanner(errorMessage(err, "Could not start Stripe checkout."));
        },
        onSettled: () => setPendingTier(null),
      },
    );
  };

  const handlePortal = () => {
    setNotice(null);
    setErrorBanner(null);
    createPortal.mutate(undefined, {
      onSuccess: (res) => {
        if (safeHttpsRedirect(res.url)) {
          window.location.assign(res.url);
        } else {
          setErrorBanner("Stripe returned an unexpected portal URL.");
        }
      },
      onError: (err) => {
        setErrorBanner(errorMessage(err, "Could not open Stripe customer portal."));
      },
    });
  };

  return (
    <div className="animate-rise-in space-y-6">
      <PageHeader
        eyebrow="Manage"
        title="Billing & Usage Caps"
        description="Live voice minute metering, hard-stop call caps, and Stripe subscription management."
        action={
          data.can_manage_billing && data.stripe_connected ? (
            <Button
              type="button"
              variant="secondary"
              disabled={createPortal.isPending}
              onClick={handlePortal}
              data-testid="button-stripe-portal"
            >
              {createPortal.isPending ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <ExternalLink size={14} />
              )}
              Manage in Stripe
            </Button>
          ) : undefined
        }
      />

      {errorBanner && (
        <p
          role="alert"
          className="rounded-lg border border-[hsl(var(--destructive))/0.4] bg-[hsl(var(--destructive))/0.08] px-4 py-3 text-sm text-[hsl(var(--destructive))]"
          data-testid="text-billing-error"
        >
          {errorBanner}
        </p>
      )}
      {notice && (
        <p
          role="status"
          className="flex items-center gap-2 rounded-lg border border-[hsl(var(--success))/0.35] bg-[hsl(var(--success))/0.08] px-4 py-3 text-sm text-[hsl(var(--success))]"
          data-testid="text-billing-notice"
        >
          <CheckCircle2 size={15} className="shrink-0" />
          <span>{notice}</span>
        </p>
      )}

      {(data.cap_reached || data.billing_status === "past_due" || data.billing_status === "canceled") && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-xl border border-[#d6383e]/35 bg-[#d6383e]/8 p-4 text-sm text-[#d6383e]"
          data-testid="banner-billing-block"
        >
          <ShieldAlert size={18} className="mt-0.5 shrink-0" />
          <div>
            <p className="font-bold">Outbound calling is currently paused by billing policy</p>
            <p className="mt-0.5 text-xs">
              {data.billing_status === "past_due" || data.billing_status === "canceled"
                ? `Subscription status is "${data.billing_status}". Resolve billing in Stripe to resume outbound dialing.`
                : `This workspace has reached its ${data.monthly_minute_cap}-minute monthly hard cap. Increase the cap or upgrade your plan to resume outbound dialing.`}
            </p>
          </div>
        </div>
      )}

      <Section
        title={`Current period — ${data.current_period_label}`}
        description="Metered directly from verified provider call durations."
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Badge className="capitalize">{data.plan_tier} plan</Badge>
            <StatusBadge status={billingTone} label={data.billing_status.replaceAll("_", " ")} />
          </div>
        }
      >
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-[hsl(var(--muted-foreground))]">
                Voice minutes used
              </p>
              <p className="mt-1 font-mono text-3xl font-bold text-[hsl(var(--foreground))]" data-testid="text-minutes-used">
                {data.voice_minutes_used.toFixed(1)}{" "}
                <span className="text-base font-normal text-[hsl(var(--muted-foreground))]">
                  / {data.monthly_minute_cap} min
                </span>
              </p>
            </div>
            <div className="grid grid-cols-3 gap-5 text-right">
              <div>
                <p className="text-xs font-semibold text-[hsl(var(--muted-foreground))]">Remaining</p>
                <p className="font-mono text-sm font-bold">{data.minutes_remaining.toFixed(1)} min</p>
              </div>
              <div>
                <p className="text-xs font-semibold text-[hsl(var(--muted-foreground))]">Est. cost</p>
                <p className="font-mono text-sm font-bold">${data.estimated_cost.toFixed(2)}</p>
              </div>
              <div>
                <p className="text-xs font-semibold text-[hsl(var(--muted-foreground))]">Overage rate</p>
                <p className="font-mono text-sm font-bold">${data.overage_rate_per_minute.toFixed(2)}/min</p>
              </div>
            </div>
          </div>

          <div className="h-2.5 w-full overflow-hidden rounded-full bg-[hsl(var(--muted))]">
            <div
              className={`h-full rounded-full transition-all ${
                usagePct >= 100
                  ? "bg-[#d6383e]"
                  : usagePct >= 80
                    ? "bg-[#b36b00]"
                    : "bg-[hsl(var(--primary))]"
              }`}
              style={{ width: `${usagePct}%` }}
            />
          </div>
          <p className="text-xs text-[hsl(var(--muted-foreground))]">
            {usagePct}% of monthly allocation used ·{" "}
            {data.enforce_minute_cap
              ? "Hard stop enabled (new outbound calls are blocked once the cap is reached)."
              : "Soft cap mode (outbound calls continue past the included allocation)."}
          </p>
        </div>
      </Section>

      <Section
        title="Minute cap & spend guardrails"
        description="Enforced directly inside the server call policy gate before any outbound call is dispatched."
      >
        <form onSubmit={handleSaveLimits} className="mt-4 space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-[hsl(var(--muted-foreground))]">
                Monthly voice minute cap (max {planMaxMinutes.toLocaleString()} on {data.plan_tier})
              </label>
              <Input
                type="number"
                min={10}
                max={planMaxMinutes}
                value={effectiveCap}
                disabled={!data.can_manage_billing}
                onChange={(e) => setCapDraft(e.target.value)}
                className="w-full"
                data-testid="input-minute-cap"
              />
            </div>
            <div className="flex items-end">
              <div className="w-full">
                <Toggle
                  label="Enforce hard minute stop"
                  detail="Always on for self-managed plans so outbound calls stop once your monthly allocation is reached."
                  checked={effectiveEnforce}
                  onChange={() => {
                    // Hard stops cannot be disabled from the console; upgrade plans instead.
                  }}
                  testId="toggle-enforce-minute-cap"
                />
              </div>
            </div>
          </div>
          {data.can_manage_billing ? (
            <Button
              type="submit"
              variant="primary"
              disabled={updateLimits.isPending}
              data-testid="button-save-billing-limits"
            >
              {updateLimits.isPending ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <Gauge size={14} />
              )}
              {updateLimits.isPending ? "Saving…" : "Save minute cap"}
            </Button>
          ) : (
            <p className="text-xs text-[hsl(var(--muted-foreground))]">
              Only workspace owners and admins can adjust minute caps or subscription plans.
            </p>
          )}
        </form>
      </Section>

      <Section
        title="Subscription plans"
        description="Upgrade or switch tiers via Stripe Checkout. Plan changes sync automatically via Stripe webhooks."
      >
        {!data.stripe_configured && (
          <div
            className="mt-4 flex items-start gap-2.5 rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--muted))/0.5] p-3 text-xs text-[hsl(var(--muted-foreground))]"
            data-testid="notice-stripe-unconfigured"
          >
            <AlertTriangle size={15} className="mt-0.5 shrink-0 text-[#b36b00]" />
            <span>
              Stripe Checkout is not configured on this server yet. Set{" "}
              <code className="font-mono">STRIPE_SECRET_KEY</code>,{" "}
              <code className="font-mono">STRIPE_WEBHOOK_SECRET</code>, and{" "}
              <code className="font-mono">STRIPE_PRICE_PILOT / GROWTH / SCALE</code> in your server environment to activate live card billing. Minute caps above remain enforced immediately.
            </span>
          </div>
        )}
        <div className="mt-4 grid gap-4 md:grid-cols-3">
          {PLAN_CARDS.map((plan) => {
            const isCurrent = data.plan_tier === plan.tier;
            const isLoading = pendingTier === plan.tier && createCheckout.isPending;
            return (
              <div
                key={plan.tier}
                className={`flex flex-col justify-between rounded-xl border p-5 ${
                  isCurrent
                    ? "border-[hsl(var(--primary))] bg-[hsl(var(--primary))/0.05]"
                    : "border-[hsl(var(--border))] bg-[hsl(var(--card))]"
                }`}
                data-testid={`card-plan-${plan.tier}`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-base font-bold text-[hsl(var(--foreground))]">{plan.name}</h3>
                    {isCurrent ? (
                      <Badge>Current</Badge>
                    ) : (
                      <span className="font-mono text-xs font-semibold text-[hsl(var(--muted-foreground))]">
                        {plan.priceLabel}
                      </span>
                    )}
                  </div>
                  <p className="mt-2 font-mono text-2xl font-bold text-[hsl(var(--foreground))]">
                    {plan.minutes.toLocaleString()}{" "}
                    <span className="text-xs font-normal text-[hsl(var(--muted-foreground))]">
                      min / mo · {plan.priceLabel}
                    </span>
                  </p>
                  <p className="mt-2 text-xs leading-5 text-[hsl(var(--muted-foreground))]">
                    {plan.summary}
                  </p>
                </div>
                <div className="mt-5">
                  <Button
                    type="button"
                    variant={isCurrent ? "secondary" : "primary"}
                    disabled={
                      !data.can_manage_billing ||
                      !data.stripe_configured ||
                      isLoading ||
                      (isCurrent && data.stripe_connected)
                    }
                    onClick={() => handleCheckout(plan.tier)}
                    className="w-full"
                    data-testid={`button-select-plan-${plan.tier}`}
                  >
                    {isLoading ? (
                      <Loader2 size={14} className="animate-spin" />
                    ) : (
                      <CreditCard size={14} />
                    )}
                    {!data.stripe_configured
                      ? "Configure Stripe env to subscribe"
                      : isCurrent && data.stripe_connected
                        ? "Active plan"
                        : isCurrent
                          ? `Connect ${plan.name} in Stripe`
                          : `Switch to ${plan.name}`}
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      </Section>

      <Section
        title="Monthly usage history"
        description="Recorded voice minutes, bookings, and estimated provider spend by billing month."
      >
        <div className="mt-4">
          {data.history.length === 0 ? (
            <EmptyState
              icon={Sparkles}
              title="No billing periods recorded yet"
              description="Usage rows appear automatically once your workspace starts dialing."
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Period</TableHead>
                  <TableHead>Voice minutes</TableHead>
                  <TableHead>Bookings</TableHead>
                  <TableHead>SMS</TableHead>
                  <TableHead className="text-right">Est. provider cost</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.history.map((period) => (
                  <TableRow key={period.id} data-testid={`row-usage-${period.id}`}>
                    <TableCell className="font-semibold">{period.period_label}</TableCell>
                    <TableCell className="font-mono">{period.voice_minutes.toFixed(1)} min</TableCell>
                    <TableCell>{period.booking_count}</TableCell>
                    <TableCell>{period.sms_count}</TableCell>
                    <TableCell className="text-right font-mono">
                      ${period.estimated_cost.toFixed(2)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </div>
      </Section>
    </div>
  );
}
