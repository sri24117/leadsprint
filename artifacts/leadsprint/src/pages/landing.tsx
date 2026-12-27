import { useState } from "react";
import { Link } from "wouter";
import {
  ArrowRight,
  Bot,
  Building2,
  CalendarCheck2,
  Check,
  FileCheck2,
  Lock,
  PhoneCall,
  ShieldCheck,
  Webhook,
} from "lucide-react";

interface LandingPageProps {
  demoMode?: boolean;
}

interface VerticalPreview {
  key: string;
  label: string;
  sourceLabel: string;
  leadName: string;
  enquiry: string;
  policyCheck: string;
  aiAction: string;
  handoff: string;
  connectors: string;
}

const VERTICAL_PREVIEWS: VerticalPreview[] = [
  {
    key: "real_estate",
    label: "Real Estate",
    sourceLabel: "Follow Up Boss · Zillow Premier",
    leadName: "Morgan Chen · Brooklyn, NY",
    enquiry: "3-bed townhome enquiry · $975K budget · pre-approved",
    policyCheck: "TCPA form evidence verified · Recipient TZ America/New_York · Attempt 1/2",
    aiAction: "Buyer Concierge Agent qualifies timeline, lender status & neighborhood match",
    handoff: "Cal.com viewing slot verified + CRM webhook synced in 52s",
    connectors: "Follow Up Boss · HubSpot · Meta Lead Ads · Cal.com",
  },
  {
    key: "home_services",
    label: "HVAC & Plumbing",
    sourceLabel: "Google LSA · ServiceTitan",
    leadName: "Samira Patel · Austin, TX 78701",
    enquiry: "AC blowing warm air · 98°F afternoon · urgent dispatch",
    policyCheck: "ZIP 78701 inside service area · Emergency priority flagged · Consent valid",
    aiAction: "Dispatch Agent confirms unit age, access details & dispatches alert email",
    handoff: "Same-day diagnostic window booked + ServiceTitan & Slack notified in 44s",
    connectors: "ServiceTitan · Housecall Pro · Google LSA · Jobber",
  },
  {
    key: "healthcare",
    label: "Dental & MedSpa",
    sourceLabel: "Meta Lead Ads · Web Booking",
    leadName: "Elena Torres · Miami, FL",
    enquiry: "Invisalign consultation enquiry · evening preference",
    policyCheck: "Verbatim Meta form consent archived · Quiet hours enforced · Attempt 1/2",
    aiAction: "Patient Coordinator confirms insurance preference & new-patient eligibility",
    handoff: "Consult booked onto provider calendar + front-desk summary logged in 58s",
    connectors: "NexHealth / Dentrix · Calendly · Meta Lead Ads · Zapier",
  },
  {
    key: "legal_solar",
    label: "Roofing, Solar & Legal",
    sourceLabel: "Zapier · High-Intent Landing Page",
    leadName: "David Brooks · Phoenix, AZ",
    enquiry: "Storm roof inspection & insurance claim intake",
    policyCheck: "Signed HMAC webhook verified · Replay ID deduplicated · Consent valid",
    aiAction: "Intake Specialist qualifies roof age, insurer status & escalates complex claims",
    handoff: "On-site inspection confirmed + Clio / GoHighLevel record updated in 49s",
    connectors: "GoHighLevel · Clio · Salesforce · HubSpot · Slack",
  },
];

const COMMERCIAL_PLANS = [
  {
    tier: "pilot",
    name: "Pilot",
    price: "$499",
    cadence: "/month",
    minutes: "300 voice minutes",
    overage: "$0.22 / extra min",
    audience: "Single-location SMB launching automated speed-to-lead",
    features: [
      "1 isolated business workspace",
      "Up to 3 role-specific AI voice agents",
      "Per-tenant HMAC webhook secret & 6 native lead adapters",
      "TCPA consent audit log (CSV & printable PDF export)",
      "Hard monthly minute cap & recipient-timezone quiet hours",
    ],
    featured: false,
  },
  {
    tier: "growth",
    name: "Growth",
    price: "$1,250",
    cadence: "/month",
    minutes: "1,000 voice minutes",
    overage: "$0.18 / extra min",
    audience: "Multi-operator sales desks & growing home-service fleets",
    features: [
      "Up to 5 isolated client or branch businesses",
      "Unlimited AI voice agents with source-based call routing",
      "Team RBAC (Owner, Admin, Operator, Viewer) via Organizations",
      "21 voice, calendar, CRM & outbound webhook connectors",
      "Call transcripts, audio recording playback & missed-call SMS",
    ],
    featured: true,
  },
  {
    tier: "scale",
    name: "Scale",
    price: "$2,900",
    cadence: "/month",
    minutes: "3,000 voice minutes",
    overage: "$0.15 / extra min",
    audience: "Multi-client agencies & regional franchises",
    features: [
      "Unlimited isolated client business workspaces",
      "Dedicated per-business Retell, Twilio & Cal.com credentials",
      "Signed outbound CRM webhooks on lead, call & booking events",
      "Hard per-business spend caps & Stripe customer portal",
      "Priority onboarding & custom vertical blueprint setup",
    ],
    featured: false,
  },
];

