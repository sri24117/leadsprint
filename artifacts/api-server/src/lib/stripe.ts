import crypto from "node:crypto";

export type BillingPlanTier = "pilot" | "growth" | "scale";

export interface PlanLimits {
  includedMinutes: number;
  maxBusinesses: number | null;
  maxAgents: number | null;
  overageRatePerMinute: number;
}

/**
 * Single source of truth for plan allocations, workspace/agent entitlements,
 * and overage rates — kept in sync with the landing page pricing table and
 * the billing console. `null` means unlimited.
 */
export const PLAN_LIMITS: Record<BillingPlanTier, PlanLimits> = {
  pilot: {
    includedMinutes: 300,
    maxBusinesses: 1,
    maxAgents: 3,
    overageRatePerMinute: 0.22,
  },
  growth: {
    includedMinutes: 1000,
    maxBusinesses: 5,
    maxAgents: null,
    overageRatePerMinute: 0.18,
  },
  scale: {
    includedMinutes: 3000,
    maxBusinesses: null,
    maxAgents: null,
    overageRatePerMinute: 0.15,
  },
};

export const PLAN_INCLUDED_MINUTES: Record<BillingPlanTier, number> = {
  pilot: PLAN_LIMITS.pilot.includedMinutes,
  growth: PLAN_LIMITS.growth.includedMinutes,
  scale: PLAN_LIMITS.scale.includedMinutes,
};

export const OVERAGE_RATE_PER_MINUTE = PLAN_LIMITS.pilot.overageRatePerMinute;

export function overageRateForTier(tier: BillingPlanTier): number {
  return PLAN_LIMITS[tier].overageRatePerMinute;
}

/** True when commercial plan entitlements (business/agent counts) should be enforced. */
export function planLimitsEnforced(env: NodeJS.ProcessEnv = process.env): boolean {
  const flag = env["ENFORCE_PLAN_LIMITS"]?.trim().toLowerCase();
  if (flag === "true" || flag === "1") return true;
  if (flag === "false" || flag === "0") return false;
  return env["NODE_ENV"] === "production" || hasStripeConfig(env);
}

export function normalizePlanTier(raw: string | null | undefined): BillingPlanTier {
  if (raw === "growth" || raw === "scale") return raw;
  return "pilot";
}

export function normalizeBillingStatus(
  raw: string | null | undefined,
): "active" | "trialing" | "past_due" | "canceled" {
  if (raw === "trialing" || raw === "past_due" || raw === "canceled") return raw;
  return "active";
}

export function hasStripeConfig(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env["STRIPE_SECRET_KEY"]?.trim());
}

export function stripePriceIdForTier(
  tier: BillingPlanTier,
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  const key =
    tier === "growth"
      ? "STRIPE_PRICE_GROWTH"
      : tier === "scale"
        ? "STRIPE_PRICE_SCALE"
        : "STRIPE_PRICE_PILOT";
  return env[key]?.trim() || undefined;
}

/**
 * Accepts only valid https:// URLs (blocks javascript:, data:, http:, etc.)
 * before persisting or rendering provider media URLs.
 */
export function safeHttpsUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Verifies a Stripe `Stripe-Signature` header (`t=<unix>,v1=<hex>`) using
 * constant-time HMAC-SHA256 comparison and a replay tolerance window.
 */
export function verifyStripeSignature(
  rawBody: Buffer,
  header: string | undefined,
  secret: string | undefined,
  maxAgeSeconds = 300,
): boolean {
  if (!header || !secret) return false;
  const parts = header.split(",").map((part) => part.trim());
  let timestamp: string | undefined;
  const signatures: string[] = [];
  for (const part of parts) {
    const [k, v] = part.split("=", 2);
    if (k === "t" && v) timestamp = v;
    if (k === "v1" && v) signatures.push(v);
  }
  if (!timestamp || !/^\d+$/.test(timestamp) || signatures.length === 0) return false;
  const tsSeconds = Number(timestamp);
  if (!Number.isFinite(tsSeconds)) return false;
  const nowSeconds = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSeconds - tsSeconds) > maxAgeSeconds) return false;

  const signedPayload = `${timestamp}.${rawBody.toString("utf8")}`;
  const expected = crypto
    .createHmac("sha256", secret)
    .update(signedPayload)
    .digest("hex");
  const expectedBuf = Buffer.from(expected, "hex");

  return signatures.some((sig) => {
    if (!/^[0-9a-fA-F]+$/.test(sig) || sig.length !== expected.length) return false;
    const providedBuf = Buffer.from(sig, "hex");
    return providedBuf.length === expectedBuf.length && crypto.timingSafeEqual(providedBuf, expectedBuf);
  });
}

