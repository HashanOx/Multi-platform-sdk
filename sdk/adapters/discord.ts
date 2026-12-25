import { EventEmitter } from "node:events";
import { Client, GatewayIntentBits } from "discord.js";
import type { SessionPlatform, SessionStatus, SessionOptions } from "../session-types.js";
import { BaseAdapter } from "./base.js";

export class DiscordAdapter extends BaseAdapter {
  readonly platform: SessionPlatform = "discord";
  readonly sessionId: string;
  readonly accountId: string;

  private client: Client | null = null;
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
    if (!this.token) throw new Error(`Discord token required for ${this.sessionId}`);
    this.setStatus("starting");
    const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent] });
    this.client = client;

    client.on("ready", () => {
      this.setStatus("online");
      this.emitEvent("ready", { message: "discord logged in as " + client.user.tag });
    });
    client.on("messageCreate", (msg: any) => this.emitEvent("message", msg));
    client.on("messageUpdate", (msg: any) => this.emitEvent("message_update", msg));
    client.on("error", (err: Error) => this.emitEvent("error", { message: err.message }));
    client.on("disconnect", () => {
      this.setStatus("offline");
      this.emitEvent("disconnected", {});
    });

    this.initialized = true;
    this.setStatus("stopped");
  }

  async connect(): Promise<void> {
    if (!this.client) await this.initialize();
    if (!this.client) throw new Error("Discord client not initialized");
    this.setStatus("connecting");
    await this.client.login(this.token);
  }

  async disconnect(): Promise<void> {
    this.setStatus("stopping");
    try {
      await this.client?.destroy();
    } catch {}
    this.setStatus("stopped");
  }

  async destroy(): Promise<void> {
    await this.disconnect();
    this.client = null;
    this.initialized = false;
    this.removeAllListeners();
  }

  async sendMessage(chatId: string, content: unknown): Promise<unknown> {
    if (!this.client) throw new Error("Discord not connected");
    const channel = await this.client.channels.fetch(String(chatId)).catch(() => null);
    if (!channel || !("send" in channel)) throw new Error("Discord channel not found or not text-based");
    return (channel as any).send(String(content));
  }

  getCapabilities(): string[] {
    return ["sendMessage", "slashCommands", "buttons", "embeds", "components"];
  }

  get clientInstance(): Client | null {
    return this.client;
  }
}
