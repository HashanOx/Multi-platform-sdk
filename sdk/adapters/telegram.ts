import crypto from "node:crypto";
import { Bot, InputFile } from "grammy";
import { getProxyAgent, fetchViaProxy, fetchWithRetry } from "../common/proxy.js";
import { boundedGet, boundedSet } from "../common/lru.js";
import { need } from "../loader.js";
import type { SessionPlatform, SessionOptions } from "../session-types.js";
import { BaseAdapter } from "./base.js";
import type { IncomingMessageFields, IncomingMedia, IncomingMediaKind, DownloadedMedia } from "../message.js";
import { chatTypeOf, textOf } from "../message.js";
import { scheduleTyping } from "../actions.js";
import { headerOf } from "../webhook.js";
import {
  isUnifiedContent,
  normalizeContent,
  buildTelegramContent,
  resolveMediaBuffer,
  parseSelectCallback
} from "../content.js";
import type { MediaSource } from "../content.js";
import type { SyncCommand } from "../commands/sync.js";
import type { WebhookRequest, WebhookResponse } from "../webhook.js";

export interface TelegramWebhookOptions {
  /** Public HTTPS URL Telegram should POST updates to (`setWebhook`). */
  url?: string;
  /** Secret token checked against `X-Telegram-Bot-Api-Secret-Token`. */
  secret?: string;
  /** Call `setWebhook` on connect (default `true` when `url` is set). */
  autoSet?: boolean;
  allowedUpdates?: string[];
  dropPendingUpdates?: boolean;
}

/** Options passed to `@grammyjs/auto-retry` for Telegram API calls. */
export interface TelegramAutoRetryOptions {
  /** Maximum number of retries per request (adapter default: `3`; grammY's own default is unlimited). */
  maxRetryAttempts?: number;
  /** Do not wait longer than this many seconds for a retry (adapter default: `60`). */
  maxDelaySeconds?: number;
  /** Rethrow HTTP/network errors instead of retrying them. */
  rethrowHttpErrors?: boolean;
  /** Rethrow 5xx API errors instead of retrying them. */
  rethrowInternalServerErrors?: boolean;
}

/** Bounded defaults so a Telegram outage cannot hang API calls indefinitely. */
const DEFAULT_TELEGRAM_AUTO_RETRY: TelegramAutoRetryOptions = {
  maxRetryAttempts: 3,
  maxDelaySeconds: 60
};

const TG_MEDIA_FIELDS: Array<[string, IncomingMediaKind]> = [
  ["video", "video"],
  ["animation", "video"],
  ["video_note", "video"],
  ["audio", "audio"],
  ["voice", "audio"],
  ["document", "document"],
  ["sticker", "sticker"]
];

/** Extract normalized media metadata from a Telegram update context. */
export function extractTelegramMedia(ctx: any): IncomingMedia | undefined {
  const m = ctx && (ctx.message || ctx.channelPost || ctx.channel_post || ctx.msg);
  if (!m || typeof m !== "object") return undefined;
  if (Array.isArray(m.photo) && m.photo.length) {
    const p = m.photo[m.photo.length - 1] || {};
    return {
      kind: "image",
      ...(p.file_id ? { id: String(p.file_id) } : {}),
      ...(typeof p.file_size === "number" ? { size: p.file_size } : {})
    };
  }
  for (const [field, kind] of TG_MEDIA_FIELDS) {
    const obj = m[field];
    if (!obj || typeof obj !== "object") continue;
    return {
      kind,
      ...(obj.file_id ? { id: String(obj.file_id) } : {}),
      ...(obj.mime_type ? { mime: String(obj.mime_type) } : {}),
      ...(obj.file_name ? { filename: String(obj.file_name) } : {}),
      ...(typeof obj.file_size === "number" ? { size: obj.file_size } : {})
    };
  }
  return undefined;
}

export class TelegramAdapter extends BaseAdapter {
  readonly platform: SessionPlatform = "telegram";
  readonly sessionId: string;
  readonly accountId: string;

