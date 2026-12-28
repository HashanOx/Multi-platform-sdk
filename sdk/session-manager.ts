import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import {
  BUILTIN_PLATFORMS,
  SessionPlatform,
  SessionStatus,
  SessionInfo,
  SessionOptions,
  SessionManagerOptions,
  PlatformAdapter,
  PlatformAdapterFactory,
  isBuiltinPlatform,
  qualifySessionId,
  parseSessionId,
  validateAccountId,
  validatePlatformName
} from "./session-types.js";
import { resolveEncryptionKey, encryptJSON, decryptJSON, isEncrypted } from "./crypto.js";

interface SessionEntry {
  adapter: PlatformAdapter;
  info: SessionInfo;
  opts: SessionOptions;
  startedAt?: number;
}

interface ProcessLock {
  file: string;
  token: string;
}

interface LockSettings {
  enabled: boolean;
  stealStale: boolean;
  staleMs: number;
}

interface RequiredReconnectPolicy {
  enabled: boolean;
  maxAttempts: number;
  baseDelayMs: number;
  maxDelayMs: number;
  jitter: number;
}

const META_FILE = "session.json";
export const SESSION_LOCK_FILE = ".session.lock";

/** Linux process start time (field 22 of /proc/<pid>/stat), used to detect PID reuse. */
function processStartMarker(pid: number): string | null {
  if (!Number.isInteger(pid) || pid <= 0) return null;
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
    const close = stat.lastIndexOf(")");
    if (close < 0) return null;
    const fields = stat
      .slice(close + 2)
      .trim()
      .split(/\s+/);
    return fields[19] || null;
  } catch {
    return null;
  }
}

export class SessionManager extends EventEmitter {
  readonly dir: string;
  private sessions = new Map<string, SessionEntry>();
  private customPlatforms = new Map<string, PlatformAdapterFactory>();
  private onEvent?: (sessionId: string, event: string, data: unknown) => void;
  private adapterFactory?: PlatformAdapterFactory;
  private encryptionSetting?: SessionManagerOptions["encryption"];
  private encryptionKey: string | null = null;
  private shuttingDown = false;
  private shutdownPromise: Promise<void> | null = null;
  private recoverPromise: Promise<{
    recovered: string[];
    failed: { sessionId: string; error: string }[];
  }> | null = null;
  private opLocks = new Map<string, Promise<void>>();
  private processLocks = new Map<string, ProcessLock>();
  private lockSettings: LockSettings;
  private reconnectPolicy: RequiredReconnectPolicy;
  private reconnectTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private reconnectAttempts = new Map<string, number>();

  constructor(opts: SessionManagerOptions = {}) {
    super();
    this.dir = opts.dir || "./sessions";
    this.onEvent = opts.onEvent;
    this.adapterFactory = opts.adapterFactory;
    this.encryptionSetting = opts.encryption;
    this.encryptionKey = resolveEncryptionKey(opts.encryption);

    const lockOpts = typeof opts.lock === "object" && opts.lock ? opts.lock : {};
    this.lockSettings = {
      enabled: opts.lock === false ? false : lockOpts.enabled !== false,
      stealStale: lockOpts.stealStale !== false,
      staleMs: Math.max(0, Number(lockOpts.staleMs) || 0)
    };

    const rc = typeof opts.reconnect === "object" && opts.reconnect ? opts.reconnect : {};
    const finite = (value: unknown, fallback: number): number => {
      const n = Number(value);
      return Number.isFinite(n) ? n : fallback;
    };
    this.reconnectPolicy = {
      enabled: opts.reconnect === false ? false : rc.enabled !== false,
      maxAttempts: Math.max(0, Math.trunc(finite(rc.maxAttempts ?? 5, 5))),
      baseDelayMs: Math.max(0, finite(rc.baseDelayMs ?? 1000, 1000)),
      maxDelayMs: Math.max(0, finite(rc.maxDelayMs ?? 30000, 30000)),
      jitter: Math.min(1, Math.max(0, finite(rc.jitter ?? 0.2, 0.2)))
    };

    if (opts.customPlatforms) {
      for (const [name, factory] of Object.entries(opts.customPlatforms)) {
        this.registerPlatform(name, factory);
      }
    }

    try {
      fs.mkdirSync(this.dir, { recursive: true });
    } catch {}
  }

