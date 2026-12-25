import fs from "node:fs";
import path from "node:path";
import { EventEmitter } from "node:events";
import { Platform, type PlatformOptions } from "./platform-class.js";

export class SessionError extends Error {
  code: string;

  constructor(message: string, code: string) {
    super(message);
    this.code = code;
  }
}

export type AccountStatus = "stopped" | "starting" | "online" | "offline" | "loggedOut";

export interface AccountInfo {
  id: string;
  platform: string;
  status: AccountStatus;
  phoneNumber: string;
  updatedAt: number;
}

export interface CreateAccountOptions extends PlatformOptions {
  phoneNumber?: string;
  pairingCode?: string;
  forceRecreate?: boolean;
  clearSession?: boolean;
}

export interface SessionsOptions {
  dir?: string;
  onEvent?: (accountId: string, evt: string, data: unknown) => void;
}

const REQUIRED_CREDS = ["noiseKey", "pairingEphemeralKeyPair", "signedIdentityKey", "signedPreKey"];

export function validateSession(dir: string): { valid: boolean; reason?: string } {
  const file = path.join(dir, "creds.json");
  let raw: string;
  try {
    raw = fs.readFileSync(file, "utf8");
  } catch {
    return { valid: false, reason: "missing creds.json" };
  }
  let creds: Record<string, unknown>;
  try {
    creds = JSON.parse(raw);
  } catch {
    return { valid: false, reason: "corrupt creds.json" };
  }
  if (creds.registered !== true) return { valid: false, reason: "not registered" };
  for (const key of REQUIRED_CREDS) {
    if (creds[key] === undefined || creds[key] === null) return { valid: false, reason: `missing ${key}` };
  }
  return { valid: true };
}

interface AccountEntry {
  api: Platform;
  info: AccountInfo;
  stopWatcher?: () => void;
  reconnecting: boolean;
  reconnectAttempts: number;
}

export class Sessions extends EventEmitter {
  readonly dir: string;
  private accounts = new Map<string, AccountEntry>();
  private onEvent?: (accountId: string, evt: string, data: unknown) => void;

  constructor(opts: SessionsOptions = {}) {
    super();
    this.dir = opts.dir || "./sessions-legacy";
    this.onEvent = opts.onEvent;
    try {
      fs.mkdirSync(this.dir, { recursive: true });
    } catch {}
  }

  loadAll(): string[] {
    try {
      return fs
        .readdirSync(this.dir, { withFileTypes: true })
        .filter((e) => e.isDirectory())
        .map((e) => e.name);
    } catch {
      return [];
    }
  }

  info(id: string): AccountInfo | null {
    return this.accounts.get(String(id))?.info || null;
  }

  allInfo(): AccountInfo[] {
    return [...this.accounts.values()].map((a) => ({ ...a.info }));
  }

  socket(id: string): unknown {
    const acc = this.accounts.get(String(id));
    if (!acc) throw new SessionError(`Account not found: ${id}`, "ACCOUNT_NOT_FOUND");
    return acc.api.client;
  }

  status(id: string): AccountStatus | null {
    return this.accounts.get(String(id))?.info.status || null;
  }

  private emitAccount(id: string, evt: string, data: unknown): void {
    try {
      this.emit(evt, { accountId: id, data });
      this.onEvent?.(id, evt, data);
    } catch {}
  }

