# Go-live checklist

The code is ready to deploy and sell. These are the things only you can do.
Work top to bottom; each line is a yes/no.

## Before the first deploy

- [ ] Latest code pushed to GitHub `main`; the CI run is green (type checks, tests, image build).
- [ ] Domain A record points at the VPS.
- [ ] Clerk **production** instance created, domain added, `pk_live` / `sk_live` keys copied.
- [ ] `CREDENTIALS_ENCRYPTION_KEY` generated and saved in your password manager.

## Deploy (docs/deploy-coolify.md)

- [ ] Docker Compose resource created; env vars entered; `VITE_CLERK_PUBLISHABLE_KEY` ticked as a build variable.
- [ ] All three containers healthy; sign-in page loads on your domain.
- [ ] `npm run pilot:preflight -- https://your-domain` passes.
- [ ] Uptime monitor on `/api/readyz`.
- [ ] SMTP set and a test alert email received.

## Data safety

- [ ] First nightly backup visible in `/backups`.
- [ ] Off-server copy of backups set up (B2 / R2 / S3).
- [ ] One restore drill done and timed (docs/backup-restore.md).

## Prove it works with real providers

- [ ] Retell agent created from `docs/retell-agent.json`, reviewed, and linked.
- [ ] Twilio number bought (US numbers need A2P/10DLC registration for texts; India numbers need DLT registration).
- [ ] Cal.com event type created and linked.
- [ ] All provider webhooks set to your domain with secrets (deploy guide, section 5).
- [ ] **One real end-to-end call to your own phone:** lead in → AI calls within a minute → you answer the questions → booking appears in Cal.com and in the console.
- [ ] Opt-out test: say "don't call me again" → the lead is suppressed and never called again.
- [ ] Kill switch test: set `LEADSPRINT_KILL_SWITCH=true`, restart, confirm no calls go out.

## Legal and money

- [ ] A lawyer has reviewed `docs/compliance/pilot-legal-pack.md` (terms, privacy policy, DPA) for the countries you sell in.
- [ ] Ask the lawyer specifically about: US TCPA (prior express written consent for AI calls) and national Do Not Call scrubbing; recording-consent states; India's TRAI rules and DPDP Act if selling in India.
- [ ] Privacy policy and terms published on your website and linked from sign-up.
- [ ] Stripe account activated; products and prices created; `STRIPE_*` set; a test payment made and refunded.
- [ ] Business entity / GST registration sorted for invoicing.

## First customer

- [ ] Pilot agreement signed (docs/compliance).
- [ ] Their workspace setup checklist fully green, including their own intake secret.
- [ ] Their consent wording on lead forms reviewed (it must cover automated calls).
- [ ] Test lead to your own phone through their real lead source before going live.
- [ ] You know how to hit the kill switch from your phone (Coolify app or SSH).