  /**
   * Register a custom platform adapter factory. The platform name is used in
   * session IDs (`<platform>:<accountId>`) and session directories, so it must
   * be a lowercase name matching `/^[a-z][a-z0-9_-]{0,31}$/`. Built-in names
   * cannot be redefined (use `adapterFactory` for that).
   */
  registerPlatform(platform: string, factory: PlatformAdapterFactory): this {
    if (!validatePlatformName(platform)) {
      throw new Error(`Invalid platform name: ${platform}`);
    }
    if (isBuiltinPlatform(platform)) {
      throw new Error(`Built-in platform cannot be redefined: ${platform}`);
    }
    if (platform === "all") {
      throw new Error(`Reserved platform name: ${platform}`);
    }
    if (typeof factory !== "function") {
      throw new Error("Platform adapter factory must be a function");
    }
    this.customPlatforms.set(platform, factory);
    return this;
  }

  /** Built-in and registered custom platform names. */
  listPlatforms(): SessionPlatform[] {
    const names: string[] = [...BUILTIN_PLATFORMS];
    for (const name of this.customPlatforms.keys()) {
      if (!names.includes(name)) names.push(name);
    }
    return names as SessionPlatform[];
  }

  private isKnownPlatform(platform: string): boolean {
    if (!validatePlatformName(platform)) return false;
    if (isBuiltinPlatform(platform)) return true;
    if (this.customPlatforms.has(platform)) return true;
    // The test adapter factory can handle any syntactically valid platform.
    return !!this.adapterFactory;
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

    const factory = this.adapterFactory || this.customPlatforms.get(platform);
    if (factory) {
      return await factory(platform, sessionId, accountId, normalisedOpts);
    }
    if (!isBuiltinPlatform(platform)) {
      throw new Error(`Unknown platform: ${platform}`);
    }
    const Adapter = await this.loadAdapter(platform);
    return new Adapter(sessionId, accountId, normalisedOpts);
  }

  private saveMeta(platform: SessionPlatform, accountId: string, opts: SessionOptions): void {
    let tempFile: string | null = null;
    try {
      const dir = this.sessionPath(platform, accountId);
      fs.mkdirSync(dir, { recursive: true });
      const meta: Record<string, unknown> = { platform, accountId };
      // Persist every JSON-serializable session option so custom platform
      // adapters keep their configuration across recover(). The encryption
      // setting is intentionally not stored (it may contain a key; supply it
      // on the SessionManager instead).
      for (const key of Object.keys(opts)) {
        if (key === "encryption" || key === "platform" || key === "accountId") continue;
        const value = opts[key];
        if (
          value === undefined ||
          typeof value === "function" ||
          typeof value === "symbol" ||
          typeof value === "bigint"
        ) {
          continue;
        }
        try {
          if (JSON.stringify(value) === undefined) continue;
          meta[key] = value;
        } catch {
          // Skip circular/non-serializable custom options instead of failing
          // to persist the rest of the session metadata.
        }
      }
      const file = path.join(dir, META_FILE);
      const text = this.encryptionKey ? encryptJSON(meta, this.encryptionKey) : JSON.stringify(meta, null, 2);
      // Write to a sibling temp file and rename so a crash mid-write cannot
      // leave a truncated session.json behind.
      tempFile = `${file}.${process.pid}.${Date.now()}.tmp`;
      fs.writeFileSync(tempFile, text, { mode: 0o600 });
      fs.renameSync(tempFile, file);
      tempFile = null;
      try {
        fs.chmodSync(file, 0o600);
      } catch {}
    } catch (error) {
      if (tempFile) {
        try {
          fs.unlinkSync(tempFile);
        } catch {}
      }
      this.reportStorageError(platform, accountId, "write", error);
    }
  }