  private bot: Bot | null = null;
  private token: string = "";
  private initialized = false;
  private polling = false;
  private readonly webhookMode: boolean;
  private readonly webhook: TelegramWebhookOptions;
  private readonly botInfo?: Record<string, unknown>;
  private readonly proxy?: string;
  private readonly autoRetry?: boolean | TelegramAutoRetryOptions;
  private readonly lastSent = new Map<string, number>();
  private meId: string | null = null;

  constructor(sessionId: string, accountId: string, opts: Partial<SessionOptions> = {}) {
    super();
    this.sessionId = sessionId;
    this.accountId = accountId;
    this.token = String(opts.token || "");
    const rawWh: unknown = opts.webhook;
    const whObj: TelegramWebhookOptions =
      rawWh && typeof rawWh === "object" ? (rawWh as TelegramWebhookOptions) : {};
    this.webhookMode = opts.mode === "webhook" || rawWh === true || !!rawWh || !!(opts.webhookUrl as string);
    this.webhook = {
      url: String(whObj.url || opts.webhookUrl || ""),
      secret: String(whObj.secret || opts.webhookSecret || ""),
      autoSet: whObj.autoSet !== false,
      ...(whObj.allowedUpdates ? { allowedUpdates: whObj.allowedUpdates } : {}),
      dropPendingUpdates: !!whObj.dropPendingUpdates
    };
    if (opts.botInfo && typeof opts.botInfo === "object") {
      this.botInfo = opts.botInfo as Record<string, unknown>;
    }
    if (typeof opts.proxy === "string" && opts.proxy) this.proxy = opts.proxy;
    if (opts.autoRetry !== undefined) this.autoRetry = opts.autoRetry as boolean | TelegramAutoRetryOptions;
  }

  /** True when this adapter receives updates through HTTP webhooks instead of polling. */
  get isWebhookMode(): boolean {
    return this.webhookMode;
  }

  private rememberSent(chatId: string, result: any): void {
    const id = result && typeof result === "object" ? result.message_id : undefined;
    if (typeof id === "number") boundedSet(this.lastSent, chatId, id);
  }

  async initialize(): Promise<void> {
    if (this.initialized) return;
    if (!this.token) throw new Error(`Telegram token required for ${this.sessionId}`);
    const proxyAgent = getProxyAgent("https://api.telegram.org", this.proxy ? { proxy: this.proxy } : {});
    const botConfig: Record<string, unknown> = {};
    if (this.botInfo) botConfig.botInfo = this.botInfo;
    if (proxyAgent) botConfig.client = { baseFetchConfig: { agent: proxyAgent } };
    const bot = new Bot(this.token, Object.keys(botConfig).length ? (botConfig as any) : undefined);
    // Retry 429 (rate limit) and 5xx API responses automatically unless disabled.
    if (this.autoRetry !== false) {
      try {
        const { autoRetry } = need("@grammyjs/auto-retry");
        if (typeof autoRetry === "function" && bot.api && bot.api.config) {
          const custom = typeof this.autoRetry === "object" && this.autoRetry ? this.autoRetry : {};
          bot.api.config.use(autoRetry({ ...DEFAULT_TELEGRAM_AUTO_RETRY, ...custom }));
        }
      } catch {}
    }
    this.bot = bot;

    const onUpdate = (ctx: any) => {
      if (!this.ownershipAllowed()) return;
      try {
        this.handleUpdate(ctx);
      } catch (e: any) {
        this.emitEvent("error", { message: "normalize: " + String(e?.message || e) });
      }
    };
    bot.on("message", onUpdate);
    bot.on("channel_post", onUpdate);
    bot.on("callback_query", (ctx: any) => {
      if (!this.ownershipAllowed()) return;
      try {
        this.handleCallbackQuery(ctx);
      } catch (e: any) {
        this.emitEvent("error", { message: "callback: " + String(e?.message || e) });
      }
    });
    bot.on("edited_message", (ctx: any) => {
      if (!this.ownershipAllowed()) return;
      this.emitEvent("message_update", ctx);
    });
    bot.catch((err: unknown) => {
      const message = String((err as Error)?.message || err);
      this.emitEvent("error", { message });
    });

    this.initialized = true;
  }

