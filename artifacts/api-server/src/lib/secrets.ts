import crypto from "node:crypto";

const ENC_PREFIX = "enc:v1:";

let ephemeralDevKey: Buffer | null = null;

/**
 * Resolves the 32-byte AES-256-GCM key used to encrypt per-tenant provider
 * credentials and HMAC intake keys at rest in PostgreSQL.
 *
 * Production deployments should set CREDENTIALS_ENCRYPTION_KEY (32+ chars or
 * 64 hex chars). In non-production preview environments without an env key, a
 * process-scoped key is derived cleanly without touching disk or hardcoding
 * production secrets.
 */
function getEncryptionKey(): Buffer {
  const configured = process.env["CREDENTIALS_ENCRYPTION_KEY"]?.trim();
  if (configured) {
    if (/^[0-9a-fA-F]{64}$/.test(configured)) {
      return Buffer.from(configured, "hex");
    }
    return crypto.createHash("sha256").update(configured, "utf8").digest();
  }
  if (process.env["NODE_ENV"] === "production") {
    throw new Error(
      "CREDENTIALS_ENCRYPTION_KEY must be configured in production to store per-tenant credentials securely.",
    );
  }
  if (!ephemeralDevKey) {
    ephemeralDevKey = crypto.randomBytes(32);
  }
  return ephemeralDevKey;
}

/** Encrypts a sensitive credential using AES-256-GCM. */
export function encryptCredential(plaintext: string): string {
  const trimmed = plaintext.trim();
  if (!trimmed) return "";
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(trimmed, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${ENC_PREFIX}${iv.toString("base64")}:${tag.toString("base64")}:${encrypted.toString("base64")}`;
}

/**
 * Decrypts a stored AES-256-GCM credential. Returns null if unset or unreadable.
 * Legacy unencrypted values (without the `enc:v1:` prefix) are returned as-is
 * to avoid breaking pre-migration rows while new writes are always encrypted.
 */
export function decryptCredential(stored: string | null | undefined): string | null {
  if (!stored) return null;
  const trimmed = stored.trim();
  if (!trimmed) return null;
  if (!trimmed.startsWith(ENC_PREFIX)) {
    return trimmed;
  }
  const parts = trimmed.slice(ENC_PREFIX.length).split(":");
  if (parts.length !== 3) return null;
  try {
    const key = getEncryptionKey();
    const iv = Buffer.from(parts[0], "base64");
    const tag = Buffer.from(parts[1], "base64");
    const ciphertext = Buffer.from(parts[2], "base64");
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

/** One-way SHA-256 hex digest for storing verifiable secret hashes in PostgreSQL. */
export function hashSecret(plaintext: string): string {
  return crypto.createHash("sha256").update(plaintext.trim(), "utf8").digest("hex");
}

/** Constant-time comparison between a candidate plaintext secret and a stored SHA-256 hex hash. */
export function verifySecretHash(candidate: string | undefined, expectedHash: string | null | undefined): boolean {
  if (!candidate || !expectedHash) return false;
  const candidateHash = hashSecret(candidate);
  const a = Buffer.from(candidateHash, "utf8");
  const b = Buffer.from(expectedHash.trim().toLowerCase(), "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** Returns a safe masked preview (e.g. `ls_wh_…9f2a`) without revealing the secret. */
export function maskSecretValue(secret: string | null | undefined): string | null {
  if (!secret || secret.length < 8) return null;
  return `${secret.slice(0, 6)}…${secret.slice(-4)}`;
}
