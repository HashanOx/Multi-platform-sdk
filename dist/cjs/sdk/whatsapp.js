"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.SpamDetection = exports.Cooldown = void 0;
exports.baileys = baileys;
exports.send = send;
exports.forward = forward;
exports.reply = reply;
exports.sendWithContext = sendWithContext;
exports.poll = poll;
exports.adReply = adReply;
exports.sendAd = sendAd;
exports.kindOf = kindOf;
exports.file = file;
exports.sticker = sticker;
exports.react = react;
exports.quick = quick;
exports.url = url;
exports.copy = copy;
exports.call = call;
exports.section = section;
exports.menu = menu;
exports.normInteractive = normInteractive;
exports.buttons = buttons;
exports.flow = flow;
exports.sendIAMessage = sendIAMessage;
exports.normalizeContent = normalizeContent;
exports.tap = tap;
exports.mention = mention;
exports.forwardInfo = forwardInfo;
exports.tallyPoll = tallyPoll;
exports.typing = typing;
exports.broadcast = broadcast;
exports.groupAdmin = groupAdmin;
exports.groupApprove = groupApprove;
exports.watchPoll = watchPoll;
exports.delay = delay;
exports.download = download;
exports.media = media;
exports.rejectCall = rejectCall;
exports.richContextInfo = richContextInfo;
exports.richMessageContext = richMessageContext;
exports.richMessageId = richMessageId;
exports.sendHtml = sendHtml;
exports.sendRichResponse = sendRichResponse;
exports.watchCalls = watchCalls;
exports.sendMetaMsg = sendMetaMsg;
exports.deleteMessage = deleteMessage;
exports.carousel = carousel;
exports.groupInvite = groupInvite;
exports.newsletterQuery = newsletterQuery;
exports.markRead = markRead;
exports.presenceSubscribe = presenceSubscribe;
const cooldown_js_1 = require("./common/cooldown.js");
Object.defineProperty(exports, "Cooldown", { enumerable: true, get: function () { return cooldown_js_1.Cooldown; } });
Object.defineProperty(exports, "SpamDetection", { enumerable: true, get: function () { return cooldown_js_1.SpamDetection; } });
const converter_js_1 = require("./common/converter.js");
const loader_js_1 = require("./loader.js");
const node_crypto_1 = __importDefault(require("node:crypto"));
function baileys() {
    try {
        return (0, loader_js_1.need)("baileys");
    }
    catch {
        return (0, loader_js_1.need)("@whiskeysockets/baileys");
    }
}
async function send(sock, chat, content, quoted) {
    const payload = typeof content === "string" ? { text: content } : content;
    return sock.sendMessage(chat, payload, quoted ? { quoted } : {});
}
async function forward(sock, chat, msg, force = true, options) {
    return sock.sendMessage(chat, Object.assign({ forward: msg, forceForward: force !== false }, options || {}));
}
async function reply(sock, chat, text, quoted) {
    return send(sock, chat, { text: String(text == null ? "" : text) }, quoted);
}
async function sendWithContext(sock, chat, content, ctx = {}) {
    if (ctx.forward) {
        return sock.sendMessage(chat, { forward: ctx.forward, forceForward: ctx.forceForward !== false });
    }
    const text = typeof content === "string" ? { text: content } : (content || {});
    if (ctx.mentions && ctx.mentions.length && text && typeof text === "object") {
        text.contextInfo = Object.assign({}, text.contextInfo, { mentionedJid: ctx.mentions });
    }
    return send(sock, chat, text, ctx.quoted);
}
async function poll(sock, chat, question, options, quoted) {
    const values = (options || [])
        .map((s) => String(s).slice(0, 100))
        .filter(Boolean)
        .slice(0, 12);
    if (!question || values.length < 2)
        throw new Error("Poll needs a question and at least 2 options.");
    return send(sock, chat, { poll: { name: String(question).slice(0, 300), values, selectableCount: 1 } }, quoted);
}
function adReply(opts = {}) {
    return {
        showAdAttribution: opts.showAd !== false,
        title: opts.title || "",
        body: opts.body || null,
        sourceUrl: opts.url || "",
        mediaType: opts.mediaType || 1,
        renderLargerThumbnail: !!opts.largeThumb,
        thumbnailUrl: opts.thumbnailUrl,
        thumbnail: opts.thumbnail
    };
}
async function sendAd(sock, chat, text, ad, quoted) {
    return send(sock, chat, {
        text: String(text == null ? "" : text),
        contextInfo: { externalAdReply: adReply(ad) }
    }, quoted);
}
function kindOf(name) {
    let path = String(name || "").split(/[?#]/)[0];
    // For URLs only the pathname extension matters (dots can appear in hosts/queries).
    if (/^https?:\/\//i.test(path)) {
        try {
            path = new URL(path).pathname;
        }
        catch { }
    }
    const ext = path.includes(".") ? path.split(".").pop().toLowerCase() : "";
    if (["jpg", "jpeg", "png", "gif", "webp"].includes(ext))
        return "image";
    if (["mp4", "mov", "mkv", "webm", "3gp"].includes(ext))
        return "video";
    if (["mp3", "ogg", "oga", "wav", "m4a", "opus"].includes(ext))
        return "audio";
    return "document";
}
async function file(sock, chat, src, filename, caption, quoted) {
    const name = filename || "file";
    const kind = kindOf(typeof src === "string" && /^https?:\/\//.test(src) ? src : name);
    const content = {};
    if (typeof src === "string" && /^https?:\/\//.test(src))
        content[kind] = { url: src };
    else
        content[kind] = src;
    if (kind === "audio") {
        const media = content[kind];
        if (typeof media === "object" && media !== null && !Buffer.isBuffer(media)) {
            content[kind] = { ...media, mimetype: media.mimetype || "audio/mpeg" };
        }
        else if (Buffer.isBuffer(content[kind]) && !content.mimetype) {
            content.mimetype = "audio/mpeg";
        }
    }
    if (caption)
        content.caption = String(caption).slice(0, 1000);
    if (kind === "document")
        content.fileName = name;
    return send(sock, chat, content, quoted);
}
async function sticker(sock, chat, buf, quoted, opts = {}) {
    let out = buf;
    if (!opts.raw) {
        out = await (0, converter_js_1.sticker)(buf, { packname: opts.packname, author: opts.author });
    }
    if (!out)
        throw new Error("Sticker conversion failed.");
    return send(sock, chat, { sticker: out }, quoted);
}
async function react(sock, chat, key, emoji) {
    return send(sock, chat, { react: { text: String(emoji || "").slice(0, 8), key } }, undefined);
}
function quick(id, label) {
    return { id: String(id), text: String(label) };
}
function url(link, label) {
    return { url: String(link), text: String(label) };
}
function copy(code, label) {
    return { copy: String(code), text: String(label) };
}
function call(number, label) {
    return { call: String(number), text: String(label) };
}
function section(title, rows) {
    return {
        title: String(title),
        rows: (rows || []).map((r) => Array.isArray(r) ? { id: String(r[0]), title: String(r[1]), description: r[2] ? String(r[2]) : "" } : r)
    };
}
function menu(label, sections) {
    return { text: String(label), sections: sections || [] };
}
function normRow(r) {
    if (Array.isArray(r))
        return { id: String(r[0]), title: String(r[1] || r[0]), description: r[2] ? String(r[2]) : undefined };
    const o = r;
    return {
        id: String(o.id || ""),
        title: String(o.title || o.id || ""),
        description: o.description ? String(o.description) : undefined
    };
}
function normInteractive(b) {
    const btn = Array.isArray(b)
        ? { id: String(b[0]), text: String(b[1]) }
        : { ...(b || {}) };
    if (btn.name && btn.buttonParamsJson) {
        return {
            name: btn.name,
            buttonParamsJson: typeof btn.buttonParamsJson === "string" ? btn.buttonParamsJson : JSON.stringify(btn.buttonParamsJson)
        };
    }
    const label = String(btn.text || btn.label || btn.title || "");
    if (btn.sections)
        return {
            name: "single_select",
            buttonParamsJson: JSON.stringify({ title: label || "Menu", sections: btn.sections })
        };
    if (btn.rows) {
        return {
            name: "single_select",
            buttonParamsJson: JSON.stringify({
                title: label || "Menu",
                sections: [{ title: label || "Menu", rows: btn.rows.map(normRow) }]
            })
        };
    }
    if (btn.url)
        return {
            name: "cta_url",
            buttonParamsJson: JSON.stringify({ display_text: label, url: String(btn.url) })
        };
    if (btn.copy)
        return {
            name: "cta_copy",
            buttonParamsJson: JSON.stringify({ display_text: label, copy_code: String(btn.copy) })
        };
    if (btn.call)
        return {
            name: "cta_call",
            buttonParamsJson: JSON.stringify({
                display_text: label,
                phone_number: String(btn.call).replace(/\D/g, "")
            })
        };
    return {
        name: "quick_reply",
        buttonParamsJson: JSON.stringify({ display_text: label, id: String(btn.id || label) })
    };
}
async function mediaHeader(sock, media) {
    if (media.location) {
        const loc = media.location;
        return {
            title: String(media.title || ""),
            locationMessage: {
                degreesLatitude: Number(loc.lat ?? loc.latitude),
                degreesLongitude: Number(loc.lng ?? loc.lon ?? loc.longitude)
            },
            hasMediaAttachment: false
        };
    }
    const B = baileys();
    let src = media.image || media.video;
    if (typeof src === "string" && /^https?:\/\//.test(src))
        src = { url: src };
    if (!src)
        throw new Error("media needs { image } or { video }.");
    if (typeof sock.waUploadToServer !== "function")
        throw new Error("socket cannot upload media.");
    if (typeof B.prepareWAMessageMedia !== "function")
        throw new Error("baileys cannot prepare media.");
    const kind = media.video ? "video" : "image";
    const up = await B.prepareWAMessageMedia({ [kind]: src }, { upload: (...a) => sock.waUploadToServer(...a) });
    const msgKey = kind + "Message";
    const inner = (up && up[msgKey]) || {};
    if (media.video && media.gif)
        inner.gifPlayback = true;
    const header = { title: String(media.title || ""), hasMediaAttachment: true };
    header[msgKey] = inner;
    return header;
}
function loadHelper() {
    try {
        return (0, loader_js_1.need)("baileys_helper");
    }
    catch {
        return null;
    }
}
function sentKey(chat, sent, fallbackId) {
    const id = (sent && sent.key && sent.key.id) || (typeof sent === "string" ? sent : fallbackId) || "";
    return { key: { remoteJid: chat, fromMe: true, id: String(id) } };
}
async function buttons(sock, chat, text, list, footer, quoted, media, flow) {
    const btns = (list || []).map(normInteractive).filter(Boolean).slice(0, 10);
    if (!btns.length)
        throw new Error("buttons needs at least 1 button.");
    const interactive = {
        body: { text: String(text == null ? "" : text) },
        nativeFlowMessage: {
            buttons: btns,
            ...(flow && flow.messageParamsJson ? { messageParamsJson: flow.messageParamsJson } : {})
        }
    };
    if (footer)
        interactive.footer = { text: String(footer) };
    if (media)
        interactive.header = await mediaHeader(sock, media);
    const options = quoted && quoted.key ? { quoted } : {};
    const helper = loadHelper();
    if (helper && helper.sendInteractiveMessage) {
        const sent = await helper.sendInteractiveMessage(sock, chat, { interactiveMessage: interactive }, options);
        return sentKey(chat, sent);
    }
    if (quoted && quoted.key) {
        interactive.contextInfo = {
            stanzaId: quoted.key.id,
            participant: quoted.key.participant || quoted.key.remoteJid
        };
        if (quoted.message)
            interactive.contextInfo.quotedMessage = quoted.message;
    }
    const B = baileys();
    const messageId = B.generateMessageID
        ? B.generateMessageID()
        : "3EB0" + Math.random().toString(16).slice(2, 10).toUpperCase();
    const sent = await sock.relayMessage(chat, { interactiveMessage: interactive }, { messageId });
    return sentKey(chat, sent, messageId);
}
async function flow(sock, chat, text, list, footer, quoted, media) {
    return buttons(sock, chat, text, list, footer, quoted, media);
}
async function sendIAMessage(sock, chat, list, quoted, opts = {}) {
    let media = null;
    if (opts.media) {
        const src = opts.media;
        const isVideo = /\.(mp4|mov|webm|mkv|gif)(\?|#|$)/i.test(typeof src === "string" ? src : src.filename || "");
        media = isVideo
            ? { video: src, title: opts.header, gif: !!opts.gif }
            : { image: src, title: opts.header };
    }
    return buttons(sock, chat, opts.content, list, opts.footer, quoted, media);
}
function normalizeContent(content) {
    try {
        const B = baileys();
        if (B && typeof B.normalizeMessageContent === "function")
            return B.normalizeMessageContent(content);
    }
    catch { }
    let cur = content;
    for (let i = 0; i < 5 && cur; i++) {
        const next = cur.ephemeralMessage ||
            cur.viewOnceMessage ||
            cur.viewOnceMessageV2 ||
            cur.viewOnceMessageV2Extension ||
            cur.documentWithCaptionMessage ||
            cur.editedMessage ||
            cur.associatedChildMessage ||
            cur.groupStatusMessage ||
            cur.groupStatusMessageV2;
        if (!next || !next.message)
            break;
        cur = next.message;
    }
    return cur;
}
function pickParam(params, keys) {
    for (const k of keys) {
        const v = params[k];
        if (typeof v === "string" && v)
            return v;
    }
    return null;
}
function tap(m) {
    const raw = (m && m.message) || m || {};
    const msg = normalizeContent(raw) || {};
    if (msg.buttonsResponseMessage)
        return msg.buttonsResponseMessage.selectedButtonId || null;
    if (msg.templateButtonReplyMessage)
        return msg.templateButtonReplyMessage.selectedId || null;
    if (msg.listResponseMessage && msg.listResponseMessage.singleSelectReply) {
        return msg.listResponseMessage.singleSelectReply.selectedRowId || null;
    }
    const ir = msg.interactiveResponseMessage;
    const flow = ir && ir.nativeFlowResponseMessage;
    if (flow && typeof flow.paramsJson === "string" && flow.paramsJson) {
        const name = String(flow.name || "");
        if (name &&
            name !== "quick_reply" &&
            name !== "single_select" &&
            name !== "button_click" &&
            name !== "list_select")
            return null;
        try {
            const p = JSON.parse(flow.paramsJson);
            return pickParam(p, ["id", "button_id", "row_id"]);
        }
        catch {
            return null;
        }
    }
    return null;
}
function mention(text) {
    const out = [];
    const re = /@(\d{8,16})/g;
    let m;
    while ((m = re.exec(String(text || "")))) {
        const jid = m[1] + "@s.whatsapp.net";
        if (!out.includes(jid))
            out.push(jid);
    }
    return out;
}
function forwardInfo(msg) {
    const outer = msg || {};
    if (typeof outer.isForwarded === "boolean") {
        return { forwarded: outer.isForwarded, score: Number(outer.forwardScore) || 0 };
    }
    const m = outer.message || outer;
    if (typeof m.isForwarded === "boolean") {
        return { forwarded: m.isForwarded, score: Number(m.forwardScore) || 0 };
    }
    const pools = [m.msg && m.msg.contextInfo, m.contextInfo];
    if (m.message && typeof m.message === "object") {
        for (const k of Object.keys(m.message)) {
            const inner = m.message[k];
            if (inner && typeof inner === "object")
                pools.push(inner.contextInfo);
        }
    }
    else if (m && typeof m === "object") {
        for (const k of Object.keys(m)) {
            if (k === "contextInfo" || k === "msg" || k === "message")
                continue;
            const inner = m[k];
            if (inner && typeof inner === "object")
                pools.push(inner.contextInfo);
        }
    }
    for (const info of pools) {
        const o = (info || {});
        const score = Number(o.forwardingScore) || 0;
        if (o.isForwarded === true || score > 0)
            return { forwarded: true, score };
    }
    return { forwarded: false, score: 0 };
}
function tallyPoll(pollCreation, pollUpdates) {
    const B = baileys();
    if (typeof B.getAggregateVotesInPollMessage !== "function")
        throw new Error("Baileys cannot aggregate poll votes.");
    const anyMsg = pollCreation;
    // Accept either a raw WAMessage ({ key, message }) or the message content itself.
    const content = anyMsg && typeof anyMsg === "object" && anyMsg.message && typeof anyMsg.message === "object"
        ? anyMsg.message
        : pollCreation;
    return B.getAggregateVotesInPollMessage({ message: content, pollUpdates });
}
async function typing(sock, chat, action = "composing", ms) {
    await sock.sendPresenceUpdate(action, chat);
    if (ms && ms > 0 && (action === "composing" || action === "recording")) {
        await new Promise((r) => setTimeout(r, ms));
        await sock.sendPresenceUpdate("paused", chat).catch(() => { });
    }
    return true;
}
async function broadcast(sock, jids, content, gapMs = 1500) {
    const out = [];
    for (const jid of jids || []) {
        try {
            const built = typeof content === "function" ? await content(jid) : content;
            await sock.sendMessage(jid, typeof built === "string" ? { text: built } : built);
            out.push({ jid, ok: true });
        }
        catch (e) {
            out.push({ jid, ok: false, error: e?.message || e });
        }
        if (gapMs > 0)
            await new Promise((r) => setTimeout(r, gapMs));
    }
    return out;
}
async function groupAdmin(sock, chat, action, users) {
    const list = (Array.isArray(users) ? users : [users]).map(String).filter(Boolean);
    if (!list.length)
        throw new Error("groupAdmin needs at least 1 user.");
    return sock.groupParticipantsUpdate(chat, list, action);
}
async function groupApprove(sock, chat, users, approve = true) {
    const list = (Array.isArray(users) ? users : [users]).map(String).filter(Boolean);
    if (!list.length)
        throw new Error("groupApprove needs at least 1 user.");
    if (typeof sock.groupRequestParticipantsUpdate === "function") {
        return sock.groupRequestParticipantsUpdate(chat, list, approve ? "approve" : "reject");
    }
    return sock.groupParticipantsUpdate(chat, list, approve ? "add" : "remove");
}
function watchPoll(sock, getCreation, fn) {
    const handlers = (sock.__sdkPollHandlers = sock.__sdkPollHandlers || []);
    handlers.push({ getCreation, fn });
    if (sock.__sdkPollAttached)
        return;
    sock.__sdkPollAttached = true;
    sock.ev.on("messages.update", async (events) => {
        for (const { key, update } of events || []) {
            if (!update || !update.pollUpdates)
                continue;
            for (const h of sock.__sdkPollHandlers || []) {
                try {
                    const creation = await h.getCreation(key);
                    if (!creation)
                        continue;
                    h.fn(key, tallyPoll(creation, update.pollUpdates), update.pollUpdates);
                }
                catch { }
            }
        }
    });
}
function delay(ms) {
    return new Promise((r) => setTimeout(r, ms));
}
async function download(mediaMsg, kind, sock, fullMsg) {
    const B = baileys();
    try {
        if (B && typeof B.downloadMediaMessage === "function") {
            const target = fullMsg || mediaMsg;
            if (target && typeof target === "object" && target.message) {
                let ctx = undefined;
                if (sock && typeof sock.updateMediaMessage === "function") {
                    const fn = sock.updateMediaMessage.bind(sock);
                    ctx = { reuploadRequest: fn };
                }
                const out = ctx
                    ? await B.downloadMediaMessage(target, "buffer", {}, ctx)
                    : await B.downloadMediaMessage(target, "buffer", {});
                if (out)
                    return Buffer.isBuffer(out) ? out : Buffer.from(out);
            }
            if (mediaMsg && typeof mediaMsg === "object" && !mediaMsg.message) {
                const inner = mediaMsg;
                const looksMedia = Object.keys(inner).some((k) => k.toLowerCase().endsWith("message"));
                if (looksMedia) {
                    let ctx2 = undefined;
                    if (sock && typeof sock.updateMediaMessage === "function") {
                        const fn2 = sock.updateMediaMessage.bind(sock);
                        ctx2 = { reuploadRequest: fn2 };
                    }
                    const wrapped = { message: mediaMsg };
                    const out2 = ctx2
                        ? await B.downloadMediaMessage(wrapped, "buffer", {}, ctx2)
                        : await B.downloadMediaMessage(wrapped, "buffer", {});
                    if (out2)
                        return Buffer.isBuffer(out2) ? out2 : Buffer.from(out2);
                }
            }
        }
    }
    catch { }
    const { downloadContentFromMessage: dl } = B;
    const stream = await dl(mediaMsg, kind);
    const chunks = [];
    for await (const chunk of stream) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    return chunks.length === 1 ? chunks[0] : Buffer.concat(chunks);
}
async function media(sock, chat, buf, kind, quoted, extra) {
    const content = { ...(extra || {}) };
    if (kind === "audio") {
        content.audio = buf;
        if (!content.mimetype)
            content.mimetype = "audio/mpeg";
        if (content.ptt === undefined)
            content.ptt = true;
    }
    else {
        content[kind] = buf;
    }
    return send(sock, chat, content, quoted);
}
async function rejectCall(sock, callId, callFrom) {
    return sock.rejectCall(callId, callFrom);
}
function richContextInfo(quoted, botJid) {
    const contextInfo = {};
    if (quoted && quoted.key) {
        contextInfo.stanzaId = quoted.key.id;
        contextInfo.participant = quoted.key.participant || quoted.key.remoteJid;
        if (quoted.message)
            contextInfo.quotedMessage = quoted.message;
    }
    contextInfo.forwardingScore = 2;
    contextInfo.isForwarded = true;
    contextInfo.forwardedAiBotMessageInfo = { botJid: botJid || "259786046210223@bot" };
    contextInfo.forwardOrigin = 4;
    contextInfo.botMessageSharingInfo = { botEntryPointOrigin: 1, forwardScore: 2 };
    return contextInfo;
}
function richMessageContext(responseId, disclaimerText) {
    return {
        threadId: [],
        deviceListMetadata: {
            senderKeyIndexes: [],
            recipientKeyIndexes: [],
            recipientKeyHash: "",
            recipientTimestamp: Math.floor(Date.now() / 1000)
        },
        deviceListMetadataVersion: 2,
        messageSecret: node_crypto_1.default.randomBytes(32),
        botMetadata: { messageDisclaimerText: String(disclaimerText || ""), botResponseId: responseId }
    };
}
function richMessageId() {
    try {
        const B = baileys();
        if (typeof B.generateMessageIDV2 === "function")
            return B.generateMessageIDV2();
        if (typeof B.generateMessageID === "function")
            return B.generateMessageID();
    }
    catch { }
    return "3EB0" + node_crypto_1.default.randomBytes(8).toString("hex").toUpperCase();
}
async function sendHtml(sock, chat, opts = {}) {
    const id = String(opts.id || "html");
    const responseId = `${id}-${Date.now()}`;
    const payload = {
        response_id: responseId,
        sections: [
            {
                view_model: {
                    primitive: {
                        __typename: "GenAIaeacdsnwHtmlPrimitive",
                        payload: String(opts.html || ""),
                        trusted_sources: [opts.source || "sdk"]
                    },
                    __typename: "GenAISingleLayoutViewModel"
                }
            }
        ]
    };
    const contextInfo = richContextInfo(opts.quoted, opts.botJid);
    const sent = await sock.relayMessage(chat, {
        messageContextInfo: richMessageContext(responseId),
        botForwardedMessage: {
            message: {
                richResponseMessage: {
                    messageType: 1,
                    submessages: [{ messageType: 2, messageText: String(opts.title || "") }],
                    unifiedResponse: { data: Buffer.from(JSON.stringify(payload)).toString("base64") },
                    contextInfo
                }
            }
        }
    }, {});
    return sentKey(chat, sent);
}
const RICH_HL_NAMES = ["DEFAULT", "KEYWORD", "METHOD", "STR", "NUMBER", "COMMENT"];
function richCodeBlocks(code) {
    if (typeof code === "string")
        return [{ content: code, type: "DEFAULT" }];
    return code.map((t) => ({
        content: String(t.codeContent ?? ""),
        type: RICH_HL_NAMES[t.highlightType] || "DEFAULT"
    }));
}
function richTableRows(table) {
    if (Array.isArray(table)) {
        return table.map((r) => ({ ...(r.isHeading ? { is_header: true } : {}), cells: r.items.map(String) }));
    }
    const headers = table.headers.map(String);
    const width = Math.max(headers.length, ...table.rows.map((r) => r.length));
    const pad = (cells) => [
        ...cells.map(String),
        ...Array(Math.max(0, width - cells.length)).fill("")
    ];
    return [{ is_header: true, cells: pad(headers) }, ...table.rows.map((cells) => ({ cells: pad(cells) }))];
}
async function sendRichResponse(sock, chat, blocks, opts = {}) {
    const list = (Array.isArray(blocks) ? blocks : [blocks]).filter(Boolean);
    if (!list.length)
        throw new Error("sendRichResponse needs at least 1 block.");
    const submessages = [];
    const sections = [];
    const md = (text) => ({
        view_model: {
            primitive: { text, __typename: "GenAIMarkdownTextUXPrimitive" },
            __typename: "GenAISingleLayoutViewModel"
        }
    });
    for (const b of list) {
        if ("text" in b && !("table" in b) && !("code" in b)) {
            submessages.push({ messageType: 2, messageText: b.text });
            sections.push(md(b.text));
        }
        else if ("code" in b) {
            const language = b.language || "javascript";
            const blocks = richCodeBlocks(b.code);
            submessages.push({ messageType: 2, messageText: blocks.map((x) => x.content).join("") });
            sections.push({
                view_model: {
                    primitive: { language, code_blocks: blocks, __typename: "GenAICodeUXPrimitive" },
                    __typename: "GenAISingleLayoutViewModel"
                }
            });
        }
        else if ("table" in b) {
            const rows = richTableRows(b
                .table);
            const title = b.title || "";
            if (title)
                submessages.push({ messageType: 2, messageText: title });
            sections.push({
                view_model: {
                    primitive: { rows, __typename: "GenATableUXPrimitive" },
                    __typename: "GenAISingleLayoutViewModel"
                }
            });
        }
    }
    const responseId = node_crypto_1.default.randomUUID();
    const contextInfo = richContextInfo(opts.quoted);
    const sent = await sock.relayMessage(chat, {
        messageContextInfo: richMessageContext(responseId, opts.disclaimerText),
        botForwardedMessage: {
            message: {
                richResponseMessage: {
                    messageType: 1,
                    submessages,
                    unifiedResponse: {
                        data: Buffer.from(JSON.stringify({ response_id: responseId, sections })).toString("base64")
                    },
                    contextInfo
                }
            }
        }
    }, {});
    return sentKey(chat, sent);
}
function watchCalls(sock, fn) {
    sock.ev.on("call", (calls) => {
        for (const c of calls || []) {
            if (c.status === "offer")
                fn(c);
        }
    });
}
function metaTableRows(headers, rows) {
    const width = Math.max(headers.length, ...rows.map((r) => r.length));
    const pad = (cells) => [...cells, ...Array(Math.max(0, width - cells.length)).fill("")];
    return [{ is_header: true, cells: pad(headers) }, ...rows.map((cells) => ({ cells: pad(cells) }))];
}
function metaSection(block) {
    if ("text" in block) {
        return {
            view_model: {
                primitive: { text: block.text, __typename: "GenAIMarkdownTextUXPrimitive" },
                __typename: "GenAISingleLayoutViewModel"
            }
        };
    }
    if ("code" in block) {
        return {
            view_model: {
                primitive: {
                    language: block.language || "javascript",
                    code_blocks: [{ content: block.code, type: "DEFAULT" }],
                    __typename: "GenAICodeUXPrimitive"
                },
                __typename: "GenAISingleLayoutViewModel"
            }
        };
    }
    return {
        view_model: {
            primitive: {
                rows: metaTableRows(block.table.headers, block.table.rows),
                __typename: "GenATableUXPrimitive"
            },
            __typename: "GenAISingleLayoutViewModel"
        }
    };
}
async function sendMetaMsg(sock, chat, blocks, opts = {}) {
    const list = (Array.isArray(blocks) ? blocks : [blocks]).filter(Boolean);
    if (!list.length)
        throw new Error("sendMetaMsg needs at least 1 block.");
    const sections = [];
    if (opts.title) {
        sections.push({
            view_model: {
                primitive: { text: opts.title, __typename: "GenAIMarkdownTextUXPrimitive" },
                __typename: "GenAISingleLayoutViewModel"
            }
        });
    }
    for (const b of list)
        sections.push(metaSection(b));
    if (opts.footer) {
        sections.push({
            view_model: {
                primitive: { text: opts.footer, __typename: "GenAIMarkdownTextUXPrimitive" },
                __typename: "GenAISingleLayoutViewModel"
            }
        });
    }
    const responseId = node_crypto_1.default.randomUUID();
    const contextInfo = richContextInfo(opts.quoted);
    const sent = await sock.relayMessage(chat, {
        messageContextInfo: richMessageContext(responseId),
        botForwardedMessage: {
            message: {
                richResponseMessage: {
                    messageType: 1,
                    submessages: [],
                    unifiedResponse: {
                        data: Buffer.from(JSON.stringify({ response_id: responseId, sections })).toString("base64")
                    },
                    contextInfo
                }
            }
        }
    }, {});
    return sentKey(chat, sent);
}
async function deleteMessage(sock, chat, keyOrId) {
    const key = typeof keyOrId === "string" ? { remoteJid: chat, fromMe: true, id: keyOrId } : keyOrId;
    return sock.sendMessage(chat, { delete: key });
}
function bizNodes(privateChat) {
    const nodes = [
        {
            tag: "biz",
            attrs: {},
            content: [
                {
                    tag: "interactive",
                    attrs: { type: "native_flow", v: "1" },
                    content: [{ tag: "native_flow", attrs: { v: "9", name: "mixed" } }]
                }
            ]
        }
    ];
    if (privateChat)
        nodes.push({ tag: "bot", attrs: { biz_bot: "1" } });
    return nodes;
}
async function carouselHeader(sock, card) {
    const B = baileys();
    const src = card.image || card.video;
    if (!src)
        return { title: String(card.title || ""), hasMediaAttachment: false };
    let media = src;
    if (typeof src === "string" && /^https?:\/\//.test(src))
        media = { url: src };
    if (typeof sock.waUploadToServer !== "function" || typeof B.prepareWAMessageMedia !== "function") {
        return { title: String(card.title || ""), hasMediaAttachment: false };
    }
    const kind = card.video ? "video" : "image";
    const up = await B.prepareWAMessageMedia({ [kind]: media }, { upload: (...a) => sock.waUploadToServer(...a) });
    const msgKey = kind + "Message";
    const header = { title: String(card.title || ""), hasMediaAttachment: true };
    if (up && up[msgKey])
        header[msgKey] = up[msgKey];
    return header;
}
async function carousel(sock, chat, cards, opts = {}) {
    const list = (Array.isArray(cards) ? cards : []).filter(Boolean);
    if (!list.length)
        throw new Error("carousel needs at least 1 card.");
    if (list.length > 10)
        throw new Error("carousel supports max 10 cards.");
    const slides = [];
    for (const [index, card] of list.entries()) {
        const header = await carouselHeader(sock, card);
        if (!header.hasMediaAttachment) {
            throw new Error(`carousel card ${index} needs an image or video header.`);
        }
        const nativeButtons = (card.buttons || [])
            .map(normInteractive)
            .filter(Boolean)
            .map((b) => ({
            name: b.name,
            buttonParamsJson: typeof b.buttonParamsJson === "string"
                ? b.buttonParamsJson
                : JSON.stringify(b.buttonParamsJson || {})
        }));
        slides.push({
            header,
            body: { text: String(card.body || "") },
            footer: { text: String(card.footer || "") },
            nativeFlowMessage: { buttons: nativeButtons, messageParamsJson: "{}" }
        });
    }
    const interactive = {
        header: { hasMediaAttachment: false },
        carouselMessage: { cards: slides }
    };
    if (opts.text)
        interactive.body = { text: String(opts.text) };
    if (opts.title)
        interactive.header = { title: String(opts.title), hasMediaAttachment: false };
    if (opts.footer)
        interactive.footer = { text: String(opts.footer) };
    const B = baileys();
    const generate = B.generateWAMessageFromContent;
    const fullMsg = typeof generate === "function"
        ? generate(chat, { interactiveMessage: interactive }, opts.quoted && opts.quoted.key ? { quoted: opts.quoted } : {})
        : null;
    const message = fullMsg && fullMsg.message ? fullMsg.message : { interactiveMessage: interactive };
    const messageId = (fullMsg && fullMsg.key && fullMsg.key.id) ||
        (B.generateMessageID
            ? B.generateMessageID()
            : "3EB0" + Math.random().toString(16).slice(2, 10).toUpperCase());
    const privateChat = !String(chat || "").endsWith("@g.us");
    const sent = await sock.relayMessage(chat, message, { messageId, additionalNodes: bizNodes(privateChat) });
    return sentKey(chat, sent, messageId);
}
async function groupInvite(sock, participant, groupJid, inviteCode, inviteTtl, groupName, caption) {
    const B = baileys();
    let name = groupName;
    if (!name) {
        try {
            const res = typeof sock.getName === "function" ? sock.getName(groupJid) : "unknown subject";
            name = await Promise.resolve(res).catch(() => "unknown subject");
        }
        catch {
            name = "unknown subject";
        }
    }
    const protoMsg = B.proto && B.proto.Message ? B.proto.Message : null;
    const build = protoMsg && typeof protoMsg.create === "function"
        ? protoMsg.create.bind(protoMsg)
        : protoMsg.fromObject.bind(protoMsg);
    const msg = build({
        groupInviteMessage: {
            inviteCode,
            inviteTtl: parseInt(String(inviteTtl)) || Date.now() + 259200000,
            groupJid,
            groupName: name,
            caption: caption || "Invitation to join my WhatsApp group"
        }
    });
    const messageId = B.generateMessageID
        ? B.generateMessageID()
        : "3EB0" + Math.random().toString(16).slice(2, 10).toUpperCase();
    return sock.relayMessage(participant, msg, { messageId });
}
async function newsletterQuery(sock, type, jid) {
    try {
        if (sock && typeof sock.newsletterMetadata === "function") {
            const out = await sock.newsletterMetadata(type, jid);
            if (out !== null && out !== undefined)
                return out;
        }
    }
    catch { }
    return sock
        .query({
        tag: "xmpp",
        attrs: {},
        content: [{ tag: "query", attrs: { jid, type } }]
    })
        .catch(() => null);
}
async function markRead(sock, ...keys) {
    const flat = [];
    for (const k of keys || []) {
        if (Array.isArray(k)) {
            for (const inner of k)
                if (inner)
                    flat.push(inner);
        }
        else if (k)
            flat.push(k);
    }
    if (!flat.length)
        return null;
    if (!sock || typeof sock.readMessages !== "function")
        return null;
    return sock.readMessages(flat);
}
async function presenceSubscribe(sock, jid) {
    if (!sock || typeof sock.presenceSubscribe !== "function")
        return null;
    return sock.presenceSubscribe(jid);
}