  private handleUpdate(ctx: any): void {
    if (!this.ownershipAllowed()) return;
    const m = ctx.message || ctx.channelPost || ctx.channel_post || ctx.msg;
    if (!m) return;
    const chat = ctx.chat || m.chat || {};
    const from = ctx.from || m.from || m.sender_chat || { id: chat.id };
    if (from.is_bot) return;
    const chatId = String(chat.id ?? "");
    const msgId = String(m.message_id ?? "");
    const api = ctx.api || this.bot?.api;
    const adapter = this;
    const messageIdNum = Number(msgId);

    const editTarget = (opts?: unknown): number => {
      if (typeof opts === "string" || typeof opts === "number") return Number(opts);
      if (opts && typeof opts === "object" && (opts as any).messageId !== undefined) {
        return Number((opts as any).messageId);
      }
      return boundedGet(adapter.lastSent, chatId) ?? messageIdNum;
    };
    const editExtra = (opts?: unknown): Record<string, unknown> => {
      if (!opts || typeof opts !== "object") return {};
      const { messageId: _ignored, ...rest } = opts as Record<string, unknown>;
      return rest;
    };

    const msg: IncomingMessageFields = {
      chat: {
        id: chatId,
        type: chatTypeOf(chat.type),
        ...(chat.title
          ? { name: String(chat.title) }
          : chat.first_name
            ? { name: String(chat.first_name) }
            : {})
      },
      sender: {
        id: String(from.id ?? ""),
        name: String(from.first_name || from.username || "User"),
        ...(from.username ? { username: String(from.username) } : {})
      },
      message: {
        id: msgId,
        text: String(m.text ?? m.caption ?? ""),
        timestamp: Number(m.date ? m.date * 1000 : Date.now())
      },
      reply: async (content: unknown, opts?: unknown) => {
        adapter.assertOutboundAllowed();
        if (isUnifiedContent(content)) {
          const merged =
            (content.replyTo === undefined || content.replyTo === true) && msgId
              ? { ...content, replyTo: msgId }
              : content;
          return adapter.sendContent(chatId, merged, opts);
        }
        try {
          if (typeof ctx.reply === "function") {
            const r = await ctx.reply(textOf(content), (opts as any) || undefined);
            adapter.rememberSent(chatId, r);
            return r;
          }
        } catch {}
        return adapter.sendMessage(chatId, content, opts);
      },
      send: (content: unknown, opts?: unknown) => {
        adapter.assertOutboundAllowed();
        return adapter.sendMessage(
          chatId,
          isUnifiedContent(content) && content.replyTo === true && msgId
            ? { ...content, replyTo: msgId }
            : content,
          opts
        );
      },
      edit: async (content: unknown, opts?: unknown) => {
        adapter.assertOutboundAllowed();
        if (!api) return undefined;
        try {
          const normalized = normalizeContent(content, "telegram");
          const editOpts = {
            ...editExtra(opts),
            ...(normalized.parseMode ? { parse_mode: normalized.parseMode } : {})
          };
          return await api.editMessageText(
            chatId,
            editTarget(opts),
            normalized.text || normalized.caption || textOf(content),
            editOpts
          );
        } catch {
          return undefined;
        }
      },
      react: async (emoji: string) => {
        adapter.assertOutboundAllowed();
        try {
          if (typeof ctx.react === "function") return await ctx.react(emoji);
        } catch {}
        return undefined;
      },
      delete: async (messageId?: string) => {
        adapter.assertOutboundAllowed();
        try {
          if (api) return await api.deleteMessage(chatId, messageId ? Number(messageId) : Number(msgId));
        } catch {}
        return undefined;
      },
      typing: async (durationMs?: number) => {
        adapter.assertOutboundAllowed();
        if (!api) return undefined;
        const fire = () => {
          if (!adapter.ownershipAllowed("send")) return undefined;
          return api.sendChatAction(chatId, "typing");
        };
        let first: unknown;
        try {
          first = await fire();
        } catch {}
        const loop = scheduleTyping(fire, durationMs);
        return loop ? { sent: true, loop } : first;
      },
      // Telegram Bot API has no read-receipt endpoint for regular chats; best-effort no-op.
      read: async () => undefined,
      forward: async (targetChatId: string) => {
        adapter.assertOutboundAllowed();
        if (!api) return undefined;
        try {
          const r = await api.forwardMessage(String(targetChatId), chatId, Number(msgId));
          adapter.rememberSent(String(targetChatId), r);
          return r;
        } catch {
          return undefined;
        }
      },
      ...(extractTelegramMedia(ctx) ? { media: extractTelegramMedia(ctx) } : {}),
      download: async (): Promise<DownloadedMedia | null> => {
        const media = extractTelegramMedia(ctx);
        if (!media || !media.id) return null;
        const buffer = await adapter.downloadFile(String(media.id));
        if (!buffer) return null;
        return {
          buffer,
          ...(media.mime ? { mime: media.mime } : {}),
          ...(media.filename ? { filename: media.filename } : {})
        };
      },
      raw: ctx
    };
    this.emitMessage(msg);
  }

