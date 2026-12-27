import { Link } from "wouter";
import { ArrowLeft, ShieldCheck } from "lucide-react";

function LegalShell({
  title,
  updated,
  children,
}: {
  title: string;
  updated: string;
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-[100dvh] bg-[#f8fafc] text-[#0f172a]">
      <header className="border-b border-[#e2e8f0] bg-white">
        <div className="mx-auto flex h-16 max-w-4xl items-center justify-between px-5 sm:px-8">
          <Link href="/" className="inline-flex items-center gap-2 text-sm font-semibold text-indigo-600 hover:text-[#0f172a]">
            <ArrowLeft size={15} /> Back to LeadSprint
          </Link>
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#64748b]">
            <ShieldCheck size={14} className="text-indigo-600" /> Legal &amp; Compliance
          </span>
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-5 py-12 sm:px-8">
        <h1 className="font-display text-3xl font-extrabold tracking-tight text-[#0f172a]">{title}</h1>
        <p className="mt-2 text-xs text-[#64748b]">Last updated: {updated}</p>

        <div className="mt-6 rounded-xl border border-[#b36b00]/30 bg-[#fff8eb] px-4 py-3 text-xs leading-5 text-[#8a5300]">
          <strong>Draft policy notice:</strong> This document is a baseline template for pilot deployments and must be reviewed and customized by legal counsel with your company name, contact details, and jurisdiction-specific terms before commercial launch.
        </div>

        <article className="mt-8 space-y-6 rounded-2xl border border-[#e2e8f0] bg-white p-6 text-sm leading-6 text-[#334155] sm:p-8">
          {children}
        </article>
      </main>
    </div>
  );
}

export function PrivacyPage() {
  return (
    <LegalShell title="Privacy Policy" updated="December 2026">
      <section>
        <h2 className="text-base font-bold text-[#0f172a]">1. Data We Process</h2>
        <p className="mt-2">
          LeadSprint processes lead contact details (name, phone number, email, enquiry metadata), consent evidence
          (source, timestamp, and form wording), call metadata, transcripts, recordings (when enabled), and calendar
          booking details on behalf of each workspace customer.
        </p>
      </section>
      <section>
        <h2 className="text-base font-bold text-[#0f172a]">2. Purpose &amp; Role</h2>
        <p className="mt-2">
          Each business customer acts as the data controller for its submitted leads. LeadSprint acts as a service
          provider / processor solely to place authorized follow-up calls, enforce opt-out and calling-hour gates,
          schedule appointments, and display operator reports.
        </p>
      </section>
      <section>
        <h2 className="text-base font-bold text-[#0f172a]">3. Sub-processors &amp; Retention</h2>
        <p className="mt-2">
          Depending on workspace configuration, LeadSprint integrates with third-party providers including Clerk
          (authentication), Retell AI (voice calling), Twilio (telephony and SMS), Cal.com (scheduling), and Stripe
          (billing). Raw webhook payloads and activity logs are pruned automatically per the workspace retention
          window (default 365 days).
        </p>
      </section>
      <section>
        <h2 className="text-base font-bold text-[#0f172a]">4. Opt-Out &amp; Contact</h2>
        <p className="mt-2">
          Recipients may opt out at any time during a call, by replying <code className="font-mono">STOP</code> to an
          SMS message, or by contacting the business directly. Opted-out numbers are added to the workspace
          do-not-call suppression list.
        </p>
      </section>
    </LegalShell>
  );
}

export function TermsPage() {
  return (
    <LegalShell title="Terms of Service" updated="December 2026">
      <section>
        <h2 className="text-base font-bold text-[#0f172a]">1. Service Scope</h2>
        <p className="mt-2">
          LeadSprint provides outbound AI speed-to-lead follow-up, qualification, calendar booking, and operator
          console software. Current live voice execution uses Retell AI and Cal.com; additional providers or inbound
          receptionist roles marked as coming soon are preview configurations only.
        </p>
      </section>
      <section>
        <h2 className="text-base font-bold text-[#0f172a]">2. Customer Consent &amp; Calling Compliance</h2>
        <p className="mt-2">
          Customers are solely responsible for obtaining prior express consent (and prior express written consent
          where required under TCPA, state telemarketing laws, or applicable local laws) before submitting any phone
          number to LeadSprint, scrubbing against applicable Do Not Call registries, and verifying recording-consent
          and AI-disclosure requirements in every jurisdiction they contact.
        </p>
      </section>
      <section>
        <h2 className="text-base font-bold text-[#0f172a]">3. Technical Safeguards Are Not Legal Advice</h2>
        <p className="mt-2">
          LeadSprint includes technical safeguards (consent evidence checks, suppression lists, recipient-local quiet
          hours, attempt caps, minute caps, and a global kill switch). These controls assist operations and do not
          constitute legal advice or a guarantee of regulatory compliance.
        </p>
      </section>
      <section>
        <h2 className="text-base font-bold text-[#0f172a]">4. Billing &amp; Usage Limits</h2>
        <p className="mt-2">
          Subscription tiers include fixed monthly voice minute allocations, workspace limits, and agent limits.
          Outbound calling automatically pauses when a workspace hits its monthly minute cap or enters past-due /
          canceled billing status.
        </p>
      </section>
    </LegalShell>
  );
}