async function stripeFormPost<T>(
  path: string,
  params: Record<string, string>,
  env: NodeJS.ProcessEnv = process.env,
): Promise<T> {
  const secretKey = env["STRIPE_SECRET_KEY"]?.trim();
  if (!secretKey) {
    throw new Error("Stripe is not configured on this server (STRIPE_SECRET_KEY is unset).");
  }
  const response = await fetch(`https://api.stripe.com/v1${path}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${secretKey}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams(params).toString(),
  });
  const data = (await response.json().catch(() => ({}))) as {
    error?: { message?: string };
  } & T;
  if (!response.ok) {
    throw new Error(data.error?.message || `Stripe request failed with HTTP ${response.status}`);
  }
  return data;
}

export async function createStripeCheckoutSession(input: {
  businessId: string;
  businessName: string;
  customerEmail?: string;
  stripeCustomerId?: string | null;
  planTier: BillingPlanTier;
  returnBaseUrl: string;
}): Promise<{ url: string }> {
  const priceId = stripePriceIdForTier(input.planTier);
  if (!priceId) {
    throw new Error(
      `Stripe price ID for the "${input.planTier}" plan is not configured (set STRIPE_PRICE_${input.planTier.toUpperCase()}).`,
    );
  }
  const params: Record<string, string> = {
    mode: "subscription",
    "line_items[0][price]": priceId,
    "line_items[0][quantity]": "1",
    success_url: `${input.returnBaseUrl}/workspace/billing?checkout=success`,
    cancel_url: `${input.returnBaseUrl}/workspace/billing?checkout=cancelled`,
    client_reference_id: input.businessId,
    "metadata[business_id]": input.businessId,
    "metadata[plan_tier]": input.planTier,
    "subscription_data[metadata][business_id]": input.businessId,
    "subscription_data[metadata][plan_tier]": input.planTier,
  };
  if (input.stripeCustomerId) {
    params.customer = input.stripeCustomerId;
  } else if (input.customerEmail) {
    params.customer_email = input.customerEmail;
  }
  const session = await stripeFormPost<{ url?: string }>("/checkout/sessions", params);
  if (!session.url) {
    throw new Error("Stripe did not return a checkout session URL.");
  }
  return { url: session.url };
}

export async function createStripePortalSession(input: {
  stripeCustomerId: string;
  returnBaseUrl: string;
}): Promise<{ url: string }> {
  const session = await stripeFormPost<{ url?: string }>("/billing_portal/sessions", {
    customer: input.stripeCustomerId,
    return_url: `${input.returnBaseUrl}/workspace/billing`,
  });
  if (!session.url) {
    throw new Error("Stripe did not return a customer portal URL.");
  }
  return { url: session.url };
}

/** Mask an intake webhook secret so GET responses never expose the raw token. */
export function maskIntakeSecret(secret: string | null | undefined): string | null {
  if (!secret || !secret.trim()) return null;
  const trimmed = secret.trim();
  if (trimmed.length <= 8) return "••••••••";
  const prefix = trimmed.startsWith("ls_intake_") ? "ls_intake_" : trimmed.slice(0, 4);
  const tail = trimmed.slice(-4);
  return `${prefix}••••••••${tail}`;
}

export function generateIntakeSecret(): string {
  return `ls_intake_${crypto.randomBytes(24).toString("hex")}`;
}
