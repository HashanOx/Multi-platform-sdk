import path from "node:path";
import { Connection } from "../../lib/connection.js";
import { createAuthState } from "../../lib/auth.js";
import type { SessionPlatform, SessionOptions } from "../session-types.js";
import { BaseAdapter } from "./base.js";
import type { IncomingMessageFields, IncomingMedia, IncomingMediaKind, DownloadedMedia } from "../message.js";
import { textOf } from "../message.js";
import { scheduleTyping } from "../actions.js";
import { resolveEncryptionKey } from "../crypto.js";
import {
  isUnifiedContent,
  normalizeContent,
  buildWhatsAppContent,
  unifiedText,
  encodeSelectCallback,
  parseSelectCallback
} from "../content.js";
import * as WA from "../whatsapp.js";
import { boundedGet, boundedSet } from "../common/lru.js";

const WA_MEDIA_KINDS: Record<string, IncomingMediaKind> = {
  image: "image",
  video: "video",
  ptv: "video",
  audio: "audio",
  document: "document",
  sticker: "sticker"
};

/** Extract normalized media metadata from a serialized WhatsApp message. */
export function extractWhatsAppMedia(m: any): IncomingMedia | undefined {
  const rawType = String(m?.mtype || "").replace(/Message$/i, "");
  const kind = WA_MEDIA_KINDS[rawType];
  if (!kind) return undefined;
  const msg = m?.msg && typeof m.msg === "object" ? m.msg : {};
  let size: number | undefined;
  if (typeof msg.fileLength === "number") size = msg.fileLength;
  else if (msg.fileLength && typeof msg.fileLength === "object") {
    const n = Number(msg.fileLength.low ?? msg.fileLength);
    if (Number.isFinite(n)) size = n;
  }
  return {
    kind,
    ...(msg.mimetype ? { mime: String(msg.mimetype) } : {}),
    ...(msg.fileName ? { filename: String(msg.fileName) } : {}),
    ...(size !== undefined ? { size } : {}),
    ...(m?.key?.id ? { id: String(m.key.id) } : {})
  };
}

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
  private readonly lastSent = new Map<string, any>();
  private readonly recentIncoming = new Map<string, any>();

  private rememberSent(chatId: string, result: any): void {
    if (!result || typeof result !== "object") return;
    if (result.key && typeof result.key === "object") boundedSet(this.lastSent, chatId, result.key);
    else if (typeof result.id === "string") boundedSet(this.lastSent, chatId, result);
  }

  private quotedFor(chatId: string, messageId: string): any {
    const cached = boundedGet(this.recentIncoming, `${chatId}:${messageId}`);
    if (cached) return cached;
    return {
      key: { remoteJid: chatId, fromMe: false, id: messageId },
      message: { conversation: "" }
    };
  }

  constructor(sessionId: string, accountId: string, opts: Partial<SessionOptions> = {}) {
    super();
    this.sessionId = sessionId;
    this.accountId = accountId;
    this.opts = opts;
  }

  async initialize(): Promise<void> {
    if (this.initialized) return;
    const baseDir = this.opts.session_dir || `./sessions/whatsapp/${this.accountId}`;
    let sessionDir: unknown = baseDir;
    // With an encryption key configured, store auth state encrypted in a single
    // file instead of plaintext Baileys creds.json files.
    const encKey = resolveEncryptionKey(this.opts.encryption);
    if (encKey) {
      sessionDir = await createAuthState(`json://${path.join(String(baseDir), "auth.enc.json")}`, "auth", {
        key: encKey,
        assertWritable: () => this.assertWriteAllowed()
      });
    }
    const pairing = this.opts.pairing || { state: false, number: "", code: "" };
    const legacyPluginsDir =
      typeof this.opts.plugins_dir === "string" && this.opts.plugins_dir ? this.opts.plugins_dir : undefined;
    const conn = new Connection({
      ...(legacyPluginsDir ? { plugins_dir: legacyPluginsDir } : { load_plugins: false }),
      session_dir: sessionDir,
      online: !!this.opts.online,
      presence: this.opts.presence,
      pairing,
      prefix: this.opts.prefix || ".",
      ...(typeof this.opts.proxy === "string" && this.opts.proxy ? { proxy: this.opts.proxy } : {}),
      reconnectBaseMs: this.opts.reconnectBaseMs || 1000,
      reconnectMaxMs: this.opts.reconnectMaxMs || 30000,
      writeGuard: () => this.assertWriteAllowed()
    } as any);
    this._conn = conn;

    conn.on("prepare", (data: any) => {
      const display = data && data.display;
      if (
        (display === "qr" || display === "pairing") &&
        (this.status === "connecting" || this.status === "starting" || this.status === "awaiting_auth")
      ) {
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
    const chatType: "group" | "channel" | "private" = isGroup
      ? "group"
      : /@newsletter$/i.test(chatId)
        ? "channel"
        : "private";
    const senderRaw = String(m.sender || m.key?.participant || chatId);
    const senderId = senderRaw.split("@")[0].split(":")[0];
    const senderName = String(m.name || m.pushName || senderId || "User");
    const messageId = String(m.id || m.key?.id || "");
    const text = typeof m.text === "string" ? m.text : "";
    const rawKey = m.key;
    if (rawKey && messageId) {
      boundedSet(this.recentIncoming, `${chatId}:${messageId}`, {
        key: rawKey,
        message: m.message && typeof m.message === "object" ? m.message : { conversation: text || "" }
      });
    }
    const adapter = this;
    const media = extractWhatsAppMedia(m);
    const download = async (): Promise<DownloadedMedia | null> => {
      if (!media) return null;
      const meta = {
        ...(media.mime ? { mime: media.mime } : {}),
        ...(media.filename ? { filename: media.filename } : {})
      };
      try {
        if (typeof m.download === "function") {
          const out = await m.download();
          if (Buffer.isBuffer(out)) return { buffer: out, ...meta };
        }
      } catch {}
      if (!adapter._conn) return null;
      try {
        const buffer = await adapter._conn.downloadMediaMessage(m, media.kind);
        return { buffer, ...meta };
      } catch {
        return null;
      }
    };

    const chat = { id: chatId, type: chatType };
    const sender = { id: senderId, name: senderName };
    const actions = {
      reply: async (content: unknown, opts?: unknown) => {
        adapter.assertOutboundAllowed();
        if (isUnifiedContent(content)) {
          const merged =
            (content.replyTo === undefined || content.replyTo === true) && messageId
              ? { ...content, replyTo: messageId }
              : content;
          const r = await adapter.sendContent(chatId, merged, opts);
          adapter.rememberSent(chatId, r);
          return r;
        }
        if (typeof m.reply === "function") {
          const r = await m.reply(content, opts);
          adapter.rememberSent(chatId, r);
          return r;
        }
        return adapter.sendMessage(chatId, content);
      },
      send: async (content: unknown, opts?: unknown) => {
        adapter.assertOutboundAllowed();
        const resolved =
          isUnifiedContent(content) && content.replyTo === true && messageId
            ? { ...content, replyTo: messageId }
            : content;
        const r = isUnifiedContent(resolved)
          ? await adapter.sendContent(chatId, resolved, opts)
          : await adapter.sendMessage(chatId, resolved, opts);
        adapter.rememberSent(chatId, r);
        return r;
      },
      edit: async (content: unknown, opts?: unknown) => {
        adapter.assertOutboundAllowed();
        if (!adapter._conn) return undefined;
        let targetKey = rawKey;
        if (typeof opts === "string" || typeof opts === "number") {
          targetKey = { ...(rawKey || {}), id: String(opts) };
        } else if (opts && typeof opts === "object" && (opts as any).messageId !== undefined) {
          targetKey = { ...(rawKey || {}), id: String((opts as any).messageId) };
        } else {
          const last = boundedGet(adapter.lastSent, chatId);
          if (last) targetKey = last;
        }
        try {
          const normalized = normalizeContent(content, "whatsapp");
          const editText = normalized.text || normalized.caption || textOf(content);
          const r = await adapter._conn.sendMessage(chatId, { text: editText, edit: targetKey });
          adapter.rememberSent(chatId, r);
          return r;
        } catch {
          return undefined;
        }
      },
      react: async (emoji: string) => {
        adapter.assertOutboundAllowed();
        if (typeof m.react === "function") return m.react(emoji);
        if (!adapter._conn) return undefined;
        return adapter._conn.sendMessage(chatId, { react: { text: emoji, key: rawKey } });
      },
      delete: async (messageIdOverride?: string) => {
        adapter.assertOutboundAllowed();
        if (!adapter._conn) return undefined;
        const key = messageIdOverride ? { ...(rawKey || {}), id: messageIdOverride } : rawKey;
        return adapter._conn.sendMessage(chatId, { delete: key });
      },
      typing: async (durationMs?: number) => {
        adapter.assertOutboundAllowed();
        const sock = adapter._conn?.conn;
        if (!sock) return undefined;
        const fire = () => {
          if (!adapter.ownershipAllowed("send")) return undefined;
          return typeof sock.sendPresenceUpdate === "function"
            ? sock.sendPresenceUpdate("composing", chatId)
            : undefined;
        };
        let first: unknown;
        try {
          first = await fire();
        } catch {}
        const loop = scheduleTyping(fire, durationMs);
        return loop ? { sent: true, loop } : first;
      },
      read: async () => {
        adapter.assertOutboundAllowed();
        try {
          const sock = adapter._conn?.conn;
          if (sock && rawKey && typeof sock.readMessages === "function") {
            return await sock.readMessages([rawKey]);
          }
        } catch {}
        return undefined;
      },
      forward: async (targetChatId: string) => {
        adapter.assertOutboundAllowed();
        if (!adapter._conn) return undefined;
        try {
          const r = await adapter._conn.sendMessage(String(targetChatId), { forward: m });
          adapter.rememberSent(String(targetChatId), r);
          return r;
        } catch {
          return undefined;
        }
      }
    };
    const tapId = typeof m.tapId === "string" && m.tapId ? m.tapId : "";
    const selected = tapId ? parseSelectCallback(tapId) : null;
    return {
      chat,
      sender,
      message: { id: messageId, text, timestamp: timestampOf(m.messageTimestamp) },
      ...actions,
      ...(tapId
        ? {
            interaction: {
              kind: selected ? ("select" as const) : ("button" as const),
              id: selected ? selected.selectId : tapId,
              value: selected ? selected.value : tapId,
              ...(selected ? { values: [selected.value] } : {}),
              messageId,
              chat,
              sender,
              reply: actions.reply,
              send: actions.send,
              edit: actions.edit,
              delete: actions.delete,
              raw: m
            }
          }
        : {}),
      ...(media ? { media } : {}),
      download,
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

  /** Send unified rich content (text/media/poll/buttons/selects) on WhatsApp. */
  async sendContent(chatId: string, content: unknown, opts?: unknown): Promise<unknown> {
    this.assertOutboundAllowed();
    if (!this._conn) throw new Error("WhatsApp not connected");
    const c = normalizeContent(content, "whatsapp");
    const optObj = opts && typeof opts === "object" ? (opts as Record<string, unknown>) : {};
    let quoted = (optObj as any).quoted;
    if (!quoted && c.replyTo) quoted = this.quotedFor(String(chatId), c.replyTo);
    const sendOpts = quoted ? { ...optObj, quoted } : opts;
    if (c.selects.length && !c.media && !c.poll) {
      const list: WA.ButtonInput[] = [];
      for (const row of c.buttons) {
        for (const b of row) {
          list.push(b.url ? { url: b.url, text: b.text } : { id: String(b.id ?? b.text), text: b.text });
        }
      }
      for (const select of c.selects) {
        list.push({
          title: select.placeholder || "Choose an option",
          sections: [
            {
              title: select.placeholder || "Options",
              rows: select.options.map((option) => ({
                id: encodeSelectCallback(select.id || "select", option.value),
                title: option.label,
                description: option.description || ""
              }))
            }
          ]
        });
      }
      const text = unifiedText(content, "whatsapp") || c.caption || c.text;
      const result = await this._conn.sendButtons(chatId, text, list, "", quoted);
      this.rememberSent(String(chatId), result);
      return result;
    }
    const payload = buildWhatsAppContent(c);
    const result = await this._conn.sendMessage(chatId, payload, sendOpts);
    this.rememberSent(String(chatId), result);
    return result;
  }

  async sendMessage(chatId: string, content: unknown, opts?: unknown): Promise<unknown> {
    this.assertOutboundAllowed();
    if (!this._conn) throw new Error("WhatsApp not connected");
    if (isUnifiedContent(content)) return this.sendContent(chatId, content, opts);
    const result = await this._conn.sendMessage(chatId, content, opts);
    this.rememberSent(String(chatId), result);
    return result;
  }

  getCapabilities(): string[] {
    return [
      "sendMessage",
      "reply",
      "edit",
      "sendFile",
      "sendSticker",
      "sendPoll",
      "sendReact",
      "groupAdmin",
      "broadcast",
      "typing",
      "read",
      "forward",
      "qr",
      "pairing",
      "sendContent",
      "download",
      "groups",
      "calls",
      "polls",
      "selects",
      "interactions"
    ];
  }

  private requireConn(): Connection {
    if (!this._conn) throw new Error("WhatsApp not connected");
    return this._conn;
  }

  private requireSock(): any {
    const sock = this._conn?.conn;
    if (!sock) throw new Error("WhatsApp not connected");
    return sock;
  }

  /** True when the bot account is an admin in the given WhatsApp group. */
  async isBotAdmin(chatId: string): Promise<boolean> {
    const sock = this.sock;
    if (!sock || !/@g\.us$/.test(String(chatId))) return false;
    try {
      const meta = await sock.groupMetadata(chatId);
      const bare = (v: unknown) =>
        String(v || "")
          .split("@")[0]
          .split(":")[0];
      const me = bare(sock.user && sock.user.id);
      if (!me) return false;
      const participants: any[] = Array.isArray(meta && meta.participants) ? meta.participants : [];
      const entry = participants.find((p) => bare(p && (p.id || p.jid || p.phoneNumber)) === me);
      const flag = String((entry && entry.admin) || "").toLowerCase();
      return flag === "admin" || flag === "superadmin";
    } catch {
      return false;
    }
  }

  private get sock(): any {
    return this._conn ? this._conn.conn : null;
  }

  // --- Groups ---------------------------------------------------------------
  async groupMetadata(chatId: string): Promise<any> {
    return this.requireSock().groupMetadata(chatId);
  }

  async groupAdmin(chatId: string, action: WA.GroupAdminAction, users: string | string[]): Promise<unknown> {
    return this.requireConn().groupAdmin(chatId, action, users);
  }

  async promote(chatId: string, users: string | string[]): Promise<unknown> {
    return this.groupAdmin(chatId, "promote", users);
  }

  async demote(chatId: string, users: string | string[]): Promise<unknown> {
    return this.groupAdmin(chatId, "demote", users);
  }

  async addParticipants(chatId: string, users: string | string[]): Promise<unknown> {
    return this.groupAdmin(chatId, "add", users);
  }

  async removeParticipants(chatId: string, users: string | string[]): Promise<unknown> {
    return this.groupAdmin(chatId, "remove", users);
  }

  async groupApprove(chatId: string, users: string | string[], approve = true): Promise<unknown> {
    return this.requireConn().groupApprove(chatId, users, approve);
  }

  async groupRequestParticipants(chatId: string): Promise<unknown[]> {
    const sock = this.requireSock();
    if (typeof sock.groupRequestParticipantsList === "function") {
      return (await sock.groupRequestParticipantsList(chatId)) || [];
    }
    return [];
  }

  async leaveGroup(chatId: string): Promise<unknown> {
    const sock = this.requireSock();
    if (typeof sock.groupLeave === "function") return sock.groupLeave(chatId);
    return this.requireConn().groupAdmin(chatId, "remove", [
      String((sock.user && sock.user.id) || "").split(":")[0]
    ]);
  }

  async groupInviteCode(chatId: string): Promise<unknown> {
    return this.requireSock().groupInviteCode(chatId);
  }

  async setGroupSubject(chatId: string, subject: string): Promise<unknown> {
    return this.requireSock().groupUpdateSubject(chatId, String(subject));
  }

  async setGroupDescription(chatId: string, description: string): Promise<unknown> {
    return this.requireSock().groupUpdateDescription(chatId, String(description));
  }

  async setGroupAnnounce(chatId: string, announce = true): Promise<unknown> {
    return this.requireSock().groupSettingUpdate(chatId, announce ? "announcement" : "not_announcement");
  }

  async setGroupRestrict(chatId: string, restrict = true): Promise<unknown> {
    return this.requireSock().groupSettingUpdate(chatId, restrict ? "locked" : "unlocked");
  }

  // --- Calls & polls --------------------------------------------------------
  async rejectCall(callId: string, callFrom: string): Promise<unknown> {
    return this.requireConn().rejectCall(callId, callFrom);
  }

  watchCalls(fn: (call: any) => void): unknown {
    return this.requireConn().watchCalls(fn);
  }

  watchPoll(fn: (key: any, tally: unknown, updates: unknown[]) => void): void {
    this.requireConn().watchPoll(fn);
  }

  getCachedMessage(key: unknown): unknown {
    return this._conn ? this._conn.getCachedMessage(key) : undefined;
  }

  // --- Advanced rich sends (delegating to the shared WhatsApp toolbox) -----
  async sendButtons(
    chatId: string,
    text: unknown,
    buttons: WA.ButtonInput[],
    opts: {
      footer?: string | null;
      quoted?: unknown;
      media?: WA.ButtonMedia | null;
      flow?: { messageParamsJson?: string };
    } = {}
  ): Promise<unknown> {
    const r = await this.requireConn().sendButtons(
      chatId,
      text,
      buttons,
      opts.footer ?? null,
      opts.quoted,
      opts.media || undefined,
      opts.flow
    );
    this.rememberSent(chatId, r);
    return r;
  }

  async sendIAMessage(
    chatId: string,
    buttons: WA.ButtonInput[],
    opts: {
      content?: unknown;
      footer?: string;
      header?: string;
      media?: unknown;
      gif?: boolean;
      quoted?: unknown;
    } = {}
  ): Promise<unknown> {
    const { quoted, ...rest } = opts;
    const r = await this.requireConn().sendIAMessage(chatId, buttons, quoted, rest);
    this.rememberSent(chatId, r);
    return r;
  }

  async sendCarousel(chatId: string, cards: WA.CarouselCard[], opts?: WA.CarouselOptions): Promise<unknown> {
    const r = await this.requireConn().carousel(chatId, cards, opts);
    this.rememberSent(chatId, r);
    return r;
  }

  async sendAd(chatId: string, text: unknown, ad: WA.AdReplyOptions, quoted?: unknown): Promise<unknown> {
    const r = await this.requireConn().sendAd(chatId, text, ad, quoted);
    this.rememberSent(chatId, r);
    return r;
  }

  async sendHtml(chatId: string, opts: WA.HtmlOptions = {}): Promise<unknown> {
    const r = await this.requireConn().sendHtml(chatId, opts);
    this.rememberSent(chatId, r);
    return r;
  }

  async sendRichResponse(chatId: string, blocks: WA.RichBlock[], opts?: WA.RichOptions): Promise<unknown> {
    const r = await this.requireConn().sendRichResponse(chatId, blocks, opts);
    this.rememberSent(chatId, r);
    return r;
  }

  async sendMetaMessage(chatId: string, blocks: WA.MetaBlock[], opts?: WA.MetaOptions): Promise<unknown> {
    const r = await this.requireConn().sendMetaMsg(chatId, blocks, opts);
    this.rememberSent(chatId, r);
    return r;
  }

  async sendAlbum(chatId: string, items: unknown[], quoted?: unknown): Promise<unknown[]> {
    return this.requireConn().sendAlbumMessage(chatId, items, quoted);
  }

  async sendProgress(chatId: string, text: unknown, steps: string[], quoted?: unknown): Promise<unknown> {
    const r = await this.requireConn().sendProgress(chatId, text, steps, quoted);
    this.rememberSent(chatId, r);
    return r;
  }

  async sendContact(chatId: string, name: string, number: string, quoted?: unknown): Promise<unknown> {
    const r = await this.requireConn().sendContact(chatId, name, number, quoted);
    this.rememberSent(chatId, r);
    return r;
  }

  async sendPtv(chatId: string, src: unknown, quoted?: unknown, caption?: string): Promise<unknown> {
    const r = await this.requireConn().sendPtv(chatId, src, quoted, caption);
    this.rememberSent(chatId, r);
    return r;
  }

  async deleteMessage(chatId: string, keyOrId: unknown): Promise<unknown> {
    return this.requireConn().deleteMessage(chatId, keyOrId);
  }

  async newsletterQuery(type: string, jid: string): Promise<unknown> {
    return this.requireConn().newsletterQuery(type, jid);
  }

  get conn(): Connection | null {
    return this._conn;
  }
}
