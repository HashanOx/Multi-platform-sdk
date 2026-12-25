import fs from "node:fs";
import path from "node:path";
import { EventEmitter } from "node:events";
import {
  SessionPlatform,
  SessionStatus,
  SessionInfo,
  SessionOptions,
  SessionManagerOptions,
  PlatformAdapter,
  qualifySessionId,
  parseSessionId,
  validateAccountId
} from "./session-types.js";
import { resolveEncryptionKey, encryptJSON, decryptJSON, isEncrypted } from "./crypto.js";

interface SessionEntry {
  adapter: PlatformAdapter;
  info: SessionInfo;
  opts: SessionOptions;
  startedAt?: number;
}

const PLATFORMS: SessionPlatform[] = ["whatsapp", "telegram", "discord"];
const META_FILE = "session.json";

export class SessionManager extends EventEmitter {
  readonly dir: string;
  private sessions = new Map<string, SessionEntry>();
  private onEvent?: (sessionId: string, event: string, data: unknown) => void;
  private adapterFactory?: SessionManagerOptions["adapterFactory"];
  private encryptionSetting?: SessionManagerOptions["encryption"];
  private encryptionKey: string | null = null;
  private shuttingDown = false;
  private lock = new Map<string, Promise<void>>();

  constructor(opts: SessionManagerOptions = {}) {
    super();
    this.dir = opts.dir || "./sessions";
    this.onEvent = opts.onEvent;
    this.adapterFactory = opts.adapterFactory;
    this.encryptionSetting = opts.encryption;
    this.encryptionKey = resolveEncryptionKey(opts.encryption);
    try {
      fs.mkdirSync(this.dir, { recursive: true });
    } catch {}
  }

  private sessionPath(platform: SessionPlatform, accountId: string): string {
    return path.join(this.dir, platform, accountId);
  }

  /**
   * Adapters are loaded lazily so a bot that only uses one platform never pays
   * the import cost (discord.js, grammy, ...) for the others.
   */
  private async loadAdapter(platform: SessionPlatform): Promise<any> {
    if (platform === "whatsapp") return (await import("./adapters/whatsapp.js")).WhatsAppAdapter;
    if (platform === "telegram") return (await import("./adapters/telegram.js")).TelegramAdapter;
    if (platform === "discord") return (await import("./adapters/discord.js")).DiscordAdapter;
    throw new Error(`Unknown platform: ${platform}`);
  }

  private async createAdapter(
    sessionId: string,
    platform: SessionPlatform,
    accountId: string,
    opts: SessionOptions
  ): Promise<PlatformAdapter> {
    const Adapter = await this.loadAdapter(platform);
    try {
      fs.mkdirSync(this.sessionPath(platform, accountId), { recursive: true });
    } catch {}
    const sessionDir =
      typeof opts.session_dir === "string" && opts.session_dir
        ? opts.session_dir
        : this.sessionPath(platform, accountId);
    try {
      fs.mkdirSync(sessionDir, { recursive: true });
    } catch {}
    const normalisedOpts = {
      ...opts,
      ...(opts.encryption === undefined && this.encryptionSetting !== undefined
        ? { encryption: this.encryptionSetting }
        : {}),
      session_dir: sessionDir
    } as SessionOptions;
    if (this.adapterFactory) {
      return this.adapterFactory(platform, sessionId, accountId, normalisedOpts);
    }
    return new Adapter(sessionId, accountId, normalisedOpts);
  }

  private saveMeta(platform: SessionPlatform, accountId: string, opts: SessionOptions): void {
    try {
      const dir = this.sessionPath(platform, accountId);
      fs.mkdirSync(dir, { recursive: true });
      const meta: Record<string, unknown> = { platform, accountId };
      for (const key of [
        "token",
        "prefix",
        "pairing",
        "online",
        "presence",
        "session_dir",
        "mode",
        "webhook",
        "webhookUrl",
        "webhookSecret",
        "publicKey",
        "botInfo",
        "intents"
      ]) {
        if (opts[key] !== undefined) meta[key] = opts[key];
      }
      const file = path.join(dir, META_FILE);
      const text = this.encryptionKey ? encryptJSON(meta, this.encryptionKey) : JSON.stringify(meta, null, 2);
      fs.writeFileSync(file, text, { mode: 0o600 });
      try {
        fs.chmodSync(file, 0o600);
      } catch {}
    } catch {}
  }

