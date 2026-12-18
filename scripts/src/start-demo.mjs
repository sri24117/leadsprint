import { execSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../..");
const STATIC_DIR = path.resolve(REPO_ROOT, "artifacts/leadsprint/dist/public");
const API_DIST = path.resolve(REPO_ROOT, "artifacts/api-server/dist/index.mjs");

if (!fs.existsSync(path.join(STATIC_DIR, "index.html")) || !fs.existsSync(API_DIST)) {
  console.log("[start-demo] Building frontend and API server...");
  execSync("npm run build", {
    cwd: REPO_ROOT,
    stdio: "inherit",
    env: { ...process.env, VITE_LEADSPRINT_DEMO_AUTH: "true" },
  });
}

const VALID_LOG_LEVELS = new Set([
  "fatal",
  "error",
  "warn",
  "info",
  "debug",
  "trace",
  "silent",
]);
if (
  process.env.LOG_LEVEL !== undefined &&
  !VALID_LOG_LEVELS.has(process.env.LOG_LEVEL.trim().toLowerCase())
) {
  delete process.env.LOG_LEVEL;
}

async function canConnectToDatabase(connectionString) {
  if (!connectionString || !connectionString.trim()) return false;
  let parsed;
  try {
    parsed = new URL(connectionString);
  } catch {
    return false;
  }
  if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
    return false;
  }
  const socketHost = parsed.searchParams.get("host");
  if (socketHost && socketHost.startsWith("/")) {
    return fs.existsSync(socketHost);
  }
  const host = parsed.hostname;
  const port = Number(parsed.port || 5432);
  if (!host || Number.isNaN(port) || port <= 0) return false;
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    const done = (ok) => {
      socket.removeAllListeners();
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(1500, () => done(false));
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });
}

let pgliteDb = null;
let pgServer = null;
let usingEmbeddedDb = false;

const externalDbReachable = await canConnectToDatabase(process.env.DATABASE_URL);
if (!externalDbReachable) {
  usingEmbeddedDb = true;
  if (process.env.DATABASE_URL) {
    console.warn(
      "[start-demo] Configured DATABASE_URL is not reachable; falling back to embedded PGlite PostgreSQL.",
    );
  }
  const PG_PORT = Number(process.env.DEV_PG_PORT || 5439);
  const DATA_DIR = path.resolve(REPO_ROOT, ".devdata/pglite");

  console.log("[start-demo] Starting embedded dev-postgres on 127.0.0.1:" + PG_PORT + "...");
  fs.mkdirSync(path.dirname(DATA_DIR), { recursive: true });
  try {
    pgliteDb = await PGlite.create({ dataDir: DATA_DIR });
  } catch (err) {
    console.warn("[start-demo] Falling back to in-memory PGlite:", err?.message ?? err);
    pgliteDb = await PGlite.create();
  }
  pgServer = new PGLiteSocketServer({
    db: pgliteDb,
    port: PG_PORT,
    host: "127.0.0.1",
    maxConnections: 20,
  });
  await pgServer.start();
  console.log("[start-demo] dev-postgres ready on port " + PG_PORT);

  process.env.DATABASE_URL = `postgres://postgres:postgres@127.0.0.1:${PG_PORT}/postgres`;
  process.env.DATABASE_POOL_MAX = "1";
}

process.env.PORT = "3000";
if (!process.env.CORS_ORIGINS?.trim() && process.env.APP_URL?.trim()) {
  try {
    const appOrigin = new URL(process.env.APP_URL.trim()).origin;
    process.env.CORS_ORIGINS = `${appOrigin},http://localhost:3000,http://127.0.0.1:3000`;
  } catch {
    // Ignore malformed APP_URL
  }
}
if (!process.env.CLERK_SECRET_KEY?.trim()) {
  process.env.NODE_ENV = "development";
  process.env.LEADSPRINT_DEMO_AUTH = "true";
}
if (usingEmbeddedDb || !process.env.LEADSPRINT_DEMO_SEED?.trim()) {
  process.env.LEADSPRINT_DEMO_SEED = "true";
}
process.env.LEAD_INTAKE_WEBHOOK_SECRET =
  process.env.LEAD_INTAKE_WEBHOOK_SECRET?.trim() || "devsecret";
process.env.CRON_SECRET = process.env.CRON_SECRET?.trim() || "devcron";
process.env.ENABLE_INTERNAL_WORKER =
  process.env.ENABLE_INTERNAL_WORKER?.trim() || "true";
process.env.ALLOW_IFRAME_EMBEDDING =
  process.env.ALLOW_IFRAME_EMBEDDING?.trim() || "true";
process.env.STATIC_DIR = STATIC_DIR;

console.log("[start-demo] Starting LeadSprint API & Console on http://0.0.0.0:" + process.env.PORT);

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, async () => {
    try {
      if (pgServer) await pgServer.stop();
      if (pgliteDb) await pgliteDb.close();
    } catch {}
    process.exit(0);
  });
}

await import("../../artifacts/api-server/dist/index.mjs");