  private handleCallbackQuery(ctx: any): void {
    if (!this.ownershipAllowed()) return;
    const query = ctx.callbackQuery || {};
    const data = String(query.data || "");
    if (!data) return;
    const from = ctx.from || query.from || {};
    if (from.is_bot) return;
    const message = query.message || {};
    const chat = ctx.chat || message.chat || {};
    const chatId = String(chat.id ?? "");
    const rawMessageId = message.message_id;
    const messageId = rawMessageId !== undefined && rawMessageId !== null ? String(rawMessageId) : undefined;
    const api = this.bot?.api || ctx.api;
    const adapter = this;

    try {
      if (api && typeof api.answerCallbackQuery === "function" && query.id !== undefined) {
        const answer = api.answerCallbackQuery(String(query.id));
        if (answer && typeof answer.catch === "function") answer.catch(() => {});
      } else {
        const answer = ctx.answerCallbackQuery?.(undefined);
        if (answer && typeof answer.catch === "function") answer.catch(() => {});
      }
    } catch {}

    const selected = parseSelectCallback(data);
    const send = (content: unknown, opts?: unknown) => {
      adapter.assertOutboundAllowed();
      return adapter.sendMessage(chatId, content, opts);
    };
    const edit = async (content: unknown, opts?: unknown) => {
      adapter.assertOutboundAllowed();
      if (!api || messageId === undefined) return undefined;
      try {
        const normalized = normalizeContent(content, "telegram");
        const extra = opts && typeof opts === "object" ? (opts as Record<string, unknown>) : {};
        return await api.editMessageText(
          chatId,
          Number(messageId),
          normalized.text || normalized.caption || textOf(content),
          { ...extra, ...(normalized.parseMode ? { parse_mode: normalized.parseMode } : {}) }
        );
      } catch {
        return undefined;
      }
    };
    const remove = async (override?: string) => {
      adapter.assertOutboundAllowed();
      if (!api || (messageId === undefined && !override)) return undefined;
      try {
        return await api.deleteMessage(chatId, Number(override || messageId));
      } catch {
        return undefined;
      }
    };
    const chatInfo = {
      id: chatId,
      type: chatTypeOf(chat.type),
      ...(chat.title
        ? { name: String(chat.title) }
        : chat.first_name
          ? { name: String(chat.first_name) }
          : {})
    };
    const sender = {
      id: String(from.id ?? ""),
      name: String(from.first_name || from.username || "User"),
      ...(from.username ? { username: String(from.username) } : {})
    };

    this.emitInteraction({
      kind: selected ? "select" : "button",
      id: selected ? selected.selectId : data,
      value: selected ? selected.value : data,
      ...(selected ? { values: [selected.value] } : {}),
      ...(messageId !== undefined ? { messageId } : {}),
      chat: chatInfo,
      sender,
      reply: send,
      send,
      edit,
      delete: remove,
      raw: ctx
    });
  }

