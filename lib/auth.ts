import { Database } from "./database.js";
import { need } from "../sdk/loader.js";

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

export async function createAuthState(databaseUrl?: string | null, name = "auth"): Promise<AuthHandle> {
  const B = baileys();
  if (typeof B.initAuthCreds !== "function" || !B.BufferJSON) {
    throw new Error("Baileys auth helpers are not available.");
  }
  const { initAuthCreds, BufferJSON } = B;
  const { database } = Database.create(databaseUrl || null, name);
  const toSafe = (value: unknown) => JSON.parse(JSON.stringify(value, BufferJSON.replacer));
  const revive = (value: unknown) => JSON.parse(JSON.stringify(value), BufferJSON.reviver);

  let raw: any = {};
  try {
    raw = (await database.fetch().catch(() => ({}))) || {};
  } catch {
    raw = {};
  }
  let creds: unknown = raw && raw.creds ? revive(raw.creds) : null;
  // Keys are kept as JSON-safe markers in memory and revived on read.
  let keys: Record<string, Record<string, unknown>> =
    raw && raw.keys && typeof raw.keys === "object" ? raw.keys : {};
  if (!creds || typeof creds !== "object") {
    creds = initAuthCreds();
    keys = {};
    await database.save({ creds: toSafe(creds), keys: toSafe(keys) });
  }

  async function persist(): Promise<void> {
    await database.save({ creds: toSafe(creds), keys: toSafe(keys) });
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
