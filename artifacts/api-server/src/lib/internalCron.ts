/**
 * In-process schedule for the maintenance jobs, so a single-container
 * deployment (Coolify) needs no external cron. Enabled together with the
 * internal call worker (ENABLE_INTERNAL_WORKER=true); set INTERNAL_CRON=false
 * to keep using an external scheduler instead.
 *
 * Each job calls the app's own /api/cron/* endpoint over loopback, so the
 * logic, logging and auth are exactly what an external scheduler would hit.
 * If CRON_SECRET is not set, a random one is created for this process.
 */
import crypto from "node:crypto";
import { logger } from "./logger";

export interface CronJob {
  path: string;
  /** Decide whether to run at this minute. */
  due: (now: Date, lastRun: Date | null) => boolean;
}

const minutesSince = (now: Date, last: Date | null) =>
  last ? (now.getTime() - last.getTime()) / 60000 : Infinity;

export function defaultJobs(env: Record<string, string | undefined> = process.env): CronJob[] {
  const weeklyHour = Number(env["WEEKLY_REPORT_HOUR_UTC"] ?? 3);
  return [
    { path: "/api/cron/health-alerts", due: (n, l) => minutesSince(n, l) >= 15 },
    { path: "/api/cron/retention", due: (n, l) => n.getUTCHours() === 21 && minutesSince(n, l) >= 120 },
    {
      path: "/api/cron/weekly-report",
      due: (n, l) => n.getUTCDay() === 1 && n.getUTCHours() === weeklyHour && minutesSince(n, l) >= 120,
    },
  ];
}

export function internalCronEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return (
    env["ENABLE_INTERNAL_WORKER"]?.trim().toLowerCase() === "true" &&
    env["INTERNAL_CRON"]?.trim().toLowerCase() !== "false"
  );
}

export function startInternalCron(port: number, jobs: CronJob[] = defaultJobs()): () => void {
  if (!internalCronEnabled()) return () => {};
  if (!process.env["CRON_SECRET"]?.trim()) {
    process.env["CRON_SECRET"] = crypto.randomBytes(32).toString("hex");
  }
  const lastRun = new Map<string, Date>();
  let running = false;

  const tick = async () => {
    if (running) return;
    running = true;
    const now = new Date();
    try {
      for (const job of jobs) {
        if (!job.due(now, lastRun.get(job.path) ?? null)) continue;
        lastRun.set(job.path, now);
        try {
          const res = await fetch(`http://127.0.0.1:${port}${job.path}`, {
            method: "POST",
            headers: { "x-cron-secret": process.env["CRON_SECRET"] ?? "" },
          });
          logger.info({ job: job.path, status: res.status }, "Internal cron job ran");
        } catch (err) {
          logger.error({ err, job: job.path }, "Internal cron job failed");
        }
      }
    } finally {
      running = false;
    }
  };

  logger.info({ jobs: jobs.map((j) => j.path) }, "Internal cron started");
  const first = setTimeout(() => void tick(), 60_000);
  const timer = setInterval(() => void tick(), 60_000);
  return () => {
    clearTimeout(first);
    clearInterval(timer);
  };
}
