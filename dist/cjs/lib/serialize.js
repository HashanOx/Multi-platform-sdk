"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.defaultBotFn = defaultBotFn;
exports.smsg = smsg;
exports.serializeM = serializeM;
const loader_js_1 = require("../sdk/loader.js");
const whatsapp_js_1 = require("../sdk/whatsapp.js");
let cached = null;
async function baileys() {
    if (!cached) {
        cached = (async () => {
            try {
                return (0, loader_js_1.need)("@whiskeysockets/baileys");
            }
            catch {
                return (0, loader_js_1.needAsync)("baileys");
            }
        })();
    }
    return cached;
}
function defaultBotFn(id) {
    const s = String(id || "");
    return s.startsWith("BAE5") || s.indexOf("-") > 1;
}
async function smsg(sock, m, ctx = {}) {
    const B = await baileys();
    const M = B.proto.WebMessageInfo;
    if (!m)
        return m;
    m = M.fromObject(m);
    const botFn = ctx.botFn || defaultBotFn;
    const decode = (s) => {
        try {
            if (sock && typeof sock.decodeJid === "function")
                return sock.decodeJid(s);
            if (B && typeof B.jidNormalizedUser === "function")
                return B.jidNormalizedUser(s);
            if (B && typeof B.jidDecode === "function") {
                const d = B.jidDecode(s);
                if (d && d.user)
                    return d.user + "@" + (d.server || "s.whatsapp.net");
            }
        }
        catch { }
        return s;
    };
    const sameJid = (a, b) => {
        try {
            if (B && typeof B.areJidsSameUser === "function")
                return B.areJidsSameUser(a, b);
        }
        catch { }
        return a === b;
    };
    const isGroupJid = (j) => {
        try {
            if (B && typeof B.isJidGroup === "function" && typeof j === "string")
                return B.isJidGroup(j);
        }
        catch { }
        return typeof j === "string" && j.endsWith("@g.us");
    };
    const isStatusJid = (j) => {
        try {
            if (B && typeof B.isJidStatusBroadcast === "function" && typeof j === "string")
                return B.isJidStatusBroadcast(j);
        }
        catch { }
        return j === "status@broadcast";
    };
    if (m.key) {
        m.id = m.key.id;
        m.isBaileys = botFn(m.id);
        m.chat = decode(m.key.remoteJid || (m.message && m.message.senderKeyDistributionMessage && m.message.senderKeyDistributionMessage.groupId) || "");
        m.isGroup = isGroupJid(m.chat);
        m.sender = decode((m.key.fromMe && sock.user && sock.user.id) || m.participant || m.key.participant || m.chat || "");
        try {
            m.fromMe = m.key.fromMe || (B.areJidsSameUser ? B.areJidsSameUser(m.sender, sock.user.id) : m.sender === sock.user.id);
        }
        catch {
            m.fromMe = !!m.key.fromMe;
        }
    }
    if (m.message) {
        // Unwrap container messages (ephemeral, view-once, edited, ...) so the
        // inner content is what gets parsed for text, media, mentions and quotes.
        let content = m.message;
        for (let depth = 0; depth < 5; depth++) {
            const wrapper = ["ephemeralMessage", "viewOnceMessage", "viewOnceMessageV2", "viewOnceMessageV2Extension", "documentWithCaptionMessage", "editedMessage"]
                .find((w) => content && content[w] && content[w].message);
            if (!wrapper)
                break;
            content = content[wrapper].message;
        }
        const mtype = Object.keys(content || {});
        m.mtype =
            !["senderKeyDistributionMessage", "messageContextInfo"].includes(mtype[0]) && mtype[0] ||
                (mtype.length >= 3 && mtype[1] !== "messageContextInfo" && mtype[1]) ||
                mtype[mtype.length - 1];
        m.msg = content[m.mtype];
        if (isStatusJid(m.chat) && ["protocolMessage", "senderKeyDistributionMessage"].includes(m.mtype)) {
            m.chat = (m.key.remoteJid !== "status@broadcast" && m.key.remoteJid) || m.sender;
        }
        if (m.mtype === "protocolMessage" && m.msg.key) {
            if (isStatusJid(m.msg.key.remoteJid))
                m.msg.key.remoteJid = m.chat;
            if (!m.msg.key.participant || m.msg.key.participant === "status_me")
                m.msg.key.participant = m.sender;
            try {
                m.msg.key.fromMe = sameJid(decode(m.msg.key.participant), decode(sock.user.id));
            }
            catch { }
            if (!m.msg.key.fromMe && sameJid(m.msg.key.remoteJid, decode(sock.user.id)))
                m.msg.key.remoteJid = m.sender;
        }
        const rawText = m.msg && typeof m.msg === "object" ? (m.msg.text || m.msg.caption || m.msg.contentText) : m.msg;
        m.text = typeof rawText === "string" ? rawText : "";
        if (!m.text && m.msg && typeof m.msg === "object") {
            // Interactive templates and similar carry their display text elsewhere.
            m.text =
                (typeof m.msg.selectedDisplayText === "string" && m.msg.selectedDisplayText) ||
                    (m.msg.hydratedTemplate && typeof m.msg.hydratedTemplate.hydratedContentText === "string" && m.msg.hydratedTemplate.hydratedContentText) ||
                    "";
        }
        try {
            const tapId = (0, whatsapp_js_1.tap)(m.message);
            if (tapId) {
                m.text = tapId;
                m.tapId = tapId;
            }
        }
        catch { }
        m.mentionedJid =
            (m.msg && m.msg.contextInfo && m.msg.contextInfo.mentionedJid && m.msg.contextInfo.mentionedJid.length && m.msg.contextInfo.mentionedJid) || [];
        const forwardInfo = (m.msg && m.msg.contextInfo) || {};
        m.isForwarded = forwardInfo.isForwarded === true || Number(forwardInfo.forwardingScore) > 0;
        m.forwardScore = Number(forwardInfo.forwardingScore) || 0;
        const rawQuoted = m.msg && m.msg.contextInfo && m.msg.contextInfo.quotedMessage
            ? m.msg.contextInfo.quotedMessage
            : null;
        let quoted = null;
        let quotedType = "";
        if (rawQuoted && typeof rawQuoted === "object" && !Array.isArray(rawQuoted)) {
            quotedType = Object.keys(rawQuoted).find((key) => {
                const value = rawQuoted[key];
                return value !== undefined && value !== null;
            }) || "";
            const rawInner = quotedType ? rawQuoted[quotedType] : undefined;
            if (typeof rawInner === "string")
                quoted = { text: rawInner };
            else if (rawInner && typeof rawInner === "object" && !Array.isArray(rawInner)) {
                quoted = rawInner;
            }
            else if (quotedType && rawInner !== undefined && rawInner !== null) {
                quoted = { text: String(rawInner) };
            }
        }
        m.quoted = quoted;
        if (m.quoted && quoted) {
            const type = quotedType;
            m.quoted.mtype = type;
            m.quoted.id = m.msg.contextInfo.stanzaId;
            m.quoted.chat = decode(m.msg.contextInfo.remoteJid || m.chat || m.sender);
            m.quoted.sender = decode(m.msg.contextInfo.participant || m.chat);
            m.quoted.fromMe = sameJid(m.quoted.sender, (sock.user && sock.user.id) || "");
            m.quoted.text = m.quoted.text || m.quoted.caption || m.quoted.contentText || "";
            try {
                m.quoted.name = sock.getName ? sock.getName(m.quoted.sender) : m.quoted.sender;
            }
            catch {
                m.quoted.name = m.quoted.sender;
            }
            m.quoted.mentionedJid =
                (m.quoted.contextInfo && m.quoted.contextInfo.mentionedJid && m.quoted.contextInfo.mentionedJid.length && m.quoted.contextInfo.mentionedJid) || [];
            const vM = (m.quoted.fakeObj = M.fromObject({
                key: { fromMe: m.quoted.fromMe, remoteJid: m.quoted.chat, id: m.quoted.id },
                message: rawQuoted,
                ...(m.isGroup ? { participant: m.quoted.sender } : {})
            }));
            m.getQuotedObj = m.getQuotedMessage = async () => {
                if (!m.quoted.id)
                    return null;
                let q = null;
                try {
                    if (ctx.store && ctx.store.loadMessage)
                        q = await ctx.store.loadMessage(m.chat, m.quoted.id);
                }
                catch { }
                return smsg(sock, M.fromObject(q || vM), ctx);
            };
            if (m.quoted.url || m.quoted.directPath) {
                m.quoted.download = (save) => sock.downloadM(m.quoted, String(m.quoted.mtype || "").replace(/message/i, ""), save);
            }
            m.quoted.reply = (text, chatId, options) => sock.reply(chatId ? chatId : m.chat, text, vM, options);
            m.quoted.copy = () => smsg(sock, M.fromObject(M.toObject(vM)), ctx);
            m.quoted.forward = (jid, force) => sock.forwardMessage(jid, vM, force === true);
            m.quoted.copyNForward = (jid, force, options = {}) => sock.copyNForward(jid, vM, force !== false, options || {});
            m.quoted.delete = () => sock.sendMessage(m.quoted.chat, { delete: vM.key });
        }
    }
    try {
        m.name = m.pushName || (sock.getName ? sock.getName(m.sender) : m.sender);
    }
    catch {
        m.name = m.pushName || m.sender;
    }
    if (m.msg && m.msg.url) {
        m.download = (save) => sock.downloadM(m.msg, String(m.mtype || "").replace(/message/i, ""), save);
    }
    m.copy = () => smsg(sock, M.fromObject(M.toObject(m)), ctx);
    m.forward = (jid, force, options) => sock.copyNForward(jid || m.chat, m, force === true, options || {});
    m.reply = async (text, options) => {
        try {
            const isMedia = options && typeof options === "object" &&
                (options.image || options.video || options.audio || options.document || options.sticker);
            if (isMedia) {
                const content = { ...options };
                if (text != null)
                    content.caption = typeof text === "string" ? text : String(text);
                return await sock.sendMessage(m.chat, content, { quoted: m });
            }
            return await sock.reply(m.chat, text == null ? options : text, m);
        }
        catch {
            try {
                return await sock.reply(m.chat, text == null ? options : text, m);
            }
            catch {
                return undefined;
            }
        }
    };
    m.react = async (emoji) => sock.sendMessage(m.chat, { react: { text: emoji, key: m.key } });
    m.copyNForward = (jid, force, options) => sock.copyNForward(jid || m.chat, m, force !== false, options || {});
    m.delete = () => sock.sendMessage(m.chat, { delete: m.key });
    try {
        if (m.msg && m.mtype === "protocolMessage" && ctx.emit) {
            ctx.emit("message.delete", m.msg.key);
        }
    }
    catch { }
    return m;
}
function serializeM(sock, m, ctx) {
    return smsg(sock, m, ctx);
}
