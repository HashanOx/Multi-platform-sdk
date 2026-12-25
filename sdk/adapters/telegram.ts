import { EventEmitter } from "node:events";
import { Bot } from "grammy";
import type { SessionPlatform, SessionStatus, SessionOptions } from "../session-types.js";
import { BaseAdapter } from "./base.js";

export class TelegramAdapter extends BaseAdapter {
  readonly platform: SessionPlatform = "telegram";
  readonly sessionId: string;
  readonly accountId: string;

  private bot: Bot | null = null;
  private token: string = "";
  private initialized = false;

  constructor(sessionId: string, accountId: string, opts: Partial<SessionOptions> = {}) {
    super();
    this.sessionId = sessionId;
    this.accountId = accountId;
    this.token = String(opts.token || "");
  }

  async initialize(): Promise<void> {
    if (this.initialized) return;
    if (!this.token) throw new Error(`Telegram token required for ${this.sessionId}`);
    this.setStatus("starting");
    const bot = new Bot(this.token);
    this.bot = bot;

    bot.on("message", (ctx: any) => this.emitEvent("message", ctx));
    bot.on("edited_message", (ctx: any) => this.emitEvent("message_update", ctx));
    bot.catch((err: unknown) => {
      this.emitEvent("error", { message: String((err as Error)?.message || err) });
    });

    this.initialized = true;
    this.setStatus("stopped");
  }

  async connect(): Promise<void> {
    if (!this.bot) await this.initialize();
    if (!this.bot) throw new Error("Telegram bot not initialized");
    this.setStatus("connecting");
    await this.bot.start();
    this.setStatus("online");
    this.emitEvent("ready", { message: "telegram polling started" });
  }

  async disconnect(): Promise<void> {
    this.setStatus("stopping");
    try {
      await this.bot?.stop();
    } catch {}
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
    return this.bot.api.sendMessage(String(chatId), String(content));
  }

  getCapabilities(): string[] {
    return ["sendMessage", "sendPhoto", "sendVideo", "sendDocument", "setMyCommands", "polling"];
  }

  get botInstance(): Bot | null {
    return this.bot;
  }
}