  async connect(): Promise<void> {
    if (this.status === "online") return;
    if (!this.bot) await this.initialize();
    if (!this.bot) throw new Error("Telegram bot not initialized");
    this.setStatus("connecting");

    if (this.webhookMode) {
      try {
        if (!this.bot.isInited()) await this.bot.init();
        if (this.webhook.url && this.webhook.autoSet) {
          await this.bot.api.setWebhook(this.webhook.url, {
            ...(this.webhook.secret ? { secret_token: this.webhook.secret } : {}),
            ...(this.webhook.allowedUpdates ? { allowed_updates: this.webhook.allowedUpdates } : {}),
            ...(this.webhook.dropPendingUpdates ? { drop_pending_updates: true } : {})
          } as any);
        }
      } catch (e: any) {
        const msg = String(e?.message || e);
        this.setStatus("failed", msg);
        throw e;
      }
      if (this.status === "connecting" || this.status === "starting" || this.status === "reconnecting") {
        this.setStatus("online");
      }
      this.emitEvent("ready", { message: "telegram webhook ready" });
      return;
    }

    try {
      await this.bot.init();
    } catch (e: any) {
      const msg = String(e?.message || e);
      this.setStatus("failed", msg);
      throw e;
    }
    if (this.status === "connecting" || this.status === "starting") {
      this.setStatus("online");
    }
    this.emitEvent("ready", { message: "telegram polling started" });

    // bot.start() resolves only when polling stops, so run it in the background.
    if (!this.polling) {
      this.polling = true;
      const startedBot = this.bot;
      startedBot
        .start({ onStart: () => {} })
        .catch((e: any) => {
          // Ignore failures from an old bot after a reconnect replaced it.
          if (this.bot !== startedBot) return;
          const msg = String(e?.message || e);
          if (this.status === "online" || this.status === "connecting") this.setStatus("failed", msg);
          this.emitEvent("error", { message: "telegram polling: " + msg });
        })
        .finally(() => {
          // Never let a stale polling run clear the flag for a newer bot.
          if (this.bot === startedBot) this.polling = false;
        });
    }
  }

  /**
   * Process one webhook POST (used by `WebhookServer` / `bot.handleWebhookRequest`).
   * Verifies the secret token when configured and feeds the update to grammY.
   */
  async handleWebhook(req: WebhookRequest): Promise<WebhookResponse> {
    if (!this.ownershipAllowed()) return { status: 200, body: { ok: true } };
    if (!this.bot) await this.initialize();
    if (!this.bot) return { status: 503, body: { ok: false, error: "telegram not initialized" } };

    if (this.webhook.secret) {
      const got = headerOf(req.headers, "x-telegram-bot-api-secret-token");
      const expectedHash = crypto.createHash("sha256").update(this.webhook.secret).digest();
      const gotHash = crypto
        .createHash("sha256")
        .update(got || "")
        .digest();
      if (!got || !crypto.timingSafeEqual(expectedHash, gotHash)) {
        return { status: 401, body: { ok: false, error: "invalid secret token" } };
      }
    }

    let update: any;
    if (typeof req.body === "string" || Buffer.isBuffer(req.body)) {
      try {
        update = JSON.parse(String(req.body));
      } catch {
        return { status: 400, body: { ok: false, error: "invalid json" } };
      }
    } else if (req.body && typeof req.body === "object") {
      update = req.body;
    } else {
      return { status: 400, body: { ok: false, error: "empty body" } };
    }
    if (!update || typeof update !== "object" || update.update_id === undefined) {
      return { status: 400, body: { ok: false, error: "invalid update" } };
    }

    if (!this.bot.isInited()) {
      try {
        await this.bot.init();
      } catch (e: any) {
        return {
          status: 503,
          body: { ok: false, error: "telegram not initialized: " + String(e?.message || e) }
        };
      }
    }
    try {
      await this.bot.handleUpdate(update);
    } catch (e: any) {
      this.emitEvent("error", { message: "webhook: " + String(e?.message || e) });
    }
    return { status: 200, body: { ok: true } };
  }

  async disconnect(): Promise<void> {
    this.setStatus("stopping");
    try {
      if (this.bot && this.polling) await this.bot.stop();
    } catch {}
    this.polling = false;
    this.bot = null;
    this.initialized = false;
    this.setStatus("stopped");
  }

  async destroy(): Promise<void> {
    await this.disconnect();
    this.bot = null;
    this.initialized = false;
    this.removeAllListeners();
  }

