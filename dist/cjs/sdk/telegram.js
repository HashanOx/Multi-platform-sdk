"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.BotError = exports.HttpError = exports.GrammyError = exports.InputFile = exports.InputMediaBuilder = exports.Keyboard = exports.InlineKeyboard = exports.session = exports.Composer = exports.Api = exports.Bot = void 0;
exports.engine = engine;
exports.Esc = Esc;
exports.chop = chop;
exports.presence = presence;
exports.typing = typing;
exports.reply = reply;
exports.sendVideo = sendVideo;
exports.setBio = setBio;
exports.setName = setName;
exports.setShortDescription = setShortDescription;
exports.keyboard = keyboard;
exports.sendRetry = sendRetry;
exports.fetchFile = fetchFile;
exports.answerTap = answerTap;
exports.sendReact = sendReact;
exports.deleteMessageReaction = deleteMessageReaction;
exports.sendLivePhoto = sendLivePhoto;
exports.readMsg = readMsg;
exports.mediaFile = mediaFile;
exports.isConflict = isConflict;
exports.classifyError = classifyError;
exports.cls = cls;
exports.hydrateFiles = hydrateFiles;
exports.sendVote = sendVote;
exports.setMyCommands = setMyCommands;
exports.sendRichMessageDraft = sendRichMessageDraft;
exports.sendRichMessage = sendRichMessage;
const node_fs_1 = __importDefault(require("node:fs"));
const loader_js_1 = require("./loader.js");
const proxy_js_1 = require("./common/proxy.js");
function engine() {
    return (0, loader_js_1.need)("grammy");
}
function Esc(text) {
    return String(text == null ? "" : text)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
}
function chop(text, max) {
    let s = String(text == null ? "" : text);
    const raw = Number(max);
    const m = raw === Infinity ? Infinity : Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 3900;
    if (!s)
        return [];
    const out = [];
    while (s.length > m) {
        out.push(s.slice(0, m));
        s = s.slice(m);
    }
    out.push(s);
    return out;
}
async function presence(ctx, action) {
    const a = action || "typing";
    try {
        if (ctx.replyWithChatAction)
            return await ctx.replyWithChatAction(a).catch(() => { });
        if (ctx.api && ctx.chat)
            return await ctx.api.sendChatAction(ctx.chat.id, a).catch(() => { });
    }
    catch { }
    return undefined;
}
async function typing(ctx) {
    return presence(ctx, "typing");
}
async function reply(ctx, text, extra) {
    const ex = extra || {};
    try {
        if (ctx.reply)
            return await ctx.reply(text, ex);
    }
    catch { }
    return undefined;
}
async function sendVideo(ctx, source, extra) {
    const ex = extra || {};
    try {
        if (ctx.replyWithVideo)
            return await ctx.replyWithVideo(source, ex);
        if (ctx.api && ctx.chat)
            return await ctx.api.sendVideo(ctx.chat.id, source, ex);
    }
    catch { }
    return undefined;
}
async function setBio(api, bio, language_code) {
    const description = String(bio || "").slice(0, 512);
    return language_code
        ? api.setMyDescription(description, { language_code })
        : api.setMyDescription(description);
}
async function setName(api, name, language_code) {
    const value = String(name || "").slice(0, 64);
    return language_code ? api.setMyName(value, { language_code }) : api.setMyName(value);
}
async function setShortDescription(api, desc, language_code) {
    const short = String(desc || "").slice(0, 120);
    return language_code
        ? api.setMyShortDescription(short, { language_code })
        : api.setMyShortDescription(short);
}
function keyboard(rows) {
    return {
        reply_markup: {
            inline_keyboard: (rows || []).map((r) => (r || []).map((b) => (Array.isArray(b) ? { text: b[0], callback_data: b[1] } : b)))
        }
    };
}
async function sendRetry(fn, tries) {
    let last = null;
    const rawTries = Number(tries);
    const n = Number.isFinite(rawTries) && rawTries > 0 ? Math.max(1, Math.floor(rawTries)) : 3;
    for (let i = 1; i <= n; i++) {
        try {
            return await fn();
        }
        catch (e) {
            last = e;
            const msg = String(e?.message || e);
            if (/429|retry after/i.test(msg)) {
                await new Promise((r) => setTimeout(r, 10000));
                continue;
            }
            if (!/hang up|timeout|ECONN|EPIPE|EAI_AGAIN|fetch failed|network/i.test(msg))
                throw e;
            await new Promise((r) => setTimeout(r, i * 3000));
        }
    }
    throw last;
}
async function fetchFile(ctx, fileId) {
    const file = await ctx.api.getFile(fileId);
    if (!file)
        throw new Error("File not found");
    if (typeof file.download === "function") {
        const tmp = await file.download();
        const buf = await node_fs_1.default.promises.readFile(tmp);
        try {
            await node_fs_1.default.promises.unlink(tmp).catch(() => { });
        }
        catch { }
        return buf;
    }
    let url;
    if (typeof file.getUrl === "function") {
        url = file.getUrl();
    }
    else if (file.file_path) {
        // grammY's core File only exposes file_path; @grammyjs/files adds getUrl().
        const token = ctx.api?.token || ctx.api?.options?.token;
        if (token)
            url = `https://api.telegram.org/file/bot${token}/${file.file_path}`;
    }
    if (!url)
        throw new Error("Download unavailable");
    const res = await (0, proxy_js_1.proxyFetch)(url, { headers: { "User-Agent": "Mozilla/5.0" } });
    if (!res.ok)
        throw new Error("Fetch failed: HTTP " + res.status);
    return Buffer.from(await res.arrayBuffer());
}
async function answerTap(ctx, text) {
    const msg = String(text == null ? "" : text).slice(0, 200);
    return ctx.answerCallbackQuery(msg).catch(() => { });
}
async function sendReact(ctx, emoji) {
    try {
        if (ctx.react)
            return await ctx.react(emoji || "👍").catch(() => { });
        if (ctx.api && ctx.msg)
            return await ctx.api
                .setMessageReaction(ctx.chat.id, ctx.msg.message_id, [{ type: "emoji", emoji: emoji || "👍" }])
                .catch(() => { });
    }
    catch { }
    return undefined;
}
async function deleteMessageReaction(ctx, message_id) {
    try {
        const mid = message_id || (ctx && ctx.msg && ctx.msg.message_id) || (ctx && ctx.message && ctx.message.message_id);
        if (!mid)
            return undefined;
        if (ctx.api && ctx.chat) {
            // Clearing a reaction is done by setting an empty reaction list.
            return await ctx.api.setMessageReaction(ctx.chat.id, mid, []).catch(() => { });
        }
    }
    catch { }
    return undefined;
}
async function sendLivePhoto(ctx, source, extra) {
    const { photo, ...other } = extra || {};
    const photoInput = photo !== undefined ? photo : source;
    try {
        if (ctx.replyWithLivePhoto)
            return await ctx.replyWithLivePhoto(source, photoInput, other);
        if (ctx.api && ctx.chat)
            return await ctx.api.sendLivePhoto(ctx.chat.id, source, photoInput, other);
    }
    catch { }
    return undefined;
}
function readMsg(ctx) {
    const msg = ctx.message || ctx.msg || {};
    const from = ctx.from || {};
    const chat = ctx.chat || {};
    const files = [];
    const grab = (f, kind) => {
        if (f && f.file_id)
            files.push({ kind, file_id: f.file_id, file_size: f.file_size || 0 });
    };
    if (msg.photo && msg.photo.length)
        grab(msg.photo[msg.photo.length - 1], "photo");
    if (msg.video)
        grab(msg.video, "video");
    if (msg.audio)
        grab(msg.audio, "audio");
    if (msg.voice)
        grab(msg.voice, "voice");
    if (msg.document)
        grab(msg.document, "document");
    if (msg.sticker)
        grab(msg.sticker, "sticker");
    if (msg.animation)
        grab(msg.animation, "animation");
    return {
        platform: "telegram",
        chatId: String(chat.id || ""),
        userId: String(from.id || ""),
        username: from.username || [from.first_name, from.last_name].filter(Boolean).join(" ") || "User",
        text: String(msg.text || msg.caption || ""),
        messageId: msg.message_id || null,
        files,
        raw: ctx,
        reply: (text, extra) => ctx.reply(text, extra),
        video: (source, extra) => sendVideo(ctx, source, extra),
        react: (emoji) => sendReact(ctx, emoji),
        download: (fileId) => fetchFile(ctx, fileId || (files[0] && files[0].file_id))
    };
}
function mediaFile(data, filename) {
    try {
        return new (engine().InputFile)(data, filename);
    }
    catch {
        throw new Error("grammy InputFile is not available");
    }
}
function isConflict(err) {
    try {
        const inner = err?.error ? err.error : err;
        const G = engine().GrammyError;
        if (G && inner instanceof G && inner.error_code === 409)
            return true;
    }
    catch { }
    const msg = String(err?.error?.message || err?.message || err || "");
    return /409|Conflict|terminated by other getUpdates/.test(msg);
}
function classifyError(err) {
    const inner = err && err.error ? err.error : err;
    let kind = "unknown";
    try {
        const G = engine();
        if (G.GrammyError && inner instanceof G.GrammyError)
            kind = "grammy";
        else if (G.HttpError && inner instanceof G.HttpError)
            kind = "http";
    }
    catch { }
    return {
        kind,
        message: String((inner && inner.description) || (inner && inner.message) || inner || ""),
        updateType: err && err.ctx
            ? err.ctx.updateType || (err.ctx.update && err.ctx.update.message ? "message" : "unknown")
            : "unknown",
        error: inner
    };
}
function cls(name) {
    try {
        return engine()[name] || null;
    }
    catch {
        return null;
    }
}
function hydrateFiles() {
    try {
        return (0, loader_js_1.need)("@grammyjs/files").hydrateFiles || null;
    }
    catch {
        return null;
    }
}
async function sendVote(api, chatId, question, options, extra) {
    const opts = options
        .map((s) => String(s).slice(0, 100))
        .filter(Boolean)
        .slice(0, 10);
    if (!question || opts.length < 2)
        throw new Error("Poll needs a question and at least 2 options.");
    return api.sendPoll(chatId, String(question).slice(0, 300), opts, Object.assign({ is_anonymous: false }, extra || {}));
}
async function setMyCommands(token, commands) {
    const list = (commands || [])
        .filter((c) => c && typeof c.command === "string")
        .map((c) => ({
        command: c.command.toLowerCase(),
        description: String(c.description || "No description").slice(0, 256)
    }));
    if (!list.length)
        return false;
    const res = await fetch("https://api.telegram.org/bot" + token + "/setMyCommands", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ commands: list })
    });
    const data = await res.json().catch(() => ({}));
    if (!data || data.ok !== true)
        throw new Error("setMyCommands failed: " + JSON.stringify(data).slice(0, 160));
    return true;
}
async function sendRichMessageDraft(token, chatId, draftId, richMessage, _opts = {}) {
    throw new Error("Telegram Bot API has no method sendRichMessageDraft; use real Bot API methods such as sendMessage/sendPoll.");
}
async function sendRichMessage(token, chatId, richMessage, _opts = {}) {
    throw new Error("Telegram Bot API has no method sendRichMessage; use real Bot API methods such as sendMessage/sendPoll.");
}
const grammy_1 = require("grammy");
Object.defineProperty(exports, "Bot", { enumerable: true, get: function () { return grammy_1.Bot; } });
Object.defineProperty(exports, "Api", { enumerable: true, get: function () { return grammy_1.Api; } });
Object.defineProperty(exports, "Composer", { enumerable: true, get: function () { return grammy_1.Composer; } });
Object.defineProperty(exports, "session", { enumerable: true, get: function () { return grammy_1.session; } });
Object.defineProperty(exports, "InlineKeyboard", { enumerable: true, get: function () { return grammy_1.InlineKeyboard; } });
Object.defineProperty(exports, "Keyboard", { enumerable: true, get: function () { return grammy_1.Keyboard; } });
Object.defineProperty(exports, "InputMediaBuilder", { enumerable: true, get: function () { return grammy_1.InputMediaBuilder; } });
Object.defineProperty(exports, "InputFile", { enumerable: true, get: function () { return grammy_1.InputFile; } });
Object.defineProperty(exports, "GrammyError", { enumerable: true, get: function () { return grammy_1.GrammyError; } });
Object.defineProperty(exports, "HttpError", { enumerable: true, get: function () { return grammy_1.HttpError; } });
Object.defineProperty(exports, "BotError", { enumerable: true, get: function () { return grammy_1.BotError; } });
