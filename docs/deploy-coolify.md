# Deploying LeadSprint on a Coolify VPS

One Docker Compose resource gives you three containers on your VPS:

| Service | What it does |
|---|---|
| `app` | API + operator console on port 5000. Runs migrations on boot, dispatches queued calls, and runs health alerts, retention and the weekly report itself. |
| `db` | Postgres 16, data in the `pgdata` volume. Not exposed to the internet. |
| `backup` | `pg_dump` every 24 hours into the `backups` volume, keeping 14 days. |

A 2 vCPU / 4 GB VPS is plenty for the first 10–20 customers.

## 1. Before you start

- A VPS with Coolify installed, and a domain (for example `app.yourbrand.com`) with an **A record** pointing at the VPS.
- A Clerk application (production instance) for sign-in. You need its `pk_live_…` and `sk_live_…` keys, with your domain added in Clerk.
- This repository on GitHub, with the latest code pushed to `main`.

Generate the two secrets now and keep them in your password manager:

```bash
openssl rand -hex 32   # CREDENTIALS_ENCRYPTION_KEY: losing it makes stored provider keys unreadable
openssl rand -hex 32   # CRON_SECRET (optional with the internal worker, but set it anyway)
```

## 2. Create the resource

1. Coolify → your project → **New Resource → Docker Compose** (from your GitHub repo via the GitHub App).
2. Branch `main`, compose file `docker-compose.yml`.
3. On the **app** service, set the domain to `https://app.yourbrand.com`. Coolify issues the TLS certificate and routes it to port 5000.
4. Leave `db` and `backup` without a domain.

## 3. Environment variables

Paste these in the resource's **Environment Variables** tab. Coolify generates `SERVICE_PASSWORD_POSTGRES` for you; do not set it.

| Variable | Required | Build variable? | Value |
|---|---|---|---|
| `VITE_CLERK_PUBLISHABLE_KEY` | yes | **yes** | `pk_live_…` |
| `CLERK_PUBLISHABLE_KEY` | yes | no | same `pk_live_…` |
| `CLERK_SECRET_KEY` | yes | no | `sk_live_…` |
| `CREDENTIALS_ENCRYPTION_KEY` | yes | no | 64 hex characters from step 1 |
| `CRON_SECRET` | recommended | no | from step 1 |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM`, `ALERT_EMAIL` | recommended | no | Any SMTP provider (Brevo, Postmark, SES, Zoho). Alerts and lead notifications are emailed. |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_PILOT`, `STRIPE_PRICE_GROWTH`, `STRIPE_PRICE_SCALE` | to charge customers | no | From the Stripe dashboard |
| `RETELL_*`, `TWILIO_*`, `CALCOM_*` | for live calls | no | Deployment-wide defaults. Each customer workspace can also store its own keys in **Integrations**. See `docs/leadsprint-provider-setup.md`. |
| `VOICE_COST_PER_MINUTE` | recommended | no | What one voice minute costs this customer in US dollars (LLM + voice + telephony on their Retell agent), such as `0.15`. Used for the usage meter, billing page and weekly report. Defaults to `0.12`. |
| `WEEKLY_REPORT_HOUR_UTC` | no | no | Hour for Monday's report email. `3` = 08:30 IST, `14` = 09:00 US Eastern. |

**The app refuses to start** in production if a required value is missing, if
`CREDENTIALS_ENCRYPTION_KEY` is too short, or if `LEADSPRINT_DEMO_AUTH` or
`LEADSPRINT_DEMO_SEED` is set. The container log says exactly which one.
The image build refuses `VITE_LEADSPRINT_DEMO_AUTH=true`.

Never set `LEADSPRINT_DEMO_AUTH`, `LEADSPRINT_DEMO_SEED` or
`INTAKE_ALLOW_GLOBAL_SECRET` on a server customers use.

## 4. Deploy and verify

1. Click **Deploy**. The first build takes 3–6 minutes (it type-checks and builds everything).
2. The log should end with all three containers **healthy**. The app log shows `Database schema up to date`, `Server listening`, `Internal cron started`.
3. Open `https://app.yourbrand.com`: you should get the Clerk sign-in page.
4. From your laptop: `npm run pilot:preflight -- https://app.yourbrand.com` checks HTTPS, database, Clerk, provider settings and that the API rejects anonymous requests.
5. Point an uptime monitor (UptimeRobot, Better Stack) at `https://app.yourbrand.com/api/readyz`. It returns 503 if the database stops answering.

## 5. Provider webhooks

Set these URLs in each provider's dashboard, with the matching secret in the env vars:

