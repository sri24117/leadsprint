/**
 * Production boot check.
 *
 * A misconfigured deployment of a product that places phone calls must not
 * come up "healthy". In production this refuses to start when a setting the
 * app cannot run safely without is missing or unsafe, and logs a warning for
 * settings that only degrade it. Outside production it never blocks.
 */

import { parseVoiceCostPerMinute } from "./voiceRate";

export interface ConfigReport {
  errors: string[];
  warnings: string[];
}

type Env = Record<string, string | undefined>;

const set = (env: Env, key: string) => Boolean(env[key]?.trim());
const isTrue = (env: Env, key: string) => env[key]?.trim().toLowerCase() === "true";

export function isProduction(env: Env = process.env): boolean {
  return env["NODE_ENV"] === "production";
}

/** True when leads may still use the shared LEAD_INTAKE_WEBHOOK_SECRET. */
export function globalIntakeSecretAllowed(env: Env = process.env): boolean {
  return !isProduction(env) || isTrue(env, "INTAKE_ALLOW_GLOBAL_SECRET");
}

export function checkProductionConfig(env: Env = process.env): ConfigReport {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!isProduction(env)) return { errors, warnings };

  if (!set(env, "DATABASE_URL")) errors.push("DATABASE_URL is not set.");
  if (!set(env, "CLERK_SECRET_KEY")) errors.push("CLERK_SECRET_KEY is not set, so nobody can sign in.");
  if (!set(env, "CLERK_PUBLISHABLE_KEY")) errors.push("CLERK_PUBLISHABLE_KEY is not set.");

  const key = env["CREDENTIALS_ENCRYPTION_KEY"]?.trim() ?? "";
  if (!key) {
    errors.push("CREDENTIALS_ENCRYPTION_KEY is not set; per-customer provider keys could not be stored.");
  } else if (!/^[0-9a-fA-F]{64}$/.test(key) && key.length < 32) {
    errors.push("CREDENTIALS_ENCRYPTION_KEY is too short: use 64 hex characters (openssl rand -hex 32).");
  }

  if (isTrue(env, "LEADSPRINT_DEMO_AUTH")) {
    errors.push("LEADSPRINT_DEMO_AUTH=true would make the API unauthenticated. Remove it.");
  }
  if (isTrue(env, "LEADSPRINT_DEMO_SEED")) {
    errors.push("LEADSPRINT_DEMO_SEED=true would load demo leads into the production database. Remove it.");
  }

  const secret = env["LEAD_INTAKE_WEBHOOK_SECRET"]?.trim() ?? "";
  if (isTrue(env, "INTAKE_ALLOW_GLOBAL_SECRET") && secret.length < 24) {
    errors.push("INTAKE_ALLOW_GLOBAL_SECRET=true needs a LEAD_INTAKE_WEBHOOK_SECRET of at least 24 characters.");
  }

  if (parseVoiceCostPerMinute(env["VOICE_COST_PER_MINUTE"]) === null) {
    errors.push("VOICE_COST_PER_MINUTE must be a dollar amount per minute, such as 0.15.");
  }

  if (!isTrue(env, "ENABLE_INTERNAL_WORKER") && !set(env, "CRON_SECRET")) {
    warnings.push("Neither ENABLE_INTERNAL_WORKER=true nor CRON_SECRET is set: queued calls will never be dispatched and maintenance jobs will not run.");
  }
  if (!set(env, "SMTP_HOST") || !set(env, "ALERT_EMAIL")) {
    warnings.push("SMTP_HOST / ALERT_EMAIL not set: failure alerts and lead notifications will not be emailed.");
  }
  if (!set(env, "STRIPE_SECRET_KEY")) {
    warnings.push("STRIPE_SECRET_KEY not set: customers cannot be billed from the app.");
  }
  return { errors, warnings };
}
