import { Bot, InputFile } from "grammy";
import type { SessionPlatform, SessionOptions } from "../session-types.js";
import { BaseAdapter } from "./base.js";
import type { IncomingMessageFields } from "../message.js";
import { chatTypeOf, textOf } from "../message.js";
import { scheduleTyping } from "../actions.js";
import { headerOf } from "../webhook.js";
import { isUnifiedContent, normalizeContent, buildTelegramContent, resolveMediaBuffer } from "../content.js";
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
  private readonly lastSent = new Map<string, number>();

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
  }

  /** True when this adapter receives updates through HTTP webhooks instead of polling. */
  get isWebhookMode(): boolean {
    return this.webhookMode;
  }

  private rememberSent(chatId: string, result: any): void {
    const id = result && typeof result === "object" ? result.message_id : undefined;
    if (typeof id === "number") this.lastSent.set(chatId, id);
  }

  async initialize(): Promise<void> {
    if (this.initialized) return;
    if (!this.token) throw new Error(`Telegram token required for ${this.sessionId}`);
    const bot = new Bot(this.token, this.botInfo ? ({ botInfo: this.botInfo } as any) : undefined);
    this.bot = bot;

    const onUpdate = (ctx: any) => {
      try {
        this.handleUpdate(ctx);
      } catch (e: any) {
        this.emitEvent("error", { message: "normalize: " + String(e?.message || e) });
      }
    };
    bot.on("message", onUpdate);
    bot.on("channel_post", onUpdate);
    bot.on("edited_message", (ctx: any) => this.emitEvent("message_update", ctx));
    bot.catch((err: unknown) => {
      const message = String((err as Error)?.message || err);
      this.emitEvent("error", { message });
    });

    this.initialized = true;
  }

  private handleUpdate(ctx: any): void {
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
      return adapter.lastSent.get(chatId) ?? messageIdNum;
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
        if (isUnifiedContent(content)) {
          const merged = content.replyTo === undefined ? { ...content, replyTo: msgId } : content;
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
      send: (content: unknown, opts?: unknown) => adapter.sendMessage(chatId, content, opts),
      edit: async (content: unknown, opts?: unknown) => {
        if (!api) return undefined;
        try {
          return await api.editMessageText(chatId, editTarget(opts), textOf(content), editExtra(opts));
        } catch {
          return undefined;
        }
      },
      react: async (emoji: string) => {
        try {
          if (typeof ctx.react === "function") return await ctx.react(emoji);
        } catch {}
        return undefined;
      },
      delete: async (messageId?: string) => {
        try {
          if (api) return await api.deleteMessage(chatId, messageId ? Number(messageId) : Number(msgId));
        } catch {}
        return undefined;
      },
      typing: async (durationMs?: number) => {
        if (!api) return undefined;
        const fire = () => api.sendChatAction(chatId, "typing");
        let first: unknown;
        try {
          first = await fire();
        } catch {}
        const loop = scheduleTyping(fire, durationMs);
        return loop ? { sent: true, loop } : first;
      },
      read: async () => undefined,
      forward: async (targetChatId: string) => {
        if (!api) return undefined;
        try {
          const r = await api.forwardMessage(String(targetChatId), chatId, Number(msgId));
          adapter.rememberSent(String(targetChatId), r);
          return r;
        } catch {
          return undefined;
        }
      },
      raw: ctx
    };
    this.emitMessage(msg);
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
      this.bot
        .start({ onStart: () => {} })
        .catch((e: any) => {
          const msg = String(e?.message || e);
          if (this.status === "online" || this.status === "connecting") this.setStatus("failed", msg);
          this.emitEvent("error", { message: "telegram polling: " + msg });
        })
        .finally(() => {
          this.polling = false;
        });
    }
  }

  /**
   * Process one webhook POST (used by `WebhookServer` / `bot.handleWebhookRequest`).
   * Verifies the secret token when configured and feeds the update to grammY.
   */
  async handleWebhook(req: WebhookRequest): Promise<WebhookResponse> {
    if (!this.bot) await this.initialize();
    if (!this.bot) return { status: 503, body: { ok: false, error: "telegram not initialized" } };

    if (this.webhook.secret) {
      const got = headerOf(req.headers, "x-telegram-bot-api-secret-token");
      if (got !== this.webhook.secret) {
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
    if (!this.bot) throw new Error("Telegram not connected");
    if (isUnifiedContent(content)) return this.sendContent(chatId, content, opts);
    const extra = opts && typeof opts === "object" ? (opts as any) : undefined;
    const result = await this.bot.api.sendMessage(String(chatId), textOf(content), extra);
    this.rememberSent(String(chatId), result);
    return result;
  }

  /** Push the bot command menu to Telegram (`setMyCommands`). */
  async syncCommands(commands: SyncCommand[]): Promise<{ count: number }> {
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
      this.webhookMode ? "webhook" : "polling"
    ];
  }

  get botInstance(): Bot | null {
    return this.bot;
  }
}