| Provider | URL | Secret variable |
|---|---|---|
| Retell | `https://app.yourbrand.com/api/webhooks/retell` | `RETELL_WEBHOOK_SECRET` |
| Twilio (status callback) | `https://app.yourbrand.com/api/webhooks/twilio/status` | `TWILIO_WEBHOOK_SECRET` |
| Cal.com | `https://app.yourbrand.com/api/webhooks/calcom` | `CALCOM_WEBHOOK_SECRET` |
| Stripe | `https://app.yourbrand.com/api/webhooks/stripe` | `STRIPE_WEBHOOK_SECRET` |
| Lead sources (Meta via Zapier/Make, website forms) | `https://app.yourbrand.com/api/webhooks/intake` | the customer's own intake secret |

**Lead intake:** each customer generates their own intake secret in
**Settings → Lead intake webhook secret** and signs requests with it (`x-leadsprint-signature:
sha256=<HMAC of the body>`, plus `x-webhook-timestamp`). In production the
shared `LEAD_INTAKE_WEBHOOK_SECRET` is refused for any workspace that has not
done this, so one customer's key can never write leads into another's
workspace. The setup checklist shows "Lead intake secret generated" as
required until they do.

## 6. Onboarding a customer

1. They sign up at your domain. A workspace is created for them (or for their Clerk organization).
2. Complete the in-app setup checklist with them: business details, calling hours, approved FAQ, qualification questions, Retell, Cal.com, disclosures and intake secret. Live calling stays off until every required item is done.
3. Connect their lead source to the intake URL with their secret.
4. Send a test lead to your own phone before switching their real leads on.

## 7. Backups

- Nightly dumps land in the `backups` volume. List them in Coolify → `backup` service → **Terminal**: `ls -lh /backups`.
- **Copy them off the server.** A backup on the same disk as the database does not survive losing the VPS. Easiest: a nightly `rclone copy` from the volume's host path to Backblaze B2, R2 or S3, or Coolify's own S3 backup if you later move Postgres to a Coolify-managed database.
- Do one restore drill before your first customer, and again monthly:

```bash
# inside the backup container
pg_restore -h db -U leadsprint -d leadsprint_restore_test --create /backups/<file>.dump
```

Full procedure: `docs/backup-restore.md`.

## 8. Day-to-day operations

| Task | How |
|---|---|
| Stop all outbound calls now | Set `LEADSPRINT_KILL_SWITCH=true`, then Restart the `app` service. No redeploy needed. |
| Update the app | Push to `main`, then Redeploy. Migrations run on boot; in-flight calls finish before the old container stops. |
| Roll back | Coolify → Deployments → redeploy the previous one. |
| Logs | Coolify → `app` → Logs (JSON lines; `LOG_LEVEL=debug` for more). |
| Use an external scheduler instead | `INTERNAL_CRON=false`, then call `/api/cron/{process-jobs,health-alerts,retention,weekly-report}` with header `x-cron-secret`. |
| Run more than one app container | Keep `ENABLE_INTERNAL_WORKER=true` on exactly **one** of them. |

## 9. Troubleshooting

| What you see | Cause | Fix |
|---|---|---|
| `Refusing to start: fix the production settings above` | A required variable is missing or unsafe. | The lines above it name it. Set it and restart. |
| `New container is not healthy, rolling back` | The new container exited. The site you see is the previous version. | Read the container log above that line. |
| `password authentication failed` | Postgres keeps the password it was first created with. | Don't change `SERVICE_PASSWORD_POSTGRES` after the first deploy, or change it inside Postgres with `ALTER USER`. |
| "Sign-in is not configured" screen | `VITE_CLERK_PUBLISHABLE_KEY` missing at **build** time. | Tick "Build Variable" and redeploy. |
| Leads rejected with "This workspace has no intake secret yet" | That customer hasn't generated a secret. | Settings → Lead intake webhook secret → Generate. |
| `readyz` 503 | Database not answering. | Check the `db` service; the app recovers on its own. |
| `BACKUP FAILED` in the backup log | Disk full or database down. | `df -h` on the VPS; free space or grow the disk. |

## 10. Security notes

The app sends HSTS, `X-Frame-Options: DENY`, `X-Content-Type-Options`,
`Referrer-Policy` and `Permissions-Policy`, runs as a non-root user, rate-limits
webhooks, verifies every provider signature with replay protection, and stores
customer provider keys AES-256-GCM encrypted. It deliberately sends no
`Content-Security-Policy` yet because Clerk's hosted scripts need one tested
against a real sign-in; start with `Content-Security-Policy-Report-Only` if you add it.
