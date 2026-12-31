import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";
import {
  BUILTIN_PLATFORMS,
  SessionPlatform,
  SessionStatus,
  SessionInfo,
  SessionOptions,
  SessionLockOptions,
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
import { FileLeaseStore, MongoLeaseStore, PROCESS_LEASE_FILE, processStartMarker } from "./lease-store.js";
import type { LeaseRecord, ProcessLeaseStore } from "./lease-store.js";

export { PROCESS_LEASE_FILE };

interface SessionEntry {
  adapter: PlatformAdapter;
  info: SessionInfo;
  opts: SessionOptions;
  startedAt?: number;
  everStarted?: boolean;
}

/** Public snapshot of the process-level session lease (for health/monitoring). */
export interface SessionLeaseInfo {
  enabled: boolean;
  held: boolean;
  gateOpen: boolean;
  transition: "none" | "guard" | "loss";
  store: string;
  epoch?: number;
  ttlMs?: number;
  acquiredAt?: number;
  expiresAt?: number;
  guardAt?: number;
}

interface HeldLease {
  token: string;
  epoch: number;
  ttlMs: number;
  expiresAt: number;
  guardAt: number;
  acquiredAt: number;
  anchorWall: number;
  anchorMono: number;
  lastFileCheckMono: number;
}

interface LockSettings {
  enabled: boolean;
  renewMs: number;
  ttlMs: number;
  retryMs: number;
  startupRetryMs: number;
  renewTimeoutMs: number;
  guardMs: number;
  pollMs: number;
  gracefulShutdownMs: number;
  hardCloseMs: number;
  resumeSkewMs: number;
  fileCheckMs: number;
}

type LeaseTransition = "none" | "guard" | "loss";

interface PendingRecovery {
  platform: SessionPlatform;
  accountId: string;
  opts: SessionOptions;
}

function monotonicNow(): number {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

interface RequiredReconnectPolicy {
  enabled: boolean;
  maxAttempts: number;
  baseDelayMs: number;
  maxDelayMs: number;
  jitter: number;
}

const META_FILE = "session.json";
/** @deprecated Per-session lock files are no longer used; see `PROCESS_LEASE_FILE`. */
export const SESSION_LOCK_FILE = ".session.lock";
const LEASE_LOCK_CODE = "LEASE_LOCKED";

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
  private lockSettings: LockSettings;
  private leaseStore: ProcessLeaseStore;
  private reconnectPolicy: RequiredReconnectPolicy;
  private reconnectTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private reconnectAttempts = new Map<string, number>();

  // Process-level lease and fail-closed ownership gate.
  private lease: HeldLease | null = null;
  private gateOpen = false;
  private gateGeneration = 0;
  private leaseTransition: LeaseTransition = "none";
  private leaseShutdownPromise: Promise<void> | null = null;
  private leaseRenewTimer: ReturnType<typeof setTimeout> | null = null;
  private leaseGuardTimer: ReturnType<typeof setTimeout> | null = null;
  private leaseRetryTimer: ReturnType<typeof setTimeout> | null = null;
  private leaseValidationPromise: Promise<void> | null = null;
  private leaseValidationSerial = 0;
  private validationPending = false;
  private standbyTimer: ReturnType<typeof setTimeout> | null = null;
  private standbyDesired = new Set<string>();
  private pendingRecoveries = new Map<string, PendingRecovery>();
  private guardedAdapters = new WeakSet<PlatformAdapter>();
  private adapterListeners = new WeakMap<PlatformAdapter, Map<string, (data: unknown) => void>>();
  /** Session closes currently in flight; the lease is not released until this reaches 0. */
  private closingOperations = 0;
  private idleReleaseInFlight = false;

  constructor(opts: SessionManagerOptions = {}) {
    super();
    this.dir = opts.dir || "./sessions";
    this.onEvent = opts.onEvent;
    this.adapterFactory = opts.adapterFactory;
    this.encryptionSetting = opts.encryption;
    this.encryptionKey = resolveEncryptionKey(opts.encryption);

    const lockOpts = typeof opts.lock === "object" && opts.lock ? opts.lock : {};
    const finite = (value: unknown, fallback: number): number => {
      const n = Number(value);
      return Number.isFinite(n) ? n : fallback;
    };
    const customTtl = lockOpts.ttlMs !== undefined;
    const ttlMs = Math.max(10, finite(lockOpts.ttlMs ?? 90_000, 90_000));
    const renewMs = Math.max(
      1,
      Math.min(
        ttlMs - 1,
        finite(lockOpts.renewMs ?? (customTtl ? Math.max(1, Math.floor(ttlMs / 3)) : 30_000), 30_000)
      )
    );
    const retryMs = Math.max(
      1,
      finite(lockOpts.retryMs ?? (customTtl ? Math.max(1, Math.min(5_000, renewMs)) : 5_000), 5_000)
    );
    const startupRetryMs = Math.max(1, finite(lockOpts.startupRetryMs ?? 30_000, 30_000));
    const renewTimeoutMs = Math.max(1, finite(lockOpts.renewTimeoutMs ?? 3_000, 3_000));
    const hardCloseMs = Math.max(
      0,
      finite(lockOpts.hardCloseMs ?? (customTtl ? Math.max(1, Math.floor(ttlMs * 0.05)) : 5_000), 5_000)
    );
    const gracefulShutdownMs = Math.max(
      0,
      finite(
        lockOpts.gracefulShutdownMs ?? (customTtl ? Math.max(0, Math.floor(ttlMs * 0.3)) : 30_000),
        30_000
      )
    );
    const guardDefault = Math.max(
      0,
      Math.min(
        customTtl ? Math.floor(ttlMs / 2) : 45_000,
        Math.max(0, ttlMs - gracefulShutdownMs - hardCloseMs)
      )
    );
    const guardMs = Math.max(0, Math.min(ttlMs - 1, finite(lockOpts.guardMs ?? guardDefault, guardDefault)));
    this.lockSettings = {
      enabled: opts.lock === false ? false : lockOpts.enabled !== false,
      renewMs,
      ttlMs,
      retryMs,
      startupRetryMs,
      renewTimeoutMs,
      guardMs,
      pollMs: Math.max(1, finite(lockOpts.pollMs ?? (customTtl ? Math.max(1, ttlMs) : 60_000), 60_000)),
      gracefulShutdownMs,
      hardCloseMs,
      resumeSkewMs: Math.max(
        1,
        finite(lockOpts.resumeSkewMs ?? (customTtl ? Math.max(1, Math.floor(ttlMs / 4)) : 1_000), 1_000)
      ),
      fileCheckMs: Math.max(1, Math.min(1_000, Math.floor(ttlMs / 4)))
    };
    this.leaseStore = this.resolveLeaseStore(lockOpts);

    const rc = typeof opts.reconnect === "object" && opts.reconnect ? opts.reconnect : {};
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

  // --- process-level session lease ---------------------------------------

  /**
   * Select the lease backend. MongoDB is used when configured explicitly or,
   * in `auto` mode, when a MongoDB connection string is present in the
   * environment (`MONGODB_URI`, or a MongoDB `DATABASE_URL`). Otherwise the
   * local `.process.lease` file is used.
   */
  private resolveLeaseStore(lockOpts: SessionLockOptions): ProcessLeaseStore {
    if (lockOpts.leaseStore) return lockOpts.leaseStore;
    const mode = lockOpts.store || "auto";
    const mongoOpts = lockOpts.mongo || {};
    const envUri = (process.env.MONGODB_URI || "").trim();
    const databaseUrl = (process.env.DATABASE_URL || "").trim();
    const fallbackUri = /^mongodb(\+srv)?:\/\//.test(databaseUrl) ? databaseUrl : "";
    const uri = (mongoOpts.uri || envUri || fallbackUri).trim();
    if (mode === "file") return new FileLeaseStore(this.dir);
    const useMongo = mode === "mongo" || (mode === "auto" && !!uri);
    if (!useMongo) return new FileLeaseStore(this.dir);
    if (!uri) {
      throw new Error(
        "Session lock store is set to 'mongo' but no MongoDB URI is configured. Set lock.mongo.uri, MONGODB_URI, or DATABASE_URL."
      );
    }
    const prefix = (process.env.MONGODB_COLLECTION_PREFIX || "").trim();
    const collection =
      mongoOpts.collection || (prefix ? `${prefix.replace(/_*$/, "_")}process_leases` : "sdk_process_leases");
    const dbName = mongoOpts.dbName || (process.env.MONGODB_DB || "").trim() || undefined;
    const key = mongoOpts.key || "default";
    return new MongoLeaseStore({ ...mongoOpts, uri, dbName, collection, key });
  }

  private leaseConflictError(record: LeaseRecord | null, sessionId?: string): Error {
    const who =
      record && record.pid ? ` (pid ${record.pid}${record.hostname ? " on " + record.hostname : ""})` : "";
    const err = new Error(
      `Session is locked by another process${who}${sessionId ? ": " + sessionId : ""}`
    ) as Error & { code?: string };
    err.code = LEASE_LOCK_CODE;
    return err;
  }

  private isLeaseConflict(error: unknown): boolean {
    const e = error as { code?: string; message?: string } | null;
    return e?.code === LEASE_LOCK_CODE || /locked by another process/.test(String(e?.message || ""));
  }

  private async readLeaseRecord(): Promise<LeaseRecord | null> {
    return this.leaseStore.read();
  }

  private async acquireLeaseRecord(sessionId?: string): Promise<LeaseRecord> {
    const now = Date.now();
    const result = await this.leaseStore.claim({
      pid: process.pid,
      pidStart: processStartMarker(process.pid),
      hostname: os.hostname(),
      now,
      ttlMs: this.lockSettings.ttlMs
    });
    if (!result.acquired) throw this.leaseConflictError(result.current, sessionId);
    return result.record;
  }

  private async renewLeaseRecord(lease: HeldLease): Promise<LeaseRecord | null> {
    return this.leaseStore.renew(lease.token, lease.epoch, Date.now(), this.lockSettings.ttlMs);
  }

  private async renewLeaseRecordWithTimeout(lease: HeldLease): Promise<LeaseRecord | null> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        this.renewLeaseRecord(lease),
        new Promise<null>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error(`Lease renewal timed out after ${this.lockSettings.renewTimeoutMs}ms`)),
            this.lockSettings.renewTimeoutMs
          );
        })
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private async releaseLeaseRecord(lease: HeldLease): Promise<boolean> {
    return this.leaseStore.release(lease.token, lease.epoch, Date.now());
  }

  private emitLease(state: string, data: Record<string, unknown> = {}): void {
    const payload = {
      state,
      ...(this.lease ? { epoch: this.lease.epoch } : {}),
      ...data,
      at: Date.now()
    };
    try {
      this.emit("lease", payload);
    } catch {}
    try {
      this.emit("lease:" + state, payload);
    } catch {}
  }

  private async acquireLease(sessionId?: string): Promise<void> {
    if (!this.lockSettings.enabled) return;
    const record = await this.acquireLeaseRecord(sessionId);
    if (this.shuttingDown) {
      try {
        await this.releaseLeaseRecord({
          token: String(record.owner),
          epoch: record.epoch,
          ttlMs: this.lockSettings.ttlMs,
          expiresAt: Number(record.expiresAt || Date.now()),
          guardAt: Number(record.expiresAt || Date.now()) - this.lockSettings.guardMs,
          acquiredAt: Date.now(),
          anchorWall: Date.now(),
          anchorMono: monotonicNow(),
          lastFileCheckMono: monotonicNow()
        });
      } catch {}
      return;
    }
    const mono = monotonicNow();
    const now = Date.now();
    this.lease = {
      token: String(record.owner),
      epoch: record.epoch,
      ttlMs: this.lockSettings.ttlMs,
      expiresAt: Number(record.expiresAt || now + this.lockSettings.ttlMs),
      guardAt: Number(record.expiresAt || now + this.lockSettings.ttlMs) - this.lockSettings.guardMs,
      acquiredAt: now,
      anchorWall: now,
      anchorMono: mono,
      lastFileCheckMono: mono
    };
    this.leaseTransition = "none";
    this.openGate();
    this.emitLease("acquired", {
      sessionId,
      ttlMs: this.lockSettings.ttlMs,
      expiresAt: this.lease.expiresAt
    });
  }

  /**
   * Make sure this process owns the lease before starting a session. Returns
   * true when this call acquired it, false when it was already held.
   */
  private async ensureLease(sessionId?: string): Promise<boolean> {
    if (!this.lockSettings.enabled) return false;
    if (this.lease) {
      if (this.leaseTransition !== "none") {
        const err = new Error(
          `Session lease is unavailable while ${this.leaseTransition === "guard" ? "closing" : "lost"}`
        ) as Error & { code?: string };
        err.code = LEASE_LOCK_CODE;
        throw err;
      }
      if (this.gateOpen && this.ownershipAllowedSync(false)) return false;
      const err = new Error("Session lease ownership is being validated") as Error & { code?: string };
      err.code = LEASE_LOCK_CODE;
      throw err;
    }
    if (this.leaseTransition !== "none") {
      const err = new Error("Session lease is temporarily unavailable") as Error & { code?: string };
      err.code = LEASE_LOCK_CODE;
      throw err;
    }
    await this.acquireLease(sessionId);
    return true;
  }

  private closeGate(): void {
    this.gateOpen = false;
    this.gateGeneration++;
    this.clearLeaseTimers();
  }

  private openGate(): void {
    const lease = this.lease;
    if (!lease) return;
    this.gateOpen = true;
    this.gateGeneration++;
    lease.anchorWall = Date.now();
    lease.anchorMono = monotonicNow();
    lease.lastFileCheckMono = lease.anchorMono;
    this.scheduleLeaseTimers();
  }

  private clearRenewAndGuardTimers(): void {
    if (this.leaseRenewTimer) {
      clearTimeout(this.leaseRenewTimer);
      this.leaseRenewTimer = null;
    }
    if (this.leaseGuardTimer) {
      clearTimeout(this.leaseGuardTimer);
      this.leaseGuardTimer = null;
    }
  }

  private clearLeaseTimers(): void {
    this.clearRenewAndGuardTimers();
    if (this.leaseRetryTimer) {
      clearTimeout(this.leaseRetryTimer);
      this.leaseRetryTimer = null;
    }
  }

  private scheduleLeaseRetry(lease: HeldLease): void {
    if (this.lease !== lease || !this.gateOpen) return;
    if (this.leaseRetryTimer) {
      clearTimeout(this.leaseRetryTimer);
      this.leaseRetryTimer = null;
    }
    const wall = Date.now();
    if (wall >= lease.guardAt) {
      this.closeGate();
      if (wall >= lease.expiresAt) void this.handleLeaseLost("lease expired");
      else void this.handleLeaseGuard("lease deadline guard reached");
      return;
    }
    const delay = Math.max(1, Math.min(this.lockSettings.retryMs, lease.guardAt - wall));
    this.leaseRetryTimer = setTimeout(() => {
      this.leaseRetryTimer = null;
      this.onRenewTimer(lease);
    }, delay);
  }

  private scheduleLeaseTimers(): void {
    this.clearRenewAndGuardTimers();
    const lease = this.lease;
    if (!lease || !this.gateOpen || this.leaseTransition !== "none") return;
    const wall = Date.now();
    lease.anchorWall = wall;
    lease.anchorMono = monotonicNow();
    const renewDelay = Math.max(1, Math.min(this.lockSettings.renewMs, Math.max(1, lease.expiresAt - wall)));
    this.leaseRenewTimer = setTimeout(() => {
      this.leaseRenewTimer = null;
      this.onRenewTimer(lease);
    }, renewDelay);
    const guardDelay = Math.max(0, lease.guardAt - wall);
    this.leaseGuardTimer = setTimeout(() => {
      this.leaseGuardTimer = null;
      this.onGuardTimer(lease);
    }, guardDelay);
  }

  private async onRenewTimer(lease: HeldLease): Promise<void> {
    if (this.lease !== lease || !this.gateOpen || this.leaseTransition !== "none" || this.shuttingDown)
      return;
    if (!this.ownershipAllowedSync(false)) return;
    const gateGen = this.gateGeneration;
    try {
      const next = await this.renewLeaseRecordWithTimeout(lease);
      if (
        this.lease !== lease ||
        this.shuttingDown ||
        !this.gateOpen ||
        this.leaseTransition !== "none" ||
        gateGen !== this.gateGeneration
      ) {
        return;
      }
      if (!next) {
        this.closeGate();
        if (Date.now() >= lease.expiresAt) void this.handleLeaseLost("lease expired during renewal");
        else void this.handleLeaseLost("lease ownership lost during renewal");
        return;
      }
      lease.expiresAt = Number(next.expiresAt || 0);
      lease.guardAt = lease.expiresAt - this.lockSettings.guardMs;
      this.emitLease("renewed", { epoch: lease.epoch, expiresAt: lease.expiresAt });
      this.scheduleLeaseTimers();
    } catch (e: any) {
      if (
        this.lease !== lease ||
        this.shuttingDown ||
        !this.gateOpen ||
        this.leaseTransition !== "none" ||
        gateGen !== this.gateGeneration
      ) {
        return;
      }
      const wall = Date.now();
      if (wall >= lease.expiresAt) {
        this.closeGate();
        void this.handleLeaseLost("lease expired after renewal failure");
        return;
      }
      if (wall >= lease.guardAt) {
        this.closeGate();
        void this.handleLeaseGuard("lease deadline guard reached after renewal failure");
        return;
      }
      this.emitLease("renew:error", { error: String(e?.message || e) });
      this.scheduleLeaseRetry(lease);
    }
  }

  private onGuardTimer(lease: HeldLease): void {
    if (this.lease !== lease || !this.gateOpen || this.leaseTransition !== "none" || this.shuttingDown)
      return;
    const wall = Date.now();
    if (wall < lease.guardAt) {
      this.leaseGuardTimer = setTimeout(
        () => {
          this.leaseGuardTimer = null;
          this.onGuardTimer(lease);
        },
        Math.max(0, lease.guardAt - wall)
      );
      return;
    }
    this.closeGate();
    if (wall >= lease.expiresAt) void this.handleLeaseLost("lease expired at deadline guard");
    else void this.handleLeaseGuard("lease deadline guard reached");
  }

  /**
   * Synchronous fail-closed ownership check used by every inbound callback,
   * outbound send and credential write. Detects suspend/resume via wall-clock
   * vs monotonic-clock divergence and forces a file-level epoch check.
   */
  private ownershipAllowedSync(forceFileCheck = false): boolean {
    if (!this.lockSettings.enabled) return true;
    const lease = this.lease;
    if (!lease || !this.gateOpen || this.leaseTransition !== "none") return false;
    const wall = Date.now();
    const mono = monotonicNow();
    const drift = Math.abs(wall - lease.anchorWall - (mono - lease.anchorMono));
    if (drift > this.lockSettings.resumeSkewMs) {
      this.closeGate();
      this.emitLease("suspend-detected", { driftMs: Math.round(drift) });
      this.startOwnershipValidation();
      return false;
    }
    if (wall >= lease.expiresAt) {
      this.closeGate();
      void this.handleLeaseLost("lease expired");
      return false;
    }
    if (wall >= lease.guardAt) {
      this.closeGate();
      void this.handleLeaseGuard("lease deadline guard reached");
      return false;
    }
    if (
      this.leaseStore.readSync &&
      (forceFileCheck || mono - lease.lastFileCheckMono >= this.lockSettings.fileCheckMs)
    ) {
      lease.lastFileCheckMono = mono;
      let record: LeaseRecord | null;
      try {
        record = this.leaseStore.readSync();
      } catch (e: any) {
        this.closeGate();
        this.emitLease("validate:error", { error: String(e?.message || e) });
        this.startOwnershipValidation();
        return false;
      }
      if (!record || record.owner !== lease.token || record.epoch !== lease.epoch) {
        this.closeGate();
        void this.handleLeaseLost("lease ownership lost");
        return false;
      }
      const exp = Number(record.expiresAt || 0);
      if (wall >= exp) {
        this.closeGate();
        void this.handleLeaseLost("lease expired");
        return false;
      }
      const guard = exp - this.lockSettings.guardMs;
      lease.expiresAt = exp;
      lease.guardAt = guard;
      if (wall >= guard) {
        this.closeGate();
        void this.handleLeaseGuard("lease deadline guard reached");
        return false;
      }
    }
    return true;
  }

  private startOwnershipValidation(): void {
    if (this.leaseValidationPromise) {
      this.validationPending = true;
      return;
    }
    const lease = this.lease;
    if (!lease || this.shuttingDown) return;
    const gateGen = this.gateGeneration;
    const serial = ++this.leaseValidationSerial;
    const p = (async () => {
      try {
        const record = await this.readLeaseRecord();
        if (this.lease !== lease || this.shuttingDown) return;
        if (gateGen !== this.gateGeneration) return;
        if (this.gateOpen || this.leaseTransition !== "none") return;
        const wall = Date.now();
        if (!record || record.owner !== lease.token || record.epoch !== lease.epoch) {
          void this.handleLeaseLost("lease ownership lost during validation");
          return;
        }
        const exp = Number(record.expiresAt || 0);
        if (wall >= exp) {
          void this.handleLeaseLost("lease expired during validation");
          return;
        }
        const guard = exp - this.lockSettings.guardMs;
        lease.expiresAt = exp;
        lease.guardAt = guard;
        if (wall >= guard) {
          void this.handleLeaseGuard("lease deadline guard reached during validation");
          return;
        }
        if (this.lease !== lease || this.shuttingDown || gateGen !== this.gateGeneration) return;
        this.openGate();
        this.emitLease("validated", { epoch: lease.epoch, expiresAt: lease.expiresAt });
      } catch (e: any) {
        if (this.lease !== lease || this.shuttingDown || gateGen !== this.gateGeneration || this.gateOpen)
          return;
        this.emitLease("validate:error", { error: String(e?.message || e) });
        const wall = Date.now();
        if (wall >= lease.expiresAt) {
          void this.handleLeaseLost("lease expired while validating");
          return;
        }
        if (wall >= lease.guardAt) {
          void this.handleLeaseGuard("lease deadline guard reached while validating");
          return;
        }
        if (!this.leaseRetryTimer) {
          this.leaseRetryTimer = setTimeout(
            () => {
              this.leaseRetryTimer = null;
              this.startOwnershipValidation();
            },
            Math.max(1, Math.min(this.lockSettings.retryMs, lease.guardAt - wall))
          );
        }
      } finally {
        if (this.leaseValidationSerial === serial) this.leaseValidationPromise = null;
        if (this.validationPending) {
          this.validationPending = false;
          if (!this.gateOpen && this.lease && !this.shuttingDown) this.startOwnershipValidation();
        }
      }
    })();
    this.leaseValidationPromise = p;
  }

  private captureDesiredActive(): void {
    for (const [id, entry] of this.sessions) {
      if (entry.startedAt !== undefined) this.standbyDesired.add(id);
    }
  }

  private async settleWithin(tasks: Promise<unknown>[], ms: number): Promise<boolean> {
    if (!tasks.length) return true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const timeout = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), Math.max(0, ms));
    });
    try {
      const all = Promise.allSettled(tasks).then(() => true);
      return await Promise.race([all, timeout]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private async gracefulCloseEntries(entries: [string, SessionEntry][]): Promise<[string, SessionEntry][]> {
    if (!entries.length) return [];
    const done = entries.map(() => false);
    const tasks = entries.map(([, entry], i) =>
      (async () => {
        try {
          await entry.adapter.disconnect();
          done[i] = true;
        } catch {
          // Not gracefully closed: leave it for the hard-close pass.
        }
      })()
    );
    const completed = await this.settleWithin(tasks, this.lockSettings.gracefulShutdownMs);
    if (completed) return [];
    const snapshot = [...done];
    return entries.filter((_, i) => !snapshot[i]);
  }

  private async hardCloseEntries(entries: [string, SessionEntry][]): Promise<void> {
    if (!entries.length) return;
    const tasks = entries.map(([, entry]) =>
      (async () => {
        try {
          await entry.adapter.destroy();
        } catch {
          try {
            await entry.adapter.disconnect();
          } catch {}
        }
      })()
    );
    await this.settleWithin(tasks, this.lockSettings.hardCloseMs);
    for (const [id, entry] of entries) this.wireAdapter(id, entry.adapter);
  }

  private async closeAllSessionsForLease(mode: "graceful" | "hard"): Promise<void> {
    const entries = [...this.sessions.entries()].filter(([, e]) => e.startedAt !== undefined);
    for (const id of [...this.sessions.keys()]) this.cancelReconnect(id);
    if (!entries.length) return;
    this.closingOperations++;
    try {
      for (const [id, entry] of entries) {
        entry.startedAt = undefined;
        this.updateInfo(id, { status: "stopping" });
      }
      if (mode === "hard") {
        await this.hardCloseEntries(entries);
      } else {
        const remaining = await this.gracefulCloseEntries(entries);
        if (remaining.length) await this.hardCloseEntries(remaining);
      }
      for (const [id] of entries) {
        this.updateInfo(id, { status: "stopped", error: undefined });
        this.emitSession(id, "stopped", { lease: true });
      }
    } finally {
      this.closingOperations--;
    }
  }

  private handleLeaseGuard(reason: string): Promise<void> {
    if (this.leaseShutdownPromise) return this.leaseShutdownPromise;
    this.closeGate();
    this.leaseTransition = "guard";
    const lease = this.lease;
    this.captureDesiredActive();
    this.emitLease("guard", { reason, epoch: lease?.epoch });
    const run = (async () => {
      try {
        await this.closeAllSessionsForLease("graceful");
        let released = false;
        if (lease && this.lease === lease) {
          try {
            released = await this.releaseLeaseRecord(lease);
          } catch (e: any) {
            this.emitLease("release:error", { error: String(e?.message || e) });
          }
        }
        this.emitLease(released ? "released" : "lost", { reason: "guard", epoch: lease?.epoch });
      } finally {
        this.clearLeaseTimers();
        this.cancelStandbyTimer();
        this.lease = null;
        this.gateOpen = false;
        this.leaseTransition = "none";
        this.leaseShutdownPromise = null;
        if (!this.shuttingDown) this.armStandby();
      }
    })();
    this.leaseShutdownPromise = run;
    return run;
  }

  private handleLeaseLost(reason: string): Promise<void> {
    if (this.leaseShutdownPromise) return this.leaseShutdownPromise;
    this.closeGate();
    this.leaseTransition = "loss";
    const lease = this.lease;
    this.captureDesiredActive();
    this.emitLease("lost", { reason, epoch: lease?.epoch });
    const run = (async () => {
      try {
        await this.closeAllSessionsForLease("hard");
      } finally {
        // Never release on ownership loss: the lease may already belong to a
        // newer owner, and its TTL/CAS protects the next takeover.
        this.clearLeaseTimers();
        this.cancelStandbyTimer();
        this.lease = null;
        this.gateOpen = false;
        this.leaseTransition = "none";
        this.leaseShutdownPromise = null;
        this.emitLease("standby", { reason });
        if (!this.shuttingDown) this.armStandby();
      }
    })();
    this.leaseShutdownPromise = run;
    return run;
  }

  private cancelStandbyTimer(): void {
    if (this.standbyTimer) {
      clearTimeout(this.standbyTimer);
      this.standbyTimer = null;
    }
  }

  private armStandby(delayMs = this.lockSettings.pollMs): void {
    this.cancelStandbyTimer();
    if (!this.lockSettings.enabled || this.shuttingDown || this.lease || this.leaseTransition !== "none")
      return;
    if (this.standbyDesired.size === 0 && this.pendingRecoveries.size === 0) return;
    this.emitLease("standby", { pollMs: delayMs });
    this.standbyTimer = setTimeout(
      () => {
        this.standbyTimer = null;
        void this.standbyTick();
      },
      Math.max(1, delayMs)
    );
  }

  private async standbyTick(): Promise<void> {
    if (this.shuttingDown || !this.lockSettings.enabled || this.leaseTransition !== "none" || this.lease)
      return;
    for (const id of [...this.standbyDesired]) {
      if (!this.sessions.has(id) && !this.pendingRecoveries.has(id)) this.standbyDesired.delete(id);
    }
    if (this.standbyDesired.size === 0 && this.pendingRecoveries.size === 0) return;
    try {
      await this.acquireLease();
    } catch (e) {
      if (!this.shuttingDown) {
        this.armStandby(
          this.isLeaseConflict(e) ? this.lockSettings.pollMs : this.lockSettings.startupRetryMs
        );
      }
      return;
    }
    if (this.shuttingDown || !this.lease) return;
    this.emitLease("standby:acquired", { epoch: (this.lease as HeldLease | null)?.epoch });

    const pending = [...this.pendingRecoveries.entries()];
    for (const [id, spec] of pending) {
      if (this.shuttingDown || !this.lease || !this.gateOpen) break;
      if (this.sessions.has(id)) {
        this.pendingRecoveries.delete(id);
        this.standbyDesired.delete(id);
        continue;
      }
      try {
        const adapter = await this.createAdapter(id, spec.platform, spec.accountId, spec.opts);
        if (this.shuttingDown) {
          try {
            await adapter.destroy();
          } catch {}
          continue;
        }
        const info: SessionInfo = {
          sessionId: id,
          platform: spec.platform,
          accountId: spec.accountId,
          status: "stopped",
          updatedAt: Date.now()
        };
        const entry: SessionEntry = { adapter, info, opts: spec.opts };
        this.sessions.set(id, entry);
        this.wireAdapter(id, adapter);
        this.installAdapterGuards(id, adapter);
        try {
          await this.withLock(id, async () => {
            const current = this.sessions.get(id);
            if (current && !this.shuttingDown) await this.startEntry(id, current);
          });
          this.standbyDesired.delete(id);
          this.pendingRecoveries.delete(id);
        } catch (e: any) {
          const msg = String(e?.message || e);
          this.emitSession(id, "error", { message: "standby recover failed: " + msg });
          if (this.isLeaseConflict(e)) {
            this.pendingRecoveries.set(id, spec);
            this.standbyDesired.add(id);
          } else {
            this.pendingRecoveries.delete(id);
            if (entry.startedAt === undefined) this.emitSession(id, "failed", { error: msg });
          }
        }
      } catch (e: any) {
        const msg = String(e?.message || e);
        this.emitSession(id, "error", { message: "standby recover failed: " + msg });
        this.pendingRecoveries.set(id, spec);
        this.standbyDesired.add(id);
      }
    }

    for (const id of [...this.standbyDesired]) {
      if (this.shuttingDown || !this.lease || !this.gateOpen) break;
      const entry = this.sessions.get(id);
      if (!entry) {
        if (!this.pendingRecoveries.has(id)) this.standbyDesired.delete(id);
        continue;
      }
      try {
        await this.withLock(id, async () => {
          const current = this.sessions.get(id);
          if (!current || this.shuttingDown) return;
          if (current.startedAt !== undefined) {
            this.standbyDesired.delete(id);
            return;
          }
          await this.startEntry(id, current);
          this.standbyDesired.delete(id);
        });
      } catch (e: any) {
        const msg = String(e?.message || e);
        this.emitSession(id, "error", { message: "standby start failed: " + msg });
        if (this.isLeaseConflict(e)) {
          // Keep queued for the next acquisition attempt.
        } else if (entry.startedAt !== undefined) {
          this.standbyDesired.delete(id);
        } else {
          this.standbyDesired.add(id);
        }
      }
    }
    const active = [...this.sessions.values()].some((e) => e.startedAt !== undefined);
    if (!this.shuttingDown && !active) {
      await this.maybeReleaseIdleLease();
      return;
    }
    if (!this.shuttingDown && (this.standbyDesired.size || this.pendingRecoveries.size) && !this.lease) {
      this.armStandby();
    }
  }

  private sessionInboundAllowed(sessionId: string): boolean {
    const entry = this.sessions.get(sessionId);
    if (!entry) return false;
    if (entry.startedAt !== undefined) return true;
    // Preserve direct-adapter usage with locking disabled for sessions that
    // have never been started; once a session has been started it is always
    // fenced when stopped, even if another session keeps the gate open.
    if (!entry.everStarted) return !this.lockSettings.enabled;
    return false;
  }

  private sessionEventAllowed(sessionId: string): boolean {
    const entry = this.sessions.get(sessionId);
    if (!entry) return false;
    if (entry.startedAt !== undefined) return true;
    if (!entry.everStarted) return true;
    const status = entry.info.status;
    return status === "starting" || status === "connecting" || status === "stopping";
  }

  private sessionOutboundAllowed(sessionId: string, purpose: "send" | "write" = "send"): boolean {
    const entry = this.sessions.get(sessionId);
    if (!entry) return false;
    if (entry.startedAt !== undefined) return true;
    if (!entry.everStarted) {
      return !this.lockSettings.enabled && purpose === "send";
    }
    if (purpose === "write") {
      const status = entry.info.status;
      return status === "starting" || status === "connecting" || status === "stopping";
    }
    return false;
  }

  private async maybeReleaseIdleLease(): Promise<void> {
    if (
      this.shuttingDown ||
      !this.lockSettings.enabled ||
      this.leaseTransition !== "none" ||
      this.idleReleaseInFlight
    )
      return;
    if (this.closingOperations > 0) return;
    const active = [...this.sessions.values()].some((e) => e.startedAt !== undefined);
    if (active) return;
    const lease = this.lease;
    if (lease) {
      // Close the gate before the async release so no inbound events or
      // outbound sends can slip through while the lease is being handed off.
      this.idleReleaseInFlight = true;
      this.closeGate();
      let released = false;
      try {
        released = await this.releaseLeaseRecord(lease);
      } catch (e: any) {
        this.emitLease("release:error", { error: String(e?.message || e) });
      } finally {
        if (this.lease === lease) {
          this.clearLeaseTimers();
          this.lease = null;
          this.gateOpen = false;
          this.emitLease(released ? "released" : "lost", { reason: "idle", epoch: lease.epoch });
        }
        this.idleReleaseInFlight = false;
      }
    }
    if (this.standbyDesired.size === 0 && this.pendingRecoveries.size === 0) this.cancelStandbyTimer();
    else this.armStandby();
  }

  private installAdapterGuards(sessionId: string, adapter: PlatformAdapter): void {
    if (this.guardedAdapters.has(adapter)) return;
    this.guardedAdapters.add(adapter);
    const maybe = adapter as any;
    if (typeof maybe.setOutboundGuard === "function") {
      maybe.setOutboundGuard(
        (purpose?: "send" | "write") =>
          this.ownershipAllowedSync(purpose === "write") &&
          this.sessionOutboundAllowed(sessionId, purpose === "write" ? "write" : "send")
      );
    }
    const original = adapter.sendMessage.bind(adapter);
    adapter.sendMessage = (async (chatId: string, content: unknown, opts?: unknown) => {
      if (!this.ownershipAllowedSync(true) || !this.sessionOutboundAllowed(sessionId, "send")) {
        throw new Error("Session ownership lost: send dropped");
      }
      return original(chatId, content, opts);
    }) as PlatformAdapter["sendMessage"];
  }

  private guardIncomingActions<T extends Record<string, any>>(obj: T, sessionId?: string): T {
    if (!obj || typeof obj !== "object") return obj;
    const copy: any = { ...obj };
    let changed = false;
    for (const key of [
      "reply",
      "send",
      "edit",
      "delete",
      "react",
      "typing",
      "read",
      "forward",
      "download",
      "showModal",
      "answer"
    ]) {
      const fn = copy[key];
      if (typeof fn === "function") {
        copy[key] = (...args: unknown[]) => {
          if (
            !this.ownershipAllowedSync(true) ||
            (sessionId !== undefined && !this.sessionOutboundAllowed(sessionId, "send"))
          ) {
            throw new Error("Session ownership lost: action dropped");
          }
          return fn.apply(obj, args);
        };
        changed = true;
      }
    }
    if (copy.interaction && typeof copy.interaction === "object") {
      copy.interaction = this.guardIncomingActions(copy.interaction, sessionId);
      changed = true;
    }
    return changed ? copy : obj;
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

  private canRunSessions(): boolean {
    if (this.shuttingDown) return false;
    if (!this.lockSettings.enabled) return true;
    return !!this.lease && this.gateOpen && this.leaseTransition === "none";
  }

  private scheduleReconnect(sessionId: string, reason: string): void {
    if (!this.reconnectPolicy.enabled || !this.canRunSessions()) return;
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
      if (!this.canRunSessions()) return;
      if (!this.ownershipAllowedSync(false)) return;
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
    if (!this.ownershipAllowedSync(false)) return;
    try {
      await this.withLock(sessionId, async () => {
        if (!this.ownershipAllowedSync(false)) return;
        const entry = this.sessions.get(sessionId);
        if (!entry || this.shuttingDown || entry.startedAt === undefined) return;
        try {
          this.updateInfo(sessionId, { status: "stopping" });
          await entry.adapter.disconnect();
          if (!this.ownershipAllowedSync(false)) return;
          this.updateInfo(sessionId, { status: "stopped", error: undefined });
          this.emitSession(sessionId, "stopped", { reconnect: true });
        } catch {}
        if (!this.ownershipAllowedSync(false)) return;
        await this.startEntry(sessionId, entry);
      });
    } catch (e: any) {
      const error = String((e as Error)?.message || e);
      this.emitSession(sessionId, "error", { message: "reconnect failed: " + error });
      if (this.canRunSessions() && !this.isLeaseConflict(e)) {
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
    const previous = this.adapterListeners.get(adapter);
    if (previous) {
      for (const [evt, fn] of previous) {
        try {
          adapter.off(evt, fn);
        } catch {}
      }
    }
    const handlers = new Map<string, (data: unknown) => void>();
    const on = (evt: string, fn: (data: unknown) => void): void => {
      handlers.set(evt, fn);
      adapter.on(evt, fn);
    };

    on("status", (data: unknown) => {
      if (!this.ownershipAllowedSync(false) || !this.sessionEventAllowed(sessionId)) return;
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
    on("error", (data: any) => {
      if (!this.ownershipAllowedSync(false) || !this.sessionEventAllowed(sessionId)) return;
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
    on("ready", (data: unknown) => {
      if (!this.ownershipAllowedSync(false) || !this.sessionEventAllowed(sessionId)) return;
      this.emitSession(sessionId, "ready", data);
    });
    on("prepare", (data: unknown) => {
      if (!this.ownershipAllowedSync(false) || !this.sessionEventAllowed(sessionId)) return;
      this.emitSession(sessionId, "prepare", data);
    });
    on("connect", (data: unknown) => {
      if (!this.ownershipAllowedSync(false) || !this.sessionEventAllowed(sessionId)) return;
      this.emitSession(sessionId, "connect", data);
    });
    on("reconnecting", (data: unknown) => {
      if (!this.ownershipAllowedSync(false) || !this.sessionEventAllowed(sessionId)) return;
      this.emitSession(sessionId, "reconnecting", data);
    });
    on("disconnected", (data: unknown) => {
      if (!this.ownershipAllowedSync(false) || !this.sessionEventAllowed(sessionId)) return;
      this.emitSession(sessionId, "disconnected", data);
    });
    on("message", (data: unknown) => {
      if (!this.ownershipAllowedSync(true) || !this.sessionInboundAllowed(sessionId)) return;
      this.emitSession(
        sessionId,
        "message",
        this.guardIncomingActions(data as Record<string, any>, sessionId)
      );
    });
    on("interaction", (data: unknown) => {
      if (!this.ownershipAllowedSync(true) || !this.sessionInboundAllowed(sessionId)) return;
      this.emitSession(
        sessionId,
        "interaction",
        this.guardIncomingActions(data as Record<string, any>, sessionId)
      );
    });
    on("message_update", (data: unknown) => {
      if (!this.ownershipAllowedSync(false) || !this.sessionInboundAllowed(sessionId)) return;
      this.emitSession(sessionId, "message_update", data);
    });
    this.adapterListeners.set(adapter, handlers);
  }

  /** Snapshot of all registered sessions and their current statuses. */
  listSessions(): SessionInfo[] {
    return [...this.sessions.values()].map((e) => ({ ...e.info }));
  }

  /** Snapshot of the process-level lease state for health/monitoring endpoints. */
  leaseInfo(): SessionLeaseInfo {
    const lease = this.lease;
    return {
      enabled: this.lockSettings.enabled,
      held: !!lease,
      gateOpen: this.gateOpen,
      transition: this.leaseTransition,
      store: this.leaseStore.kind,
      ...(lease
        ? {
            epoch: lease.epoch,
            ttlMs: lease.ttlMs,
            acquiredAt: lease.acquiredAt,
            expiresAt: lease.expiresAt,
            guardAt: lease.guardAt
          }
        : {})
    };
  }

  /** Get the adapter for a session, or `null` when it is not registered. */
  getSession(sessionId: string): PlatformAdapter | null {
    return this.sessions.get(sessionId)?.adapter || null;
  }

  /** Get a copy of a session's saved options, or `null` when unknown. */
  getSessionOptions(sessionId: string): SessionOptions | null {
    const entry = this.sessions.get(sessionId);
    return entry ? { ...entry.opts } : null;
  }

  /** Internal read-only view of a session's options (no per-message copy). */
  peekSessionOptions(sessionId: string): SessionOptions | null {
    const entry = this.sessions.get(sessionId);
    return entry ? entry.opts : null;
  }

  /** Current lifecycle status of a session, or `null` when unknown. */
  getStatus(sessionId: string): SessionStatus | null {
    return this.sessions.get(sessionId)?.info.status || null;
  }

  private async startEntry(sessionId: string, entry: SessionEntry): Promise<void> {
    try {
      if (this.shuttingDown) throw new Error("SessionManager is shut down");
      await this.ensureLease(sessionId);
      if (this.shuttingDown) throw new Error("SessionManager is shut down");
      entry.startedAt = Date.now();
      entry.everStarted = true;
      this.updateInfo(sessionId, { status: "starting", error: undefined });
      await entry.adapter.initialize();
      if (!this.ownershipAllowedSync(false)) {
        throw new Error("Session ownership lost during start");
      }
      await entry.adapter.connect();
      if (!this.ownershipAllowedSync(false)) {
        throw new Error("Session ownership lost during connect");
      }
      const actual = entry.adapter.status;
      if (actual === "online" || actual === "awaiting_auth" || actual === "connecting") {
        this.updateInfo(sessionId, { status: actual, error: undefined });
      } else {
        this.updateInfo(sessionId, { status: "online", error: undefined });
      }
      this.standbyDesired.delete(sessionId);
      this.pendingRecoveries.delete(sessionId);
      this.emitSession(sessionId, "started", {});
    } catch (e: any) {
      const error = String((e as Error)?.message || e);
      const conflict = this.isLeaseConflict(e);
      if (conflict) {
        entry.startedAt = undefined;
        this.standbyDesired.add(sessionId);
        this.armStandby();
      }
      this.updateInfo(sessionId, { status: "failed", error });
      this.emitSession(sessionId, "failed", { error });
      // Adapters that simply throw from connect() do not emit a status event;
      // schedule the same recovery path unless this was a lock conflict.
      if (!conflict && this.canRunSessions()) this.scheduleReconnect(sessionId, "failed");
      throw e;
    }
  }

  /**
   * Register a new session and create its adapter in the `stopped` state.
   * Persists non-sensitive session metadata so `recover()` can restore it.
   */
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
      if (this.shuttingDown) throw new Error("SessionManager is shut down");
      if (this.sessions.has(sessionId)) {
        throw new Error(`Session already exists: ${sessionId}`);
      }

      const normalised: SessionOptions = { ...opts, platform, accountId };
      // Create the adapter first so a failing adapter factory does not leave
      // stale metadata behind for recover() to pick up on the next boot.
      const entryAdapter = await this.createAdapter(sessionId, platform, accountId, normalised);
      if (this.shuttingDown) {
        try {
          await entryAdapter.destroy();
        } catch {
          try {
            await entryAdapter.disconnect();
          } catch {}
        }
        throw new Error("SessionManager is shut down");
      }
      const info: SessionInfo = {
        sessionId,
        platform,
        accountId,
        status: "stopped",
        updatedAt: Date.now()
      };
      this.pendingRecoveries.delete(sessionId);
      this.standbyDesired.delete(sessionId);
      this.sessions.set(sessionId, { adapter: entryAdapter, info, opts: normalised });
      this.wireAdapter(sessionId, entryAdapter);
      this.installAdapterGuards(sessionId, entryAdapter);
      this.saveMeta(platform, accountId, normalised);
      return entryAdapter;
    });
  }

  /** Acquire the process lease if needed and start one session. */
  async start(sessionId: string): Promise<void> {
    if (this.shuttingDown) throw new Error("SessionManager is shut down");
    if (!this.sessions.has(sessionId)) throw new Error(`Session not found: ${sessionId}`);
    this.cancelReconnect(sessionId);
    this.standbyDesired.delete(sessionId);
    this.pendingRecoveries.delete(sessionId);
    return this.withLock(sessionId, async () => {
      if (this.shuttingDown) throw new Error("SessionManager is shut down");
      const entry = this.sessions.get(sessionId);
      if (!entry) throw new Error(`Session not found: ${sessionId}`);
      const { info } = entry;
      if (info.status === "online" || info.status === "connecting" || info.status === "starting") return;
      await this.startEntry(sessionId, entry);
    });
  }

  /**
   * Gracefully disconnect a session while keeping its stored auth/metadata.
   * Releases the process lease when no other session is active.
   */
  async stop(sessionId: string): Promise<boolean> {
    if (!this.sessions.has(sessionId)) return false;
    this.cancelReconnect(sessionId);
    this.standbyDesired.delete(sessionId);
    this.pendingRecoveries.delete(sessionId);
    if (this.standbyDesired.size === 0 && this.pendingRecoveries.size === 0) this.cancelStandbyTimer();
    return this.withLock(sessionId, async () => {
      const entry = this.sessions.get(sessionId);
      if (!entry) return false;
      if (entry.startedAt === undefined && entry.info.status === "stopped") {
        await this.maybeReleaseIdleLease();
        return true;
      }
      const wasActive = entry.startedAt !== undefined;
      const otherActive = [...this.sessions.entries()].some(
        ([id, other]) => id !== sessionId && other.startedAt !== undefined
      );
      if (wasActive && !otherActive && this.lockSettings.enabled) this.closeGate();
      entry.startedAt = undefined;
      this.closingOperations++;
      try {
        this.updateInfo(sessionId, { status: "stopping" });
        let error: any = null;
        const disconnect = entry.adapter.disconnect().catch((e) => {
          error = e;
        });
        const completed = await this.settleWithin([disconnect], this.lockSettings.gracefulShutdownMs);
        if (!completed || error) {
          // Graceful close timed out or failed: hard-close this session before
          // releasing the lease.
          try {
            await this.settleWithin([entry.adapter.destroy()], this.lockSettings.hardCloseMs);
          } catch {}
          if (this.lockSettings.enabled) this.wireAdapter(sessionId, entry.adapter);
        }
        if (error) throw error;
        this.updateInfo(sessionId, { status: "stopped", error: undefined });
        this.emitSession(sessionId, "stopped", {});
        return true;
      } catch (e: any) {
        this.updateInfo(sessionId, { status: "failed", error: String((e as Error)?.message || e) });
        throw e;
      } finally {
        this.closingOperations--;
        await this.maybeReleaseIdleLease();
      }
    });
  }

  /** Stop a session and delete its persisted session directory and metadata. */
  async destroy(sessionId: string): Promise<boolean> {
    if (!this.sessions.has(sessionId)) return false;
    this.cancelReconnect(sessionId);
    this.standbyDesired.delete(sessionId);
    this.pendingRecoveries.delete(sessionId);
    return this.withLock(sessionId, async () => {
      const entry = this.sessions.get(sessionId);
      if (!entry) return false;
      this.closingOperations++;
      try {
        entry.startedAt = undefined;
        this.updateInfo(sessionId, { status: "stopping" });
        try {
          await this.settleWithin([entry.adapter.destroy()], this.lockSettings.hardCloseMs);
        } catch {}
        this.sessions.delete(sessionId);
        // Remove persisted session data so it is not resurrected by recover().
        try {
          const parsed = parseSessionId(sessionId);
          if (parsed)
            fs.rmSync(this.sessionPath(parsed.platform, parsed.accountId), { recursive: true, force: true });
        } catch {}
        this.emitSession(sessionId, "destroyed", {});
        return true;
      } finally {
        this.closingOperations--;
        await this.maybeReleaseIdleLease();
        if (this.standbyDesired.size === 0 && this.pendingRecoveries.size === 0) this.cancelStandbyTimer();
      }
    });
  }

  /** Disconnect and reconnect a session (it must already be registered). */
  async restart(sessionId: string): Promise<void> {
    if (this.shuttingDown) throw new Error("SessionManager is shut down");
    if (!this.sessions.has(sessionId)) throw new Error(`Session not found: ${sessionId}`);
    this.cancelReconnect(sessionId);
    this.standbyDesired.delete(sessionId);
    return this.withLock(sessionId, async () => {
      if (this.shuttingDown) throw new Error("SessionManager is shut down");
      const entry = this.sessions.get(sessionId);
      if (!entry) throw new Error(`Session not found: ${sessionId}`);
      entry.startedAt = undefined;
      this.closingOperations++;
      let failed = false;
      try {
        this.updateInfo(sessionId, { status: "stopping" });
        await entry.adapter.disconnect();
        this.updateInfo(sessionId, { status: "stopped", error: undefined });
        this.emitSession(sessionId, "stopped", { restart: true });
      } catch (e: any) {
        failed = true;
        this.updateInfo(sessionId, { status: "failed", error: String((e as Error)?.message || e) });
        throw e;
      } finally {
        this.closingOperations--;
        if (failed) await this.maybeReleaseIdleLease();
      }
      await this.startEntry(sessionId, entry);
    });
  }

  /** Stop every registered session, releasing the lease when all are idle. */
  async stopAll(): Promise<void> {
    const ids = [...this.sessions.keys()];
    if (this.lockSettings.enabled && [...this.sessions.values()].some((e) => e.startedAt !== undefined)) {
      this.closeGate();
    }
    await Promise.all(ids.map((id) => this.stop(id).catch(() => {})));
  }

  /** Destroy every registered session (removes their stored auth and metadata). */
  async destroyAll(): Promise<void> {
    const ids = [...this.sessions.keys()];
    if (this.lockSettings.enabled && [...this.sessions.values()].some((e) => e.startedAt !== undefined)) {
      this.closeGate();
    }
    await Promise.all(ids.map((id) => this.destroy(id).catch(() => {})));
  }

  /**
   * Restore persisted sessions from disk and start them. Recoveries that hit
   * a lease held by another process wait in standby until the lease is free.
   */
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

    const candidates: {
      sessionId: string;
      platform: SessionPlatform;
      accountId: string;
      sessionOpts: SessionOptions;
    }[] = [];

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
        if (this.pendingRecoveries.has(sessionId)) {
          failed.push({
            sessionId,
            error: "Session is locked by another process (standby recovery pending)"
          });
          continue;
        }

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

        candidates.push({
          sessionId,
          platform,
          accountId,
          sessionOpts: meta || { platform, accountId }
        });
      }
    }

    if (candidates.length === 0) return { recovered, failed };

    if (this.lockSettings.enabled) {
      try {
        await this.ensureLease();
      } catch (e: any) {
        const isConflict = this.isLeaseConflict(e);
        const error = String((e as Error)?.message || e);
        for (const candidate of candidates) {
          failed.push({ sessionId: candidate.sessionId, error });
          if (!this.shuttingDown) {
            this.pendingRecoveries.set(candidate.sessionId, {
              platform: candidate.platform,
              accountId: candidate.accountId,
              opts: candidate.sessionOpts
            });
            this.standbyDesired.add(candidate.sessionId);
          }
        }
        if (!this.shuttingDown) {
          this.armStandby(isConflict ? this.lockSettings.pollMs : this.lockSettings.startupRetryMs);
        }
        return { recovered, failed };
      }
    }

    for (const { sessionId, platform, accountId, sessionOpts } of candidates) {
      try {
        await this.withLock(sessionId, async () => {
          if (this.shuttingDown) return;
          if (this.lockSettings.enabled) {
            try {
              await this.ensureLease(sessionId);
            } catch (e: any) {
              const error = String((e as Error)?.message || e);
              failed.push({ sessionId, error });
              if (!this.shuttingDown && this.isLeaseConflict(e)) {
                this.pendingRecoveries.set(sessionId, {
                  platform,
                  accountId,
                  opts: sessionOpts
                });
                this.standbyDesired.add(sessionId);
                this.armStandby();
              }
              return;
            }
          }
          if (this.shuttingDown) {
            await this.maybeReleaseIdleLease();
            return;
          }

          const adapter = await this.createAdapter(sessionId, platform, accountId, sessionOpts);
          if (this.shuttingDown) {
            try {
              await adapter.destroy();
            } catch {}
            await this.maybeReleaseIdleLease();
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
          this.installAdapterGuards(sessionId, adapter);

          const discard = async (): Promise<void> => {
            entry.startedAt = undefined;
            try {
              await adapter.destroy();
            } catch {
              try {
                await adapter.disconnect();
              } catch {}
            }
            if (this.sessions.get(sessionId) === entry) this.sessions.delete(sessionId);
            await this.maybeReleaseIdleLease();
          };

          try {
            this.reconnectAttempts.delete(sessionId);
            entry.startedAt = Date.now();
            entry.everStarted = true;
            this.updateInfo(sessionId, { status: "starting" });
            await adapter.initialize();
            if (this.shuttingDown) {
              await discard();
              return;
            }
            if (!this.ownershipAllowedSync(false)) {
              await discard();
              return;
            }
            await adapter.connect();
            if (this.shuttingDown) {
              await discard();
              return;
            }
            if (!this.ownershipAllowedSync(false)) {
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
            this.standbyDesired.delete(sessionId);
            recovered.push(sessionId);
            this.emitSession(sessionId, "started", { recovered: true });
          } catch (e: any) {
            if (this.shuttingDown) {
              await discard();
              return;
            }
            const error = String((e as Error)?.message || e);
            failed.push({ sessionId, error });
            if (this.isLeaseConflict(e)) {
              entry.startedAt = undefined;
              this.pendingRecoveries.set(sessionId, {
                platform,
                accountId,
                opts: sessionOpts
              });
              this.standbyDesired.add(sessionId);
              await discard();
              this.armStandby();
              return;
            }
            this.updateInfo(sessionId, { status: "failed", error });
            this.emitSession(sessionId, "failed", { error });
            if (this.canRunSessions()) this.scheduleReconnect(sessionId, "failed");
          }
        });
      } catch (e: any) {
        failed.push({ sessionId, error: String((e as Error)?.message || e) });
        await this.maybeReleaseIdleLease();
      }
    }

    if (!this.shuttingDown && this.standbyDesired.size > 0 && !this.lease) this.armStandby();
    return { recovered, failed };
  }

  /**
   * Stop accepting new work, gracefully close all sessions, release the
   * process lease and close the lease store. Safe to call more than once.
   */
  shutdown(): Promise<void> {
    if (this.shutdownPromise) return this.shutdownPromise;
    this.shuttingDown = true;
    for (const id of [...this.reconnectTimers.keys()]) this.cancelReconnectTimer(id);
    this.reconnectAttempts.clear();
    this.cancelStandbyTimer();
    this.standbyDesired.clear();
    this.pendingRecoveries.clear();
    this.shutdownPromise = (async () => {
      const waitLeaseTransition = async (): Promise<void> => {
        const transition = this.leaseShutdownPromise;
        if (!transition) return;
        try {
          await transition;
        } catch {}
      };
      await waitLeaseTransition();
      // Close the gate first so no new work or inbound dispatch is accepted.
      this.closeGate();
      // Shared graceful-then-hard close sequence for every active session.
      await this.closeAllSessionsForLease("graceful");
      const recovering = this.recoverPromise;
      if (recovering) {
        try {
          await recovering;
        } catch {}
        // recover() may have started a session while shutdown was pending.
        await this.closeAllSessionsForLease("graceful");
      }
      this.pendingRecoveries.clear();
      this.standbyDesired.clear();
      this.cancelStandbyTimer();
      await waitLeaseTransition();
      // Release the lease only after every session has been confirmed closed.
      this.leaseTransition = "none";
      const lease = this.lease;
      if (lease) {
        let released = false;
        try {
          released = await this.releaseLeaseRecord(lease);
        } catch {}
        this.lease = null;
        this.gateOpen = false;
        this.emitLease(released ? "released" : "lost", {
          reason: "shutdown",
          epoch: lease.epoch
        });
      }
      this.clearLeaseTimers();
      this.cancelStandbyTimer();
      try {
        await this.leaseStore.close?.();
      } catch {}
    })();
    return this.shutdownPromise;
  }
}

export function createSessionManager(opts: SessionManagerOptions = {}): SessionManager {
  return new SessionManager(opts);
}
