"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.sendMessageModify = sendMessageModify;
exports.sendMessageVerify = sendMessageVerify;
exports.sendMessageModifyV2 = sendMessageModifyV2;
exports.sendMessageVerifyV2 = sendMessageVerifyV2;
exports.sendProgress = sendProgress;
exports.sndAlb = sndAlb;
exports.sendAlbumMessage = sndAlb;
exports.sendAlbum = sndAlb;
exports.sendVideoAsSticker = sendVideoAsSticker;
exports.sendContact = sendContact;
exports.pollResult = pollResult;
exports.sendPtv = sendPtv;
exports.copyNForward = copyNForward;
exports.downloadAndSaveMediaMessage = downloadAndSaveMediaMessage;
exports.groupStatus = groupStatus;
const loader_js_1 = require("./loader.js");
const node_fs_1 = __importDefault(require("node:fs"));
const node_crypto_1 = __importDefault(require("node:crypto"));
const filetype_js_1 = require("./common/filetype.js");
const awesome_phonenumber_1 = __importDefault(require("awesome-phonenumber"));
const converter_js_1 = require("./common/converter.js");
const proxy_js_1 = require("./common/proxy.js");
const whatsapp_js_1 = require("./whatsapp.js");
function baileys() {
    return (0, loader_js_1.need)("@whiskeysockets/baileys");
}
const isUrl = (s) => typeof s === "string" && new RegExp("^https?://", "i").test(s);
function waUploadOf(sock) {
    return sock.waUp || sock.waUploadToServer || sock.upload;
}
function parseMentionOf(sock, text) {
    if (sock.parseMention)
        return sock.parseMention(text);
    if (!text || typeof text !== "string")
        return [];
    return [...text.matchAll(new RegExp("@([0-9]{5,16}|0)", "g"))].map((v) => v[1] + "@s.whatsapp.net");
}
function headerOf() {
    return globalThis.header || "© HashanBot";
}
function stickerMeta() {
    const g = globalThis;
    return {
        packname: g.settings?.media?.sticker?.packname || "HashanBot",
        author: g.settings?.media?.sticker?.author || "Bot"
    };
}
function proxyOf(sock) {
    const raw = sock?.proxy ?? sock?.agent?.proxy?.href ?? sock?.agent?.proxy;
    return typeof raw === "string" && raw ? { proxy: raw } : {};
}
async function fetchBuf(url, sock) {
    const attempts = 3;
    for (let attempt = 1; attempt <= attempts; attempt++) {
        try {
            const res = await (0, proxy_js_1.proxyFetch)(url, proxyOf(sock));
            if (res.ok)
                return Buffer.from(await res.arrayBuffer());
            const status = Number(res.status);
            const retryable = status === 408 || status === 429 || (status >= 500 && status <= 599);
            if (!retryable || attempt >= attempts)
                return Buffer.alloc(0);
        }
        catch {
            if (attempt >= attempts)
                return Buffer.alloc(0);
        }
        await new Promise((resolve) => setTimeout(resolve, 200 * attempt));
    }
    return Buffer.alloc(0);
}
async function thumbOf(sock, source) {
    try {
        if (!source)
            return null;
        if (sock && typeof sock.resize === "function")
            return await sock.resize(source, 300, 300);
        return await (0, converter_js_1.resize)(source, 300, 300, proxyOf(sock));
    }
    catch {
        return null;
    }
}
async function mediaBuf(input, sock) {
    if (Buffer.isBuffer(input))
        return input;
    if (typeof input === "string" && new RegExp("^data:.*?/.*?;base64,", "i").test(input)) {
        try {
            return Buffer.from(input.split(",")[1], "base64");
        }
        catch {
            return Buffer.alloc(0);
        }
    }
    if (typeof input === "string" && isUrl(input))
        return await fetchBuf(input, sock);
    if (typeof input === "string") {
        try {
            if (node_fs_1.default.existsSync(input))
                return node_fs_1.default.readFileSync(input);
        }
        catch { }
    }
    return Buffer.alloc(0);
}
async function sendMessageModify(sock, jid, text, msg, options = {}) {
    const { largeThumb = false, thumbnail = "", url = "", body = "", title = "", ads = false, isForwarded = false, type } = options;
    if (type === "preview-link") {
        const rawThumb = url || thumbnail || "";
        const thumbToUse = isUrl(rawThumb) ? rawThumb : url || "";
        const messageOptions = {
            text,
            contextInfo: {
                mentionedJid: parseMentionOf(sock, text),
                isForwarded,
                externalAdReply: {
                    showAdAttribution: !!ads,
                    title: title || headerOf(),
                    body: body || null,
                    sourceUrl: url || "",
                    mediaType: 1,
                    renderLargerThumbnail: !!largeThumb,
                    thumbnailUrl: isUrl(thumbToUse) ? thumbToUse : undefined,
                    thumbnail: !isUrl(thumbToUse) && thumbnail ? thumbnail : undefined,
                    mediaUrl: "https://telegra.ph/?id=" + node_crypto_1.default.randomBytes(4).toString("hex")
                }
            },
            ...(url ? { matchedText: url } : {})
        };
        return await sock.sendMessage(jid, messageOptions, { quoted: msg });
    }
    const messageOptions = {
        text,
        contextInfo: {
            mentionedJid: parseMentionOf(sock, text),
            isForwarded
        }
    };
    const thumbUrl = url || (isUrl(thumbnail) ? thumbnail : "");
    messageOptions.contextInfo.externalAdReply = {
        showAdAttribution: !!ads,
        title: title || headerOf(),
        body: body || null,
        sourceUrl: url || "",
        mediaType: 1,
        renderLargerThumbnail: !!largeThumb,
        thumbnailUrl: isUrl(thumbUrl) ? thumbUrl : url ? url : undefined,
        thumbnail: !isUrl(thumbUrl) && thumbnail && !url ? thumbnail : undefined,
        mediaUrl: "https://telegra.ph/?id=" + node_crypto_1.default.randomBytes(4).toString("hex")
    };
    return await sock.sendMessage(jid, messageOptions, { quoted: msg });
}
async function sendMessageVerify(sock, jid, text, fakeName = "© HashanBot", options = {}, useAdReply = false, extra = {}, sendOptions = {}) {
    let jpegThumb = null;
    try {
        if (options && options.thumbnail)
            jpegThumb = await thumbOf(sock, options.thumbnail);
    }
    catch { }
    let quotedFake;
    if (useAdReply && fakeName && typeof fakeName === "object" && fakeName.key) {
        quotedFake = fakeName;
    }
    else if (useAdReply && (fakeName === null || (fakeName && typeof fakeName === "object"))) {
        quotedFake = fakeName;
    }
    else {
        const locName = typeof fakeName === "string" ? fakeName || "© HashanBot" : options.title || "© HashanBot";
        quotedFake = {
            key: {
                fromMe: false,
                participant: "0@s.whatsapp.net",
                ...(jid ? { remoteJid: "status@broadcast" } : {})
            },
            message: {
                locationMessage: {
                    name: locName,
                    jpegThumbnail: jpegThumb || undefined
                }
            },
            expiration: 0
        };
    }
    if (useAdReply) {
        const { largeThumb = false, thumbnail = "", url = "", body = "", title = "", ads = false, isForwarded = false } = options;
        const messageOptions = {
            text,
            contextInfo: {
                mentionedJid: parseMentionOf(sock, text),
                isForwarded,
                externalAdReply: {
                    showAdAttribution: !!ads,
                    title: title || (typeof fakeName === "string" ? fakeName : "") || headerOf(),
                    body: body || null,
                    sourceUrl: url || "",
                    mediaType: 1,
                    renderLargerThumbnail: !!largeThumb,
                    thumbnailUrl: isUrl(thumbnail) ? thumbnail : url || undefined,
                    thumbnail: !isUrl(thumbnail) && thumbnail ? thumbnail : undefined,
                    mediaUrl: "https://telegra.ph/?id=" + node_crypto_1.default.randomBytes(4).toString("hex")
                }
            },
            ...extra
        };
        return await sock.sendMessage(jid, messageOptions, { quoted: quotedFake });
    }
    return await sock.sendMessage(jid, {
        text,
        mentions: parseMentionOf(sock, text),
        ...options
    }, {
        quoted: quotedFake,
        ...sendOptions
    });
}
async function sendMessageModifyV2(sock, jid, text, fakeTitle, options = {}, extra = {}) {
    return sendMessageVerify(sock, jid, text, fakeTitle, options, true, extra);
}
async function sendMessageVerifyV2(sock, jid, text, fakeName = "© HashanBot", options = {}) {
    return sendMessageVerify(sock, jid, text, fakeName, options);
}
async function sendProgress(sock, jid, text, quoted, _options = {}) {
    const steps = ["⬢⬡⬡⬡⬡⬡⬡⬡⬡⬡ 10%", "⬢⬢⬢⬡⬡⬡⬡⬡⬡⬡ 30%", "⬢⬢⬢⬢⬢⬡⬡⬡⬡⬡ 50%", "⬢⬢⬢⬢⬢⬢⬢⬢⬢⬢ 100%", text];
    try {
        const msg = await sock.sendMessage(jid, { text: "⬡⬡⬡⬡⬡⬡⬡⬡⬡⬡ 0%" }, { quoted });
        if (!msg || !msg.key)
            return msg;
        for (const c of steps) {
            await (0, whatsapp_js_1.delay)(800);
            try {
                await sock.sendMessage(jid, { text: c, edit: msg.key });
            }
            catch {
                try {
                    await sock.relayMessage(jid, {
                        protocolMessage: {
                            key: msg.key,
                            type: 14,
                            editedMessage: { conversation: c }
                        }
                    }, {});
                }
                catch { }
            }
        }
        return msg;
    }
    catch {
        return await sock.sendMessage(jid, { text }, { quoted });
    }
}
async function sndAlb(sock, jid, medias, options = {}) {
    if (typeof jid !== "string")
        throw new TypeError("jid must be string, received: " + jid);
    const normalized = (medias || []).map((m) => {
        if (Buffer.isBuffer(m)) {
            return { type: "image", data: m, caption: "" };
        }
        if (!m || typeof m !== "object")
            return m;
        // Shorthand shapes: { image: urlOrBuffer }, { video: urlOrBuffer }, { url }, { data: { url } }
        const inlineType = m.type || (m.video !== undefined ? "video" : m.image !== undefined ? "image" : undefined);
        const inlineValue = m.video !== undefined ? m.video : m.image !== undefined ? m.image : undefined;
        if (inlineValue !== undefined) {
            if (Buffer.isBuffer(inlineValue)) {
                return { type: inlineType || "image", data: inlineValue, caption: m.caption || "" };
            }
            if (typeof inlineValue === "string") {
                return { type: inlineType || "image", data: { url: inlineValue }, caption: m.caption || "" };
            }
            if (inlineValue && typeof inlineValue === "object") {
                return { type: inlineType || "image", data: inlineValue, caption: m.caption || "" };
            }
        }
        if (Buffer.isBuffer(m.data)) {
            return { type: m.type || "image", data: m.data, caption: m.caption || "" };
        }
        if (m.url && !m.data) {
            if (Buffer.isBuffer(m.url)) {
                return { type: m.type || "image", data: m.url, caption: m.caption || "" };
            }
            return {
                type: m.type || (new RegExp("\\.(mp4|mov|avi)$", "i").test(m.url) ? "video" : "image"),
                data: { url: m.url },
                caption: m.caption || ""
            };
        }
        if (m.data && m.data.url) {
            return {
                type: m.type || (new RegExp("\\.(mp4|mov|avi)$", "i").test(m.data.url) ? "video" : "image"),
                data: m.data,
                caption: m.caption || ""
            };
        }
        return m;
    });
    for (const media of normalized) {
        if (!media.type || (media.type !== "image" && media.type !== "video")) {
            throw new TypeError("medias[i].type must be 'image' or 'video'");
        }
        if (!media.data || (!media.data.url && !Buffer.isBuffer(media.data) && typeof media.data !== "string")) {
            throw new TypeError("medias[i].data must be object with url or buffer");
        }
    }
    if (normalized.length < 2)
        throw new RangeError("Minimum 2 media");
    const caption = options.text || options.caption || "";
    const delayMs = !isNaN(options.delay) ? options.delay : 500;
    const quoted = options.quoted || options.quotedMessage || null;
    const waUp = waUploadOf(sock);
    const album = await baileys().generateWAMessageFromContent(jid, {
        messageContextInfo: { messageSecret: new Uint8Array(node_crypto_1.default.randomBytes(32)) },
        albumMessage: {
            expectedImageCount: normalized.filter((media) => media.type === "image").length,
            expectedVideoCount: normalized.filter((media) => media.type === "video").length,
            ...(quoted && quoted.message
                ? {
                    contextInfo: {
                        remoteJid: quoted.key.remoteJid,
                        fromMe: quoted.key.fromMe,
                        stanzaId: quoted.key.id,
                        participant: quoted.key.participant || quoted.key.remoteJid,
                        quotedMessage: quoted.message || ""
                    }
                }
                : {})
        }
    }, {});
    await sock.relayMessage(album.key.remoteJid, album.message, { messageId: album.key.id });
    for (const i in normalized) {
        const { type, data, caption: cap } = normalized[i];
        const useCaption = i === "0" ? caption || cap || "" : cap || "";
        const img = await baileys()
            .generateWAMessage(album.key.remoteJid, {
            [type]: typeof data === "object" && data.url ? data : data,
            ...(useCaption ? { caption: useCaption } : {})
        }, { upload: waUp })
            .catch(() => null);
        if (!img || !img.message)
            continue;
        img.message.messageContextInfo = {
            messageSecret: new Uint8Array(node_crypto_1.default.randomBytes(32)),
            messageAssociation: { associationType: 1, parentMessageKey: album.key }
        };
        await sock.relayMessage(img.key.remoteJid, img.message, { messageId: img.key.id });
        await (0, whatsapp_js_1.delay)(delayMs);
    }
    return album;
}
async function sendVideoAsSticker(sock, jid, pathData, quoted, options = {}, sendOptions = {}) {
    const buff = await mediaBuf(pathData, sock);
    if (!buff || buff.length === 0)
        throw new Error("Invalid media for sendVideoAsSticker");
    const meta = stickerMeta();
    const buffer = await (0, converter_js_1.sticker)(buff, {
        packname: options.packname || meta.packname,
        author: options.author || meta.author,
        categories: options.categories || [""]
    });
    const sendOpts = { ...options };
    delete sendOpts.packname;
    delete sendOpts.author;
    delete sendOpts.categories;
    await sock.sendMessage(jid, { sticker: buffer, ...sendOpts }, { quoted, ...sendOptions });
    return buffer;
}
async function sendContact(sock, jid, data, quoted, options = {}, sendOptions = {}) {
    const normalizeContact = (c) => Array.isArray(c)
        ? c
        : [c?.number || c?.phone || c?.id, c?.name || c?.displayName, c?.about || c?.status || ""];
    let contactsInput;
    if (Array.isArray(data)) {
        // A flat `[number, name, about?]` tuple is a single contact; otherwise each
        // element may independently be a tuple or a contact object.
        if (data.length >= 2 && typeof data[0] === "string" && typeof data[1] === "string") {
            contactsInput = [data];
        }
        else {
            contactsInput = data.map(normalizeContact);
        }
    }
    else if (data && typeof data === "object") {
        // Single contact object: `{ name, number }` (documented "single or multiple").
        contactsInput = [normalizeContact(data)];
    }
    else {
        contactsInput = [];
    }
    const org = options.org || "Hashan";
    const website = options.website || "https://github.com/HashanOx/Multi-platform-sdk";
    const email = options.email || "";
    const contacts = [];
    for (const entry of contactsInput) {
        let number;
        let name;
        let about;
        if (Array.isArray(entry)) {
            [number, name, about] = entry;
        }
        else if (typeof entry === "object" && entry !== null) {
            number = entry.number || entry.phone;
            name = entry.name;
            about = entry.about;
        }
        if (!number || !name)
            continue;
        number = String(number).replace(new RegExp("[^0-9]", "g"), "");
        const njid = number + "@s.whatsapp.net";
        let biz = {};
        try {
            biz = (await sock.getBusinessProfile(njid).catch(() => null)) || {};
        }
        catch { }
        let displayPhone;
        try {
            displayPhone = awesome_phonenumber_1.default("+" + number).getNumber("international") || "+" + number;
        }
        catch {
            displayPhone = "+" + number;
        }
        const esc = (s) => String(s == null ? "" : s).replace(new RegExp("\\n", "g"), "\\n");
        const vcardLines = [
            "BEGIN:VCARD",
            "VERSION:3.0",
            "FN:" + esc(name),
            "ORG:" + esc(org),
            "TEL;type=CELL;type=VOICE;waid=" + number + ":" + displayPhone,
            ...(email ? ["EMAIL;type=Email:" + esc(email)] : []),
            "URL;type=Website:" + esc(website),
            "ADR;type=Location:;;Unknown;;",
            "NOTE:" + esc(about || biz.description || ""),
            "END:VCARD"
        ];
        let vcard = vcardLines.join("\n");
        try {
            const ppUrl = await sock.profilePictureUrl(njid, "image").catch(() => null);
            if (ppUrl) {
                const imgBuf = await fetchBuf(ppUrl, sock);
                if (imgBuf && imgBuf.length > 0) {
                    vcard = vcard.replace("END:VCARD", "PHOTO;BASE64:" + imgBuf.toString("base64") + "\nEND:VCARD");
                }
            }
        }
        catch { }
        if (biz.description) {
            vcard = vcard.replace("END:VCARD", "X-WA-BIZ-DESCRIPTION:" + esc(biz.description) + "\nX-WA-BIZ-NAME:" + esc(name) + "\nEND:VCARD");
        }
        contacts.push({ displayName: name, vcard });
    }
    if (contacts.length === 0)
        throw new Error("No valid contacts");
    const { text: _text, caption: _caption, ...extraOptions } = options || {};
    return sock.sendMessage(jid, {
        ...extraOptions,
        contacts: {
            displayName: (contacts.length >= 2 ? contacts.length + " contacts" : contacts[0].displayName) || null,
            contacts
        }
    }, {
        quoted,
        ...sendOptions
    });
}
async function pollResult(sock, jid, pollData, quoted, options = {}) {
    const name = pollData.name || pollData.title || "Poll Result";
    const votes = (pollData.votes || pollData.options || []).map((v) => ({
        name: v.name || v.optionName || v.text || "",
        voteCount: parseInt(v.count ?? v.voteCount ?? v.votes ?? 0, 10)
    }));
    const content = {
        pollResult: {
            name,
            votes: votes.map((v) => ({ name: v.name, voteCount: v.voteCount })),
            pollType: pollData.pollType || 0
        }
    };
    try {
        const msg = await baileys().generateWAMessage(jid, content, {
            upload: waUploadOf(sock),
            ...options
        });
        await sock.relayMessage(jid, msg.message, { messageId: msg.key.id });
        return msg;
    }
    catch {
        let txt = "*" + name + "*\n";
        votes.forEach((v, i) => {
            txt += i + 1 + ". " + v.name + ": " + v.voteCount + " votes\n";
        });
        return await sock.sendMessage(jid, { text: txt.trim() }, { quoted });
    }
}
async function sendPtv(sock, jid, media, quoted, options = {}) {
    const buffer = await mediaBuf(media, sock);
    return await sock.sendMessage(jid, { video: buffer, ptv: true, ...options }, { quoted });
}
async function copyNForward(sock, jid, msg, forceForward = false, options = {}) {
    if (options.readViewOnce) {
        const vtype = msg.message.viewOnceMessage?.message;
        const ptype = msg.message.viewOnceMessageV2?.message;
        delete msg.message.viewOnceMessage;
        delete msg.message.viewOnceMessageV2;
        msg.message = vtype || ptype || msg.message;
    }
    const mtype = Object.keys(msg.message)[0];
    const cMsg = baileys().proto.Message.fromObject(msg.message);
    const content = cMsg[mtype];
    if (content && typeof content === "object" && content.contextInfo)
        cMsg[mtype].contextInfo = content.contextInfo;
    if (forceForward && cMsg[mtype] && typeof cMsg[mtype] === "object")
        cMsg[mtype].contextInfo = {
            ...(cMsg[mtype].contextInfo || {}),
            forwardingScore: forceForward ? 1 : 0,
            isForwarded: true
        };
    await sock.relayMessage(jid, { [mtype]: cMsg[mtype] }, { messageId: msg.key.id, ...options });
    return msg;
}
async function downloadAndSaveMediaMessage(sock, message, filename, attachExtension = true) {
    const quoted = message.msg ? message.msg : message;
    const mime = (message.msg || message).mimetype || "";
    const messageType = message.mtype
        ? message.mtype.replace(new RegExp("Message", "gi"), "")
        : mime.split("/")[0];
    const stream = await baileys().downloadContentFromMessage(quoted, messageType);
    const chunks = [];
    for await (const chunk of stream) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const buffer = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks);
    const type = await (0, filetype_js_1.fileTypeFromBuffer)(buffer);
    const trueFileName = attachExtension ? filename + "." + ((type && type.ext) || "bin") : filename;
    await node_fs_1.default.promises.writeFile(trueFileName, buffer);
    return trueFileName;
}
async function groupStatus(sock, jid, content, options = {}) {
    const waUp = waUploadOf(sock);
    let msgContent;
    const isPrivate = !!options.private;
    if (content && content.key && content.message) {
        const mtype = Object.keys(content.message)[0];
        const inner = content.message[mtype];
        try {
            const msg = await baileys().generateWAMessage(jid, {
                [mtype.replace("Message", "").toLowerCase()]: inner,
                groupStatus: jid
            }, { upload: waUp });
            await sock.relayMessage(jid, msg.message, { messageId: msg.key.id });
            return msg;
        }
        catch {
            await sock.relayMessage(jid, content.message, { messageId: content.key.id });
            return content;
        }
    }
    if (content && content.message && typeof content.message === "object" && !content.key) {
        const keys = Object.keys(content.message);
        const first = keys[0];
        if (first && first.endsWith("Message")) {
            msgContent = { ...content.message, groupStatus: jid };
            if (content.caption && msgContent[first])
                msgContent[first].caption = content.caption;
        }
        else {
            msgContent = { ...content, groupStatus: jid };
            delete msgContent.message;
            Object.assign(msgContent, content.message);
        }
        if (isPrivate)
            msgContent.groupStatus = jid;
    }
    else if (content && content.media) {
        const media = content.media;
        const caption = content.caption || "";
        let buffer;
        if (Buffer.isBuffer(media))
            buffer = media;
        else if (isUrl(media))
            buffer = await fetchBuf(media, sock);
        else {
            try {
                buffer = node_fs_1.default.existsSync(media) ? node_fs_1.default.readFileSync(media) : Buffer.alloc(0);
            }
            catch {
                buffer = Buffer.alloc(0);
            }
        }
        let mime = "";
        try {
            const type = await (0, filetype_js_1.fileTypeFromBuffer)(buffer);
            mime = type?.mime || "";
        }
        catch { }
        if (new RegExp("image").test(mime)) {
            msgContent = { image: buffer, caption, groupStatus: jid };
        }
        else if (new RegExp("video").test(mime)) {
            msgContent = { video: buffer, caption, groupStatus: jid };
        }
        else if (new RegExp("audio").test(mime)) {
            msgContent = { audio: buffer, mimetype: "audio/mpeg", ptt: false, groupStatus: jid };
            if (content.background)
                msgContent.backgroundColor = content.background;
        }
        else {
            msgContent = { image: buffer, caption, groupStatus: jid };
        }
        if (content.background)
            msgContent.backgroundColor = content.background;
    }
    else if (content && content.text) {
        msgContent = { text: content.text, groupStatus: jid };
        if (content.background)
            msgContent.backgroundColor = content.background;
        if (content.color)
            msgContent.backgroundColor = content.color;
        if (content.font)
            msgContent.font = content.font;
    }
    else if (typeof content === "string") {
        msgContent = { text: content, groupStatus: jid };
        if (options.background)
            msgContent.backgroundColor = options.background;
    }
    else if (content && (content.background || content.color)) {
        msgContent = {
            text: content.text || content.caption || "Hi!",
            groupStatus: jid,
            backgroundColor: content.background || content.color
        };
    }
    else {
        msgContent = { text: String(content || "Hi!"), groupStatus: jid };
    }
    if (msgContent.backgroundColor && typeof msgContent.backgroundColor === "string") {
        const hex = msgContent.backgroundColor.trim().replace("#", "");
        const num = parseInt(hex.length <= 6 ? "FF" + hex.padStart(6, "0") : hex, 16);
        if (!isNaN(num))
            msgContent.backgroundColor = num;
    }
    if (isPrivate) {
        try {
            const statusJid = "status@broadcast";
            const msg = await baileys().generateWAMessage(statusJid, msgContent, { upload: waUp });
            if (options.private) {
                const attr = options.private;
                msg.message.messageContextInfo = msg.message.messageContextInfo || {};
                msg.message.messageContextInfo.statusAttribution = {
                    type: 1,
                    groupStatus: { groupJid: jid, attributionTag: attr.emoji || "🔥" }
                };
            }
            await sock.relayMessage(statusJid, msg.message, { messageId: msg.key.id, statusJidList: [jid] });
            return msg;
        }
        catch { }
    }
    try {
        const msg = await baileys().generateWAMessage(jid, msgContent, { upload: waUp });
        await sock.relayMessage(jid, msg.message, { messageId: msg.key.id });
        return msg;
    }
    catch (e) {
        try {
            const msg2 = await baileys().generateWAMessage("status@broadcast", msgContent, {
                upload: waUp
            });
            await sock.relayMessage("status@broadcast", msg2.message, {
                messageId: msg2.key.id,
                statusJidList: [jid]
            });
            return msg2;
        }
        catch {
            throw e;
        }
    }
}
