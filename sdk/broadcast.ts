import fs from "node:fs";
import path from "node:path";
import { EventEmitter } from "node:events";
import type { PlatformAdapter, SessionInfo, SessionPlatform } from "./session-types.js";
import { qualifySessionId } from "./session-types.js";
import type { Logger } from "./logger.js";

export interface BroadcastRecipient {
  platform: SessionPlatform;
  /** Platform chat id (Telegram chat id, Discord channel id, WhatsApp jid). */
  chatId: string;
  /** Account id of the session to send from (optional when one session exists). */
  accountId?: string;
  /** Explicit session id (`platform:accountId`), overrides `accountId`. */
  sessionId?: string;
  /** Available as `{name}` in message templates. */
  name?: string;
  /** Extra template variables. */
  vars?: Record<string, string>;
}

export interface BroadcastMessage {
  /** Text template; supports `{name}`, `{chatId}`, `{platform}`, `{key}` and `vars`. */
  text?: string;
  /** Raw content passed to `adapter.sendMessage` as-is (objects are not templated). */
  content?: unknown;
  /** Full custom renderer; takes precedence over `text`/`content`. */
  render?: (recipient: BroadcastRecipient) => unknown | Promise<unknown>;
}

export interface BroadcastItemResult {
  platform: SessionPlatform;
  chatId: string;
  sessionId?: string;
  status: "sent" | "failed" | "skipped";
  attempts: number;
  messageId?: string | null;
  error?: string;
  reason?: string;
  /** True when the item was already completed in a previous (resumed) run. */
  resumed?: boolean;
}

export interface BroadcastProgress {
  index: number;
  total: number;
  result: BroadcastItemResult;
  sent: number;
  failed: number;
  skipped: number;
}

export interface BroadcastResult {
  total: number;
  sent: number;
  failed: number;
  skipped: number;
  results: BroadcastItemResult[];
  startedAt: number;
  finishedAt: number;
  durationMs: number;
  /** Job id (use with `stateFile` + `resume: true` to continue after a crash). */
  jobId: string;
}

export interface BroadcastOptions {
  /** Global messages per second (default 5; 0 disables throttling). */
  ratePerSecond?: number;
  /** Per-platform messages per second; overrides the global rate for that platform. */
  platformRateLimits?: Partial<Record<SessionPlatform, number>>;
  /** Parallel workers (default 1). Throttling still applies across workers. */
  concurrency?: number;
  /** Retries per recipient after the first failure (default 2). */
  maxRetries?: number;
  /** Base retry delay in ms, doubled each attempt (default 500). */
  retryDelayMs?: number;
  /** Stop processing recipients after the first failure. */
  stopOnError?: boolean;
  /** Drop duplicate `platform:chatId` recipients (default true). */
  dedupe?: boolean;
  /** JSON file used to persist opt-outs across restarts. */
  optOutFile?: string;
  /** Extra opt-out message patterns (defaults: `/stop`, `/unsubscribe`, `stop`). */
  optOutPatterns?: RegExp[];
  /** Called after every recipient is processed. */
  onProgress?: (progress: BroadcastProgress) => void;
  /** Checkpoint file: records per-recipient results so a job can be resumed. */
  stateFile?: string;
  /** Continue a previous job recorded in `stateFile` (skips already-completed chats). */
  resume?: boolean;
  /** Explicit job id (default generated). */
  jobId?: string;
  /** Optional structured logger. */
  logger?: Logger;
  /** Called when an opt-out or checkpoint file cannot be read or written. */
  onStorageError?: (
    error: unknown,
    info: { kind: "optout" | "checkpoint"; action: "load" | "save"; file: string }
  ) => void;
}

/** Anything bot-shaped: `HashanBot`, or a stub with `getSession` / `listSessions`. */
export interface BroadcastBotLike {
  getSession(sessionId: string): PlatformAdapter | null;
  listSessions(): SessionInfo[];
  on?(event: string, listener: (...args: any[]) => void): unknown;
  off?(event: string, listener: (...args: any[]) => void): unknown;
}

interface CheckpointEntry {
  status: "sent" | "failed" | "skipped";
  attempts: number;
  messageId?: string | null;
  reason?: string;
  error?: string;
  at: number;
}

interface Checkpoint {
  jobId: string;
  createdAt: number;
  updatedAt: number;
  completed: Record<string, CheckpointEntry>;
}

