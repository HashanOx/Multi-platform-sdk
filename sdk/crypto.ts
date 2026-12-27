import crypto from "node:crypto";

/**
 * Encryption at rest for session data (session metadata, bot tokens, auth
 * state). Uses AES-256-GCM with a key derived via scrypt from a passphrase.
 *
 * Set the passphrase with the `SDK_SESSION_KEY` environment variable or per
 * bot/session via `encryption: { key }`. Losing the key makes existing
 * encrypted sessions unreadable — keep it safe.
 */

const PREFIX = "enc:v1:";
const KDF_SALT = "hashan-sdk-session-encryption-v1";
const IV_LEN = 12;
const TAG_LEN = 16;

export type EncryptionSetting = boolean | string | { key?: string | boolean } | null | undefined;

const keyCache = new Map<string, Buffer>();
const MAX_CACHED_KEYS = 8;

function deriveKey(passphrase: string): Buffer {
  const pass = String(passphrase);
  const cached = keyCache.get(pass);
  if (cached) {
    // LRU touch so the most recently used keys stay hot.
    keyCache.delete(pass);
    keyCache.set(pass, cached);
    return cached;
  }
  const key = crypto.scryptSync(pass, KDF_SALT, 32);
  if (keyCache.size >= MAX_CACHED_KEYS) {
    const oldest = keyCache.keys().next().value;
    if (oldest !== undefined) keyCache.delete(oldest);
  }
  keyCache.set(pass, key);
  return key;
}

export function isEncrypted(value: unknown): boolean {
  return typeof value === "string" && value.startsWith(PREFIX);
}

export function encryptString(plain: string, passphrase: string): string {
  if (!passphrase) throw new Error("An encryption key is required");
  const iv = crypto.randomBytes(IV_LEN);
  const cipher = crypto.createCipheriv("aes-256-gcm", deriveKey(passphrase), iv);
  const enc = Buffer.concat([cipher.update(String(plain), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return PREFIX + Buffer.concat([iv, tag, enc]).toString("base64");
}

export function decryptString(payload: string, passphrase?: string | null): string {
  if (!isEncrypted(payload)) return payload;
  if (!passphrase) {
    throw new Error(
      "Session data is encrypted; provide an encryption key (encryption.key or SDK_SESSION_KEY)"
    );
  }
  let raw: Buffer;
  try {
    raw = Buffer.from(payload.slice(PREFIX.length), "base64");
  } catch {
    throw new Error("Encrypted session payload is malformed");
  }
  if (raw.length < IV_LEN + TAG_LEN) throw new Error("Encrypted session payload is too short");
  const iv = raw.subarray(0, IV_LEN);
  const tag = raw.subarray(IV_LEN, IV_LEN + TAG_LEN);
  const data = raw.subarray(IV_LEN + TAG_LEN);
  const decipher = crypto.createDecipheriv("aes-256-gcm", deriveKey(passphrase), iv);
  decipher.setAuthTag(tag);
  try {
    return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
  } catch {
    throw new Error("Failed to decrypt session data: wrong encryption key or corrupted data");
  }
}

export function encryptJSON(value: unknown, passphrase: string): string {
  return encryptString(JSON.stringify(value), passphrase);
}

export function decryptJSON<T = unknown>(payload: string, passphrase?: string | null): T {
  return JSON.parse(decryptString(payload, passphrase)) as T;
}

/**
 * Resolve the active encryption passphrase from an option or the environment.
 * `false` explicitly disables encryption; `true` explicitly requires a key from
 * `SDK_SESSION_KEY` and throws when it is missing instead of silently writing
 * plaintext. `undefined`/`null` uses the environment when present.
 */
export function resolveEncryptionKey(setting?: EncryptionSetting, envVar = "SDK_SESSION_KEY"): string | null {
  if (setting === false) return null;
  if (typeof setting === "string") return setting || null;
  const env = process.env[envVar];
  const envKey = env && env.trim() ? env.trim() : null;
  if (setting && typeof setting === "object") {
    if (setting.key === false) return null;
    if (typeof setting.key === "string") return setting.key || null;
    if (setting.key === true) {
      if (!envKey) {
        throw new Error(
          `Encryption was enabled but no encryption key is configured (set ${envVar} or pass encryption.key)`
        );
      }
      return envKey;
    }
  }
  if (setting === true && !envKey) {
    throw new Error(
      `Encryption was enabled but no encryption key is configured (set ${envVar} or pass encryption.key)`
    );
  }
  return envKey;
}