  private reportStorageError(
    platform: SessionPlatform,
    accountId: string,
    action: "read" | "write",
    error: unknown
  ): void {
    this.emitSession(qualifySessionId(platform, accountId), "storage:error", {
      file: META_FILE,
      action,
      error: String((error as Error)?.message || error)
    });
  }

  private readMeta(platform: SessionPlatform, accountId: string): SessionOptions | null {
    try {
      const file = path.join(this.sessionPath(platform, accountId), META_FILE);
      const text = fs.readFileSync(file, "utf8");
      const meta = isEncrypted(text)
        ? decryptJSON<Record<string, unknown>>(text, this.encryptionKey)
        : (JSON.parse(text) as Record<string, unknown>);
      if (!meta || typeof meta !== "object" || Array.isArray(meta)) {
        throw new Error("session metadata is not a JSON object");
      }
      return { ...(meta as object), platform, accountId } as SessionOptions;
    } catch (error: any) {
      if (error && error.code === "ENOENT") return null;
      this.reportStorageError(platform, accountId, "read", error);
      return null;
    }
  }

  // --- cross-process session locks --------------------------------------

  private lockFilePath(platform: SessionPlatform, accountId: string): string {
    return path.join(this.sessionPath(platform, accountId), SESSION_LOCK_FILE);
  }

  private isPidAlive(pid: number): boolean {
    if (!Number.isInteger(pid) || pid <= 0) return false;
    if (pid === process.pid) return true;
    try {
      process.kill(pid, 0);
      return true;
    } catch (e: any) {
      return e?.code === "EPERM";
    }
  }

  private acquireProcessLock(sessionId: string, platform: SessionPlatform, accountId: string): void {
    if (!this.lockSettings.enabled) return;
    if (this.processLocks.has(sessionId)) return;

    let dir: string;
    try {
      dir = this.sessionPath(platform, accountId);
      fs.mkdirSync(dir, { recursive: true });
    } catch (e: any) {
      throw new Error(`Cannot prepare session directory for lock: ${String(e?.message || e)}`, { cause: e });
    }
    const file = path.join(dir, SESSION_LOCK_FILE);
    const hostname = os.hostname();
    const token = crypto.randomUUID();
    const payload = JSON.stringify({
      pid: process.pid,
      pidStart: processStartMarker(process.pid),
      hostname,
      token,
      acquiredAt: Date.now()
    });

    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const fd = fs.openSync(file, "wx", 0o600);
        try {
          fs.writeFileSync(fd, payload, "utf8");
        } finally {
          fs.closeSync(fd);
        }
        this.processLocks.set(sessionId, { file, token });
        return;
      } catch (e: any) {
        if (e?.code !== "EEXIST") {
          throw new Error(`Could not acquire session lock for ${sessionId}: ${String(e?.message || e)}`, {
            cause: e
          });
        }
      }

      let info: any = null;
      try {
        info = JSON.parse(fs.readFileSync(file, "utf8"));
      } catch {}

      let stale = false;
      if (!info || typeof info !== "object") {
        try {
          const stat = fs.statSync(file);
          const ageMs = Date.now() - stat.mtimeMs;
          const threshold = this.lockSettings.staleMs > 0 ? this.lockSettings.staleMs : 5000;
          // A corrupt/partial lock is only replaced once it is clearly stale,
          // so a concurrent writer that has just created the file is not raced.
          stale = this.lockSettings.stealStale && ageMs > threshold;
        } catch {
          stale = true;
        }
      } else if (String(info.hostname || "") === hostname) {
        const pid = Number(info.pid);
        if (!this.isPidAlive(pid)) {
          stale = this.lockSettings.stealStale;
        } else if (this.lockSettings.stealStale && info.pidStart) {
          // Same PID but a different process start time means the PID was reused
          // (e.g. after a reboot), so the lock belongs to a dead process.
          const currentStart = processStartMarker(pid);
          if (currentStart && String(info.pidStart) !== currentStart) stale = true;
        }
      } else if (
        this.lockSettings.staleMs > 0 &&
        Date.now() - Number(info.acquiredAt || 0) > this.lockSettings.staleMs
      ) {
        stale = true;
      }

