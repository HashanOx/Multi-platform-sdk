import { Connection } from "../../lib/connection.js";
import type { SessionPlatform, SessionOptions } from "../session-types.js";
import { BaseAdapter } from "./base.js";
import type { IncomingMessageFields } from "../message.js";

function timestampOf(v: any): number {
  if (!v) return Date.now();
  try {
    if (typeof v === "object" && typeof v.toNumber === "function") v = v.toNumber();
    const n = Number(v);
    if (!Number.isFinite(n) || n <= 0) return Date.now();
    return n < 1e12 ? n * 1000 : n;
  } catch {
    return Date.now();
  }
}

export class WhatsAppAdapter extends BaseAdapter {
  readonly platform: SessionPlatform = "whatsapp";
  readonly sessionId: string;
  readonly accountId: string;

  private _conn: Connection | null = null;
  private initialized = false;
  private readonly opts: Partial<SessionOptions>;

  constructor(sessionId: string, accountId: string, opts: Partial<SessionOptions> = {}) {
    super();
    this.sessionId = sessionId;
    this.accountId = accountId;
    this.opts = opts;
  }

  async initialize(): Promise<void> {
    if (this.initialized) return;
    const session_dir = this.opts.session_dir || `./sessions/whatsapp/${this.accountId}`;
    const pairing = this.opts.pairing || { state: false, number: "", code: "" };
    const conn = new Connection({
      plugins_dir: this.opts.plugins_dir || "./plugins",
      session_dir,
      online: !!this.opts.online,
      presence: this.opts.presence,
      pairing,
      prefix: this.opts.prefix || ".",
      reconnectBaseMs: this.opts.reconnectBaseMs || 1000,
      reconnectMaxMs: this.opts.reconnectMaxMs || 30000
    } as any);
    this._conn = conn;

    conn.on("prepare", (data: any) => {
      const display = data && data.display;
      if ((display === "qr" || display === "pairing") &&
          (this.status === "connecting" || this.status === "starting" || this.status === "awaiting_auth")) {
        this.setStatus("awaiting_auth");
      }
      this.emitEvent("prepare", data);
    });
    conn.on("import", (payload: unknown) => {
      try {
        this.emitMessage(this.normalize(payload as any));
      } catch (e: any) {
        this.emitEvent("error", { message: "normalize: " + String(e?.message || e) });
      }
    });
    conn.on("connect", (data: unknown) => {
      if (this.status === "stopped" || this.status === "stopping") return;
      const wasWaiting = this.status !== "online";
      this.setStatus("online");
      this.emitEvent("connect", data);
      if (wasWaiting) this.emitEvent("ready", { message: "WhatsApp connected" });
    });
    conn.on("reconnecting", (data: unknown) => {
      if (this.status === "stopped" || this.status === "stopping") return;
      this.setStatus("reconnecting");
      this.emitEvent("reconnecting", data);
    });
    conn.on("error", (data: unknown) => {
      const msg = (data as any)?.message || String(data);
      if (/logged out/i.test(msg)) {
        this.setStatus("logged_out", msg);
        return;
      }
      if (this.status === "stopped" || this.status === "stopping") return;
      this.emitEvent("error", data);
    });
    this.initialized = true;
  }

  private normalize(payload: any): IncomingMessageFields {
    const m = payload && payload.m ? payload.m : payload || {};
    const chatId = String(m.chat || m.key?.remoteJid || "");
    const isGroup = m.isGroup === true || chatId.endsWith("@g.us");
    const chatType: "group" | "channel" | "private" = isGroup ? "group" : /@newsletter$/i.test(chatId) ? "channel" : "private";
    const senderRaw = String(m.sender || m.key?.participant || chatId);
    const senderId = senderRaw.split("@")[0].split(":")[0];
    const senderName = String(m.name || m.pushName || senderId || "User");
    const messageId = String(m.id || m.key?.id || "");
    const text = typeof m.text === "string" ? m.text : "";
    const rawKey = m.key;
    const adapter = this;

    return {
      chat: { id: chatId, type: chatType },
      sender: { id: senderId, name: senderName },
      message: { id: messageId, text, timestamp: timestampOf(m.messageTimestamp) },
      reply: async (content: unknown, opts?: unknown) => {
        if (typeof m.reply === "function") return m.reply(content, opts);
        return adapter.sendMessage(chatId, content);
      },
      send: (content: unknown) => adapter.sendMessage(chatId, content),
      react: async (emoji: string) => {
        if (typeof m.react === "function") return m.react(emoji);
        if (!adapter._conn) return undefined;
        return adapter._conn.sendMessage(chatId, { react: { text: emoji, key: rawKey } });
      },
      delete: async (messageIdOverride?: string) => {
        if (!adapter._conn) return undefined;
        const key = messageIdOverride
          ? { ...(rawKey || {}), id: messageIdOverride }
          : rawKey;
        return adapter._conn.sendMessage(chatId, { delete: key });
      },
      raw: m
    };
  }

  async connect(): Promise<void> {
    if (this.status === "online") return;
    if (!this._conn) await this.initialize();
    if (!this._conn) throw new Error("WhatsApp connection not initialized");
    this.setStatus("connecting");
    try {
      await this._conn.connect();
    } catch (e: any) {
      const msg = String(e?.message || e);
      this.setStatus("failed", msg);
      throw e;
    }
  }

  async disconnect(): Promise<void> {
    this.setStatus("stopping");
    try {
      await this._conn?.close();
    } catch {}
    this._conn = null;
    this.initialized = false;
    this.setStatus("stopped");
  }

  async destroy(): Promise<void> {
    await this.disconnect();
    this._conn = null;
    this.initialized = false;
    this.removeAllListeners();
  }

  async sendMessage(chatId: string, content: unknown): Promise<unknown> {
    if (!this._conn) throw new Error("WhatsApp not connected");
    return this._conn.sendMessage(chatId, content);
  }

  getCapabilities(): string[] {
    return [
      "sendMessage",
      "reply",
      "sendFile",
      "sendSticker",
      "sendPoll",
      "sendReact",
      "groupAdmin",
      "broadcast",
      "typing",
      "qr",
      "pairing"
    ];
  }

  get conn(): Connection | null {
    return this._conn;
  }
}
