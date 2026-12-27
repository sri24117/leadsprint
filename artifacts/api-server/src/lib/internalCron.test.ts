import { describe, expect, it } from "vitest";
import { defaultJobs, internalCronEnabled } from "./internalCron";

const at = (iso: string) => new Date(iso);
const job = (path: string) => defaultJobs({ WEEKLY_REPORT_HOUR_UTC: "3" }).find((j) => j.path.endsWith(path))!;

describe("internal cron schedule", () => {
  it("is on with the internal worker unless switched off", () => {
    expect(internalCronEnabled({ ENABLE_INTERNAL_WORKER: "true" })).toBe(true);
    expect(internalCronEnabled({ ENABLE_INTERNAL_WORKER: "true", INTERNAL_CRON: "false" })).toBe(false);
    expect(internalCronEnabled({})).toBe(false);
  });

  it("runs health alerts every 15 minutes", () => {
    const h = job("health-alerts");
    expect(h.due(at("2026-12-18T10:00:00Z"), null)).toBe(true);
    expect(h.due(at("2026-12-18T10:10:00Z"), at("2026-12-18T10:00:00Z"))).toBe(false);
    expect(h.due(at("2026-12-18T10:15:00Z"), at("2026-12-18T10:00:00Z"))).toBe(true);
  });

  it("runs retention once a night", () => {
    const r = job("retention");
    expect(r.due(at("2026-12-18T21:05:00Z"), null)).toBe(true);
    expect(r.due(at("2026-12-18T21:30:00Z"), at("2026-12-18T21:05:00Z"))).toBe(false);
    expect(r.due(at("2026-12-18T10:00:00Z"), null)).toBe(false);
  });

  it("sends the weekly report once on Monday at the configured hour", () => {
    const w = job("weekly-report");
    expect(w.due(at("2026-12-21T03:01:00Z"), null)).toBe(true);
    expect(w.due(at("2026-12-21T03:40:00Z"), at("2026-12-21T03:01:00Z"))).toBe(false);
    expect(w.due(at("2026-12-22T03:01:00Z"), null)).toBe(false);
  });
});
