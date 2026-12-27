/**
 * Per-minute voice cost for this deployment.
 *
 * Kept free of database imports so the production boot check can validate
 * VOICE_COST_PER_MINUTE before anything connects.
 */

/**
 * Default estimated provider cost per voice minute, in US dollars, used when
 * VOICE_COST_PER_MINUTE is not set.
 *
 * The real cost depends on the customer's Retell setup (LLM, voice,
 * telephony): Retell's own pricing ranges from well under to several times
 * this figure. Each customer deployment should set VOICE_COST_PER_MINUTE to
 * what their agent actually costs, so the usage meter, the billing page and
 * the weekly report show their real spend.
 */
export const VOICE_COST_PER_MINUTE = 0.12;

/** Parse a per-minute rate; undefined when unset, null when malformed. */
export function parseVoiceCostPerMinute(raw: string | undefined): number | null | undefined {
  const value = raw?.trim();
  if (!value) return undefined;
  if (!/^\d+(\.\d+)?$/.test(value)) return null;
  const rate = Number(value);
  return Number.isFinite(rate) && rate > 0 && rate < 10 ? rate : null;
}

/**
 * The per-minute rate for this deployment. Single source of truth: the
 * webhook writer uses it when accruing monthly usage, and the weekly report
 * uses it when deriving window-scoped estimates from call durations.
 * A malformed value falls back to the default here; in production the boot
 * check (lib/productionConfig.ts) refuses to start with one.
 */
export function voiceCostPerMinute(env: Record<string, string | undefined> = process.env): number {
  return parseVoiceCostPerMinute(env["VOICE_COST_PER_MINUTE"]) ?? VOICE_COST_PER_MINUTE;
}
