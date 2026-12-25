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
import { WhatsAppAdapter } from "./adapters/whatsapp.js";
import { TelegramAdapter } from "./adapters/telegram.js";
import { DiscordAdapter } from "./adapters/discord.js";

interface SessionEntry {
  adapter: PlatformAdapter;
  info: SessionInfo;
  startedAt?: number;
}

export class SessionManager extends EventEmitter {
  readonly dir: string;
  private sessions = new Map<string, SessionEntry>();
  private onEvent?: (sessionId: string, event: string, data: unknown) => void;
  private shuttingDown = false;
  private lock = new Map<string, Promise<void>>();

  constructor(opts: SessionManagerOptions = {}) {
    super();
    this.dir = opts.dir || "./sessions";
    this.onEvent = opts.onEvent;
    try {
      fs.mkdirSync(this.dir, { recursive: true });
    } catch {}
  }

  private sessionPath(platform: SessionPlatform, accountId: string): string {
    return path.join(this.dir, platform, accountId);
  }

  private adapterFor(platform: SessionPlatform): typeof WhatsAppAdapter | typeof TelegramAdapter | typeof DiscordAdapter {
    if (platform === "whatsapp") return WhatsAppAdapter;
    if (platform === "telegram") return TelegramAdapter;
    if (platform === "discord") return DiscordAdapter;
    throw new Error(`Unknown platform: ${platform}`);
  }

  private createAdapter(sessionId: string, platform: SessionPlatform, accountId: string, opts: SessionOptions): PlatformAdapter {
    const Adapter = this.adapterFor(platform);
    return new Adapter(sessionId, accountId, {
      ...opts,
      session_dir: this.sessionPath(platform, accountId)
    } as SessionOptions);
  }