  private readMeta(platform: SessionPlatform, accountId: string): SessionOptions | null {
    try {
      const file = path.join(this.sessionPath(platform, accountId), META_FILE);
      const text = fs.readFileSync(file, "utf8");
      const meta = isEncrypted(text)
        ? decryptJSON<Record<string, unknown>>(text, this.encryptionKey)
        : (JSON.parse(text) as Record<string, unknown>);
      if (!meta || typeof meta !== "object") return null;
      return { ...(meta as object), platform, accountId } as SessionOptions;
    } catch {
      return null;
    }
  }

  private async withLock<T>(sessionId: string, fn: () => Promise<T>): Promise<T> {
    // Serialize per-session operations. The lock stores an always-resolving
    // promise so a failed operation never poisons the next waiter, and each
    // waiter chains onto the latest tail so they cannot overlap.
    const prev = this.lock.get(sessionId);
    // Assigned after `run` is created, but only read from the async finally block.
    // eslint-disable-next-line prefer-const
    let current!: Promise<void>;
    const run = (async () => {
      if (prev) {
        try {
          await prev;
        } catch {}
      }
      try {
        return await fn();
      } finally {
        if (this.lock.get(sessionId) === current) this.lock.delete(sessionId);
      }
    })();
    current = run.then(
      () => {},
      () => {}
    );
    this.lock.set(sessionId, current);
    return run;
  }

  private emitSession(sessionId: string, evt: string, data: unknown): void {
    try {
      this.emit(evt, { sessionId, ...(data as object) });
      this.onEvent?.(sessionId, evt, data);
    } catch {}
  }

  private updateInfo(sessionId: string, patch: Partial<SessionInfo>): void {
    const entry = this.sessions.get(sessionId);
    if (!entry) return;
    entry.info = { ...entry.info, ...patch, updatedAt: Date.now() };
  }

  private wireAdapter(sessionId: string, adapter: PlatformAdapter): void {
    adapter.on("status", (data: unknown) => {
      const info = data as SessionInfo;
      const status = info && (info as any).status;
      if (typeof status === "string") {
        this.updateInfo(sessionId, { status: status as SessionStatus, error: (info as any).error });
      }
      this.emitSession(sessionId, "status", info);
    });
    adapter.on("error", (data: any) => {
      const entry = this.sessions.get(sessionId);
      const online = entry && (entry.info.status === "online" || entry.info.status === "reconnecting");
      if (entry && !online) {
        this.updateInfo(sessionId, {
          status: "failed",
          error: String((data && data.error) || (data && data.message) || data)
        });
      } else if (entry && data && (data.error || data.message)) {
        this.updateInfo(sessionId, { error: String(data.error || data.message) });
      }
      this.emitSession(sessionId, "error", data);
    });
    adapter.on("ready", (data: unknown) => this.emitSession(sessionId, "ready", data));
    adapter.on("prepare", (data: unknown) => this.emitSession(sessionId, "prepare", data));
    adapter.on("connect", (data: unknown) => this.emitSession(sessionId, "connect", data));
    adapter.on("reconnecting", (data: unknown) => this.emitSession(sessionId, "reconnecting", data));
    adapter.on("disconnected", (data: unknown) => this.emitSession(sessionId, "disconnected", data));
    adapter.on("message", (data: unknown) => this.emitSession(sessionId, "message", data));
    adapter.on("message_update", (data: unknown) => this.emitSession(sessionId, "message_update", data));
  }

  listSessions(): SessionInfo[] {
    return [...this.sessions.values()].map((e) => ({ ...e.info }));
  }

