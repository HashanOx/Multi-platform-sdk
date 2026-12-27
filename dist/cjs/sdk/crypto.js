"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.isEncrypted = isEncrypted;
exports.encryptString = encryptString;
exports.decryptString = decryptString;
exports.encryptJSON = encryptJSON;
exports.decryptJSON = decryptJSON;
exports.resolveEncryptionKey = resolveEncryptionKey;
const node_crypto_1 = __importDefault(require("node:crypto"));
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
const keyCache = new Map();
const MAX_CACHED_KEYS = 8;
function deriveKey(passphrase) {
    const pass = String(passphrase);
    const cached = keyCache.get(pass);
    if (cached) {
        // LRU touch so the most recently used keys stay hot.
        keyCache.delete(pass);
        keyCache.set(pass, cached);
        return cached;
    }
    const key = node_crypto_1.default.scryptSync(pass, KDF_SALT, 32);
    if (keyCache.size >= MAX_CACHED_KEYS) {
        const oldest = keyCache.keys().next().value;
        if (oldest !== undefined)
            keyCache.delete(oldest);
    }
    keyCache.set(pass, key);
    return key;
}
function isEncrypted(value) {
    return typeof value === "string" && value.startsWith(PREFIX);
}
function encryptString(plain, passphrase) {
    if (!passphrase)
        throw new Error("An encryption key is required");
    const iv = node_crypto_1.default.randomBytes(IV_LEN);
    const cipher = node_crypto_1.default.createCipheriv("aes-256-gcm", deriveKey(passphrase), iv);
    const enc = Buffer.concat([cipher.update(String(plain), "utf8"), cipher.final()]);
    const tag = cipher.getAuthTag();
    return PREFIX + Buffer.concat([iv, tag, enc]).toString("base64");
}
function decryptString(payload, passphrase) {
    if (!isEncrypted(payload))
        return payload;
    if (!passphrase) {
        throw new Error("Session data is encrypted; provide an encryption key (encryption.key or SDK_SESSION_KEY)");
    }
    let raw;
    try {
        raw = Buffer.from(payload.slice(PREFIX.length), "base64");
    }
    catch {
        throw new Error("Encrypted session payload is malformed");
    }
    if (raw.length < IV_LEN + TAG_LEN)
        throw new Error("Encrypted session payload is too short");
    const iv = raw.subarray(0, IV_LEN);
    const tag = raw.subarray(IV_LEN, IV_LEN + TAG_LEN);
    const data = raw.subarray(IV_LEN + TAG_LEN);
    const decipher = node_crypto_1.default.createDecipheriv("aes-256-gcm", deriveKey(passphrase), iv);
    decipher.setAuthTag(tag);
    try {
        return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
    }
    catch {
        throw new Error("Failed to decrypt session data: wrong encryption key or corrupted data");
    }
}
function encryptJSON(value, passphrase) {
    return encryptString(JSON.stringify(value), passphrase);
}
function decryptJSON(payload, passphrase) {
    return JSON.parse(decryptString(payload, passphrase));
}
/**
 * Resolve the active encryption passphrase from an option or the environment.
 * `false` explicitly disables encryption; `true` explicitly requires a key from
 * `SDK_SESSION_KEY` and throws when it is missing instead of silently writing
 * plaintext. `undefined`/`null` uses the environment when present.
 */
function resolveEncryptionKey(setting, envVar = "SDK_SESSION_KEY") {
    if (setting === false)
        return null;
    if (typeof setting === "string")
        return setting || null;
    const env = process.env[envVar];
    const envKey = env && env.trim() ? env.trim() : null;
    if (setting && typeof setting === "object") {
        if (setting.key === false)
            return null;
        if (typeof setting.key === "string")
            return setting.key || null;
        if (setting.key === true) {
            if (!envKey) {
                throw new Error(`Encryption was enabled but no encryption key is configured (set ${envVar} or pass encryption.key)`);
            }
            return envKey;
        }
    }
    if (setting === true && !envKey) {
        throw new Error(`Encryption was enabled but no encryption key is configured (set ${envVar} or pass encryption.key)`);
    }
    return envKey;
}
