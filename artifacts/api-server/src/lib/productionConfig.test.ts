import { describe, expect, it } from "vitest";
import { checkProductionConfig, globalIntakeSecretAllowed } from "./productionConfig";

const good = {
  NODE_ENV: "production",
  DATABASE_URL: "postgres://x",
  CLERK_SECRET_KEY: "sk_live_x",
  CLERK_PUBLISHABLE_KEY: "pk_live_x",
  CREDENTIALS_ENCRYPTION_KEY: "a".repeat(64),
  ENABLE_INTERNAL_WORKER: "true",
};

describe("production boot check", () => {
  it("never blocks outside production", () => {
    expect(checkProductionConfig({ NODE_ENV: "test" }).errors).toEqual([]);
  });

  it("accepts a complete production config", () => {
    expect(checkProductionConfig(good).errors).toEqual([]);
  });

  it("refuses missing secrets and demo switches", () => {
    const { errors } = checkProductionConfig({
      ...good,
      CLERK_SECRET_KEY: "",
      CREDENTIALS_ENCRYPTION_KEY: "short",
      LEADSPRINT_DEMO_AUTH: "true",
      LEADSPRINT_DEMO_SEED: "true",
    });
    expect(errors).toHaveLength(4);
  });

  it("requires a strong global intake secret when it is allowed", () => {
    expect(checkProductionConfig({ ...good, INTAKE_ALLOW_GLOBAL_SECRET: "true", LEAD_INTAKE_WEBHOOK_SECRET: "abc" }).errors).toHaveLength(1);
  });

  it("refuses a malformed per-minute voice rate and accepts a real one", () => {
    expect(checkProductionConfig({ ...good, VOICE_COST_PER_MINUTE: "15 cents" }).errors).toHaveLength(1);
    expect(checkProductionConfig({ ...good, VOICE_COST_PER_MINUTE: "0" }).errors).toHaveLength(1);
    expect(checkProductionConfig({ ...good, VOICE_COST_PER_MINUTE: "0.15" }).errors).toEqual([]);
  });

  it("warns when nothing would dispatch queued calls", () => {
    const { warnings } = checkProductionConfig({ ...good, ENABLE_INTERNAL_WORKER: "" });
    expect(warnings.some((w) => w.includes("never be dispatched"))).toBe(true);
  });

  it("closes the shared intake secret in production unless opted in", () => {
    expect(globalIntakeSecretAllowed({ NODE_ENV: "test" })).toBe(true);
    expect(globalIntakeSecretAllowed({ NODE_ENV: "production" })).toBe(false);
    expect(globalIntakeSecretAllowed({ NODE_ENV: "production", INTAKE_ALLOW_GLOBAL_SECRET: "true" })).toBe(true);
  });
});