  getSession(sessionId: string): PlatformAdapter | null {
    return this.sessions.get(sessionId)?.adapter || null;
  }

  getSessionOptions(sessionId: string): SessionOptions | null {
    const entry = this.sessions.get(sessionId);
    return entry ? { ...entry.opts } : null;
  }

  /** Internal read-only view of a session's options (no per-message copy). */
  peekSessionOptions(sessionId: string): SessionOptions | null {
    const entry = this.sessions.get(sessionId);
    return entry ? entry.opts : null;
  }

  getStatus(sessionId: string): SessionStatus | null {
    return this.sessions.get(sessionId)?.info.status || null;
  }

  async add(opts: SessionOptions): Promise<PlatformAdapter> {
    const platform = (opts.platform || "whatsapp") as SessionPlatform;
    if (!PLATFORMS.includes(platform)) {
      throw new Error(`Unknown platform: ${platform}`);
    }
    const accountId = String(opts.accountId || "");
    if (!validateAccountId(accountId)) {
      throw new Error(`Invalid account ID: ${accountId}`);
    }
    const sessionId = qualifySessionId(platform, accountId);

    return this.withLock(sessionId, async () => {
      if (this.sessions.has(sessionId)) {
        throw new Error(`Session already exists: ${sessionId}`);
      }

      const normalised: SessionOptions = { ...opts, platform, accountId };
      this.saveMeta(platform, accountId, normalised);
      const entryAdapter = await this.createAdapter(sessionId, platform, accountId, normalised);
      const info: SessionInfo = {
        sessionId,
        platform,
        accountId,
        status: "stopped",
        updatedAt: Date.now()
      };
      this.sessions.set(sessionId, { adapter: entryAdapter, info, opts: normalised });
      this.wireAdapter(sessionId, entryAdapter);
      return entryAdapter;
    });
  }

  async start(sessionId: string): Promise<void> {
    if (!this.sessions.has(sessionId)) throw new Error(`Session not found: ${sessionId}`);
    return this.withLock(sessionId, async () => {
      const entry = this.sessions.get(sessionId);
      if (!entry) throw new Error(`Session not found: ${sessionId}`);
      const { adapter, info } = entry;
      if (info.status === "online" || info.status === "connecting" || info.status === "starting") return;
      try {
        this.updateInfo(sessionId, { status: "starting", error: undefined });
        await adapter.initialize();
        await adapter.connect();
        const actual = adapter.status;
        if (actual === "online" || actual === "awaiting_auth" || actual === "connecting") {
          this.updateInfo(sessionId, { status: actual, error: undefined });
        } else {
          this.updateInfo(sessionId, { status: "online", error: undefined });
        }
        entry.startedAt = Date.now();
        this.emitSession(sessionId, "started", {});
      } catch (e: any) {
        this.updateInfo(sessionId, { status: "failed", error: String((e as Error)?.message || e) });
        this.emitSession(sessionId, "failed", { error: this.sessions.get(sessionId)?.info.error });
        throw e;
      }
    });
  }

  async stop(sessionId: string): Promise<boolean> {
    if (!this.sessions.has(sessionId)) return false;
    return this.withLock(sessionId, async () => {
      const entry = this.sessions.get(sessionId);
      if (!entry) return false;
      try {
        this.updateInfo(sessionId, { status: "stopping" });
        await entry.adapter.disconnect();
        this.updateInfo(sessionId, { status: "stopped", error: undefined });
        this.emitSession(sessionId, "stopped", {});
        return true;
      } catch (e: any) {
        this.updateInfo(sessionId, { status: "failed", error: String((e as Error)?.message || e) });
        throw e;
      }
    });
  }

