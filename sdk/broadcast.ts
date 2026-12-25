import fs from "node:fs";
import path from "node:path";
import { EventEmitter } from "node:events";
import type { PlatformAdapter, SessionInfo, SessionPlatform } from "./session-types.js";
import { qualifySessionId } from "./session-types.js";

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
}

export interface BroadcastOptions {
  /** Messages per second (default 5; 0 disables throttling). */
  ratePerSecond?: number;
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
}

/** Anything bot-shaped: `AkanoBot`, or a stub with `getSession` / `listSessions`. */
export interface BroadcastBotLike {
  getSession(sessionId: string): PlatformAdapter | null;
  listSessions(): SessionInfo[];
  on?(event: string, listener: (...args: any[]) => void): unknown;
  off?(event: string, listener: (...args: any[]) => void): unknown;
}

const DEFAULT_OPT_OUT: RegExp[] = [/^\/(stop|unsubscribe|optout|opt-out)$/i, /^stop$/i];

/** True when a message text is an unsubscribe request. */
export function isOptOutMessage(text: unknown, patterns: RegExp[] = DEFAULT_OPT_OUT): boolean {
  const t = String(text == null ? "" : text).trim();
  if (!t) return false;
  return patterns.some((re) => {
    try {
      return re.test(t);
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
  return tpl.replace(/\{\{\s*(\w+)\s*\}\}|\{(\w+)\}/g, (match, a: string | undefined, b: string | undefined) => {
    const key = a ?? b ?? "";
    return Object.prototype.hasOwnProperty.call(vars, key) ? vars[key] : match;
  });
}

/**
 * Cross-platform broadcast engine with throttling, retries, opt-out list and
 * per-recipient results.
 *
 * ```js
 * const broadcast = bot.createBroadcast({ ratePerSecond: 8, optOutFile: "./data/optouts.json" })
 * broadcast.attach() // auto opt-out on "/stop"
 * const result = await broadcast.broadcast(
 *   [{ platform: "telegram", chatId: "123", name: "Ada" }],
 *   "Hi {name}, we shipped v2!"
 * )
 * ```
 */
export class BroadcastEngine extends EventEmitter {
  readonly bot: BroadcastBotLike;
  private readonly opts: BroadcastOptions;
  private optOuts = new Set<string>();
  private lastSendAt = 0;

  constructor(bot: BroadcastBotLike, opts: BroadcastOptions = {}) {
    super();
    this.bot = bot;
    this.opts = { ratePerSecond: 5, maxRetries: 2, retryDelayMs: 500, dedupe: true, ...opts };
    if (this.opts.optOutFile) this.loadOptOuts(this.opts.optOutFile);
  }

  private loadOptOuts(file: string): void {
    try {
      const raw = JSON.parse(fs.readFileSync(file, "utf8"));
      if (Array.isArray(raw)) {
        for (const key of raw) if (typeof key === "string" && key) this.optOuts.add(key);
      }
    } catch {}
  }

  private saveOptOuts(): void {
    const file = this.opts.optOutFile;
    if (!file) return;
    try {
      fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
      const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify([...this.optOuts], null, 2));
      fs.renameSync(tmp, file);
    } catch {}
  }

  /** Record an opt-out for a chat. Persisted immediately when `optOutFile` is set. */
  optOut(platform: SessionPlatform | string, chatId: string): string {
    const key = optOutKey(String(platform), String(chatId));
    if (!this.optOuts.has(key)) {
      this.optOuts.add(key);
      this.saveOptOuts();
      this.emit("optout", { platform: String(platform), chatId: String(chatId), key });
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
      this.emit("optout:message", msg);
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

  private resolveSession(recipient: BroadcastRecipient): { sessionId?: string; adapter?: PlatformAdapter; reason?: string } {
    let sessionId = recipient.sessionId;
    if (!sessionId && recipient.accountId) {
      sessionId = qualifySessionId(recipient.platform, recipient.accountId);
    }
    if (!sessionId) {
      let sessions: SessionInfo[] = [];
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

  private async throttle(ratePerSecond: number): Promise<void> {
    if (!ratePerSecond || ratePerSecond <= 0) return;
    const interval = 1000 / ratePerSecond;
    const now = Date.now();
    const wait = Math.max(0, interval - (now - this.lastSendAt));
    if (wait > 0) await sleep(wait);
    this.lastSendAt = Date.now();
  }

  /**
   * Send one message to many recipients. Never throws for per-recipient
   * failures — inspect the returned `results` instead.
   */
  async broadcast(
    recipients: BroadcastRecipient[],
    message: string | BroadcastMessage,
    overrides: BroadcastOptions = {}
  ): Promise<BroadcastResult> {
    const startedAt = Date.now();
    const opts: BroadcastOptions = { ...this.opts, ...overrides };
    const rate = opts.ratePerSecond ?? 5;
    const maxRetries = Math.max(0, opts.maxRetries ?? 2);
    const retryDelayMs = Math.max(0, opts.retryDelayMs ?? 500);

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
    const results: BroadcastItemResult[] = [];
    let sent = 0;
    let failed = 0;
    let skipped = 0;

    const finish = (index: number, result: BroadcastItemResult): void => {
      results.push(result);
      if (result.status === "sent") sent++;
      else if (result.status === "failed") failed++;
      else skipped++;
      try {
        opts.onProgress?.({ index, total, result, sent, failed, skipped });
      } catch {}
      this.emit("progress", { index, total, result, sent, failed, skipped });
    };

    for (let i = 0; i < queue.length; i++) {
      const recipient = queue[i];
      if (this.optOuts.has(optOutKey(recipient.platform, recipient.chatId))) {
        finish(i, {
          platform: recipient.platform,
          chatId: recipient.chatId,
          ...(recipient.sessionId ? { sessionId: recipient.sessionId } : {}),
          status: "skipped",
          attempts: 0,
          reason: "opted_out"
        });
        continue;
      }

      const resolved = this.resolveSession(recipient);
      if (!resolved.adapter) {
        finish(i, {
          platform: recipient.platform,
          chatId: recipient.chatId,
          ...(resolved.sessionId ? { sessionId: resolved.sessionId } : {}),
          status: "skipped",
          attempts: 0,
          reason: resolved.reason || "no_session"
        });
        continue;
      }

      let content: unknown;
      try {
        content = await this.resolveContent(message, recipient);
      } catch (e: any) {
        finish(i, {
          platform: recipient.platform,
          chatId: recipient.chatId,
          sessionId: resolved.sessionId,
          status: "failed",
          attempts: 0,
          error: "render: " + String(e?.message || e)
        });
        if (opts.stopOnError) break;
        continue;
      }

      const maxAttempts = 1 + maxRetries;
      let attempts = 0;
      let messageId: string | null = null;
      let lastError: unknown;
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        attempts = attempt;
        await this.throttle(rate);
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
        finish(i, {
          platform: recipient.platform,
          chatId: recipient.chatId,
          sessionId: resolved.sessionId,
          status: "sent",
          attempts,
          messageId
        });
      } else {
        finish(i, {
          platform: recipient.platform,
          chatId: recipient.chatId,
          sessionId: resolved.sessionId,
          status: "failed",
          attempts,
          error: String((lastError as any)?.message || lastError)
        });
        if (opts.stopOnError) break;
      }
    }

    const finishedAt = Date.now();
    return {
      total,
      sent,
      failed,
      skipped,
      results,
      startedAt,
      finishedAt,
      durationMs: finishedAt - startedAt
    };
  }
}

export function createBroadcastEngine(bot: BroadcastBotLike, opts: BroadcastOptions = {}): BroadcastEngine {
  return new BroadcastEngine(bot, opts);
}
