"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.TelegramAdapter = void 0;
exports.extractTelegramMedia = extractTelegramMedia;
const grammy_1 = require("grammy");
const proxy_js_1 = require("../common/proxy.js");
const lru_js_1 = require("../common/lru.js");
const loader_js_1 = require("../loader.js");
const base_js_1 = require("./base.js");
const message_js_1 = require("../message.js");
const actions_js_1 = require("../actions.js");
const webhook_js_1 = require("../webhook.js");
const content_js_1 = require("../content.js");
/** Bounded defaults so a Telegram outage cannot hang API calls indefinitely. */
const DEFAULT_TELEGRAM_AUTO_RETRY = {
    maxRetryAttempts: 3,
    maxDelaySeconds: 60
};
const TG_MEDIA_FIELDS = [
    ["video", "video"],
    ["animation", "video"],
    ["video_note", "video"],
    ["audio", "audio"],
    ["voice", "audio"],
    ["document", "document"],
    ["sticker", "sticker"]
];
/** Extract normalized media metadata from a Telegram update context. */
function extractTelegramMedia(ctx) {
    const m = ctx && (ctx.message || ctx.channelPost || ctx.channel_post || ctx.msg);
    if (!m || typeof m !== "object")
        return undefined;
    if (Array.isArray(m.photo) && m.photo.length) {
        const p = m.photo[m.photo.length - 1] || {};
        return {
            kind: "image",
            ...(p.file_id ? { id: String(p.file_id) } : {}),
            ...(typeof p.file_size === "number" ? { size: p.file_size } : {})
        };
    }
    for (const [field, kind] of TG_MEDIA_FIELDS) {
        const obj = m[field];
        if (!obj || typeof obj !== "object")
            continue;
        return {
            kind,
            ...(obj.file_id ? { id: String(obj.file_id) } : {}),
            ...(obj.mime_type ? { mime: String(obj.mime_type) } : {}),
            ...(obj.file_name ? { filename: String(obj.file_name) } : {}),
            ...(typeof obj.file_size === "number" ? { size: obj.file_size } : {})
        };
    }
    return undefined;
}
class TelegramAdapter extends base_js_1.BaseAdapter {
    platform = "telegram";
    sessionId;
    accountId;
    bot = null;
    token = "";
    initialized = false;
    polling = false;
    webhookMode;
    webhook;
    botInfo;
    proxy;
    autoRetry;
    lastSent = new Map();
    meId = null;
    constructor(sessionId, accountId, opts = {}) {
        super();
        this.sessionId = sessionId;
        this.accountId = accountId;
        this.token = String(opts.token || "");
        const rawWh = opts.webhook;
        const whObj = rawWh && typeof rawWh === "object" ? rawWh : {};
        this.webhookMode = opts.mode === "webhook" || rawWh === true || !!rawWh || !!opts.webhookUrl;
        this.webhook = {
            url: String(whObj.url || opts.webhookUrl || ""),
            secret: String(whObj.secret || opts.webhookSecret || ""),
            autoSet: whObj.autoSet !== false,
            ...(whObj.allowedUpdates ? { allowedUpdates: whObj.allowedUpdates } : {}),
            dropPendingUpdates: !!whObj.dropPendingUpdates
        };
        if (opts.botInfo && typeof opts.botInfo === "object") {
            this.botInfo = opts.botInfo;
        }
        if (typeof opts.proxy === "string" && opts.proxy)
            this.proxy = opts.proxy;
        if (opts.autoRetry !== undefined)
            this.autoRetry = opts.autoRetry;
    }
    /** True when this adapter receives updates through HTTP webhooks instead of polling. */
    get isWebhookMode() {
        return this.webhookMode;
    }
    rememberSent(chatId, result) {
        const id = result && typeof result === "object" ? result.message_id : undefined;
        if (typeof id === "number")
            (0, lru_js_1.boundedSet)(this.lastSent, chatId, id);
    }
    async initialize() {
        if (this.initialized)
            return;
        if (!this.token)
            throw new Error(`Telegram token required for ${this.sessionId}`);
        const proxyAgent = (0, proxy_js_1.getProxyAgent)("https://api.telegram.org", this.proxy ? { proxy: this.proxy } : {});
        const botConfig = {};
        if (this.botInfo)
            botConfig.botInfo = this.botInfo;
        if (proxyAgent)
            botConfig.client = { baseFetchConfig: { agent: proxyAgent } };
        const bot = new grammy_1.Bot(this.token, Object.keys(botConfig).length ? botConfig : undefined);
        // Retry 429 (rate limit) and 5xx API responses automatically unless disabled.
        if (this.autoRetry !== false) {
            try {
                const { autoRetry } = (0, loader_js_1.need)("@grammyjs/auto-retry");
                if (typeof autoRetry === "function" && bot.api && bot.api.config) {
                    const custom = typeof this.autoRetry === "object" && this.autoRetry ? this.autoRetry : {};
                    bot.api.config.use(autoRetry({ ...DEFAULT_TELEGRAM_AUTO_RETRY, ...custom }));
                }
            }
            catch { }
        }
        this.bot = bot;
        const onUpdate = (ctx) => {
            try {
                this.handleUpdate(ctx);
            }
            catch (e) {
                this.emitEvent("error", { message: "normalize: " + String(e?.message || e) });
            }
        };
        bot.on("message", onUpdate);
        bot.on("channel_post", onUpdate);
        bot.on("callback_query", (ctx) => {
            try {
                this.handleCallbackQuery(ctx);
            }
            catch (e) {
                this.emitEvent("error", { message: "callback: " + String(e?.message || e) });
            }
        });
        bot.on("edited_message", (ctx) => this.emitEvent("message_update", ctx));
        bot.catch((err) => {
            const message = String(err?.message || err);
            this.emitEvent("error", { message });
        });
        this.initialized = true;
    }
    handleUpdate(ctx) {
        const m = ctx.message || ctx.channelPost || ctx.channel_post || ctx.msg;
        if (!m)
            return;
        const chat = ctx.chat || m.chat || {};
        const from = ctx.from || m.from || m.sender_chat || { id: chat.id };
        if (from.is_bot)
            return;
        const chatId = String(chat.id ?? "");
        const msgId = String(m.message_id ?? "");
        const api = ctx.api || this.bot?.api;
        const adapter = this;
        const messageIdNum = Number(msgId);
        const editTarget = (opts) => {
            if (typeof opts === "string" || typeof opts === "number")
                return Number(opts);
            if (opts && typeof opts === "object" && opts.messageId !== undefined) {
                return Number(opts.messageId);
            }
            return (0, lru_js_1.boundedGet)(adapter.lastSent, chatId) ?? messageIdNum;
        };
        const editExtra = (opts) => {
            if (!opts || typeof opts !== "object")
                return {};
            const { messageId: _ignored, ...rest } = opts;
            return rest;
        };
        const msg = {
            chat: {
                id: chatId,
                type: (0, message_js_1.chatTypeOf)(chat.type),
                ...(chat.title
                    ? { name: String(chat.title) }
                    : chat.first_name
                        ? { name: String(chat.first_name) }
                        : {})
            },
            sender: {
                id: String(from.id ?? ""),
                name: String(from.first_name || from.username || "User"),
                ...(from.username ? { username: String(from.username) } : {})
            },
            message: {
                id: msgId,
                text: String(m.text ?? m.caption ?? ""),
                timestamp: Number(m.date ? m.date * 1000 : Date.now())
            },
            reply: async (content, opts) => {
                if ((0, content_js_1.isUnifiedContent)(content)) {
                    const merged = content.replyTo === undefined ? { ...content, replyTo: msgId } : content;
                    return adapter.sendContent(chatId, merged, opts);
                }
                try {
                    if (typeof ctx.reply === "function") {
                        const r = await ctx.reply((0, message_js_1.textOf)(content), opts || undefined);
                        adapter.rememberSent(chatId, r);
                        return r;
                    }
                }
                catch { }
                return adapter.sendMessage(chatId, content, opts);
            },
            send: (content, opts) => adapter.sendMessage(chatId, content, opts),
            edit: async (content, opts) => {
                if (!api)
                    return undefined;
                try {
                    const normalized = (0, content_js_1.normalizeContent)(content, "telegram");
                    const editOpts = {
                        ...editExtra(opts),
                        ...(normalized.parseMode ? { parse_mode: normalized.parseMode } : {})
                    };
                    return await api.editMessageText(chatId, editTarget(opts), normalized.text || normalized.caption || (0, message_js_1.textOf)(content), editOpts);
                }
                catch {
                    return undefined;
                }
            },
            react: async (emoji) => {
                try {
                    if (typeof ctx.react === "function")
                        return await ctx.react(emoji);
                }
                catch { }
                return undefined;
            },
            delete: async (messageId) => {
                try {
                    if (api)
                        return await api.deleteMessage(chatId, messageId ? Number(messageId) : Number(msgId));
                }
                catch { }
                return undefined;
            },
            typing: async (durationMs) => {
                if (!api)
                    return undefined;
                const fire = () => api.sendChatAction(chatId, "typing");
                let first;
                try {
                    first = await fire();
                }
                catch { }
                const loop = (0, actions_js_1.scheduleTyping)(fire, durationMs);
                return loop ? { sent: true, loop } : first;
            },
            // Telegram Bot API has no read-receipt endpoint for regular chats; best-effort no-op.
            read: async () => undefined,
            forward: async (targetChatId) => {
                if (!api)
                    return undefined;
                try {
                    const r = await api.forwardMessage(String(targetChatId), chatId, Number(msgId));
                    adapter.rememberSent(String(targetChatId), r);
                    return r;
                }
                catch {
                    return undefined;
                }
            },
            ...(extractTelegramMedia(ctx) ? { media: extractTelegramMedia(ctx) } : {}),
            download: async () => {
                const media = extractTelegramMedia(ctx);
                if (!media || !media.id)
                    return null;
                const buffer = await adapter.downloadFile(String(media.id));
                if (!buffer)
                    return null;
                return {
                    buffer,
                    ...(media.mime ? { mime: media.mime } : {}),
                    ...(media.filename ? { filename: media.filename } : {})
                };
            },
            raw: ctx
        };
        this.emitMessage(msg);
    }
    handleCallbackQuery(ctx) {
        const query = ctx.callbackQuery || {};
        const data = String(query.data || "");
        if (!data)
            return;
        const from = ctx.from || query.from || {};
        if (from.is_bot)
            return;
        const message = query.message || {};
        const chat = ctx.chat || message.chat || {};
        const chatId = String(chat.id ?? "");
        const rawMessageId = message.message_id;
        const messageId = rawMessageId !== undefined && rawMessageId !== null ? String(rawMessageId) : undefined;
        const api = this.bot?.api || ctx.api;
        const adapter = this;
        try {
            if (api && typeof api.answerCallbackQuery === "function" && query.id !== undefined) {
                const answer = api.answerCallbackQuery(String(query.id));
                if (answer && typeof answer.catch === "function")
                    answer.catch(() => { });
            }
            else {
                const answer = ctx.answerCallbackQuery?.(undefined);
                if (answer && typeof answer.catch === "function")
                    answer.catch(() => { });
            }
        }
        catch { }
        const selected = (0, content_js_1.parseSelectCallback)(data);
        const send = (content, opts) => adapter.sendMessage(chatId, content, opts);
        const edit = async (content, opts) => {
            if (!api || messageId === undefined)
                return undefined;
            try {
                const normalized = (0, content_js_1.normalizeContent)(content, "telegram");
                const extra = opts && typeof opts === "object" ? opts : {};
                return await api.editMessageText(chatId, Number(messageId), normalized.text || normalized.caption || (0, message_js_1.textOf)(content), { ...extra, ...(normalized.parseMode ? { parse_mode: normalized.parseMode } : {}) });
            }
            catch {
                return undefined;
            }
        };
        const remove = async (override) => {
            if (!api || (messageId === undefined && !override))
                return undefined;
            try {
                return await api.deleteMessage(chatId, Number(override || messageId));
            }
            catch {
                return undefined;
            }
        };
        const chatInfo = {
            id: chatId,
            type: (0, message_js_1.chatTypeOf)(chat.type),
            ...(chat.title
                ? { name: String(chat.title) }
                : chat.first_name
                    ? { name: String(chat.first_name) }
                    : {})
        };
        const sender = {
            id: String(from.id ?? ""),
            name: String(from.first_name || from.username || "User"),
            ...(from.username ? { username: String(from.username) } : {})
        };
        this.emitInteraction({
            kind: selected ? "select" : "button",
            id: selected ? selected.selectId : data,
            value: selected ? selected.value : data,
            ...(selected ? { values: [selected.value] } : {}),
            ...(messageId !== undefined ? { messageId } : {}),
            chat: chatInfo,
            sender,
            reply: send,
            send,
            edit,
            delete: remove,
            raw: ctx
        });
    }
    async connect() {
        if (this.status === "online")
            return;
        if (!this.bot)
            await this.initialize();
        if (!this.bot)
            throw new Error("Telegram bot not initialized");
        this.setStatus("connecting");
        if (this.webhookMode) {
            try {
                if (!this.bot.isInited())
                    await this.bot.init();
                if (this.webhook.url && this.webhook.autoSet) {
                    await this.bot.api.setWebhook(this.webhook.url, {
                        ...(this.webhook.secret ? { secret_token: this.webhook.secret } : {}),
                        ...(this.webhook.allowedUpdates ? { allowed_updates: this.webhook.allowedUpdates } : {}),
                        ...(this.webhook.dropPendingUpdates ? { drop_pending_updates: true } : {})
                    });
                }
            }
            catch (e) {
                const msg = String(e?.message || e);
                this.setStatus("failed", msg);
                throw e;
            }
            if (this.status === "connecting" || this.status === "starting" || this.status === "reconnecting") {
                this.setStatus("online");
            }
            this.emitEvent("ready", { message: "telegram webhook ready" });
            return;
        }
        try {
            await this.bot.init();
        }
        catch (e) {
            const msg = String(e?.message || e);
            this.setStatus("failed", msg);
            throw e;
        }
        if (this.status === "connecting" || this.status === "starting") {
            this.setStatus("online");
        }
        this.emitEvent("ready", { message: "telegram polling started" });
        // bot.start() resolves only when polling stops, so run it in the background.
        if (!this.polling) {
            this.polling = true;
            this.bot
                .start({ onStart: () => { } })
                .catch((e) => {
                const msg = String(e?.message || e);
                if (this.status === "online" || this.status === "connecting")
                    this.setStatus("failed", msg);
                this.emitEvent("error", { message: "telegram polling: " + msg });
            })
                .finally(() => {
                this.polling = false;
            });
        }
    }
    /**
     * Process one webhook POST (used by `WebhookServer` / `bot.handleWebhookRequest`).
     * Verifies the secret token when configured and feeds the update to grammY.
     */
    async handleWebhook(req) {
        if (!this.bot)
            await this.initialize();
        if (!this.bot)
            return { status: 503, body: { ok: false, error: "telegram not initialized" } };
        if (this.webhook.secret) {
            const got = (0, webhook_js_1.headerOf)(req.headers, "x-telegram-bot-api-secret-token");
            if (got !== this.webhook.secret) {
                return { status: 401, body: { ok: false, error: "invalid secret token" } };
            }
        }
        let update;
        if (typeof req.body === "string" || Buffer.isBuffer(req.body)) {
            try {
                update = JSON.parse(String(req.body));
            }
            catch {
                return { status: 400, body: { ok: false, error: "invalid json" } };
            }
        }
        else if (req.body && typeof req.body === "object") {
            update = req.body;
        }
        else {
            return { status: 400, body: { ok: false, error: "empty body" } };
        }
        if (!update || typeof update !== "object" || update.update_id === undefined) {
            return { status: 400, body: { ok: false, error: "invalid update" } };
        }
        if (!this.bot.isInited()) {
            try {
                await this.bot.init();
            }
            catch (e) {
                return {
                    status: 503,
                    body: { ok: false, error: "telegram not initialized: " + String(e?.message || e) }
                };
            }
        }
        try {
            await this.bot.handleUpdate(update);
        }
        catch (e) {
            this.emitEvent("error", { message: "webhook: " + String(e?.message || e) });
        }
        return { status: 200, body: { ok: true } };
    }
    async disconnect() {
        this.setStatus("stopping");
        try {
            if (this.bot && this.polling)
                await this.bot.stop();
        }
        catch { }
        this.polling = false;
        this.bot = null;
        this.initialized = false;
        this.setStatus("stopped");
    }
    async destroy() {
        await this.disconnect();
        this.bot = null;
        this.initialized = false;
        this.removeAllListeners();
    }
    toTelegramMedia(source, filename) {
        const resolved = (0, content_js_1.resolveMediaBuffer)(source);
        if (resolved.url)
            return resolved.url;
        return new grammy_1.InputFile(resolved.buffer, filename || resolved.filename);
    }
    /** Send unified rich content (text/markdown/media/buttons/poll). */
    async sendContent(chatId, content, opts) {
        if (!this.bot)
            throw new Error("Telegram not connected");
        const c = (0, content_js_1.normalizeContent)(content, "telegram");
        const payload = (0, content_js_1.buildTelegramContent)(String(chatId), c);
        const extra = {
            ...payload.extra,
            ...(opts && typeof opts === "object" ? opts : {})
        };
        const api = this.bot.api;
        let result;
        if (payload.method === "sendPoll") {
            result = await api.sendPoll(payload.chatId, payload.question || "", payload.options || [], extra);
        }
        else if (payload.method === "sendMessage") {
            result = await api.sendMessage(payload.chatId, payload.text || "", Object.keys(extra).length ? extra : undefined);
        }
        else {
            const media = this.toTelegramMedia(payload.media, payload.filename);
            const params = {
                ...(payload.caption ? { caption: payload.caption } : {}),
                ...extra
            };
            result = await api[payload.method](payload.chatId, media, params);
        }
        this.rememberSent(payload.chatId, result);
        return result;
    }
    async sendMessage(chatId, content, opts) {
        if (!this.bot)
            throw new Error("Telegram not connected");
        if ((0, content_js_1.isUnifiedContent)(content))
            return this.sendContent(chatId, content, opts);
        const extra = opts && typeof opts === "object" ? opts : undefined;
        const result = await this.bot.api.sendMessage(String(chatId), (0, message_js_1.textOf)(content), extra);
        this.rememberSent(String(chatId), result);
        return result;
    }
    /** Push the bot command menu to Telegram (`setMyCommands`). */
    async syncCommands(commands) {
        if (!this.bot)
            await this.initialize();
        if (!this.bot)
            throw new Error("Telegram not connected");
        const payload = (commands || []).map((c) => ({
            command: String(c.name).toLowerCase(),
            description: String(c.description || c.name).slice(0, 256)
        }));
        await this.bot.api.setMyCommands(payload);
        return { count: payload.length };
    }
    getCapabilities() {
        return [
            "sendMessage",
            "sendPhoto",
            "sendVideo",
            "sendDocument",
            "sendContent",
            "setMyCommands",
            "syncCommands",
            "download",
            "polls",
            "callbacks",
            "selects",
            "interactions",
            this.webhookMode ? "webhook" : "polling"
        ];
    }
    get botInstance() {
        return this.bot;
    }
    /** grammY Api instance for advanced/raw Telegram API calls. */
    get api() {
        return this.bot ? this.bot.api : null;
    }
    async requireApi() {
        if (!this.bot)
            await this.initialize();
        if (!this.bot)
            throw new Error("Telegram not connected");
        return this.bot.api;
    }
    /** True when the bot is an administrator/creator in the chat. */
    async isBotAdmin(chatId) {
        try {
            const api = await this.requireApi();
            if (!this.meId) {
                const me = await api.getMe();
                if (me && me.id !== undefined)
                    this.meId = String(me.id);
            }
            if (!this.meId)
                return false;
            const member = await api.getChatMember(String(chatId), this.meId);
            const status = String((member && member.status) || "").toLowerCase();
            return status === "administrator" || status === "creator";
        }
        catch {
            return false;
        }
    }
    /** Download a Telegram file by `file_id` into a Buffer. */
    async downloadFile(fileId) {
        try {
            const api = await this.requireApi();
            if (typeof api.getFile !== "function")
                return null;
            const file = await api.getFile(String(fileId));
            const filePath = file && file.file_path;
            if (!filePath)
                return null;
            const url = `https://api.telegram.org/file/bot${this.token}/${filePath}`;
            const proxyAgent = (0, proxy_js_1.getProxyAgent)("https://api.telegram.org", this.proxy ? { proxy: this.proxy } : {});
            const attempts = 3;
            for (let attempt = 1; attempt <= attempts; attempt++) {
                try {
                    const res = proxyAgent
                        ? await (0, proxy_js_1.fetchViaProxy)(url, { agent: proxyAgent, timeoutMs: 60000 })
                        : await (0, proxy_js_1.fetchWithRetry)(url, {}, { attempts: 1, timeoutMs: 60000 });
                    if (!res || !res.ok) {
                        const status = Number(res?.status);
                        const retryable = status === 408 || status === 429 || (status >= 500 && status <= 599);
                        if (retryable && attempt < attempts) {
                            await new Promise((resolve) => setTimeout(resolve, 250 * attempt));
                            continue;
                        }
                        return null;
                    }
                    return Buffer.from(await res.arrayBuffer());
                }
                catch (error) {
                    if (attempt >= attempts)
                        throw error;
                    await new Promise((resolve) => setTimeout(resolve, 250 * attempt));
                }
            }
            return null;
        }
        catch {
            return null;
        }
    }
    /** Send a non-anonymous poll (v1 `sendVote` equivalent). */
    async sendVote(chatId, question, options, extra = {}) {
        const api = await this.requireApi();
        const opts = (options || [])
            .map((s) => String(s).slice(0, 100))
            .filter(Boolean)
            .slice(0, 10);
        if (!question || opts.length < 2)
            throw new Error("Poll needs a question and at least 2 options.");
        const r = await api.sendPoll(String(chatId), String(question).slice(0, 300), opts, {
            is_anonymous: false,
            ...extra
        });
        this.rememberSent(String(chatId), r);
        return r;
    }
    /** Answer a callback query (v1 `answerTap`). */
    async answerCallback(callbackQueryId, text) {
        const api = await this.requireApi();
        return api.answerCallbackQuery(String(callbackQueryId), text !== undefined ? { text: String(text).slice(0, 200) } : undefined);
    }
    /** Remove the bot's reaction from a message (v1 `deleteMessageReaction`). */
    async deleteReaction(chatId, messageId) {
        const api = await this.requireApi();
        return api.setMessageReaction(String(chatId), Number(messageId), []);
    }
    async setBio(bio, languageCode) {
        const api = await this.requireApi();
        const text = String(bio || "").slice(0, 512);
        return languageCode
            ? api.setMyDescription(text, { language_code: languageCode })
            : api.setMyDescription(text);
    }
    async setName(name, languageCode) {
        const api = await this.requireApi();
        const text = String(name || "").slice(0, 64);
        return languageCode ? api.setMyName(text, { language_code: languageCode }) : api.setMyName(text);
    }
    async setShortDescription(desc, languageCode) {
        const api = await this.requireApi();
        const text = String(desc || "").slice(0, 120);
        return languageCode
            ? api.setMyShortDescription(text, { language_code: languageCode })
            : api.setMyShortDescription(text);
    }
    /** Send a live photo when the connected Telegram API supports it. */
    async sendLivePhoto(chatId, source, photo, extra = {}) {
        const api = await this.requireApi();
        const raw = api.raw || api;
        const fn = api.sendLivePhoto || raw.sendLivePhoto;
        if (typeof fn !== "function")
            throw new Error("Telegram API does not support sendLivePhoto");
        const src = this.toTelegramMedia(source);
        const photoInput = photo !== undefined ? this.toTelegramMedia(photo) : src;
        const { photo: _ignored, ...rest } = extra || {};
        return fn.call(raw, String(chatId), src, photoInput, rest);
    }
}
exports.TelegramAdapter = TelegramAdapter;