  private async withLock<T>(sessionId: string, fn: () => Promise<T>): Promise<T> {
    let p = this.lock.get(sessionId);
    if (p) await p;
    let result!: T;
    const current = (async () => {
      try { result = await fn(); } finally {
        const cur = this.lock.get(sessionId);
        if (cur === current) this.lock.delete(sessionId);
      }
    })();
    this.lock.set(sessionId, current);
    await current;
    return result;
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

  listSessions(): SessionInfo[] {
    return [...this.sessions.values()].map((e) => ({ ...e.info }));
  }

  getSession(sessionId: string): PlatformAdapter | null {
    return this.sessions.get(sessionId)?.adapter || null;
  }

  getStatus(sessionId: string): SessionStatus | null {
    return this.sessions.get(sessionId)?.info.status || null;
  }

  async add(opts: SessionOptions): Promise<PlatformAdapter> {
    const platform = (opts.platform || "whatsapp") as SessionPlatform;
    const accountId = String(opts.accountId || "");
    if (!validateAccountId(accountId)) {
      throw new Error(`Invalid account ID: ${accountId}`);
    }
    const sessionId = qualifySessionId(platform, accountId);

    return this.withLock(sessionId, async () => {
      if (this.sessions.has(sessionId)) {
        throw new Error(`Session already exists: ${sessionId}`);
      }

      try {
        fs.mkdirSync(this.sessionPath(platform, accountId), { recursive: true });
      } catch {}

      const entryAdapter = this.createAdapter(sessionId, platform, accountId, opts);
      const info: SessionInfo = {
        sessionId,
        platform,
        accountId,
        status: "stopped",
        updatedAt: Date.now()
      };
      this.sessions.set(sessionId, { adapter: entryAdapter, info });

      entryAdapter.on("status", (info: SessionInfo) => {
        this.updateInfo(sessionId, info);
        this.emitSession(sessionId, "status", info);
      });
      entryAdapter.on("error", (data: any) => {
        this.emitSession(sessionId, "error", data);
        if (data && data.error) this.updateInfo(sessionId, { status: "failed", error: String(data.error) });
      });
      entryAdapter.on("ready", (data: unknown) => {
        this.emitSession(sessionId, "ready", data);
      });
      entryAdapter.on("connect", (data: unknown) => {
        this.emitSession(sessionId, "connect", data);
      });
      entryAdapter.on("reconnecting", (data: unknown) => {
        this.emitSession(sessionId, "reconnecting", data);
      });
      entryAdapter.on("disconnected", (data: unknown) => {
        this.emitSession(sessionId, "disconnected", data);
      });

      return entryAdapter;
    });
  }

  async start(sessionId: string): Promise<void> {
    const entry = this.sessions.get(sessionId);
    if (!entry) throw new Error(`Session not found: ${sessionId}`);
    return this.withLock(sessionId, async () => {
      const { adapter, info } = entry;
      if (info.status === "online" || info.status === "connecting" || info.status === "starting") return;
      try {
        this.updateInfo(sessionId, { status: "starting" });
        await adapter.initialize();
        await adapter.connect();
        this.updateInfo(sessionId, { status: "online", error: undefined });
        this.emitSession(sessionId, "started", {});
      } catch (e: any) {
        this.updateInfo(sessionId, { status: "failed", error: String((e as Error)?.message || e) });
        this.emitSession(sessionId, "failed", { error: this.sessions.get(sessionId)?.info.error });
        throw e;
      }
    });
  }

  async stop(sessionId: string): Promise<boolean> {
    const entry = this.sessions.get(sessionId);
    if (!entry) return false;
    return this.withLock(sessionId, async () => {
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
    const entry = this.sessions.get(sessionId);
    if (!entry) return false;
    return this.withLock(sessionId, async () => {
      try {
        if (entry.adapter.status !== "stopped") await entry.adapter.destroy();
      } catch {}
      this.sessions.delete(sessionId);
      this.lock.delete(sessionId);
      this.emitSession(sessionId, "destroyed", {});
      return true;
    });
  }

  async restart(sessionId: string): Promise<void> {
    const entry = this.sessions.get(sessionId);
    if (!entry) throw new Error(`Session not found: ${sessionId}`);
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

    let dirs: string[] = [];
    try {
      dirs = fs.readdirSync(this.dir, { withFileTypes: true })
        .filter((e) => e.isDirectory())
        .map((e) => e.name);
    } catch {
      return { recovered, failed };
    }

    for (const platformName of dirs) {
      const platform = platformName as SessionPlatform;
      if (platform !== "whatsapp" && platform !== "telegram" && platform !== "discord") continue;
      const platformDir = path.join(this.dir, platformName);
      let accounts: string[] = [];
      try {
        accounts = fs.readdirSync(platformDir, { withFileTypes: true })
          .filter((e) => e.isDirectory())
          .map((e) => e.name);
      } catch {
        continue;
      }

      for (const accountId of accounts) {
        if (!validateAccountId(accountId)) continue;
        const sessionId = qualifySessionId(platform, accountId);
        if (this.sessions.has(sessionId)) continue;

        try {
          const credsFile = path.join(platformDir, accountId, "creds.json");
          let hasCreds = false;
          try { hasCreds = fs.existsSync(credsFile); } catch {}
          if (!hasCreds) continue;

          const adapter = this.createAdapter(sessionId, platform, accountId, { platform, accountId });
          this.sessions.set(sessionId, { adapter, info: { sessionId, platform, accountId, status: "stopped", updatedAt: Date.now() } });

          adapter.on("status", (info: SessionInfo) => {
            this.updateInfo(sessionId, info);
            this.emitSession(sessionId, "status", info);
          });
          adapter.on("error", (data: any) => {
            this.emitSession(sessionId, "error", data);
          });

          try {
            await adapter.initialize();
            await adapter.connect();
            recovered.push(sessionId);
          } catch (e: any) {
            failed.push({ sessionId, error: String((e as Error)?.message || e) });
            this.emitSession(sessionId, "failed", { error: failed[failed.length - 1].error });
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