  private toTelegramMedia(source: MediaSource, filename?: string): string | InputFile {
    const resolved = resolveMediaBuffer(source);
    if (resolved.url) return resolved.url;
    return new InputFile(resolved.buffer as Buffer, filename || resolved.filename);
  }

  /** Send unified rich content (text/markdown/media/buttons/poll). */
  async sendContent(chatId: string, content: unknown, opts?: unknown): Promise<unknown> {
    this.assertOutboundAllowed();
    if (!this.bot) throw new Error("Telegram not connected");
    const c = normalizeContent(content, "telegram");
    const payload = buildTelegramContent(String(chatId), c);
    const extra = {
      ...payload.extra,
      ...(opts && typeof opts === "object" ? (opts as Record<string, unknown>) : {})
    } as Record<string, unknown>;
    const api = this.bot.api as any;
    let result: any;
    if (payload.method === "sendPoll") {
      result = await api.sendPoll(payload.chatId, payload.question || "", payload.options || [], extra);
    } else if (payload.method === "sendMessage") {
      result = await api.sendMessage(
        payload.chatId,
        payload.text || "",
        Object.keys(extra).length ? extra : undefined
      );
    } else {
      const media = this.toTelegramMedia(payload.media as MediaSource, payload.filename);
      const params: Record<string, unknown> = {
        ...(payload.caption ? { caption: payload.caption } : {}),
        ...extra
      };
      result = await api[payload.method](payload.chatId, media, params);
    }
    this.rememberSent(payload.chatId, result);
    return result;
  }

  async sendMessage(chatId: string, content: unknown, opts?: unknown): Promise<unknown> {
    this.assertOutboundAllowed();
    if (!this.bot) throw new Error("Telegram not connected");
    if (isUnifiedContent(content)) return this.sendContent(chatId, content, opts);
    const extra = opts && typeof opts === "object" ? (opts as any) : undefined;
    const result = await this.bot.api.sendMessage(String(chatId), textOf(content), extra);
    this.rememberSent(String(chatId), result);
    return result;
  }

  /** Push the bot command menu to Telegram (`setMyCommands`). */
  async syncCommands(commands: SyncCommand[]): Promise<{ count: number }> {
    this.assertOutboundAllowed();
    if (!this.bot) await this.initialize();
    if (!this.bot) throw new Error("Telegram not connected");
    const payload = (commands || []).map((c) => ({
      command: String(c.name).toLowerCase(),
      description: String(c.description || c.name).slice(0, 256)
    }));
    await (this.bot.api as any).setMyCommands(payload);
    return { count: payload.length };
  }

  getCapabilities(): string[] {
    return [
      "sendMessage",
      "sendPhoto",
      "sendVideo",
      "sendDocument",
      "sendContent",
      "setMyCommands",
      "syncCommands",
      "download",
      "polls",
      "callbacks",
      "selects",
      "interactions",
      this.webhookMode ? "webhook" : "polling"
    ];
  }

  get botInstance(): Bot | null {
    return this.bot;
  }

  /** grammY Api instance for advanced/raw Telegram API calls. */
  get api(): any {
    return this.bot ? (this.bot.api as any) : null;
  }

  private async requireApi(): Promise<any> {
    this.assertOutboundAllowed();
    if (!this.bot) await this.initialize();
    if (!this.bot) throw new Error("Telegram not connected");
    return this.bot.api as any;
  }

  /** True when the bot is an administrator/creator in the chat. */
  async isBotAdmin(chatId: string): Promise<boolean> {
    try {
      const api = await this.requireApi();
      if (!this.meId) {
        const me = await api.getMe();
        if (me && me.id !== undefined) this.meId = String(me.id);
      }
      if (!this.meId) return false;
      const member = await api.getChatMember(String(chatId), this.meId);
      const status = String((member && member.status) || "").toLowerCase();
      return status === "administrator" || status === "creator";
    } catch {
      return false;
    }
  }