const DEFAULT_OPT_OUT: RegExp[] = [/^\/(stop|unsubscribe|optout|opt-out)$/i, /^stop$/i];

/** True when a message text is an unsubscribe request. */
export function isOptOutMessage(text: unknown, patterns: RegExp[] = DEFAULT_OPT_OUT): boolean {
  const t = String(text == null ? "" : text).trim();
  if (!t) return false;
  return patterns.some((re) => {
    try {
      if (re.global || re.sticky) re.lastIndex = 0;
      const matched = re.test(t);
      if (re.global || re.sticky) re.lastIndex = 0;
      return matched;
    } catch {
      return false;
    }
  });
}

export function optOutKey(platform: string, chatId: string): string {
  return `${platform}:${chatId}`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function extractMessageId(out: any): string | null {
  if (!out || typeof out !== "object") return null;
  const id = out?.key?.id ?? out?.message_id ?? out?.id ?? null;
  return id === null || id === undefined ? null : String(id);
}

function renderTemplate(tpl: string, vars: Record<string, string>): string {
  return tpl.replace(
    /\{\{\s*(\w+)\s*\}\}|\{(\w+)\}/g,
    (match, a: string | undefined, b: string | undefined) => {
      const key = a ?? b ?? "";
      return Object.prototype.hasOwnProperty.call(vars, key) ? vars[key] : match;
    }
  );
}

/**
 * Reservation-based rate limiter. `wait()` claims the next send slot, so
 * concurrent workers never exceed the configured rate.
 */
class SlotLimiter {
  private nextAt = 0;
  private readonly intervalMs: number;

  constructor(ratePerSecond: number) {
    this.intervalMs = ratePerSecond > 0 ? 1000 / ratePerSecond : 0;
  }

  async wait(): Promise<void> {
    if (this.intervalMs <= 0) return;
    const now = Date.now();
    const slot = Math.max(now, this.nextAt);
    this.nextAt = slot + this.intervalMs;
    if (slot > now) await sleep(slot - now);
  }
}

/**
 * Cross-platform broadcast engine with throttling (global + per-platform),
 * concurrency, retries, opt-outs, checkpoint/resume and per-recipient results.
 * Accepts unified rich content (`{ image, caption, buttons }`, etc.) as well as
 * plain strings.
 */
export class BroadcastEngine extends EventEmitter {
  readonly bot: BroadcastBotLike;
  private readonly opts: BroadcastOptions;
  private optOuts = new Set<string>();

  constructor(bot: BroadcastBotLike, opts: BroadcastOptions = {}) {
    super();
    this.bot = bot;
    this.opts = { ratePerSecond: 5, maxRetries: 2, retryDelayMs: 500, dedupe: true, concurrency: 1, ...opts };
    if (this.opts.optOutFile) this.loadOptOuts(this.opts.optOutFile);
  }

  /** Emit without letting a user listener break broadcast internals. */
  private emitSafe(event: string, payload: unknown): void {
    try {
      this.emit(event, payload);
    } catch {}
  }

  private storageError(
    kind: "optout" | "checkpoint",
    action: "load" | "save",
    file: string,
    error: unknown
  ): void {
    const detail = String((error as Error)?.message || error);
    try {
      this.opts.logger?.warn?.("broadcast storage error", { kind, action, file, error: detail });
    } catch {}
    try {
      this.opts.onStorageError?.(error, { kind, action, file });
    } catch {}
    this.emitSafe("storage:error", { kind, action, file, error: detail });
  }

  private loadOptOuts(file: string): void {
    let raw: string;
    try {
      raw = fs.readFileSync(file, "utf8");
    } catch (error: any) {
      if (error && error.code === "ENOENT") return;
      this.storageError("optout", "load", file, error);
      return;
    }
    try {
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) throw new Error("opt-out file must contain a JSON array");
      for (const key of parsed) if (typeof key === "string" && key) this.optOuts.add(key);
    } catch (error) {
      this.storageError("optout", "load", file, error);
    }
  }

  private saveOptOuts(): void {
    const file = this.opts.optOutFile;
    if (!file) return;
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    try {
      fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
      fs.writeFileSync(tmp, JSON.stringify([...this.optOuts], null, 2));
      fs.renameSync(tmp, file);
    } catch (error) {
      try {
        fs.unlinkSync(tmp);
      } catch {}
      this.storageError("optout", "save", file, error);
    }
  }

  /** Record an opt-out for a chat. Persisted immediately when `optOutFile` is set. */
  optOut(platform: SessionPlatform | string, chatId: string): string {
    const key = optOutKey(String(platform), String(chatId));
    if (!this.optOuts.has(key)) {
      this.optOuts.add(key);
      this.saveOptOuts();
      this.emitSafe("optout", { platform: String(platform), chatId: String(chatId), key });
    }
    return key;
  }

  /** Remove an opt-out. Returns true when one existed. */
  optIn(platform: SessionPlatform | string, chatId: string): boolean {
    const had = this.optOuts.delete(optOutKey(String(platform), String(chatId)));
    if (had) this.saveOptOuts();
    return had;
  }

  isOptedOut(platform: SessionPlatform | string, chatId: string): boolean {
    return this.optOuts.has(optOutKey(String(platform), String(chatId)));
  }

  getOptOuts(): string[] {
    return [...this.optOuts];
  }

  /**
   * Listen to incoming messages and opt chats out automatically when they send
   * `/stop`, `/unsubscribe` or `stop`. Returns an unsubscribe function.
   */
  attach(bot: BroadcastBotLike = this.bot): () => void {
    if (!bot || typeof bot.on !== "function") return () => {};
    const listener = (msg: any) => {
      if (!msg || !msg.platform || !msg.chat || !msg.chat.id) return;
      const text = msg.message ? msg.message.text : msg.text;
      if (!isOptOutMessage(text, this.opts.optOutPatterns)) return;
      this.optOut(msg.platform, msg.chat.id);
      this.emitSafe("optout:message", msg);
    };
    bot.on("message", listener);
    return () => {
      if (typeof bot.off === "function") bot.off("message", listener);
    };
  }

  private async resolveContent(
    message: string | BroadcastMessage,
    recipient: BroadcastRecipient
  ): Promise<unknown> {
    const vars: Record<string, string> = {
      name: recipient.name ?? "",
      chatId: recipient.chatId,
      platform: recipient.platform,
      key: optOutKey(recipient.platform, recipient.chatId)
    };
    if (recipient.vars) {
      for (const [k, v] of Object.entries(recipient.vars)) vars[k] = String(v);
    }
    if (typeof message === "string") return renderTemplate(message, vars);
    if (message && typeof message === "object") {
      if (typeof message.render === "function") return await message.render(recipient);
      if (message.content !== undefined) {
        return typeof message.content === "string" ? renderTemplate(message.content, vars) : message.content;
      }
      return renderTemplate(message.text ?? "", vars);
    }
    return String(message ?? "");
  }

  private resolveSession(recipient: BroadcastRecipient): {
    sessionId?: string;
    adapter?: PlatformAdapter;
    reason?: string;
  } {
    let sessionId = recipient.sessionId;
    if (!sessionId && recipient.accountId) {
      sessionId = qualifySessionId(recipient.platform, recipient.accountId);
    }
    if (!sessionId) {
      let sessions: SessionInfo[];
      try {
        sessions = (this.bot.listSessions?.() || []).filter((s) => s.platform === recipient.platform);
      } catch {
        sessions = [];
      }
      const online = sessions.filter((s) => s.status === "online");
      const pool = online.length ? online : sessions;
      if (pool.length === 1) sessionId = pool[0].sessionId;
      else if (pool.length === 0) return { reason: "no_session" };
      else return { reason: "ambiguous_session" };
    }
    const adapter = this.bot.getSession(sessionId);
    if (!adapter) return { sessionId, reason: "no_session" };
    return { sessionId, adapter };
  }

  private loadCheckpoint(file: string, resume: boolean): Checkpoint | null {
    if (!resume) return null;
    let raw: string;
    try {
      raw = fs.readFileSync(file, "utf8");
    } catch (error: any) {
      if (error && error.code === "ENOENT") return null;
      this.storageError("checkpoint", "load", file, error);
      return null;
    }
    try {
      const parsed = JSON.parse(raw) as Checkpoint;
      if (
        !parsed ||
        typeof parsed !== "object" ||
        Array.isArray(parsed) ||
        !parsed.completed ||
        typeof parsed.completed !== "object" ||
        Array.isArray(parsed.completed)
      ) {
        throw new Error("invalid checkpoint file");
      }
      return parsed;
    } catch (error) {
      this.storageError("checkpoint", "load", file, error);
      return null;
    }
  }

  private saveCheckpoint(file: string, cp: Checkpoint, lastSaveAt: number): number {
    const now = Date.now();
    if (now - lastSaveAt < 150) return lastSaveAt;
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    try {
      cp.updatedAt = now;
      fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
      fs.writeFileSync(tmp, JSON.stringify(cp, null, 2));
      fs.renameSync(tmp, file);
    } catch (error) {
      try {
        fs.unlinkSync(tmp);
      } catch {}
      this.storageError("checkpoint", "save", file, error);
    }
    return now;
  }

  /**
   * Send one message to many recipients. Per-recipient failures never throw —
   * inspect the returned `results`.
   */
  async broadcast(
    recipients: BroadcastRecipient[],
    message: string | BroadcastMessage,
    overrides: BroadcastOptions = {}
  ): Promise<BroadcastResult> {
    const startedAt = Date.now();
    const opts: BroadcastOptions = { ...this.opts, ...overrides };
    const finite = (value: unknown, fallback: number): number => {
      const n = Number(value);
      return Number.isFinite(n) ? n : fallback;
    };
    const rate = Math.max(0, finite(opts.ratePerSecond ?? 5, 5));
    const maxRetries = Math.max(0, Math.trunc(finite(opts.maxRetries ?? 2, 2)));
    const retryDelayMs = Math.max(0, finite(opts.retryDelayMs ?? 500, 500));
    const concurrency = Math.min(50, Math.max(1, Math.trunc(finite(opts.concurrency ?? 1, 1))));
    const jobId = opts.jobId || `job-${startedAt}-${Math.random().toString(36).slice(2, 8)}`;

    // Dedupe recipients, keeping their order.
    const queue: BroadcastRecipient[] = [];
    const seen = new Set<string>();
    for (const raw of recipients || []) {
      if (!raw || !raw.platform || !raw.chatId) continue;
      const recipient: BroadcastRecipient = { ...raw, chatId: String(raw.chatId) };
      const key = optOutKey(recipient.platform, recipient.chatId);
      if (opts.dedupe !== false) {
        if (seen.has(key)) continue;
        seen.add(key);
      }
      queue.push(recipient);
    }
    const total = queue.length;

    // Checkpoint setup (resumable jobs).
    const stateFile = opts.stateFile;
    let checkpoint: Checkpoint | null = null;
    if (stateFile) {
      const existing = this.loadCheckpoint(stateFile, !!opts.resume);
      checkpoint = existing || { jobId, createdAt: startedAt, updatedAt: startedAt, completed: {} };
      if (!existing) {
        try {
          fs.mkdirSync(path.dirname(path.resolve(stateFile)), { recursive: true });
          fs.writeFileSync(stateFile, JSON.stringify(checkpoint, null, 2));
        } catch (error) {
          this.storageError("checkpoint", "save", stateFile, error);
        }
      }
    }
    let lastCheckpointSave = 0;
    const persistCheckpoint = (force = false): void => {
      if (!stateFile || !checkpoint) return;
      if (force) lastCheckpointSave = 0;
      lastCheckpointSave = this.saveCheckpoint(stateFile, checkpoint, lastCheckpointSave);
    };

    const globalLimiter = new SlotLimiter(rate);
    const platformLimiters = new Map<SessionPlatform, SlotLimiter>();
    for (const [platform, platformRate] of Object.entries(opts.platformRateLimits || {})) {
      if (typeof platformRate === "number") {
        platformLimiters.set(platform as SessionPlatform, new SlotLimiter(platformRate));
      }
    }
    const limiterFor = (platform: SessionPlatform): SlotLimiter =>
      platformLimiters.get(platform) || globalLimiter;

    const results: Array<BroadcastItemResult | undefined> = new Array(total);
    let sent = 0;
    let failed = 0;
    let skipped = 0;
    let cursor = 0;
    let stopFlag = false;
    let fatal: unknown;

    const finish = (index: number, result: BroadcastItemResult, cpKey?: string): void => {
      results[index] = result;
      if (result.status === "sent") sent++;
      else if (result.status === "failed") failed++;
      else skipped++;
      if (checkpoint && cpKey && !result.resumed) {
        checkpoint.completed[cpKey] = {
          status: result.status,
          attempts: result.attempts,
          ...(result.messageId !== undefined ? { messageId: result.messageId } : {}),
          ...(result.reason ? { reason: result.reason } : {}),
          ...(result.error ? { error: result.error } : {}),
          at: Date.now()
        };
        persistCheckpoint();
      }
      const progress: BroadcastProgress = { index, total, result, sent, failed, skipped };
      try {
        opts.onProgress?.(progress);
      } catch {}
      this.emitSafe("progress", progress);
      if (result.status === "failed" && opts.stopOnError) stopFlag = true;
    };

    const processOne = async (index: number): Promise<void> => {
      const recipient = queue[index];
      const key = optOutKey(recipient.platform, recipient.chatId);
      const base = { platform: recipient.platform, chatId: recipient.chatId };

      // Resume: skip items already completed in a previous run.
      if (checkpoint && opts.resume) {
        const done = checkpoint.completed[key];
        if (done && (done.status === "sent" || done.status === "skipped")) {
          finish(index, {
            ...base,
            status: done.status,
            attempts: done.attempts || 0,
            ...(done.messageId !== undefined ? { messageId: done.messageId } : {}),
            ...(done.reason ? { reason: done.reason } : {}),
            resumed: true
          });
          return;
        }
      }

      if (this.optOuts.has(key)) {
        finish(index, { ...base, status: "skipped", attempts: 0, reason: "opted_out" }, key);
        return;
      }

      const resolved = this.resolveSession(recipient);
      if (!resolved.adapter) {
        finish(
          index,
          {
            ...base,
            ...(resolved.sessionId ? { sessionId: resolved.sessionId } : {}),
            status: "skipped",
            attempts: 0,
            reason: resolved.reason || "no_session"
          },
          key
        );
        return;
      }

      let content: unknown;
      try {
        content = await this.resolveContent(message, recipient);
      } catch (e: any) {
        finish(
          index,
          {
            ...base,
            sessionId: resolved.sessionId,
            status: "failed",
            attempts: 0,
            error: "render: " + String(e?.message || e)
          },
          key
        );
        return;
      }

      const maxAttempts = 1 + maxRetries;
      let attempts = 0;
      let messageId: string | null = null;
      let lastError: unknown;
      const limiter = limiterFor(recipient.platform);
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        attempts = attempt;
        await limiter.wait();
        try {
          const out = await resolved.adapter.sendMessage(recipient.chatId, content);
          messageId = extractMessageId(out);
          lastError = undefined;
          break;
        } catch (e: any) {
          lastError = e;
          if (attempt < maxAttempts && retryDelayMs > 0) {
            await sleep(retryDelayMs * Math.pow(2, attempt - 1));
          }
        }
      }

      if (lastError === undefined) {
        finish(index, { ...base, sessionId: resolved.sessionId, status: "sent", attempts, messageId }, key);
      } else {
        finish(
          index,
          {
            ...base,
            sessionId: resolved.sessionId,
            status: "failed",
            attempts,
            error: String((lastError as any)?.message || lastError)
          },
          key
        );
      }
    };

    try {
      const workers: Promise<void>[] = [];
      for (let w = 0; w < Math.min(concurrency, Math.max(1, total)); w++) {
        workers.push(
          (async () => {
            while (!stopFlag && !fatal) {
              const i = cursor++;
              if (i >= total) break;
              await processOne(i);
            }
          })()
        );
      }
      await Promise.all(workers);
    } catch (e) {
      fatal = e;
    }
    if (fatal) throw fatal;

    // Include jobs completed before a crash that were not in this queue? No —
    // results cover this queue; resumed entries are flagged.
    const finalResults = results.filter((r): r is BroadcastItemResult => !!r);
    persistCheckpoint(true);
    opts.logger?.info?.("broadcast finished", {
      jobId: checkpoint?.jobId || jobId,
      total,
      sent,
      failed,
      skipped,
      durationMs: Date.now() - startedAt
    });

    const finishedAt = Date.now();
    return {
      total,
      sent,
      failed,
      skipped,
      results: finalResults,
      startedAt,
      finishedAt,
      durationMs: finishedAt - startedAt,
      jobId: checkpoint?.jobId || jobId
    };
  }
}

export function createBroadcastEngine(bot: BroadcastBotLike, opts: BroadcastOptions = {}): BroadcastEngine {
  return new BroadcastEngine(bot, opts);
}
