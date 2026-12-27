import crypto from "node:crypto";
import { and, eq } from "drizzle-orm";
import { businessIntegrationsTable, type db as defaultDb } from "@workspace/db";
import { decryptCredential } from "./secrets";

/**
 * Validates that an outbound webhook URL is a safe public HTTPS endpoint,
 * blocking non-HTTPS schemes, embedded credentials, loopback hosts,
 * link-local metadata endpoints, and RFC1918 private network ranges.
 */
export function validateSafeWebhookUrl(raw: string | null | undefined): string | null {
  if (!raw || !raw.trim()) return null;
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    throw new Error("Webhook URL must be a valid URL.");
  }
  if (parsed.protocol !== "https:") {
    throw new Error("Webhook URL must start with https://.");
  }
  if (parsed.username || parsed.password) {
    throw new Error("Webhook URL must not include embedded credentials.");
  }
  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host === "::1" ||
    host === "[::1]" ||
    host.startsWith("fe80:") ||
    host.startsWith("fc") ||
    host.startsWith("fd") ||
    host.startsWith("[fe80:") ||
    host.startsWith("[fc") ||
    host.startsWith("[fd") ||
    /^\d+$/.test(host) ||
    host.startsWith("0x")
  ) {
    throw new Error("Webhook URL cannot target localhost or private network addresses.");
  }
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const [a, b] = [Number(ipv4Match[1]), Number(ipv4Match[2])];
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    ) {
      throw new Error("Webhook URL cannot target private or link-local IP addresses.");
    }
  }
  return parsed.toString();
}

export function signOutboundWebhookPayload(rawBody: string, secret: string): string {
  return `sha256=${crypto.createHmac("sha256", secret).update(rawBody).digest("hex")}`;
}

export interface WebhookDeliveryResult {
  ok: boolean;
  statusCode: number | null;
  latencyMs: number;
  error: string | null;
}

export type WebhookFetchFn = (
  input: string,
  init: RequestInit,
) => Promise<{ ok: boolean; status: number }>;

export async function deliverSingleWebhook(input: {
  url: string;
  secret?: string | null;
  eventType: string;
  eventId?: string;
  businessId: string;
  payload: Record<string, unknown>;
  fetchFn?: WebhookFetchFn;
}): Promise<WebhookDeliveryResult> {
  const startedAt = Date.now();
  let safeUrl: string | null;
  try {
    safeUrl = validateSafeWebhookUrl(input.url);
  } catch (err) {
    return {
      ok: false,
      statusCode: null,
      latencyMs: Date.now() - startedAt,
      error: err instanceof Error ? err.message : "Invalid webhook URL",
    };
  }
  if (!safeUrl) {
    return {
      ok: false,
      statusCode: null,
      latencyMs: Date.now() - startedAt,
      error: "Webhook URL is empty",
    };
  }

  const eventId = input.eventId ?? `evt_${crypto.randomUUID().slice(0, 12)}`;
  const timestamp = String(Math.floor(Date.now() / 1000));
  const body = JSON.stringify({
    event_id: eventId,
    event_type: input.eventType,
    business_id: input.businessId,
    sent_at: new Date().toISOString(),
    data: input.payload,
  });

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "User-Agent": "LeadSprint-Webhooks/1.0",
    "X-LeadSprint-Event": input.eventType,
    "X-LeadSprint-Event-Id": eventId,
    "X-LeadSprint-Timestamp": timestamp,
  };
  if (input.secret && input.secret.trim()) {
    headers["X-LeadSprint-Signature"] = signOutboundWebhookPayload(body, input.secret.trim());
  }

  const fetcher: WebhookFetchFn =
    input.fetchFn ?? ((url, init) => fetch(url, init));

  try {
    const response = await fetcher(safeUrl, {
      method: "POST",
      headers,
      body,
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    });
    const latencyMs = Date.now() - startedAt;
    if (!response.ok) {
      return {
        ok: false,
        statusCode: response.status,
        latencyMs,
        error: `Endpoint responded with HTTP ${response.status}`,
      };
    }
    return {
      ok: true,
      statusCode: response.status,
      latencyMs,
      error: null,
    };
  } catch (err) {
    return {
      ok: false,
      statusCode: null,
      latencyMs: Date.now() - startedAt,
      error: (err instanceof Error ? err.message : "Webhook delivery failed").slice(0, 220),
    };
  }
}

/**
 * Dispatches a signed JSON event to every connected outbound integration
 * configured with a webhook URL for this business. Updates lastSyncedAt /
 * lastError on each integration row and never throws to callers.
 */
export async function dispatchBusinessWebhooks(input: {
  db: typeof defaultDb;
  businessId: string;
  eventType:
    | "lead.created"
    | "lead.emergency"
    | "call.completed"
    | "appointment.booked";
  payload: Record<string, unknown>;
  fetchFn?: WebhookFetchFn;
}): Promise<{ delivered: number; failed: number }> {
  try {
    const rows = await input.db
      .select()
      .from(businessIntegrationsTable)
      .where(
        and(
          eq(businessIntegrationsTable.businessId, input.businessId),
          eq(businessIntegrationsTable.status, "connected"),
        ),
      );
    const targets = rows.filter((row) => Boolean(row.webhookUrl && row.webhookUrl.trim()));
    if (targets.length === 0) return { delivered: 0, failed: 0 };

    let delivered = 0;
    let failed = 0;

    await Promise.all(
      targets.map(async (row) => {
        const secret = decryptCredential(row.secretEncrypted);
        const result = await deliverSingleWebhook({
          url: row.webhookUrl!,
          secret,
          eventType: input.eventType,
          businessId: input.businessId,
          payload: input.payload,
          fetchFn: input.fetchFn,
        });
        if (result.ok) {
          delivered += 1;
          await input.db
            .update(businessIntegrationsTable)
            .set({ lastSyncedAt: new Date(), lastError: null })
            .where(eq(businessIntegrationsTable.id, row.id));
        } else {
          failed += 1;
          await input.db
            .update(businessIntegrationsTable)
            .set({ lastError: result.error?.slice(0, 240) ?? "Delivery failed" })
            .where(eq(businessIntegrationsTable.id, row.id));
        }
      }),
    );

    return { delivered, failed };
  } catch {
    return { delivered: 0, failed: 0 };
  }
}
