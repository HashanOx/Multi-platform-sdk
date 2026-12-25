import { Client, GatewayIntentBits } from "discord.js";
import type { SessionPlatform, SessionOptions } from "../session-types.js";
import { BaseAdapter } from "./base.js";
import type { IncomingMessageFields } from "../message.js";
import { textOf } from "../message.js";

export class DiscordAdapter extends BaseAdapter {
  readonly platform: SessionPlatform = "discord";
  readonly sessionId: string;
  readonly accountId: string;

  private client: Client | null = null;
  private token: string = "";
  private initialized = false;
  private readonly intentsOverride?: any;

  constructor(sessionId: string, accountId: string, opts: Partial<SessionOptions> = {}) {
    super();
    this.sessionId = sessionId;
    this.accountId = accountId;
    this.token = String(opts.token || "");
    this.intentsOverride = opts.intents as any;
  }

  async initialize(): Promise<void> {
    if (this.initialized) return;
    if (!this.token) throw new Error(`Discord token required for ${this.sessionId}`);
    const intents = this.intentsOverride || [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
      GatewayIntentBits.DirectMessages,
      GatewayIntentBits.GuildMessageReactions,
      GatewayIntentBits.DirectMessageReactions
    ];
    const client = new Client({ intents });
    this.client = client;

    let readySeen = false;
    const onReady = () => {
      if (readySeen) return;
      readySeen = true;
      if (this.status === "connecting" || this.status === "starting" || this.status === "reconnecting") {
        this.setStatus("online");
      }
      this.emitEvent("ready", { message: "discord logged in as " + (client.user ? client.user.tag : this.accountId) });
    };
    // discord.js v14.16+ emits `clientReady`; `ready` is kept for older versions.
    client.once("clientReady" as any, onReady);
    client.once("ready" as any, onReady);
    client.on("messageCreate", (msg: any) => {
      try {
        this.handleMessage(msg);
      } catch (e: any) {
        this.emitEvent("error", { message: "normalize: " + String(e?.message || e) });
      }
    });
    client.on("messageUpdate", (msg: any) => this.emitEvent("message_update", msg));
    client.on("error", (err: Error) => {
      if (this.status === "stopped" || this.status === "stopping") return;
      this.emitEvent("error", { message: err.message });
    });
    client.on("shardDisconnect" as any, () => {
      if (this.status === "stopped" || this.status === "stopping") return;
      this.setStatus("offline");
      this.emitEvent("disconnected", {});
    });
    client.on("shardReconnecting" as any, () => {
      if (this.status === "stopped" || this.status === "stopping") return;
      this.setStatus("reconnecting");
      this.emitEvent("reconnecting", {});
    });

    this.initialized = true;
  }

  private handleMessage(msg: any): void {
    if (!msg || !msg.author) return;
    if (msg.author.bot) return;
    const adapter = this;
    const chatId = String(msg.channelId || (msg.channel && msg.channel.id) || "");
    const channel = msg.channel;
    const isGuild = !!msg.guild || !!(channel && channel.guild);
    const chatName = channel && typeof channel.name === "string" ? channel.name : undefined;
    const msgId = String(msg.id || "");
    const text = typeof msg.content === "string" ? msg.content : "";

    const normalized: IncomingMessageFields = {
      chat: {
        id: chatId,
        type: isGuild ? "group" : "private",
        ...(chatName ? { name: chatName } : {})
      },
      sender: {
        id: String(msg.author.id || ""),
        name: String(msg.author.globalName || msg.author.username || "User"),
        ...(msg.author.username ? { username: String(msg.author.username) } : {})
      },
      message: {
        id: msgId,
        text,
        timestamp: Number(msg.createdTimestamp || Date.now())
      },
      reply: async (content: unknown, opts?: unknown) => {
        const extra = opts && typeof opts === "object" ? (opts as Record<string, unknown>) : {};
        try {
          if (typeof msg.reply === "function") return await msg.reply({ content: textOf(content), ...extra });
        } catch {}
        return adapter.sendMessage(chatId, content);
      },
      send: (content: unknown, opts?: unknown) => adapter.sendChannel(channel || chatId, content, opts),
      react: async (emoji: string) => {
        try {
          if (typeof msg.react === "function") return await msg.react(emoji);
        } catch {}
        return undefined;
      },
      delete: async () => {
        try {
          if (typeof msg.delete === "function") return await msg.delete();
        } catch {}
        return undefined;
      },
      raw: msg
    };
    this.emitMessage(normalized);
  }

  private async sendChannel(channelOrId: any, content: unknown, opts?: unknown): Promise<unknown> {
    let channel = channelOrId;
    if (typeof channelOrId === "string" || !channelOrId || typeof channelOrId.send !== "function") {
      if (!this.client) throw new Error("Discord not connected");
      channel = await this.client.channels.fetch(String(channelOrId)).catch(() => null);
    }
    if (!channel || typeof channel.send !== "function") {
      throw new Error("Discord channel not found or not text-based");
    }
    const extra = opts && typeof opts === "object" ? (opts as Record<string, unknown>) : {};
    return channel.send({ content: textOf(content), ...extra });
  }

  async connect(): Promise<void> {
    if (this.status === "online") return;
    if (!this.client) await this.initialize();
    if (!this.client) throw new Error("Discord client not initialized");
    this.setStatus("connecting");
    try {
      await this.client.login(this.token);
    } catch (e: any) {
      const msg = String(e?.message || e);
      this.setStatus("failed", msg);
      throw e;
    }
    if (this.status === "connecting" || this.status === "starting") {
      this.setStatus("online");
      this.emitEvent("ready", { message: "discord logged in" });
    }
  }

  async disconnect(): Promise<void> {
    this.setStatus("stopping");
    try {
      await this.client?.destroy();
    } catch {}
    this.client = null;
    this.initialized = false;
    this.setStatus("stopped");
  }

  async destroy(): Promise<void> {
    await this.disconnect();
    this.client = null;
    this.initialized = false;
    this.removeAllListeners();
  }

  async sendMessage(chatId: string, content: unknown): Promise<unknown> {
    return this.sendChannel(chatId, content);
  }

  getCapabilities(): string[] {
    return ["sendMessage", "slashCommands", "buttons", "embeds", "components"];
  }

  get clientInstance(): Client | null {
    return this.client;
  }
}
