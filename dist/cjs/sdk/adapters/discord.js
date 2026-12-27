"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.DiscordAdapter = void 0;
exports.extractDiscordMedia = extractDiscordMedia;
const discord_js_1 = require("discord.js");
const base_js_1 = require("./base.js");
const message_js_1 = require("../message.js");
const actions_js_1 = require("../actions.js");
const webhook_js_1 = require("../webhook.js");
const proxy_js_1 = require("../common/proxy.js");
const lru_js_1 = require("../common/lru.js");
const content_js_1 = require("../content.js");
function collectInteractionArgs(options) {
    const args = [];
    const named = {};
    const walk = (list) => {
        if (!Array.isArray(list))
            return;
        for (const opt of list) {
            if (!opt || typeof opt !== "object")
                continue;
            if (Array.isArray(opt.options))
                walk(opt.options);
            if (opt.value !== undefined && opt.value !== null) {
                args.push(String(opt.value));
                if (opt.name)
                    named[String(opt.name)] = opt.value;
            }
        }
    };
    walk(options);
    return { args, named };
}
function interactionUserName(user) {
    if (!user)
        return "User";
    return String(user.globalName || user.global_name || user.username || "User");
}
function collectModalFieldsFromComponents(components) {
    const out = {};
    const walk = (list) => {
        if (!Array.isArray(list))
            return;
        for (const item of list) {
            if (!item || typeof item !== "object")
                continue;
            if (Array.isArray(item.components))
                walk(item.components);
            else if (item.custom_id !== undefined || item.customId !== undefined) {
                const id = String(item.custom_id ?? item.customId);
                if (item.value !== undefined)
                    out[id] = String(item.value);
            }
        }
    };
    walk(components);
    return out;
}
function collectModalFields(interaction) {
    const fromComponents = collectModalFieldsFromComponents(interaction?.components);
    if (Object.keys(fromComponents).length)
        return fromComponents;
    const fields = interaction?.fields;
    if (!fields)
        return {};
    const out = {};
    if (fields.fields && typeof fields.fields.forEach === "function") {
        fields.fields.forEach((value, key) => {
            out[String(key)] = String(value && typeof value === "object" && "value" in value ? value.value : value);
        });
        return out;
    }
    if (typeof fields.getTextInputValue === "function" && Array.isArray(interaction?.components)) {
        return collectModalFieldsFromComponents(interaction.components);
    }
    return out;
}
function firstDiscordAttachment(raw) {
    const att = raw && raw.attachments;
    if (!att)
        return null;
    if (Array.isArray(att))
        return att[0] || null;
    if (typeof att.first === "function")
        return att.first();
    if (typeof att.values === "function") {
        for (const v of att.values())
            return v;
    }
    if (typeof att === "object") {
        for (const v of Object.values(att))
            return v;
    }
    return null;
}
/** Extract normalized media metadata from a Discord message or payload. */
function extractDiscordMedia(raw) {
    const att = firstDiscordAttachment(raw);
    if (!att || typeof att !== "object")
        return undefined;
    const mime = String(att.contentType || att.content_type || "");
    let kind = "document";
    if (mime.startsWith("image/"))
        kind = "image";
    else if (mime.startsWith("video/"))
        kind = "video";
    else if (mime.startsWith("audio/"))
        kind = "audio";
    return {
        kind,
        ...(mime ? { mime } : {}),
        ...(att.name || att.filename ? { filename: String(att.name || att.filename) } : {}),
        ...(typeof att.size === "number" ? { size: att.size } : {}),
        ...(att.id ? { id: String(att.id) } : {}),
        ...(att.url ? { url: String(att.url) } : {})
    };
}
class DiscordAdapter extends base_js_1.BaseAdapter {
    platform = "discord";
    sessionId;
    accountId;
    client = null;
    rest = null;
    token = "";
    initialized = false;
    intentsOverride;
    webhookMode;
    publicKey;
    applicationId;
    proxy;
    proxyDispatcherCache;
    sentMessages = new Map();
    constructor(sessionId, accountId, opts = {}) {
        super();
        this.sessionId = sessionId;
        this.accountId = accountId;
        this.token = String(opts.token || "");
        this.intentsOverride = opts.intents;
        const rawWh = opts.webhook;
        const whObj = rawWh && typeof rawWh === "object" ? rawWh : {};
        this.webhookMode = opts.mode === "webhook" || !!rawWh;
        this.publicKey = String(whObj.publicKey || opts.publicKey || "");
        this.applicationId = String(whObj.applicationId || opts.applicationId || "");
        if (typeof opts.proxy === "string" && opts.proxy)
            this.proxy = opts.proxy;
    }
    /** True when this adapter receives HTTP interactions instead of a gateway connection. */
    get isWebhookMode() {
        return this.webhookMode;
    }
    /** Resolved undici dispatcher for REST/HTTP requests (undefined when no proxy applies). */
    restDispatcher() {
        if (this.proxyDispatcherCache === undefined) {
            this.proxyDispatcherCache =
                (0, proxy_js_1.getProxyDispatcher)("https://discord.com/api/v10", this.proxy ? { proxy: this.proxy } : {}) ?? null;
        }
        return this.proxyDispatcherCache ?? undefined;
    }
    createRest() {
        const agent = this.restDispatcher();
        return new discord_js_1.REST({ version: "10", ...(agent ? { agent: agent } : {}) }).setToken(this.token);
    }
    /** Merge the proxy dispatcher into a fetch init when a proxy applies. */
    withDispatcher(init = {}) {
        const dispatcher = this.restDispatcher();
        return dispatcher ? { ...init, dispatcher } : init;
    }
    /** Fetch a Discord webhook/API URL with the proxy dispatcher, timeout and retries. */
    webhookFetch(url, init = {}) {
        return (0, proxy_js_1.fetchWithRetry)(url, this.withDispatcher(init), {
            attempts: 3,
            retryDelayMs: 150,
            maxDelayMs: 1000,
            timeoutMs: 30000
        });
    }
    rememberSent(chatId, result) {
        if (result && typeof result === "object")
            (0, lru_js_1.boundedSet)(this.sentMessages, chatId, result);
    }
    async initialize() {
        if (this.initialized)
            return;
        if (!this.token)
            throw new Error(`Discord token required for ${this.sessionId}`);
        if (this.webhookMode) {
            this.rest = this.createRest();
            this.initialized = true;
            return;
        }
        const intents = this.intentsOverride || [
            discord_js_1.GatewayIntentBits.Guilds,
            discord_js_1.GatewayIntentBits.GuildMessages,
            discord_js_1.GatewayIntentBits.MessageContent,
            discord_js_1.GatewayIntentBits.DirectMessages,
            discord_js_1.GatewayIntentBits.GuildMessageReactions,
            discord_js_1.GatewayIntentBits.DirectMessageReactions
        ];
        const restAgent = this.restDispatcher();
        const client = new discord_js_1.Client({ intents, ...(restAgent ? { rest: { agent: restAgent } } : {}) });
        this.client = client;
        let readySeen = false;
        const onReady = () => {
            if (readySeen)
                return;
            readySeen = true;
            const wasWaiting = this.status === "connecting" || this.status === "starting" || this.status === "reconnecting";
            if (wasWaiting)
                this.setStatus("online");
            if (wasWaiting) {
                this.emitEvent("ready", {
                    message: "discord logged in as " + (client.user ? client.user.tag : this.accountId)
                });
            }
        };
        // discord.js v14.16+ emits `clientReady` (`ready` is deprecated).
        client.once("clientReady", onReady);
        client.on("messageCreate", (msg) => {
            try {
                this.handleMessage(msg);
            }
            catch (e) {
                this.emitEvent("error", { message: "normalize: " + String(e?.message || e) });
            }
        });
        client.on("messageUpdate", (msg) => this.emitEvent("message_update", msg));
        client.on("interactionCreate", (interaction) => {
            try {
                this.handleGatewayInteraction(interaction);
            }
            catch (e) {
                this.emitEvent("error", { message: "interaction: " + String(e?.message || e) });
            }
        });
        client.on("error", (err) => {
            if (this.status === "stopped" || this.status === "stopping")
                return;
            this.emitEvent("error", { message: err.message });
        });
        client.on("shardDisconnect", () => {
            if (this.status === "stopped" || this.status === "stopping")
                return;
            this.setStatus("offline");
            this.emitEvent("disconnected", {});
        });
        client.on("shardReconnecting", () => {
            if (this.status === "stopped" || this.status === "stopping")
                return;
            this.setStatus("reconnecting");
            this.emitEvent("reconnecting", {});
        });
        this.initialized = true;
    }
    handleMessage(msg) {
        if (!msg || !msg.author)
            return;
        if (msg.author.bot)
            return;
        const adapter = this;
        const chatId = String(msg.channelId || (msg.channel && msg.channel.id) || "");
        const channel = msg.channel;
        const isGuild = !!msg.guild || !!(channel && channel.guild);
        const chatName = channel && typeof channel.name === "string" ? channel.name : undefined;
        const msgId = String(msg.id || "");
        const text = typeof msg.content === "string" ? msg.content : "";
        const media = extractDiscordMedia(msg);
        const attachment = firstDiscordAttachment(msg);
        const download = async () => {
            if (!attachment || !attachment.url)
                return null;
            try {
                const res = await (0, proxy_js_1.fetchWithRetry)(String(attachment.url), adapter.withDispatcher(), {
                    attempts: 3,
                    retryDelayMs: 150,
                    maxDelayMs: 1000,
                    timeoutMs: 30000
                });
                if (!res || !res.ok)
                    return null;
                return {
                    buffer: Buffer.from(await res.arrayBuffer()),
                    ...(media && media.mime ? { mime: media.mime } : {}),
                    ...(media && media.filename ? { filename: media.filename } : {})
                };
            }
            catch {
                return null;
            }
        };
        const normalized = {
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
            reply: async (content, opts) => {
                const extra = opts && typeof opts === "object" ? opts : {};
                if ((0, content_js_1.isUnifiedContent)(content)) {
                    const merged = content.replyTo === undefined ? { ...content, replyTo: msgId } : content;
                    try {
                        if (typeof msg.reply === "function") {
                            const payload = adapter.discordPayload(merged, opts);
                            const r = await msg.reply(payload);
                            adapter.rememberSent(chatId, r);
                            return r;
                        }
                    }
                    catch { }
                    return adapter.sendContent(chatId, merged, opts);
                }
                try {
                    if (typeof msg.reply === "function") {
                        const r = await msg.reply({ content: (0, message_js_1.textOf)(content), ...extra });
                        adapter.rememberSent(chatId, r);
                        return r;
                    }
                }
                catch { }
                return adapter.sendMessage(chatId, content, opts);
            },
            send: async (content, opts) => {
                const r = (0, content_js_1.isUnifiedContent)(content)
                    ? await adapter.sendContent(chatId, content, opts)
                    : await adapter.sendChannel(channel || chatId, content, opts);
                adapter.rememberSent(chatId, r);
                return r;
            },
            edit: async (content, opts) => {
                try {
                    const extra = opts && typeof opts === "object" ? opts : {};
                    const targetId = typeof opts === "string"
                        ? opts
                        : extra.messageId !== undefined
                            ? String(extra.messageId)
                            : undefined;
                    const editText = (0, content_js_1.isUnifiedContent)(content)
                        ? (0, content_js_1.normalizeContent)(content, "discord").text || (0, content_js_1.normalizeContent)(content, "discord").caption || ""
                        : (0, message_js_1.textOf)(content);
                    if (!targetId) {
                        const last = (0, lru_js_1.boundedGet)(adapter.sentMessages, chatId);
                        if (last && typeof last.edit === "function") {
                            const { messageId: _m, ...rest } = extra;
                            return await last.edit({ content: editText, ...rest });
                        }
                    }
                    const target = targetId && channel && channel.messages && typeof channel.messages.fetch === "function"
                        ? await channel.messages.fetch(targetId)
                        : null;
                    if (target && typeof target.edit === "function") {
                        const { messageId: _m, ...rest } = extra;
                        return await target.edit({ content: editText, ...rest });
                    }
                }
                catch { }
                return undefined;
            },
            react: async (emoji) => {
                try {
                    if (typeof msg.react === "function")
                        return await msg.react(emoji);
                }
                catch { }
                return undefined;
            },
            delete: async (messageId) => {
                try {
                    if (!messageId) {
                        if (typeof msg.delete === "function")
                            return await msg.delete();
                        return undefined;
                    }
                    const target = channel?.messages?.fetch ? await channel.messages.fetch(messageId) : null;
                    return target?.delete ? await target.delete() : undefined;
                }
                catch { }
                return undefined;
            },
            typing: async (durationMs) => {
                const fire = () => channel && typeof channel.sendTyping === "function" ? channel.sendTyping() : undefined;
                let first;
                try {
                    first = await fire();
                }
                catch { }
                const loop = (0, actions_js_1.scheduleTyping)(fire, durationMs);
                return loop ? { sent: true, loop } : first;
            },
            read: async () => undefined,
            forward: async (targetChatId) => {
                try {
                    if (!adapter.client)
                        return undefined;
                    if (typeof msg.forward !== "function")
                        return undefined;
                    const target = await adapter.client.channels.fetch(String(targetChatId)).catch(() => null);
                    if (!target)
                        return undefined;
                    const r = await msg.forward(target);
                    adapter.rememberSent(String(targetChatId), r);
                    return r;
                }
                catch {
                    return undefined;
                }
            },
            ...(media ? { media } : {}),
            download,
            raw: msg
        };
        this.emitMessage(normalized);
    }
    async sendChannel(channelOrId, content, opts) {
        const extra = opts && typeof opts === "object" ? opts : {};
        if (this.webhookMode) {
            if (!this.rest)
                throw new Error("Discord not connected");
            const channelId = typeof channelOrId === "string" ? channelOrId : String(channelOrId?.id || channelOrId);
            return this.rest.post(discord_js_1.Routes.channelMessages(channelId), {
                body: { content: (0, message_js_1.textOf)(content), ...extra }
            });
        }
        let channel = channelOrId;
        if (typeof channelOrId === "string" || !channelOrId || typeof channelOrId.send !== "function") {
            if (!this.client)
                throw new Error("Discord not connected");
            channel = await this.client.channels.fetch(String(channelOrId)).catch(() => null);
        }
        if (!channel || typeof channel.send !== "function") {
            throw new Error("Discord channel not found or not text-based");
        }
        return channel.send({ content: (0, message_js_1.textOf)(content), ...extra });
    }
    /**
     * Process one Discord HTTP interaction request.
     * Verifies the Ed25519 signature, answers PING, and converts slash/component
     * interactions into normalized incoming messages (pre-parsed `command`).
     */
    async handleWebhook(req) {
        if (!this.publicKey) {
            return {
                status: 500,
                body: { ok: false, error: "discord publicKey is not configured for webhook mode" }
            };
        }
        const raw = typeof req.body === "string" || Buffer.isBuffer(req.body) ? req.body : JSON.stringify(req.body ?? {});
        const signature = (0, webhook_js_1.headerOf)(req.headers, "x-signature-ed25519");
        const timestamp = (0, webhook_js_1.headerOf)(req.headers, "x-signature-timestamp");
        if (!(0, webhook_js_1.verifyDiscordSignature)(this.publicKey, signature, timestamp, raw)) {
            return { status: 401, body: { ok: false, error: "invalid request signature" } };
        }
        let payload;
        try {
            payload = typeof raw === "string" || Buffer.isBuffer(raw) ? JSON.parse(String(raw)) : raw;
        }
        catch {
            return { status: 400, body: { ok: false, error: "invalid json" } };
        }
        if (!payload || typeof payload !== "object") {
            return { status: 400, body: { ok: false, error: "invalid interaction" } };
        }
        if (payload.type === 1)
            return { status: 200, body: { type: 1 } }; // PING
        if (payload.type === 2 || payload.type === 3 || payload.type === 5) {
            // Acknowledge with DEFERRED_CHANNEL_MESSAGE_WITH_SOURCE right away; the
            // normalized message is emitted and commands answer through followups.
            this.handleInteraction(payload);
            return { status: 200, body: { type: 5 } };
        }
        return { status: 400, body: { ok: false, error: "unsupported interaction type" } };
    }
    handleInteraction(payload) {
        const data = payload.data || {};
        const isModal = payload.type === 5;
        const isComponent = payload.type === 3;
        const name = isModal || isComponent ? String(data.custom_id || "") : String(data.name || "");
        if (!name)
            return;
        const collected = isModal || isComponent ? { args: [], named: {} } : collectInteractionArgs(data.options);
        const args = collected.args;
        const chatId = String(payload.channel_id || payload.channel?.id || "interaction");
        const user = payload.member?.user || payload.user || {};
        const senderId = String(user.id || "");
        if (user.bot)
            return;
        const adapter = this;
        const appId = String(payload.application_id || "");
        const token = String(payload.token || "");
        const apiBase = "https://discord.com/api/v10";
        let replied = false;
        let lastReplyId;
        let lastReplyTarget = "@original";
        const rememberReply = (result, original) => {
            if (result && typeof result === "object" && result.id !== undefined && result.id !== null) {
                lastReplyId = String(result.id);
                lastReplyTarget = original ? "@original" : lastReplyId;
            }
            return result;
        };
        const patchOriginal = async (content, opts) => {
            const res = await adapter.webhookFetch(`${apiBase}/webhooks/${appId}/${token}/messages/@original`, {
                method: "PATCH",
                headers: { "content-type": "application/json" },
                body: JSON.stringify(adapter.discordPayload(content, opts, false))
            });
            if (!res.ok)
                throw new Error(`Discord interaction webhook failed: HTTP ${res.status}`);
            return rememberReply(await res.json().catch(() => undefined), true);
        };
        const followup = async (content, opts) => {
            const res = await adapter.webhookFetch(`${apiBase}/webhooks/${appId}/${token}?wait=true`, {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify(adapter.discordPayload(content, opts, false))
            });
            if (!res.ok)
                throw new Error(`Discord interaction webhook failed: HTTP ${res.status}`);
            return rememberReply(await res.json().catch(() => undefined), false);
        };
        const reportReplyError = (e) => {
            adapter.emitEvent("error", { message: "discord reply: " + String(e?.message || e) });
            return undefined;
        };
        const replyAction = async (content, opts) => {
            try {
                if (!replied) {
                    replied = true;
                    return await patchOriginal(content, opts);
                }
                return await followup(content, opts);
            }
            catch (e) {
                return reportReplyError(e);
            }
        };
        const sendAction = async (content, opts) => {
            try {
                return await followup(content, opts);
            }
            catch (e) {
                return reportReplyError(e);
            }
        };
        const editAction = async (content, opts) => {
            try {
                return await patchOriginal(content, opts);
            }
            catch (e) {
                return reportReplyError(e);
            }
        };
        const values = Array.isArray(data.values) ? data.values.map(String) : undefined;
        const fields = isModal ? collectModalFieldsFromComponents(data.components) : undefined;
        const messageId = payload.message?.id !== undefined ? String(payload.message.id) : undefined;
        const deleteWebhookMessage = async (target) => {
            try {
                const rawKey = target ?? lastReplyTarget;
                const key = rawKey === "@original" ? rawKey : encodeURIComponent(rawKey);
                const url = key === "@original"
                    ? `${apiBase}/webhooks/${appId}/${token}/messages/@original`
                    : `${apiBase}/webhooks/${appId}/${token}/messages/${key}`;
                const res = await adapter.webhookFetch(url, { method: "DELETE" });
                if (!res.ok && res.status !== 404) {
                    throw new Error(`Discord interaction delete failed: HTTP ${res.status}`);
                }
                return undefined;
            }
            catch (e) {
                return reportReplyError(e);
            }
        };
        const reactToInteractionMessage = async (emoji) => {
            const targetId = lastReplyId ?? messageId;
            if (!targetId)
                return undefined;
            try {
                if (!adapter.rest)
                    await adapter.initialize();
                if (!adapter.rest)
                    return undefined;
                return await adapter.rest.put(discord_js_1.Routes.channelMessageOwnReaction(chatId, targetId, encodeURIComponent(String(emoji))));
            }
            catch (e) {
                return reportReplyError(e);
            }
        };
        const typingInInteractionChannel = async (durationMs) => {
            if (!adapter.rest)
                await adapter.initialize();
            if (!adapter.rest || !chatId)
                return undefined;
            const fire = () => adapter.rest.post(discord_js_1.Routes.channelTyping(chatId));
            let first;
            try {
                first = await fire();
            }
            catch { }
            const loop = (0, actions_js_1.scheduleTyping)(fire, durationMs);
            return loop ? { sent: true, loop } : first;
        };
        const forwardInteractionMessage = async (targetChatId) => {
            const sourceId = lastReplyId || messageId;
            if (!sourceId || !targetChatId)
                return undefined;
            try {
                if (!adapter.rest)
                    await adapter.initialize();
                if (!adapter.rest)
                    return undefined;
                const body = {
                    message_reference: {
                        type: 1,
                        message_id: sourceId,
                        channel_id: chatId,
                        ...(payload.guild_id ? { guild_id: String(payload.guild_id) } : {})
                    }
                };
                return await adapter.rest.post(discord_js_1.Routes.channelMessages(String(targetChatId)), { body });
            }
            catch (e) {
                return reportReplyError(e);
            }
        };
        const chatInfo = {
            id: chatId,
            type: payload.guild_id ? "group" : "private"
        };
        const senderInfo = {
            id: senderId,
            name: interactionUserName(user),
            ...(user.username ? { username: String(user.username) } : {})
        };
        const interaction = {
            kind: isModal ? "submit" : isComponent ? (values ? "select" : "button") : "button",
            id: name,
            ...(values ? { values } : {}),
            ...(values && values.length ? { value: values[0] } : isComponent ? { value: name } : {}),
            ...(fields ? { fields } : {}),
            ...(messageId ? { messageId } : {}),
            chat: chatInfo,
            sender: senderInfo,
            reply: isModal ? sendAction : replyAction,
            send: sendAction,
            edit: editAction,
            delete: () => deleteWebhookMessage("@original"),
            raw: payload
        };
        if (isModal) {
            this.emitInteraction(interaction);
            return;
        }
        const msg = {
            chat: chatInfo,
            sender: senderInfo,
            message: {
                id: String(payload.id || ""),
                text: "/" + name + (args.length ? " " + args.join(" ") : ""),
                timestamp: Date.now()
            },
            command: { name, args, named: collected.named },
            reply: replyAction,
            send: sendAction,
            edit: editAction,
            react: reactToInteractionMessage,
            delete: (targetId) => deleteWebhookMessage(targetId),
            typing: typingInInteractionChannel,
            // Discord bots have no mark-read API (acks are gateway-only); best-effort no-op.
            read: async () => undefined,
            forward: forwardInteractionMessage,
            ...(isComponent ? { interaction } : {}),
            raw: payload
        };
        this.emitMessage(msg);
    }
    async connect() {
        if (this.status === "online")
            return;
        if (this.webhookMode) {
            if (!this.rest)
                await this.initialize();
            this.setStatus("connecting");
            if (this.status === "connecting" || this.status === "starting")
                this.setStatus("online");
            this.emitEvent("ready", { message: "discord webhook ready" });
            return;
        }
        if (!this.client)
            await this.initialize();
        if (!this.client)
            throw new Error("Discord client not initialized");
        this.setStatus("connecting");
        try {
            await this.client.login(this.token);
        }
        catch (e) {
            const msg = String(e?.message || e);
            this.setStatus("failed", msg);
            throw e;
        }
        if (this.status === "connecting" || this.status === "starting") {
            this.setStatus("online");
            this.emitEvent("ready", { message: "discord logged in" });
        }
    }
    async disconnect() {
        this.setStatus("stopping");
        try {
            await this.client?.destroy();
        }
        catch { }
        this.client = null;
        this.rest = null;
        this.initialized = false;
        this.setStatus("stopped");
    }
    async destroy() {
        await this.disconnect();
        this.client = null;
        this.rest = null;
        this.initialized = false;
        this.removeAllListeners();
    }
    /** Build a Discord message payload from unified content (or legacy text). */
    discordPayload(content, opts, keepFiles = true) {
        const extra = opts && typeof opts === "object" ? opts : {};
        if ((0, content_js_1.isUnifiedContent)(content)) {
            const c = (0, content_js_1.normalizeContent)(content, "discord");
            const payload = (0, content_js_1.buildDiscordContent)(c);
            if (c.replyTo)
                payload.messageReference = String(c.replyTo);
            if (!keepFiles && payload.files)
                delete payload.files;
            return { ...payload, ...extra };
        }
        return { content: (0, message_js_1.textOf)(content), ...extra };
    }
    /** Send unified rich content (text/markdown/media/buttons) on Discord. */
    async sendContent(chatId, content, opts) {
        const payload = this.discordPayload(content, opts, true);
        return this.dispatchPayload(String(chatId), payload, true);
    }
    async dispatchPayload(channelId, payload, allowFiles) {
        if (this.webhookMode) {
            if (!this.rest)
                throw new Error("Discord not connected");
            const files = allowFiles && Array.isArray(payload.files)
                ? payload.files
                : [];
            const { files: _files, ...body } = payload;
            const request = { body };
            if (files.length)
                request.files = files.map((f) => ({ name: f.name, data: f.attachment }));
            return this.rest.post(discord_js_1.Routes.channelMessages(channelId), request);
        }
        if (!this.client)
            throw new Error("Discord not connected");
        const channel = await this.client.channels.fetch(channelId).catch(() => null);
        if (!channel || typeof channel.send !== "function") {
            throw new Error("Discord channel not found or not text-based");
        }
        return channel.send(payload);
    }
    handleGatewayInteraction(interaction) {
        if (!interaction)
            return;
        const isSlash = typeof interaction.isChatInputCommand === "function" && interaction.isChatInputCommand();
        const isComponent = typeof interaction.isMessageComponent === "function" && interaction.isMessageComponent();
        const isSelect = (typeof interaction.isStringSelectMenu === "function" && interaction.isStringSelectMenu()) ||
            (typeof interaction.isAnySelectMenu === "function" && interaction.isAnySelectMenu()) ||
            Array.isArray(interaction.values);
        const isModal = typeof interaction.isModalSubmit === "function" && interaction.isModalSubmit();
        if (!isSlash && !isComponent && !isModal)
            return;
        const name = isSlash ? String(interaction.commandName || "") : String(interaction.customId || "");
        if (!name)
            return;
        const collected = isSlash
            ? collectInteractionArgs(interaction.options?.data)
            : { args: [], named: {} };
        const args = collected.args;
        const chatId = String(interaction.channelId || "interaction");
        const user = interaction.user || {};
        if (user.bot)
            return;
        const adapter = this;
        let replied = false;
        let lastResponse = null;
        const rememberResponse = (result) => {
            if (result && (typeof result === "object" || typeof result === "function"))
                lastResponse = result;
            return result;
        };
        const reportInteractionError = (e) => {
            adapter.emitEvent("error", { message: "discord interaction: " + String(e?.message || e) });
            return undefined;
        };
        const respond = async (kind, content, opts) => {
            try {
                const payload = adapter.discordPayload(content, opts, false);
                if (kind === "reply" && !replied && !interaction.replied && !interaction.deferred) {
                    replied = true;
                    return rememberResponse(await interaction.reply(payload));
                }
                if (kind === "edit" && (interaction.deferred || interaction.replied)) {
                    replied = true;
                    return rememberResponse(await interaction.editReply(payload));
                }
                if (!interaction.replied && !interaction.deferred) {
                    replied = true;
                    return rememberResponse(await interaction.reply(payload));
                }
                replied = true;
                return rememberResponse(await interaction.followUp(payload));
            }
            catch (e) {
                adapter.emitEvent("error", { message: "discord reply: " + String(e?.message || e) });
                return undefined;
            }
        };
        const showModal = async (modal) => {
            try {
                if (typeof interaction.showModal === "function") {
                    return await interaction.showModal((0, content_js_1.buildDiscordModal)(modal));
                }
            }
            catch (e) {
                adapter.emitEvent("error", { message: "discord modal: " + String(e?.message || e) });
            }
            return undefined;
        };
        const resolveInteractionMessage = async (method) => {
            if (lastResponse && typeof lastResponse[method] === "function")
                return lastResponse;
            if (interaction.message && typeof interaction.message[method] === "function")
                return interaction.message;
            const id = (lastResponse && lastResponse.id !== undefined ? String(lastResponse.id) : undefined) ||
                (interaction.message && interaction.message.id !== undefined
                    ? String(interaction.message.id)
                    : undefined);
            if (id &&
                interaction.channel &&
                interaction.channel.messages &&
                typeof interaction.channel.messages.fetch === "function") {
                const fetched = await interaction.channel.messages.fetch(id).catch(() => null);
                if (fetched)
                    return fetched;
            }
            return null;
        };
        const deleteInteractionReply = async () => {
            try {
                if (lastResponse && typeof lastResponse.delete === "function")
                    return await lastResponse.delete();
                if (typeof interaction.deleteReply === "function")
                    return await interaction.deleteReply();
                return undefined;
            }
            catch (e) {
                return reportInteractionError(e);
            }
        };
        const reactToInteractionMessage = async (emoji) => {
            try {
                const source = await resolveInteractionMessage("react");
                if (source && typeof source.react === "function")
                    return await source.react(emoji);
            }
            catch (e) {
                return reportInteractionError(e);
            }
            return undefined;
        };
        const typingInInteractionChannel = async (durationMs) => {
            const channel = interaction.channel;
            if (!channel || typeof channel.sendTyping !== "function")
                return undefined;
            const fire = () => channel.sendTyping();
            let first;
            try {
                first = await fire();
            }
            catch { }
            const loop = (0, actions_js_1.scheduleTyping)(fire, durationMs);
            return loop ? { sent: true, loop } : first;
        };
        const forwardInteractionMessage = async (targetChatId) => {
            try {
                const source = await resolveInteractionMessage("forward");
                if (!source || typeof source.forward !== "function" || !adapter.client)
                    return undefined;
                const channels = adapter.client.channels;
                if (!channels || typeof channels.fetch !== "function")
                    return undefined;
                const target = await channels.fetch(String(targetChatId)).catch(() => null);
                if (!target)
                    return undefined;
                return await source.forward(target);
            }
            catch (e) {
                return reportInteractionError(e);
            }
        };
        const values = Array.isArray(interaction.values) ? interaction.values.map(String) : undefined;
        const fields = isModal ? collectModalFields(interaction) : undefined;
        const messageId = interaction.message?.id !== undefined ? String(interaction.message.id) : undefined;
        const chatInfo = {
            id: chatId,
            type: interaction.guildId ? "group" : "private"
        };
        const senderInfo = {
            id: String(user.id || ""),
            name: interactionUserName(user),
            ...(user.username ? { username: String(user.username) } : {})
        };
        const interactionInfo = {
            kind: isModal ? "submit" : isComponent ? (isSelect || values ? "select" : "button") : "button",
            id: name,
            ...(values ? { values } : {}),
            ...(values && values.length ? { value: values[0] } : isComponent ? { value: name } : {}),
            ...(fields ? { fields } : {}),
            ...(messageId ? { messageId } : {}),
            chat: chatInfo,
            sender: senderInfo,
            reply: (content, opts) => respond("reply", content, opts),
            send: (content, opts) => respond("followup", content, opts),
            edit: (content, opts) => respond("edit", content, opts),
            delete: deleteInteractionReply,
            showModal,
            raw: interaction
        };
        if (isModal) {
            this.emitInteraction(interactionInfo);
            return;
        }
        const msg = {
            chat: chatInfo,
            sender: senderInfo,
            message: {
                id: String(interaction.id || ""),
                text: "/" + name + (args.length ? " " + args.join(" ") : ""),
                timestamp: Date.now()
            },
            command: { name, args, named: collected.named },
            reply: (content, opts) => respond("reply", content, opts),
            send: (content, opts) => respond("followup", content, opts),
            edit: (content, opts) => respond("edit", content, opts),
            showModal,
            react: reactToInteractionMessage,
            delete: deleteInteractionReply,
            typing: typingInInteractionChannel,
            // Discord bots have no mark-read API (acks are gateway-only); best-effort no-op.
            read: async () => undefined,
            forward: forwardInteractionMessage,
            ...(isComponent ? { interaction: interactionInfo } : {}),
            raw: interaction
        };
        this.emitMessage(msg);
    }
    async sendMessage(chatId, content, opts) {
        if ((0, content_js_1.isUnifiedContent)(content))
            return this.sendContent(chatId, content, opts);
        return this.sendChannel(chatId, content, opts);
    }
    /** Push slash commands to Discord (global by default, or per guild). */
    async syncCommands(commands, opts = {}) {
        if (!this.initialized)
            await this.initialize();
        const payload = (commands || []).map((c) => ({
            name: String(c.name).toLowerCase().slice(0, 32),
            description: String(c.description || c.name).slice(0, 100),
            type: 1,
            ...(Array.isArray(c.options) && c.options.length ? { options: c.options } : {})
        }));
        const rest = this.rest || this.createRest();
        const appId = opts.applicationId ||
            this.applicationId ||
            this.client?.application?.id ||
            this.client?.user?.id;
        if (!appId) {
            throw new Error("Discord applicationId is required to sync slash commands (pass applicationId in the session/webhook options or syncCommands options)");
        }
        const guilds = Array.isArray(opts.guildIds) ? opts.guildIds : opts.guildIds ? [opts.guildIds] : [];
        if (guilds.length) {
            for (const gid of guilds) {
                await rest.put(discord_js_1.Routes.applicationGuildCommands(String(appId), String(gid)), { body: payload });
            }
        }
        else {
            await rest.put(discord_js_1.Routes.applicationCommands(String(appId)), { body: payload });
        }
        return { count: payload.length };
    }
    /** True when the bot has administrator/manage-messages permissions in the guild/channel. */
    async isBotAdmin(chatId, raw) {
        try {
            if (this.client) {
                let guild = this.client.guilds.cache.get(String(chatId));
                if (!guild)
                    guild = await this.client.guilds.fetch(String(chatId)).catch(() => null);
                if (!guild) {
                    const channel = await this.client.channels.fetch(String(chatId)).catch(() => null);
                    guild = channel && channel.guild ? channel.guild : null;
                }
                if (!guild)
                    return false;
                let me = guild.members && guild.members.me;
                if (!me && this.client.user && guild.members && typeof guild.members.fetch === "function") {
                    me = await guild.members.fetch(this.client.user.id).catch(() => null);
                }
                const perms = me && me.permissions;
                if (perms && typeof perms.has === "function") {
                    return !!(typeof perms.has === "function" &&
                        (perms.has("Administrator") || perms.has("ManageMessages")));
                }
                return false;
            }
            const payload = raw && typeof raw === "object" ? raw : null;
            const appPerms = payload && payload.app_permissions;
            if (appPerms !== undefined && appPerms !== null) {
                try {
                    const bits = BigInt(String(appPerms));
                    return (bits & ((1n << 3n) | (1n << 13n))) !== 0n;
                }
                catch {
                    return false;
                }
            }
            return false;
        }
        catch {
            return false;
        }
    }
    getCapabilities() {
        if (this.webhookMode) {
            return [
                "sendMessage",
                "sendContent",
                "webhook",
                "interactions",
                "buttons",
                "selects",
                "modals",
                "syncCommands",
                "download"
            ];
        }
        return [
            "sendMessage",
            "sendContent",
            "slashCommands",
            "buttons",
            "selects",
            "modals",
            "embeds",
            "components",
            "syncCommands",
            "download"
        ];
    }
    get clientInstance() {
        return this.client;
    }
}
exports.DiscordAdapter = DiscordAdapter;
