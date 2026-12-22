import { EventEmitter } from "node:events";
import { Connection } from "../../lib/connection.js";
import type { SessionPlatform, SessionStatus, SessionOptions } from "../session-types.js";
import { BaseAdapter } from "./base.js";

export class WhatsAppAdapter extends BaseAdapter {
  readonly platform: SessionPlatform = "whatsapp";
  readonly sessionId: string;
  readonly accountId: string;

  private conn: Connection | null = null;
  private initialized = false;
  private readonly opts: SessionOptions;

  constructor(sessionId: string, accountId: string, opts: SessionOptions = {}) {
    super();
    this.sessionId = sessionId;
    this.accountId = accountId;
    this.opts = opts;
  }

  async initialize(): Promise<void> {
    if (this.initialized) return;
    this.setStatus("starting");
    const session_dir = this.opts.session_dir || `./sessions/whatsapp/${this.accountId}`;
    const pairing = this.opts.pairing || { state: false, number: "", code: "" };
    this.conn = new Connection({
      plugins_dir: this.opts.plugins_dir || "./plugins",
      session_dir,
      online: !!this.opts.online,
      presence: this.opts.presence,
      pairing,
      prefix: this.opts.prefix || ".",
      reconnectBaseMs: this.opts.reconnectBaseMs || 1000,
      reconnectMaxMs: this.opts.reconnectMaxMs || 30000
    } as any);

    this.conn.on("prepare", (data: unknown) => this.emitEvent("prepare", data));
    this.conn.on("connect", (data: unknown) => {
      this.setStatus("online");
      this.emitEvent("connect", data);
    });
    this.conn.on("reconnecting", (data: unknown) => {
      this.setStatus("reconnecting");
      this.emitEvent("reconnecting", data);
    });
    this.conn.on("error", (data: unknown) => {
      const msg = (data as any)?.message || String(data);
      if (/logged out/i.test(msg)) this.setStatus("logged_out");
      else this.emitEvent("error", data);
    });
    this.initialized = true;
    this.setStatus("stopped");
  }

  async connect(): Promise<void> {
    if (!this.conn) await this.initialize();
    if (!this.conn) throw new Error("WhatsApp connection not initialized");
    this.setStatus("connecting");
    await this.conn.connect();
  }

  async disconnect(): Promise<void> {
    this.setStatus("stopping");
    try {
      await this.conn?.close();
    } catch {}
    this.setStatus("stopped");
  }

  async destroy(): Promise<void> {
    await this.disconnect();
    this.conn = null;
    this.initialized = false;
    this.removeAllListeners();
  }

  async sendMessage(chatId: string, content: unknown): Promise<unknown> {
    if (!this.conn) throw new Error("WhatsApp not connected");
    return this.conn.sendMessage(chatId, content);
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
    return this.conn;
  }
}
