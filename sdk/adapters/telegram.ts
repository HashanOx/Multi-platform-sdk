import { Bot } from "grammy";
import type { SessionPlatform, SessionOptions } from "../session-types.js";
import { BaseAdapter } from "./base.js";
import type { IncomingMessageFields } from "../message.js";
import { chatTypeOf, textOf } from "../message.js";

export class TelegramAdapter extends BaseAdapter {
  readonly platform: SessionPlatform = "telegram";
  readonly sessionId: string;
  readonly accountId: string;

  private bot: Bot | null = null;
  private token: string = "";
  private initialized = false;
  private polling = false;

  constructor(sessionId: string, accountId: string, opts: Partial<SessionOptions> = {}) {
    super();
    this.sessionId = sessionId;
    this.accountId = accountId;
    this.token = String(opts.token || "");
  }

  async initialize(): Promise<void> {
    if (this.initialized) return;
    if (!this.token) throw new Error(`Telegram token required for ${this.sessionId}`);
    const bot = new Bot(this.token);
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

    const msg: IncomingMessageFields = {
      chat: {
        id: chatId,
        type: chatTypeOf(chat.type),
        ...(chat.title ? { name: String(chat.title) } : chat.first_name ? { name: String(chat.first_name) } : {})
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
        try {
          if (typeof ctx.reply === "function") return await ctx.reply(textOf(content), (opts as any) || undefined);
        } catch {}
        return adapter.sendMessage(chatId, content);
      },
      send: (content: unknown) => adapter.sendMessage(chatId, content),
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
      raw: ctx
    };
    this.emitMessage(msg);
  }

  async connect(): Promise<void> {
    if (this.status === "online") return;
    if (!this.bot) await this.initialize();
    if (!this.bot) throw new Error("Telegram bot not initialized");
    this.setStatus("connecting");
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

  async sendMessage(chatId: string, content: unknown): Promise<unknown> {
    if (!this.bot) throw new Error("Telegram not connected");
    return this.bot.api.sendMessage(String(chatId), textOf(content));
  }

  getCapabilities(): string[] {
    return ["sendMessage", "sendPhoto", "sendVideo", "sendDocument", "setMyCommands", "polling"];
  }

  get botInstance(): Bot | null {
    return this.bot;
  }
}