  async create(id: string, opts: CreateAccountOptions = {}): Promise<Platform> {
    const accountId = String(id);
    const sessionPath = path.join(this.dir, accountId);
    if (opts.clearSession) {
      try {
        fs.rmSync(sessionPath, { recursive: true, force: true });
      } catch {}
    }
    const existing = this.accounts.get(accountId);
    if (existing) {
      const check = validateSession(sessionPath);
      if (check.valid && !opts.forceRecreate && !opts.clearSession && existing.info.status === "online")
        return existing.api;
      await this.stop(accountId).catch(() => {});
    }
    const api = new Platform({
      plugins_dir: "./plugins",
      session_dir: sessionPath,
      platform: opts.platform || "whatsapp",
      pairing:
        opts.pairing ||
        (opts.phoneNumber
          ? { state: true, number: opts.phoneNumber, code: opts.pairingCode }
          : { state: false, number: "" }),
      ...opts
    } as PlatformOptions);

    const info: AccountInfo = {
      id: accountId,
      platform: opts.platform || "whatsapp",
      status: "starting",
      phoneNumber: opts.phoneNumber || "",
      updatedAt: Date.now()
    };

    const entry: AccountEntry = { api, info, reconnecting: false, reconnectAttempts: 0 };
    this.accounts.set(accountId, entry);

    const onReady = (x: any) => {
      // WhatsApp emits `prepare` (QR/pairing) before the socket connects; only
      // a real connect or a platform ready without a display phase means online.
      const phase = x && typeof x === "object" ? x.display : undefined;
      if (!phase || phase === "connect") {
        entry.info.status = "online";
        entry.info.updatedAt = Date.now();
        entry.reconnectAttempts = 0;
        entry.reconnecting = false;
      }
      this.emitAccount(accountId, "ready", x);
    };
    const onConnect = (_x: unknown) => {
      entry.info.status = "online";
      entry.info.updatedAt = Date.now();
      this.emitAccount(accountId, "connect", { ...info });
    };
    const onError = (x: any) => {
      const msg = String((x && x.message) || x || "");
      if (/logged out/i.test(msg)) {
        entry.info.status = "loggedOut";
        entry.info.updatedAt = Date.now();
      } else if (entry.info.status !== "online") {
        entry.info.status = "offline";
        entry.info.updatedAt = Date.now();
      }
      this.emitAccount(accountId, "error", x);
    };
    const onReconnecting = (x: unknown) => {
      entry.reconnecting = true;
      entry.reconnectAttempts += 1;
      entry.info.status = "offline";
      entry.info.updatedAt = Date.now();
      this.emitAccount(accountId, "reconnecting", x);
    };

    api.on("ready", onReady);
    api.on("connect", onConnect);
    api.on("error", onError);
    api.on("reconnecting", onReconnecting);

    entry.stopWatcher = () => {
      api.off("ready", onReady);
      api.off("connect", onConnect);
      api.off("error", onError);
      api.off("reconnecting", onReconnecting);
    };

    try {
      await api.start().catch((e) => {
        entry.info.status = "offline";
        entry.info.updatedAt = Date.now();
        throw new SessionError(
          `Connect failed for ${accountId}: ` + ((e as Error)?.message || e),
          "CONNECT_FAILED"
        );
      });
    } catch (e) {
      throw e instanceof SessionError
        ? e
        : new SessionError(
            `Connect failed for ${accountId}: ` + String((e as Error)?.message || e),
            "CONNECT_FAILED"
          );
    }

    return api;
  }

  async stop(id: string): Promise<boolean> {
    const accountId = String(id);
    const acc = this.accounts.get(accountId);
    if (!acc) return false;

    try {
      if (acc.stopWatcher) acc.stopWatcher();
      await acc.api.stop().catch(() => {});
    } catch {}
    acc.info.status = "stopped";
    acc.info.updatedAt = Date.now();
    this.accounts.delete(accountId);
    return true;
  }

  async destroySession(id: string): Promise<boolean> {
    const accountId = String(id);
    const acc = this.accounts.get(accountId);
    if (acc) {
      await this.stop(accountId).catch(() => {});
    }
    const sessionPath = path.join(this.dir, accountId);
    try {
      fs.rmSync(sessionPath, { recursive: true, force: true });
    } catch {}
    return true;
  }

  async stopAll(): Promise<void> {
    for (const id of [...this.accounts.keys()]) await this.stop(id).catch(() => {});
  }

  async destroyAll(): Promise<void> {
    for (const id of [...this.accounts.keys()]) await this.destroySession(id).catch(() => {});
  }
}

export function createSessions(opts: SessionsOptions = {}): Sessions {
  return new Sessions(opts);
}