  async destroy(sessionId: string): Promise<boolean> {
    if (!this.sessions.has(sessionId)) return false;
    return this.withLock(sessionId, async () => {
      const entry = this.sessions.get(sessionId);
      if (!entry) return false;
      try {
        await entry.adapter.destroy();
      } catch {}
      this.sessions.delete(sessionId);
      this.lock.delete(sessionId);
      // Remove persisted session data so it is not resurrected by recover().
      try {
        const parsed = parseSessionId(sessionId);
        if (parsed)
          fs.rmSync(this.sessionPath(parsed.platform, parsed.accountId), { recursive: true, force: true });
      } catch {}
      this.emitSession(sessionId, "destroyed", {});
      return true;
    });
  }

  async restart(sessionId: string): Promise<void> {
    if (!this.sessions.has(sessionId)) throw new Error(`Session not found: ${sessionId}`);
    await this.stop(sessionId);
    await this.start(sessionId);
  }

  async stopAll(): Promise<void> {
    const ids = [...this.sessions.keys()];
    await Promise.all(ids.map((id) => this.stop(id).catch(() => {})));
  }

  async destroyAll(): Promise<void> {
    const ids = [...this.sessions.keys()];
    await Promise.all(ids.map((id) => this.destroy(id).catch(() => {})));
  }

  async recover(): Promise<{ recovered: string[]; failed: { sessionId: string; error: string }[] }> {
    const recovered: string[] = [];
    const failed: { sessionId: string; error: string }[] = [];

    let dirs: string[];
    try {
      dirs = fs
        .readdirSync(this.dir, { withFileTypes: true })
        .filter((e) => e.isDirectory())
        .map((e) => e.name);
    } catch {
      return { recovered, failed };
    }

    for (const platformName of dirs) {
      const platform = platformName as SessionPlatform;
      if (!PLATFORMS.includes(platform)) continue;
      const platformDir = path.join(this.dir, platformName);
      let accounts: string[];
      try {
        accounts = fs
          .readdirSync(platformDir, { withFileTypes: true })
          .filter((e) => e.isDirectory())
          .map((e) => e.name);
      } catch {
        continue;
      }

      for (const accountId of accounts) {
        if (!validateAccountId(accountId)) continue;
        const sessionId = qualifySessionId(platform, accountId);
        if (this.sessions.has(sessionId)) continue;

        const meta = this.readMeta(platform, accountId);
        // WhatsApp can recover from creds.json alone; bots need their saved token.
        if (!meta) {
          if (platform !== "whatsapp") continue;
          let hasCreds = false;
          try {
            hasCreds = fs.existsSync(path.join(platformDir, accountId, "creds.json"));
          } catch {}
          if (!hasCreds) continue;
        }

        const sessionOpts: SessionOptions = meta || { platform, accountId };
        try {
          const adapter = await this.createAdapter(sessionId, platform, accountId, sessionOpts);
          const info: SessionInfo = {
            sessionId,
            platform,
            accountId,
            status: "stopped",
            updatedAt: Date.now()
          };
          this.sessions.set(sessionId, { adapter, info, opts: sessionOpts });
          this.wireAdapter(sessionId, adapter);

          try {
            this.updateInfo(sessionId, { status: "starting" });
            await adapter.initialize();
            await adapter.connect();
            const actual = adapter.status;
            this.updateInfo(sessionId, {
              status:
                actual === "online" || actual === "awaiting_auth" || actual === "connecting"
                  ? actual
                  : "online",
              error: undefined
            });
            recovered.push(sessionId);
            this.emitSession(sessionId, "started", { recovered: true });
          } catch (e: any) {
            const error = String((e as Error)?.message || e);
            failed.push({ sessionId, error });
            this.updateInfo(sessionId, { status: "failed", error });
            this.emitSession(sessionId, "failed", { error });
          }
        } catch (e: any) {
          failed.push({ sessionId, error: String((e as Error)?.message || e) });
        }
      }
    }

    return { recovered, failed };
  }

  async shutdown(): Promise<void> {
    this.shuttingDown = true;
    await this.stopAll();
  }
}

export function createSessionManager(opts: SessionManagerOptions = {}): SessionManager {
  return new SessionManager(opts);
}
