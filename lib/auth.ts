import { Database } from "./database.js";
import { need } from "../sdk/loader.js";
import { decryptString, encryptString, resolveEncryptionKey } from "../sdk/crypto.js";

export type AuthProtocol = "json" | "sqlite" | "mongodb" | "redis" | "mysql" | "pg";

export interface AuthState {
  creds: unknown;
  keys: {
    get: (type: string, ids: string[]) => Promise<Record<string, unknown>>;
    set: (data: Record<string, Record<string, unknown>>) => Promise<void>;
  };
}

export interface AuthHandle {
  state: AuthState;
  saveCreds: () => Promise<void>;
  clear: () => Promise<void>;
  readonly creds: unknown;
  readonly keys: unknown;
}

function baileys(): any {
  try {
    return need("baileys");
  } catch {
    return need("@whiskeysockets/baileys");
  }
}

export interface CreateAuthStateOptions {
  /** Encrypt credentials/keys at rest (falls back to `SDK_SESSION_KEY`). */
  key?: string | boolean;
}

export async function createAuthState(
  databaseUrl?: string | null,
  name = "auth",
  opts: CreateAuthStateOptions = {}
): Promise<AuthHandle> {
  const B = baileys();
  if (typeof B.initAuthCreds !== "function" || !B.BufferJSON) {
    throw new Error("Baileys auth helpers are not available.");
  }
  const { initAuthCreds, BufferJSON } = B;
  const { database } = Database.create(databaseUrl || null, name);
  const toSafe = (value: unknown) => JSON.parse(JSON.stringify(value, BufferJSON.replacer));
  const revive = (value: unknown) => JSON.parse(JSON.stringify(value), BufferJSON.reviver);
  const encryptionKey = resolveEncryptionKey(opts.key === false ? false : { key: typeof opts.key === "string" ? opts.key : undefined });

  let raw: any;
  try {
    raw = (await database.fetch()) || {};
  } catch (e: any) {
    // A missing JSON file is handled by the driver (returns {}); anything
    // else (corrupt file/read error) must surface instead of being treated
    // as "no creds" and overwriting the existing auth state.
    if (e && e.code === "ENOENT") raw = {};
    else throw e;
  }

  // Encrypted payloads look like { encrypted: "<enc:v1:...>" }; plaintext ones
  // store { creds, keys } directly. Wrong/missing key throws (never wipes).
  let loaded: any = raw;
  if (raw && typeof raw.encrypted === "string") {
    loaded = JSON.parse(decryptString(raw.encrypted, encryptionKey));
  }
  let creds: unknown = loaded && loaded.creds ? revive(loaded.creds) : null;
  // Keys are kept as JSON-safe markers in memory and revived on read.
  let keys: Record<string, Record<string, unknown>> =
    loaded && loaded.keys && typeof loaded.keys === "object" ? loaded.keys : {};
  // Coalesce concurrent writes: if a save is already in flight, queue at most
  // one trailing save (snapshotting the latest creds/keys) and let every
  // concurrent caller await it instead of writing the whole state per update.
  let writing: Promise<void> | null = null;
  let queued: Promise<void> | null = null;

  if (!creds || typeof creds !== "object") {
    creds = initAuthCreds();
    keys = {};
    await persist();
  }

  function snapshot(): Record<string, unknown> {
    const payload = { creds: toSafe(creds), keys: toSafe(keys) };
    if (encryptionKey) return { encrypted: encryptString(JSON.stringify(payload), encryptionKey) };
    return payload;
  }
  async function writeNow(): Promise<void> {
    await database.save(snapshot());
  }
  function persist(): Promise<void> {
    if (writing) {
      if (!queued) {
        queued = writing
          .catch(() => {})
          .then(() => {
            queued = null;
            return persist();
          });
      }
      return queued;
    }
    const p: Promise<void> = writeNow().finally(() => {
      if (writing === p) writing = null;
    });
    writing = p;
    return p;
  }

  return {
    state: {
      get creds() {
        return creds;
      },
      keys: {
        get: async (type: string, ids: string[]) => {
          const out: Record<string, unknown> = {};
          const store = keys[type] || {};
          for (const id of ids) {
            const rawValue = store[id];
            if (rawValue === undefined) continue;
            try {
              out[id] = revive(rawValue);
            } catch {
              out[id] = rawValue;
            }
          }
          return out;
        },
        set: async (data: Record<string, Record<string, unknown>>) => {
          for (const type of Object.keys(data || {})) {
            keys[type] = keys[type] || {};
            for (const id of Object.keys(data[type] || {})) {
              const value = data[type][id];
              if (value === undefined || value === null) {
                delete keys[type][id];
                continue;
              }
              try {
                keys[type][id] = toSafe(value);
              } catch {
                keys[type][id] = value as Record<string, unknown>;
              }
            }
          }
          await persist();
        }
      }
    },
    saveCreds: persist,
    clear: async () => {
      creds = initAuthCreds();
      keys = {};
      await persist();
    },
    get creds() {
      return creds;
    },
    get keys() {
      return keys;
    }
  };
}

export function authUrl(protocol: AuthProtocol, target: string): string {
  const p = String(protocol || "json").toLowerCase();
  if (p === "json" || !target) return "";
  if (/:\/\//.test(target)) return target;
  if (p === "sqlite") return `sqlite://${target}`;
  return `${p}://${target}`;
}