const VERTICAL_CATALOG = [
  { name: "Real Estate Teams", stack: "Follow Up Boss, Zillow, Meta Ads, Cal.com", metric: "Buyer & seller qualification" },
  { name: "HVAC & Plumbing", stack: "ServiceTitan, Housecall Pro, Google LSA", metric: "Emergency dispatch + ZIP gate" },
  { name: "Roofing & Solar", stack: "GoHighLevel, HubSpot, Meta Ads", metric: "Storm & home-equity qualification" },
  { name: "Dental & MedSpa", stack: "NexHealth, Calendly, Instagram Ads", metric: "Consult booking & reactivation" },
  { name: "Legal Intake", stack: "Clio, HubSpot, Google Ads", metric: "Case screening & warm transfer" },
  { name: "Auto Dealerships", stack: "Salesforce, Zapier, BDC Web Forms", metric: "Test-drive & trade-in scheduling" },
  { name: "Insurance Agencies", stack: "GoHighLevel, HubSpot, Quote Forms", metric: "Policy quote speed-to-lead" },
];

export default function LandingPage({ demoMode = false }: LandingPageProps) {
  const [selectedVertical, setSelectedVertical] = useState<string>(VERTICAL_PREVIEWS[0].key);
  const activePreview =
    VERTICAL_PREVIEWS.find((item) => item.key === selectedVertical) ?? VERTICAL_PREVIEWS[0];

  const primaryHref = demoMode ? "/workspace" : "/sign-up";
  const primaryLabel = demoMode ? "Open Live Console" : "Start Your Pilot";
  const secondaryHref = demoMode ? "/workspace/billing" : "/sign-in";
  const secondaryLabel = demoMode ? "View Billing & Caps" : "Sign In";

  return (
    <div className="min-h-[100dvh] bg-[#f8fafc] text-[#0f172a]">
      {/* Top Navigation */}
      <header className="sticky top-0 z-30 border-b border-[#e2e8f0]/80 bg-white/85 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-5 sm:px-8">
          <Link href={demoMode ? "/workspace" : "/"} className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-[#6366f1] via-[#4f46e5] to-[#0f172a] text-white shadow-[0_2px_8px_rgba(79,70,229,0.35)]">
              <div className="flex h-3.5 items-end gap-0.5">
                <span className="h-1.5 w-0.5 rounded-full bg-white" />
                <span className="h-3.5 w-0.5 rounded-full bg-white" />
                <span className="h-2.5 w-0.5 rounded-full bg-white" />
              </div>
            </div>
            <span className="font-display text-base font-bold tracking-tight text-[#0f172a]">
              LeadSprint
            </span>
          </Link>

          <nav className="hidden items-center gap-7 text-sm font-medium text-[#475569] md:flex">
            <a href="#workflow" className="transition-colors hover:text-[#0f172a]">
              How It Works
            </a>
            <a href="#industries" className="transition-colors hover:text-[#0f172a]">
              Industries
            </a>
            <a href="#compliance" className="transition-colors hover:text-[#0f172a]">
              Compliance
            </a>
            <a href="#pricing" className="transition-colors hover:text-[#0f172a]">
              Pricing
            </a>
          </nav>

          <div className="flex items-center gap-3">
            <Link
              href={secondaryHref}
              className="hidden text-sm font-semibold text-[#475569] transition-colors hover:text-[#0f172a] sm:inline-block"
              data-testid="landing-secondary-cta"
            >
              {secondaryLabel}
            </Link>
            <Link
              href={primaryHref}
              className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-b from-[#5b52f0] to-[#4f46e5] px-4 py-2 text-sm font-semibold text-white shadow-[0_1px_2px_rgba(15,23,42,0.08),0_4px_12px_rgba(79,70,229,0.28)] transition-all hover:from-[#4f46e5] hover:to-[#4338ca]"
              data-testid="landing-primary-cta"
            >
              {primaryLabel}
              <ArrowRight size={14} />
            </Link>
          </div>
        </div>
      </header>

      {/* Hero Section with subtle ambient indigo aura */}
      <section className="relative overflow-hidden border-b border-[#e2e8f0] bg-white">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 -top-24 h-[420px] bg-[radial-gradient(ellipse_60%_50%_at_50%_0%,rgba(79,70,229,0.10),transparent_70%)]"
        />
        <div className="relative mx-auto grid max-w-6xl gap-12 px-5 py-16 sm:px-8 lg:grid-cols-[1.08fr_0.92fr] lg:items-center lg:py-24">
          <div>
            <p className="inline-flex items-center gap-2 rounded-full border border-indigo-200/80 bg-indigo-50/80 px-3 py-1 font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-indigo-700">
              <span className="h-1.5 w-1.5 animate-pulse-dot rounded-full bg-emerald-500" />
              Policy-First AI Voice Response
            </p>
            <h1 className="font-display mt-5 text-4xl font-extrabold leading-[1.05] tracking-[-0.035em] text-[#0f172a] sm:text-5xl lg:text-[56px]">
              Answer every inbound lead in{" "}
              <span className="bg-gradient-to-r from-[#4f46e5] via-[#6366f1] to-[#0ea5e9] bg-clip-text text-transparent">
                under 60 seconds.
              </span>
            </h1>
            <p className="mt-5 max-w-xl text-base leading-7 text-[#475569] sm:text-lg">
              LeadSprint turns form fills, Meta Lead Ads, Google LSA, and CRM enquiries into
              compliant AI voice calls, verified calendar bookings, and warm human transfers —
              across every client business you run.
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-4">
              <Link
                href={primaryHref}
                className="inline-flex items-center gap-2 rounded-lg bg-gradient-to-b from-[#5b52f0] to-[#4f46e5] px-6 py-3 text-sm font-semibold text-white shadow-[0_2px_4px_rgba(15,23,42,0.1),0_8px_20px_rgba(79,70,229,0.3)] transition-all hover:from-[#4f46e5] hover:to-[#4338ca]"
                data-testid="hero-primary-cta"
              >
                {primaryLabel}
                <ArrowRight size={16} />
              </Link>
              <a
                href="#pricing"
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#e2e8f0] bg-white px-5 py-3 text-sm font-semibold text-[#0f172a] transition-colors hover:bg-[#f8fafc]"
              >
                See commercial pricing
              </a>
            </div>

            <dl className="mt-12 grid grid-cols-3 gap-6 border-t border-[#e2e8f0] pt-7">
              <div>
                <dt className="text-xs font-medium text-[#64748b]">Response window</dt>
                <dd className="font-mono mt-1 text-2xl font-bold text-[#0f172a]">&lt; 60s</dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-[#64748b]">Pre-built stack</dt>
                <dd className="font-mono mt-1 text-2xl font-bold text-[#0f172a]">21 apps</dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-[#64748b]">Compliance proof</dt>
                <dd className="font-mono mt-1 text-2xl font-bold text-[#0f172a]">TCPA</dd>
              </div>
            </dl>
          </div>

          {/* Interactive Live Pipeline Proof — Midnight Obsidian */}
          <div className="relative overflow-hidden rounded-2xl border border-slate-800 bg-[#0b1120] p-6 text-white shadow-[0_24px_60px_-12px_rgba(15,23,42,0.45)] sm:p-7">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -right-20 -top-20 h-60 w-60 rounded-full bg-indigo-500/20 blur-3xl"
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -bottom-24 -left-16 h-52 w-52 rounded-full bg-emerald-500/10 blur-3xl"
            />
            <div className="relative flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-4">
              <span className="inline-flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.16em] text-indigo-300">
                <span className="h-1.5 w-1.5 animate-pulse-dot rounded-full bg-emerald-400" />
                Live Speed-to-Lead Trace
              </span>
              <div className="flex flex-wrap gap-1" role="tablist" aria-label="Industry trace switcher">
                {VERTICAL_PREVIEWS.map((item) => {
                  const active = item.key === activePreview.key;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setSelectedVertical(item.key)}
                      className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors cursor-pointer ${
                        active
                          ? "bg-indigo-500 text-white shadow-sm"
                          : "text-slate-400 hover:bg-white/10 hover:text-white"
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <ol className="relative mt-5 space-y-4">
              <li className="border-l-2 border-indigo-400 pl-4">
                <p className="font-mono text-[11px] text-indigo-300">00:00 · INBOUND WEBHOOK</p>
                <p className="mt-0.5 text-sm font-semibold text-white">{activePreview.leadName}</p>
                <p className="mt-0.5 text-xs text-slate-300">
                  {activePreview.sourceLabel} — {activePreview.enquiry}
                </p>
              </li>
              <li className="border-l-2 border-emerald-400 pl-4">
                <p className="font-mono text-[11px] text-emerald-300">00:04 · SERVER POLICY GATE</p>
                <p className="mt-0.5 text-xs leading-5 text-slate-200">{activePreview.policyCheck}</p>
              </li>
              <li className="border-l-2 border-sky-400 pl-4">
                <p className="font-mono text-[11px] text-sky-300">00:18 · AI VOICE AGENT</p>
                <p className="mt-0.5 text-xs leading-5 text-slate-200">{activePreview.aiAction}</p>
              </li>
              <li className="border-l-2 border-white/30 pl-4">
                <p className="font-mono text-[11px] text-slate-300">00:52 · VERIFIED OUTCOME</p>
                <p className="mt-0.5 text-sm font-semibold text-white">{activePreview.handoff}</p>
              </li>
            </ol>

            <div className="relative mt-6 border-t border-white/10 pt-4 text-xs text-slate-400">
              <span className="font-semibold text-slate-200">Native stack:</span>{" "}
              {activePreview.connectors}
            </div>
          </div>
        </div>
      </section>

      {/* Architecture / Workflow Section */}
      <section id="workflow" className="mx-auto max-w-6xl px-5 py-20 sm:px-8">
        <div className="max-w-2xl">
          <p className="font-mono text-xs font-semibold uppercase tracking-[0.18em] text-indigo-600">
            Built for Operators & Multi-Client Agencies
          </p>
          <h2 className="font-display mt-2 text-3xl font-bold tracking-tight text-[#0f172a]">
            One multi-business platform from lead intake to booked revenue
          </h2>
          <p className="mt-3 text-sm leading-6 text-[#475569]">
            Every layer enforces hard isolation between client businesses so agencies can onboard
            Customer #2 through Customer #50 without sharing caller IDs, calendars, secrets, or spend.
          </p>
        </div>

        <div className="mt-12 grid gap-x-10 gap-y-10 border-t border-[#e2e8f0] pt-10 md:grid-cols-2">
          <div className="flex items-start gap-4">
            <Building2 size={20} className="mt-1 shrink-0 text-indigo-600" />
            <div>
              <h3 className="font-display text-base font-bold text-[#0f172a]">
                Multi-Business Portfolio & 7 Blueprints
              </h3>
              <p className="mt-1.5 text-sm leading-6 text-[#475569]">
                Switch workspaces from the sidebar or provision a new client in seconds with
                pre-tuned scripts, qualification questions, quiet hours, and recommended CRM connectors.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-4">
            <Bot size={20} className="mt-1 shrink-0 text-indigo-600" />
            <div>
              <h3 className="font-display text-base font-bold text-[#0f172a]">
                AI Agents Studio with Source Routing
              </h3>
              <p className="mt-1.5 text-sm leading-6 text-[#475569]">
                Run multiple role-specific agents per business — Speed-to-Lead, After-Hours Emergency
                Dispatch, and Missed-Lead Reactivation — routed automatically by lead source.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-4">
            <Webhook size={20} className="mt-1 shrink-0 text-indigo-600" />
            <div>
              <h3 className="font-display text-base font-bold text-[#0f172a]">
                21 Bidirectional Voice, Calendar & CRM Connectors
              </h3>
              <p className="mt-1.5 text-sm leading-6 text-[#475569]">
                Ingest Meta Lead Ads, Google LSA, Follow Up Boss, HubSpot, ServiceTitan, and Housecall Pro,
                and push signed webhooks back to your CRM or Slack on every call and booking.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-4">
            <CalendarCheck2 size={20} className="mt-1 shrink-0 text-indigo-600" />
            <div>
              <h3 className="font-display text-base font-bold text-[#0f172a]">
                Verified Calendar Booking & Call Transcripts
              </h3>
              <p className="mt-1.5 text-sm leading-6 text-[#475569]">
                Agents check real calendar availability mid-call, never invent fake slots, and attach
                full transcripts and audio recording playback to every call record.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Supported Industries Ledger */}
      <section id="industries" className="border-y border-[#e2e8f0] bg-white">
        <div className="mx-auto max-w-6xl px-5 py-20 sm:px-8">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="max-w-2xl">
              <p className="font-mono text-xs font-semibold uppercase tracking-[0.18em] text-indigo-600">
                Ready-to-Sell Verticals
              </p>
              <h2 className="font-display mt-2 text-3xl font-bold tracking-tight text-[#0f172a]">
                Seven high-velocity SMB verticals out of the box
              </h2>
            </div>
            <Link
              href={demoMode ? "/workspace/businesses" : "/sign-up"}
              className="inline-flex items-center gap-1.5 text-sm font-semibold text-indigo-600 hover:text-indigo-700"
            >
              Launch from a blueprint <ArrowRight size={14} />
            </Link>
          </div>

          <div className="mt-10 divide-y divide-[#e2e8f0] border-y border-[#e2e8f0]">
            {VERTICAL_CATALOG.map((row) => (
              <div
                key={row.name}
                className="grid gap-2 py-4 sm:grid-cols-[1.1fr_1.5fr_1fr] sm:items-center"
              >
                <p className="font-display text-sm font-bold text-[#0f172a]">{row.name}</p>
                <p className="text-xs text-[#475569]">{row.stack}</p>
                <p className="font-mono text-xs font-medium text-indigo-600 sm:text-right">
                  {row.metric}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Compliance & Safeguards */}
      <section id="compliance" className="mx-auto max-w-6xl px-5 py-20 sm:px-8">
        <div className="grid gap-10 lg:grid-cols-[0.95fr_1.05fr] lg:items-start">
          <div>
            <p className="font-mono text-xs font-semibold uppercase tracking-[0.18em] text-emerald-600">
              Compliance & Cost Protection
            </p>
            <h2 className="font-display mt-2 text-3xl font-bold tracking-tight text-[#0f172a]">
              Hard server-side gates before a single call is dialed
            </h2>
            <p className="mt-4 text-sm leading-6 text-[#475569]">
              Generic AI dialers fail enterprise and SMB legal review because rules live in fragile
              prompt text. LeadSprint enforces every safeguard in server code before the voice provider
              is ever called.
            </p>
          </div>

          <div className="space-y-4">
            {[
              {
                icon: ShieldCheck,
                title: "Explicit TCPA consent evidence & instant suppression",
                body: "Leads without valid consent are stored for human review and blocked from dialing. Export timestamped CSV or printable PDF proof per contact in one click.",
              },
              {
                icon: PhoneCall,
                title: "Recipient-timezone quiet hours, attempt caps & emergency kill switch",
                body: "Respects each lead's US area-code timezone automatically, enforces per-lead attempt caps, and gives owners a one-click dialing kill switch.",
              },
              {
                icon: Lock,
                title: "Per-business encrypted credentials & rotatable webhook secrets",
                body: "Retell, Cal.com, and CRM keys are encrypted at rest with AES-256-GCM. Inbound intake secrets are hashed per tenant with mandatory ±5-minute timestamp and replay checks.",
              },
              {
                icon: FileCheck2,
                title: "Real voice minute metering & hard spend stop-loss",
                body: "Track verified provider talk minutes per month and automatically pause outbound dialing the moment a workspace hits its cap.",
              },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.title}
                  className="flex items-start gap-4 rounded-xl border border-[#e2e8f0] bg-white p-5 transition-colors hover:border-slate-300"
                >
                  <Icon size={18} className="mt-0.5 shrink-0 text-emerald-600" />
                  <div>
                    <h3 className="text-sm font-bold text-[#0f172a]">{item.title}</h3>
                    <p className="mt-1 text-xs leading-5 text-[#475569]">{item.body}</p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Commercial Pricing Section */}
      <section id="pricing" className="border-t border-[#e2e8f0] bg-[#f8fafc]">
        <div className="mx-auto max-w-6xl px-5 py-20 sm:px-8">
          <div className="max-w-2xl">
            <p className="font-mono text-xs font-semibold uppercase tracking-[0.18em] text-indigo-600">
              Transparent Pricing
            </p>
            <h2 className="font-display mt-2 text-3xl font-bold tracking-tight text-[#0f172a]">
              Start with a 30-day pilot, scale across every location
            </h2>
            <p className="mt-3 text-sm leading-6 text-[#475569]">
              Every tier includes hard minute caps so you never face surprise telephony bills.
              Upgrade or manage subscriptions directly through Stripe Checkout.
            </p>
          </div>

          <div className="mt-12 grid gap-6 lg:grid-cols-3">
            {COMMERCIAL_PLANS.map((plan) => (
              <div
                key={plan.tier}
                data-testid={`landing-plan-${plan.tier}`}
                className={`flex flex-col justify-between rounded-2xl border bg-white p-7 text-[#0f172a] transition-shadow ${
                  plan.featured
                    ? "border-indigo-500 ring-1 ring-indigo-500 shadow-[0_12px_36px_-12px_rgba(79,70,229,0.25)]"
                    : "border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.04)]"
                }`}
              >
                <div>
                  <div className="flex items-baseline justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <h3 className="font-display text-lg font-bold">{plan.name}</h3>
                      {plan.featured && (
                        <span className="rounded-full bg-gradient-to-r from-[#4f46e5] to-[#6366f1] px-2.5 py-0.5 text-[11px] font-semibold text-white">
                          Most popular
                        </span>
                      )}
                    </div>
                    <span className="font-mono text-xs font-medium text-indigo-600">
                      {plan.minutes}
                    </span>
                  </div>
                  <div className="mt-4 flex items-baseline gap-1">
                    <span className="font-display text-4xl font-extrabold tracking-tight">
                      {plan.price}
                    </span>
                    <span className="text-sm text-[#64748b]">
                      {plan.cadence}
                    </span>
                  </div>
                  <p className="mt-1 font-mono text-xs text-[#64748b]">
                    {plan.overage}
                  </p>
                  <p className="mt-4 text-xs leading-5 text-[#475569]">
                    {plan.audience}
                  </p>

                  <ul className="mt-6 space-y-2.5 border-t border-[#e2e8f0] pt-5 text-xs text-[#334155]">
                    {plan.features.map((feat) => (
                      <li key={feat} className="flex items-start gap-2.5 leading-5">
                        <Check
                          size={14}
                          className="mt-0.5 shrink-0 text-emerald-600"
                        />
                        <span>{feat}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <Link
                  href={demoMode ? "/workspace/billing" : "/sign-up"}
                  className={`mt-8 inline-flex w-full items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold transition-all ${
                    plan.featured
                      ? "bg-gradient-to-b from-[#5b52f0] to-[#4f46e5] text-white shadow-[0_2px_8px_rgba(79,70,229,0.28)] hover:from-[#4f46e5] hover:to-[#4338ca]"
                      : "border border-[#e2e8f0] bg-white text-[#0f172a] hover:bg-[#f1f5f9]"
                  }`}
                >
                  {demoMode ? `Configure ${plan.name} in Billing` : `Start ${plan.name} Plan`}
                  <ArrowRight size={14} />
                </Link>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t border-[#e2e8f0] bg-white">
        <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-4 px-5 py-10 text-xs text-[#64748b] sm:flex-row sm:items-center sm:px-8">
          <div>
            <p className="font-display text-sm font-bold text-[#0f172a]">LeadSprint</p>
            <p className="mt-1">
              Multi-business AI voice speed-to-lead, compliance audit, and verified calendar booking.
              Live outbound calling runs on Retell AI &amp; Cal.com today; additional voice providers and inbound answering are coming soon.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-5 font-medium">
            <Link href={demoMode ? "/workspace" : "/sign-in"} className="hover:text-[#0f172a]">
              Operator Console
            </Link>
            <Link href={demoMode ? "/workspace/businesses" : "/sign-up"} className="hover:text-[#0f172a]">
              Multi-Business
            </Link>
            <Link href={demoMode ? "/workspace/integrations" : "/sign-up"} className="hover:text-[#0f172a]">
              Integrations
            </Link>
            <Link href={demoMode ? "/workspace/billing" : "/sign-up"} className="hover:text-[#0f172a]">
              Billing
            </Link>
            <Link href="/privacy" className="hover:text-[#0f172a]">
              Privacy
            </Link>
            <Link href="/terms" className="hover:text-[#0f172a]">
              Terms
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