  /** Download a Telegram file by `file_id` into a Buffer. */
  async downloadFile(fileId: string): Promise<Buffer | null> {
    try {
      const api = await this.requireApi();
      if (typeof api.getFile !== "function") return null;
      const file = await api.getFile(String(fileId));
      const filePath = file && file.file_path;
      if (!filePath) return null;
      const url = `https://api.telegram.org/file/bot${this.token}/${filePath}`;
      const proxyAgent = getProxyAgent("https://api.telegram.org", this.proxy ? { proxy: this.proxy } : {});
      const attempts = 3;
      for (let attempt = 1; attempt <= attempts; attempt++) {
        try {
          const res = proxyAgent
            ? await fetchViaProxy(url, { agent: proxyAgent, timeoutMs: 60000 })
            : await fetchWithRetry(url, {}, { attempts: 1, timeoutMs: 60000 });
          if (!res || !res.ok) {
            const status = Number((res as any)?.status);
            const retryable = status === 408 || status === 429 || (status >= 500 && status <= 599);
            if (retryable && attempt < attempts) {
              await new Promise((resolve) => setTimeout(resolve, 250 * attempt));
              continue;
            }
            return null;
          }
          return Buffer.from(await res.arrayBuffer());
        } catch (error) {
          if (attempt >= attempts) throw error;
          await new Promise((resolve) => setTimeout(resolve, 250 * attempt));
        }
      }
      return null;
    } catch {
      return null;
    }
  }

  /** Send a non-anonymous poll (v1 `sendVote` equivalent). */
  async sendVote(
    chatId: string | number,
    question: string,
    options: string[],
    extra: Record<string, unknown> = {}
  ): Promise<unknown> {
    const api = await this.requireApi();
    const opts = (options || [])
      .map((s) => String(s).slice(0, 100))
      .filter(Boolean)
      .slice(0, 10);
    if (!question || opts.length < 2) throw new Error("Poll needs a question and at least 2 options.");
    const r = await api.sendPoll(String(chatId), String(question).slice(0, 300), opts, {
      is_anonymous: false,
      ...extra
    });
    this.rememberSent(String(chatId), r);
    return r;
  }

  /** Answer a callback query (v1 `answerTap`). */
  async answerCallback(callbackQueryId: string, text?: string): Promise<unknown> {
    const api = await this.requireApi();
    return api.answerCallbackQuery(
      String(callbackQueryId),
      text !== undefined ? { text: String(text).slice(0, 200) } : undefined
    );
  }

  /** Remove the bot's reaction from a message (v1 `deleteMessageReaction`). */
  async deleteReaction(chatId: string | number, messageId: number | string): Promise<unknown> {
    const api = await this.requireApi();
    return api.setMessageReaction(String(chatId), Number(messageId), []);
  }

  async setBio(bio: string, languageCode?: string): Promise<unknown> {
    const api = await this.requireApi();
    const text = String(bio || "").slice(0, 512);
    return languageCode
      ? api.setMyDescription(text, { language_code: languageCode })
      : api.setMyDescription(text);
  }

  async setName(name: string, languageCode?: string): Promise<unknown> {
    const api = await this.requireApi();
    const text = String(name || "").slice(0, 64);
    return languageCode ? api.setMyName(text, { language_code: languageCode }) : api.setMyName(text);
  }

  async setShortDescription(desc: string, languageCode?: string): Promise<unknown> {
    const api = await this.requireApi();
    const text = String(desc || "").slice(0, 120);
    return languageCode
      ? api.setMyShortDescription(text, { language_code: languageCode })
      : api.setMyShortDescription(text);
  }

  /** Send a live photo when the connected Telegram API supports it. */
  async sendLivePhoto(
    chatId: string | number,
    source: MediaSource,
    photo?: MediaSource,
    extra: Record<string, unknown> = {}
  ): Promise<unknown> {
    const api = await this.requireApi();
    const raw = api.raw || api;
    const fn = api.sendLivePhoto || raw.sendLivePhoto;
    if (typeof fn !== "function") throw new Error("Telegram API does not support sendLivePhoto");
    const src = this.toTelegramMedia(source);
    const photoInput = photo !== undefined ? this.toTelegramMedia(photo) : src;
    const { photo: _ignored, ...rest } = extra || {};
    return fn.call(raw, String(chatId), src, photoInput, rest);
  }
}