      if (stale) {
        this.removeStaleLock(file, info && typeof info === "object" ? String(info.token || "") : "");
        continue;
      }

      const who =
        info && info.pid
          ? `pid ${info.pid}${info.hostname ? " on " + info.hostname : ""}`
          : "another process";
      throw new Error(`Session is locked by another process (${who}): ${sessionId}`);
    }
    throw new Error(`Could not acquire session lock for ${sessionId}`);
  }

  /**
   * Remove a lock we judged stale. The rename is atomic, and after the rename
   * we verify nobody replaced the lock with a fresh one in the meantime; if
   * they did, we put it back instead of stealing their session.
   */
  private removeStaleLock(file: string, expectedToken: string): boolean {
    const tomb = `${file}.stale.${process.pid}.${crypto.randomUUID()}`;
    try {
      fs.renameSync(file, tomb);
    } catch {
      return false;
    }
    let token = "";
    try {
      const parsed = JSON.parse(fs.readFileSync(tomb, "utf8"));
      if (parsed && typeof parsed === "object") token = String(parsed.token || "");
    } catch {}
    if (expectedToken && token && token !== expectedToken) {
      try {
        if (!fs.existsSync(file)) fs.renameSync(tomb, file);
        else fs.unlinkSync(tomb);
      } catch {
        try {
          fs.unlinkSync(tomb);
        } catch {}
      }
      return false;
    }
    try {
      fs.unlinkSync(tomb);
    } catch {}
    return true;
  }

  private releaseProcessLock(sessionId: string): void {
    const held = this.processLocks.get(sessionId);
    if (!held) return;
    this.processLocks.delete(sessionId);
    try {
      const raw = JSON.parse(fs.readFileSync(held.file, "utf8"));
      if (raw && raw.token === held.token) fs.unlinkSync(held.file);
    } catch {}
  }

  // --- reconnect policy --------------------------------------------------

  private reconnectDelay(attempt: number): number {
    const raw = this.reconnectPolicy.baseDelayMs * Math.pow(2, attempt);
    const capped = Math.min(this.reconnectPolicy.maxDelayMs, raw);
    if (!this.reconnectPolicy.jitter) return Math.round(capped);
    const spread = capped * this.reconnectPolicy.jitter;
    return Math.max(0, Math.round(capped - spread + Math.random() * spread * 2));
  }

  private cancelReconnectTimer(sessionId: string): void {
    const timer = this.reconnectTimers.get(sessionId);
    if (timer) {
      clearTimeout(timer);
      this.reconnectTimers.delete(sessionId);
    }
  }

  private cancelReconnect(sessionId: string): void {
    this.cancelReconnectTimer(sessionId);
    this.reconnectAttempts.delete(sessionId);
  }

  private scheduleReconnect(sessionId: string, reason: string): void {
    if (!this.reconnectPolicy.enabled || this.shuttingDown) return;
    const entry = this.sessions.get(sessionId);
    if (!entry || entry.startedAt === undefined) return;
    if (this.reconnectTimers.has(sessionId)) return;

    const attempts = this.reconnectAttempts.get(sessionId) || 0;
    if (attempts >= this.reconnectPolicy.maxAttempts) {
      this.emitSession(sessionId, "reconnect", { state: "exhausted", attempts, reason });
      return;
    }
    const attempt = attempts + 1;
    const delayMs = this.reconnectDelay(attempts);
    this.reconnectAttempts.set(sessionId, attempt);
    this.emitSession(sessionId, "reconnect", { state: "scheduled", attempt, delayMs, reason });

    const timer = setTimeout(() => {
      this.reconnectTimers.delete(sessionId);
      if (this.shuttingDown) return;
      const entryNow = this.sessions.get(sessionId);
      if (!entryNow || entryNow.startedAt === undefined) return;
      const status = this.getStatus(sessionId);
      if (status !== "failed" && status !== "offline") return;
      this.emitSession(sessionId, "reconnect", { state: "attempt", attempt, delayMs, reason });
      void this.reconnectSession(sessionId, reason);
    }, delayMs);
    // Keep the process alive while a reconnect is pending.
    this.reconnectTimers.set(sessionId, timer);
  }

  private async reconnectSession(sessionId: string, reason: string): Promise<void> {
    try {
      await this.withLock(sessionId, async () => {
        const entry = this.sessions.get(sessionId);
        if (!entry || this.shuttingDown || entry.startedAt === undefined) return;
        try {
          this.updateInfo(sessionId, { status: "stopping" });
          await entry.adapter.disconnect();
          this.updateInfo(sessionId, { status: "stopped", error: undefined });
          this.emitSession(sessionId, "stopped", { reconnect: true });
        } catch {}
        this.releaseProcessLock(sessionId);
        await this.startEntry(sessionId, entry);
      });
    } catch (e: any) {
      const error = String(e?.message || e);
      this.emitSession(sessionId, "error", { message: "reconnect failed: " + error });
      if (!this.shuttingDown && !/locked by another process/.test(error)) {
        this.scheduleReconnect(sessionId, reason);
      }
    }
  }

  // --- serialized operations --------------------------------------------

  private async withLock<T>(sessionId: string, fn: () => Promise<T>): Promise<T> {
    // Serialize per-session operations. The lock stores an always-resolving
    // promise so a failed operation never poisons the next waiter, and each
    // waiter chains onto the latest tail so they cannot overlap.
    const prev = this.opLocks.get(sessionId);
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
        if (this.opLocks.get(sessionId) === current) this.opLocks.delete(sessionId);
      }
    })();
    current = run.then(
      () => {},
      () => {}
    );
    this.opLocks.set(sessionId, current);
    return run;
  }

  private emitSession(sessionId: string, evt: string, data: unknown): void {
    const payload = { sessionId, ...(data as object) };
    try {
      // EventEmitter throws on an unhandled "error" event. Only emit when a
      // listener exists so error events do not get lost (and `onEvent` still runs).
      if (evt !== "error" || this.listenerCount("error") > 0) this.emit(evt, payload);
    } catch {}
    try {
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
        if (status === "online") {
          const attempts = this.reconnectAttempts.get(sessionId) || 0;
          this.reconnectAttempts.delete(sessionId);
          this.cancelReconnectTimer(sessionId);
          if (attempts > 0) {
            this.emitSession(sessionId, "reconnect", { state: "recovered", attempts });
          }
        } else if (status === "reconnecting" || status === "connecting" || status === "starting") {
          this.cancelReconnectTimer(sessionId);
        } else if (status === "failed" || status === "offline") {
          this.scheduleReconnect(sessionId, status);
        } else if (status === "stopped" || status === "stopping" || status === "logged_out") {
          this.cancelReconnectTimer(sessionId);
          if (status === "logged_out") this.reconnectAttempts.delete(sessionId);
        }
      }
      this.emitSession(sessionId, "status", info);
    });
    adapter.on("error", (data: any) => {
      const entry = this.sessions.get(sessionId);
      const before = entry?.info.status;
      const online = entry && (before === "online" || before === "reconnecting");
      if (entry && !online) {
        this.updateInfo(sessionId, {
          status: "failed",
          error: String((data && data.error) || (data && data.message) || data)
        });
        if (before !== "stopping" && before !== "stopped" && before !== "logged_out") {
          this.scheduleReconnect(sessionId, "error");
        }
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
    adapter.on("interaction", (data: unknown) => this.emitSession(sessionId, "interaction", data));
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

  private async startEntry(sessionId: string, entry: SessionEntry): Promise<void> {
    const { platform, accountId } = entry.info;
    try {
      this.acquireProcessLock(sessionId, platform, accountId);
      entry.startedAt = Date.now();
      this.updateInfo(sessionId, { status: "starting", error: undefined });
      await entry.adapter.initialize();
      await entry.adapter.connect();
      const actual = entry.adapter.status;
      if (actual === "online" || actual === "awaiting_auth" || actual === "connecting") {
        this.updateInfo(sessionId, { status: actual, error: undefined });
      } else {
        this.updateInfo(sessionId, { status: "online", error: undefined });
      }
      this.emitSession(sessionId, "started", {});
    } catch (e: any) {
      this.releaseProcessLock(sessionId);
      const error = String((e as Error)?.message || e);
      this.updateInfo(sessionId, { status: "failed", error });
      this.emitSession(sessionId, "failed", { error });
      // Adapters that simply throw from connect() do not emit a status event;
      // schedule the same recovery path unless this was a lock conflict.
      if (!/locked by another process/.test(error)) this.scheduleReconnect(sessionId, "failed");
      throw e;
    }
  }

  async add(opts: SessionOptions): Promise<PlatformAdapter> {
    if (this.shuttingDown) throw new Error("SessionManager is shut down");
    const platform = (opts.platform || "whatsapp") as SessionPlatform;
    if (!this.isKnownPlatform(platform)) {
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
      // Create the adapter first so a failing adapter factory does not leave
      // stale metadata behind for recover() to pick up on the next boot.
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
      this.saveMeta(platform, accountId, normalised);
      return entryAdapter;
    });
  }

  async start(sessionId: string): Promise<void> {
    if (this.shuttingDown) throw new Error("SessionManager is shut down");
    if (!this.sessions.has(sessionId)) throw new Error(`Session not found: ${sessionId}`);
    this.cancelReconnect(sessionId);
    return this.withLock(sessionId, async () => {
      const entry = this.sessions.get(sessionId);
      if (!entry) throw new Error(`Session not found: ${sessionId}`);
      const { info } = entry;
      if (info.status === "online" || info.status === "connecting" || info.status === "starting") return;
      await this.startEntry(sessionId, entry);
    });
  }

  async stop(sessionId: string): Promise<boolean> {
    if (!this.sessions.has(sessionId)) return false;
    this.cancelReconnect(sessionId);
    return this.withLock(sessionId, async () => {
      const entry = this.sessions.get(sessionId);
      if (!entry) return false;
      entry.startedAt = undefined;
      try {
        this.updateInfo(sessionId, { status: "stopping" });
        await entry.adapter.disconnect();
        this.updateInfo(sessionId, { status: "stopped", error: undefined });
        this.emitSession(sessionId, "stopped", {});
        return true;
      } catch (e: any) {
        this.updateInfo(sessionId, { status: "failed", error: String((e as Error)?.message || e) });
        throw e;
      } finally {
        this.releaseProcessLock(sessionId);
      }
    });
  }

  async destroy(sessionId: string): Promise<boolean> {
    if (!this.sessions.has(sessionId)) return false;
    this.cancelReconnect(sessionId);
    return this.withLock(sessionId, async () => {
      const entry = this.sessions.get(sessionId);
      if (!entry) return false;
      entry.startedAt = undefined;
      try {
        await entry.adapter.destroy();
      } catch {}
      this.releaseProcessLock(sessionId);
      this.sessions.delete(sessionId);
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
    if (this.shuttingDown) throw new Error("SessionManager is shut down");
    if (!this.sessions.has(sessionId)) throw new Error(`Session not found: ${sessionId}`);
    this.cancelReconnect(sessionId);
    return this.withLock(sessionId, async () => {
      const entry = this.sessions.get(sessionId);
      if (!entry) throw new Error(`Session not found: ${sessionId}`);
      entry.startedAt = undefined;
      try {
        this.updateInfo(sessionId, { status: "stopping" });
        await entry.adapter.disconnect();
        this.updateInfo(sessionId, { status: "stopped", error: undefined });
        this.emitSession(sessionId, "stopped", { restart: true });
      } catch (e: any) {
        this.updateInfo(sessionId, { status: "failed", error: String((e as Error)?.message || e) });
        this.releaseProcessLock(sessionId);
        throw e;
      }
      this.releaseProcessLock(sessionId);
      await this.startEntry(sessionId, entry);
    });
  }

  async stopAll(): Promise<void> {
    const ids = [...this.sessions.keys()];
    await Promise.all(ids.map((id) => this.stop(id).catch(() => {})));
  }

  async destroyAll(): Promise<void> {
    const ids = [...this.sessions.keys()];
    await Promise.all(ids.map((id) => this.destroy(id).catch(() => {})));
  }

  recover(): Promise<{ recovered: string[]; failed: { sessionId: string; error: string }[] }> {
    if (this.shuttingDown) return Promise.resolve({ recovered: [], failed: [] });
    if (this.recoverPromise) return this.recoverPromise;
    const run = this.runRecover().finally(() => {
      if (this.recoverPromise === run) this.recoverPromise = null;
    });
    this.recoverPromise = run;
    return run;
  }

  private async runRecover(): Promise<{
    recovered: string[];
    failed: { sessionId: string; error: string }[];
  }> {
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
      if (!this.isKnownPlatform(platformName)) continue;
      const platform = platformName as SessionPlatform;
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
        if (this.shuttingDown) return { recovered, failed };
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
          await this.withLock(sessionId, async () => {
            if (this.shuttingDown) return;
            const adapter = await this.createAdapter(sessionId, platform, accountId, sessionOpts);
            if (this.shuttingDown) {
              try {
                await adapter.destroy();
              } catch {}
              return;
            }

            const info: SessionInfo = {
              sessionId,
              platform,
              accountId,
              status: "stopped",
              updatedAt: Date.now()
            };
            const entry: SessionEntry = { adapter, info, opts: sessionOpts };
            this.sessions.set(sessionId, entry);
            this.wireAdapter(sessionId, adapter);

            let locked = false;
            const discard = async (): Promise<void> => {
              entry.startedAt = undefined;
              if (locked) {
                this.releaseProcessLock(sessionId);
                locked = false;
              }
              try {
                await adapter.destroy();
              } catch {
                try {
                  await adapter.disconnect();
                } catch {}
              }
              if (this.sessions.get(sessionId) === entry) this.sessions.delete(sessionId);
            };

            try {
              this.reconnectAttempts.delete(sessionId);
              this.acquireProcessLock(sessionId, platform, accountId);
              locked = true;
              entry.startedAt = Date.now();
              this.updateInfo(sessionId, { status: "starting" });
              await adapter.initialize();
              if (this.shuttingDown) {
                await discard();
                return;
              }
              await adapter.connect();
              if (this.shuttingDown) {
                await discard();
                return;
              }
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
              if (this.shuttingDown) {
                await discard();
                return;
              }
              if (locked) {
                this.releaseProcessLock(sessionId);
                locked = false;
              }
              const error = String((e as Error)?.message || e);
              failed.push({ sessionId, error });
              this.updateInfo(sessionId, { status: "failed", error });
              this.emitSession(sessionId, "failed", { error });
              if (!/locked by another process/.test(error)) this.scheduleReconnect(sessionId, "failed");
            }
          });
        } catch (e: any) {
          failed.push({ sessionId, error: String((e as Error)?.message || e) });
        }
      }
    }

    return { recovered, failed };
  }

  shutdown(): Promise<void> {
    if (this.shutdownPromise) return this.shutdownPromise;
    this.shuttingDown = true;
    for (const id of [...this.reconnectTimers.keys()]) this.cancelReconnectTimer(id);
    this.reconnectAttempts.clear();
    this.shutdownPromise = (async () => {
      const stopCurrent = async (): Promise<void> => {
        const ids = [...this.sessions.keys()];
        await Promise.allSettled(ids.map((id) => this.stop(id).catch(() => {})));
      };
      await stopCurrent();
      const recovering = this.recoverPromise;
      if (recovering) {
        try {
          await recovering;
        } catch {}
        // recover() may have added a session between expiry checks; stop it too.
        await stopCurrent();
      }
      // Release any locks left over from sessions whose disconnect failed.
      for (const id of [...this.processLocks.keys()]) this.releaseProcessLock(id);
    })();
    return this.shutdownPromise;
  }
}

export function createSessionManager(opts: SessionManagerOptions = {}): SessionManager {
  return new SessionManager(opts);
}
