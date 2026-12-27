"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.WhatsAppAdapter = void 0;
exports.extractWhatsAppMedia = extractWhatsAppMedia;
const node_path_1 = __importDefault(require("node:path"));
const connection_js_1 = require("../../lib/connection.js");
const auth_js_1 = require("../../lib/auth.js");
const base_js_1 = require("./base.js");
const message_js_1 = require("../message.js");
const actions_js_1 = require("../actions.js");
const crypto_js_1 = require("../crypto.js");
const content_js_1 = require("../content.js");
const lru_js_1 = require("../common/lru.js");
const WA_MEDIA_KINDS = {
    image: "image",
    video: "video",
    ptv: "video",
    audio: "audio",
    document: "document",
    sticker: "sticker"
};
/** Extract normalized media metadata from a serialized WhatsApp message. */
function extractWhatsAppMedia(m) {
    const rawType = String(m?.mtype || "").replace(/Message$/i, "");
    const kind = WA_MEDIA_KINDS[rawType];
    if (!kind)
        return undefined;
    const msg = m?.msg && typeof m.msg === "object" ? m.msg : {};
    let size;
    if (typeof msg.fileLength === "number")
        size = msg.fileLength;
    else if (msg.fileLength && typeof msg.fileLength === "object") {
        const n = Number(msg.fileLength.low ?? msg.fileLength);
        if (Number.isFinite(n))
            size = n;
    }
    return {
        kind,
        ...(msg.mimetype ? { mime: String(msg.mimetype) } : {}),
        ...(msg.fileName ? { filename: String(msg.fileName) } : {}),
        ...(size !== undefined ? { size } : {}),
        ...(m?.key?.id ? { id: String(m.key.id) } : {})
    };
}
function timestampOf(v) {
    if (!v)
        return Date.now();
    try {
        if (typeof v === "object" && typeof v.toNumber === "function")
            v = v.toNumber();
        const n = Number(v);
        if (!Number.isFinite(n) || n <= 0)
            return Date.now();
        return n < 1e12 ? n * 1000 : n;
    }
    catch {
        return Date.now();
    }
}
class WhatsAppAdapter extends base_js_1.BaseAdapter {
    platform = "whatsapp";
    sessionId;
    accountId;
    _conn = null;
    initialized = false;
    opts;
    lastSent = new Map();
    rememberSent(chatId, result) {
        if (!result || typeof result !== "object")
            return;
        if (result.key && typeof result.key === "object")
            (0, lru_js_1.boundedSet)(this.lastSent, chatId, result.key);
        else if (typeof result.id === "string")
            (0, lru_js_1.boundedSet)(this.lastSent, chatId, result);
    }
    constructor(sessionId, accountId, opts = {}) {
        super();
        this.sessionId = sessionId;
        this.accountId = accountId;
        this.opts = opts;
    }
    async initialize() {
        if (this.initialized)
            return;
        const baseDir = this.opts.session_dir || `./sessions/whatsapp/${this.accountId}`;
        let sessionDir = baseDir;
        // With an encryption key configured, store auth state encrypted in a single
        // file instead of plaintext Baileys creds.json files.
        const encKey = (0, crypto_js_1.resolveEncryptionKey)(this.opts.encryption);
        if (encKey) {
            sessionDir = await (0, auth_js_1.createAuthState)(`json://${node_path_1.default.join(String(baseDir), "auth.enc.json")}`, "auth", {
                key: encKey
            });
        }
        const pairing = this.opts.pairing || { state: false, number: "", code: "" };
        const legacyPluginsDir = typeof this.opts.plugins_dir === "string" && this.opts.plugins_dir ? this.opts.plugins_dir : undefined;
        const conn = new connection_js_1.Connection({
            ...(legacyPluginsDir ? { plugins_dir: legacyPluginsDir } : { load_plugins: false }),
            session_dir: sessionDir,
            online: !!this.opts.online,
            presence: this.opts.presence,
            pairing,
            prefix: this.opts.prefix || ".",
            ...(typeof this.opts.proxy === "string" && this.opts.proxy ? { proxy: this.opts.proxy } : {}),
            reconnectBaseMs: this.opts.reconnectBaseMs || 1000,
            reconnectMaxMs: this.opts.reconnectMaxMs || 30000
        });
        this._conn = conn;
        conn.on("prepare", (data) => {
            const display = data && data.display;
            if ((display === "qr" || display === "pairing") &&
                (this.status === "connecting" || this.status === "starting" || this.status === "awaiting_auth")) {
                this.setStatus("awaiting_auth");
            }
            this.emitEvent("prepare", data);
        });
        conn.on("import", (payload) => {
            try {
                this.emitMessage(this.normalize(payload));
            }
            catch (e) {
                this.emitEvent("error", { message: "normalize: " + String(e?.message || e) });
            }
        });
        conn.on("connect", (data) => {
            if (this.status === "stopped" || this.status === "stopping")
                return;
            const wasWaiting = this.status !== "online";
            this.setStatus("online");
            this.emitEvent("connect", data);
            if (wasWaiting)
                this.emitEvent("ready", { message: "WhatsApp connected" });
        });
        conn.on("reconnecting", (data) => {
            if (this.status === "stopped" || this.status === "stopping")
                return;
            this.setStatus("reconnecting");
            this.emitEvent("reconnecting", data);
        });
        conn.on("error", (data) => {
            const msg = data?.message || String(data);
            if (/logged out/i.test(msg)) {
                this.setStatus("logged_out", msg);
                return;
            }
            if (this.status === "stopped" || this.status === "stopping")
                return;
            this.emitEvent("error", data);
        });
        this.initialized = true;
    }
    normalize(payload) {
        const m = payload && payload.m ? payload.m : payload || {};
        const chatId = String(m.chat || m.key?.remoteJid || "");
        const isGroup = m.isGroup === true || chatId.endsWith("@g.us");
        const chatType = isGroup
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
        const adapter = this;
        const media = extractWhatsAppMedia(m);
        const download = async () => {
            if (!media)
                return null;
            const meta = {
                ...(media.mime ? { mime: media.mime } : {}),
                ...(media.filename ? { filename: media.filename } : {})
            };
            try {
                if (typeof m.download === "function") {
                    const out = await m.download();
                    if (Buffer.isBuffer(out))
                        return { buffer: out, ...meta };
                }
            }
            catch { }
            if (!adapter._conn)
                return null;
            try {
                const buffer = await adapter._conn.downloadMediaMessage(m, media.kind);
                return { buffer, ...meta };
            }
            catch {
                return null;
            }
        };
        const chat = { id: chatId, type: chatType };
        const sender = { id: senderId, name: senderName };
        const actions = {
            reply: async (content, opts) => {
                if ((0, content_js_1.isUnifiedContent)(content)) {
                    const r = await adapter.sendContent(chatId, content, opts);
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
            send: async (content, opts) => {
                const r = (0, content_js_1.isUnifiedContent)(content)
                    ? await adapter.sendContent(chatId, content, opts)
                    : await adapter.sendMessage(chatId, content, opts);
                adapter.rememberSent(chatId, r);
                return r;
            },
            edit: async (content, opts) => {
                if (!adapter._conn)
                    return undefined;
                let targetKey = rawKey;
                if (typeof opts === "string" || typeof opts === "number") {
                    targetKey = { ...(rawKey || {}), id: String(opts) };
                }
                else if (opts && typeof opts === "object" && opts.messageId !== undefined) {
                    targetKey = { ...(rawKey || {}), id: String(opts.messageId) };
                }
                else {
                    const last = (0, lru_js_1.boundedGet)(adapter.lastSent, chatId);
                    if (last)
                        targetKey = last;
                }
                try {
                    const normalized = (0, content_js_1.normalizeContent)(content, "whatsapp");
                    const editText = normalized.text || normalized.caption || (0, message_js_1.textOf)(content);
                    const r = await adapter._conn.sendMessage(chatId, { text: editText, edit: targetKey });
                    adapter.rememberSent(chatId, r);
                    return r;
                }
                catch {
                    return undefined;
                }
            },
            react: async (emoji) => {
                if (typeof m.react === "function")
                    return m.react(emoji);
                if (!adapter._conn)
                    return undefined;
                return adapter._conn.sendMessage(chatId, { react: { text: emoji, key: rawKey } });
            },
            delete: async (messageIdOverride) => {
                if (!adapter._conn)
                    return undefined;
                const key = messageIdOverride ? { ...(rawKey || {}), id: messageIdOverride } : rawKey;
                return adapter._conn.sendMessage(chatId, { delete: key });
            },
            typing: async (durationMs) => {
                const sock = adapter._conn?.conn;
                if (!sock)
                    return undefined;
                const fire = () => typeof sock.sendPresenceUpdate === "function"
                    ? sock.sendPresenceUpdate("composing", chatId)
                    : undefined;
                let first;
                try {
                    first = await fire();
                }
                catch { }
                const loop = (0, actions_js_1.scheduleTyping)(fire, durationMs);
                return loop ? { sent: true, loop } : first;
            },
            read: async () => {
                try {
                    const sock = adapter._conn?.conn;
                    if (sock && rawKey && typeof sock.readMessages === "function") {
                        return await sock.readMessages([rawKey]);
                    }
                }
                catch { }
                return undefined;
            },
            forward: async (targetChatId) => {
                if (!adapter._conn)
                    return undefined;
                try {
                    const r = await adapter._conn.sendMessage(String(targetChatId), { forward: m });
                    adapter.rememberSent(String(targetChatId), r);
                    return r;
                }
                catch {
                    return undefined;
                }
            }
        };
        const tapId = typeof m.tapId === "string" && m.tapId ? m.tapId : "";
        const selected = tapId ? (0, content_js_1.parseSelectCallback)(tapId) : null;
        return {
            chat,
            sender,
            message: { id: messageId, text, timestamp: timestampOf(m.messageTimestamp) },
            ...actions,
            ...(tapId
                ? {
                    interaction: {
                        kind: selected ? "select" : "button",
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
    async connect() {
        if (this.status === "online")
            return;
        if (!this._conn)
            await this.initialize();
        if (!this._conn)
            throw new Error("WhatsApp connection not initialized");
        this.setStatus("connecting");
        try {
            await this._conn.connect();
        }
        catch (e) {
            const msg = String(e?.message || e);
            this.setStatus("failed", msg);
            throw e;
        }
    }
    async disconnect() {
        this.setStatus("stopping");
        try {
            await this._conn?.close();
        }
        catch { }
        this._conn = null;
        this.initialized = false;
        this.setStatus("stopped");
    }
    async destroy() {
        await this.disconnect();
        this._conn = null;
        this.initialized = false;
        this.removeAllListeners();
    }
    /** Send unified rich content (text/media/poll/buttons/selects) on WhatsApp. */
    async sendContent(chatId, content, opts) {
        if (!this._conn)
            throw new Error("WhatsApp not connected");
        const c = (0, content_js_1.normalizeContent)(content, "whatsapp");
        if (c.selects.length && !c.media && !c.poll) {
            const list = [];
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
                                id: (0, content_js_1.encodeSelectCallback)(select.id || "select", option.value),
                                title: option.label,
                                description: option.description || ""
                            }))
                        }
                    ]
                });
            }
            const text = (0, content_js_1.unifiedText)(content, "whatsapp") || c.caption || c.text;
            const quoted = opts && typeof opts === "object" ? opts.quoted : undefined;
            const result = await this._conn.sendButtons(chatId, text, list, "", quoted);
            this.rememberSent(String(chatId), result);
            return result;
        }
        const payload = (0, content_js_1.buildWhatsAppContent)(c);
        const result = await this._conn.sendMessage(chatId, payload, opts);
        this.rememberSent(String(chatId), result);
        return result;
    }
    async sendMessage(chatId, content, opts) {
        if (!this._conn)
            throw new Error("WhatsApp not connected");
        if ((0, content_js_1.isUnifiedContent)(content))
            return this.sendContent(chatId, content, opts);
        const result = await this._conn.sendMessage(chatId, content, opts);
        this.rememberSent(String(chatId), result);
        return result;
    }
    getCapabilities() {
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
    requireConn() {
        if (!this._conn)
            throw new Error("WhatsApp not connected");
        return this._conn;
    }
    requireSock() {
        const sock = this._conn?.conn;
        if (!sock)
            throw new Error("WhatsApp not connected");
        return sock;
    }
    /** True when the bot account is an admin in the given WhatsApp group. */
    async isBotAdmin(chatId) {
        const sock = this.sock;
        if (!sock || !/@g\.us$/.test(String(chatId)))
            return false;
        try {
            const meta = await sock.groupMetadata(chatId);
            const bare = (v) => String(v || "")
                .split("@")[0]
                .split(":")[0];
            const me = bare(sock.user && sock.user.id);
            if (!me)
                return false;
            const participants = Array.isArray(meta && meta.participants) ? meta.participants : [];
            const entry = participants.find((p) => bare(p && (p.id || p.jid || p.phoneNumber)) === me);
            const flag = String((entry && entry.admin) || "").toLowerCase();
            return flag === "admin" || flag === "superadmin";
        }
        catch {
            return false;
        }
    }
    get sock() {
        return this._conn ? this._conn.conn : null;
    }
    // --- Groups ---------------------------------------------------------------
    async groupMetadata(chatId) {
        return this.requireSock().groupMetadata(chatId);
    }
    async groupAdmin(chatId, action, users) {
        return this.requireConn().groupAdmin(chatId, action, users);
    }
    async promote(chatId, users) {
        return this.groupAdmin(chatId, "promote", users);
    }
    async demote(chatId, users) {
        return this.groupAdmin(chatId, "demote", users);
    }
    async addParticipants(chatId, users) {
        return this.groupAdmin(chatId, "add", users);
    }
    async removeParticipants(chatId, users) {
        return this.groupAdmin(chatId, "remove", users);
    }
    async groupApprove(chatId, users, approve = true) {
        return this.requireConn().groupApprove(chatId, users, approve);
    }
    async groupRequestParticipants(chatId) {
        const sock = this.requireSock();
        if (typeof sock.groupRequestParticipantsList === "function") {
            return (await sock.groupRequestParticipantsList(chatId)) || [];
        }
        return [];
    }
    async leaveGroup(chatId) {
        const sock = this.requireSock();
        if (typeof sock.groupLeave === "function")
            return sock.groupLeave(chatId);
        return this.requireConn().groupAdmin(chatId, "remove", [
            String((sock.user && sock.user.id) || "").split(":")[0]
        ]);
    }
    async groupInviteCode(chatId) {
        return this.requireSock().groupInviteCode(chatId);
    }
    async setGroupSubject(chatId, subject) {
        return this.requireSock().groupUpdateSubject(chatId, String(subject));
    }
    async setGroupDescription(chatId, description) {
        return this.requireSock().groupUpdateDescription(chatId, String(description));
    }
    async setGroupAnnounce(chatId, announce = true) {
        return this.requireSock().groupSettingUpdate(chatId, announce ? "announcement" : "not_announcement");
    }
    async setGroupRestrict(chatId, restrict = true) {
        return this.requireSock().groupSettingUpdate(chatId, restrict ? "locked" : "unlocked");
    }
    // --- Calls & polls --------------------------------------------------------
    async rejectCall(callId, callFrom) {
        return this.requireConn().rejectCall(callId, callFrom);
    }
    watchCalls(fn) {
        return this.requireConn().watchCalls(fn);
    }
    watchPoll(fn) {
        this.requireConn().watchPoll(fn);
    }
    getCachedMessage(key) {
        return this._conn ? this._conn.getCachedMessage(key) : undefined;
    }
    // --- Advanced rich sends (delegating to the shared WhatsApp toolbox) -----
    async sendButtons(chatId, text, buttons, opts = {}) {
        const r = await this.requireConn().sendButtons(chatId, text, buttons, opts.footer ?? null, opts.quoted, opts.media || undefined, opts.flow);
        this.rememberSent(chatId, r);
        return r;
    }
    async sendIAMessage(chatId, buttons, opts = {}) {
        const { quoted, ...rest } = opts;
        const r = await this.requireConn().sendIAMessage(chatId, buttons, quoted, rest);
        this.rememberSent(chatId, r);
        return r;
    }
    async sendCarousel(chatId, cards, opts) {
        const r = await this.requireConn().carousel(chatId, cards, opts);
        this.rememberSent(chatId, r);
        return r;
    }
    async sendAd(chatId, text, ad, quoted) {
        const r = await this.requireConn().sendAd(chatId, text, ad, quoted);
        this.rememberSent(chatId, r);
        return r;
    }
    async sendHtml(chatId, opts = {}) {
        const r = await this.requireConn().sendHtml(chatId, opts);
        this.rememberSent(chatId, r);
        return r;
    }
    async sendRichResponse(chatId, blocks, opts) {
        const r = await this.requireConn().sendRichResponse(chatId, blocks, opts);
        this.rememberSent(chatId, r);
        return r;
    }
    async sendMetaMessage(chatId, blocks, opts) {
        const r = await this.requireConn().sendMetaMsg(chatId, blocks, opts);
        this.rememberSent(chatId, r);
        return r;
    }
    async sendAlbum(chatId, items, quoted) {
        return this.requireConn().sendAlbumMessage(chatId, items, quoted);
    }
    async sendProgress(chatId, text, steps, quoted) {
        const r = await this.requireConn().sendProgress(chatId, text, steps, quoted);
        this.rememberSent(chatId, r);
        return r;
    }
    async sendContact(chatId, name, number, quoted) {
        const r = await this.requireConn().sendContact(chatId, name, number, quoted);
        this.rememberSent(chatId, r);
        return r;
    }
    async sendPtv(chatId, src, quoted, caption) {
        const r = await this.requireConn().sendPtv(chatId, src, quoted, caption);
        this.rememberSent(chatId, r);
        return r;
    }
    async deleteMessage(chatId, keyOrId) {
        return this.requireConn().deleteMessage(chatId, keyOrId);
    }
    async newsletterQuery(type, jid) {
        return this.requireConn().newsletterQuery(type, jid);
    }
    get conn() {
        return this._conn;
    }
}
exports.WhatsAppAdapter = WhatsAppAdapter;
