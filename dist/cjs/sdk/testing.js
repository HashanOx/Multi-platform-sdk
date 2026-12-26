"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.TestBot = exports.MemoryAdapter = void 0;
exports.createMemoryAdapter = createMemoryAdapter;
exports.createTestBot = createTestBot;
const node_fs_1 = __importDefault(require("node:fs"));
const node_os_1 = __importDefault(require("node:os"));
const node_path_1 = __importDefault(require("node:path"));
const base_js_1 = require("./adapters/base.js");
const message_js_1 = require("./message.js");
const actions_js_1 = require("./actions.js");
const content_js_1 = require("./content.js");
const bot_js_1 = require("./bot.js");
/**
 * In-memory platform adapter used by the test harness. It never touches the
 * network: incoming messages are simulated, outgoing actions are recorded in
 * an `outbox` array.
 */
class MemoryAdapter extends base_js_1.BaseAdapter {
    platform;
    sessionId;
    accountId;
    outbox;
    /** Value returned by `isBotAdmin()` (used to test `botAdminOnly` gates). */
    botAdmin = false;
    seq = 0;
    lastSentId = new Map();
    constructor(platform, sessionId, accountId, outbox = []) {
        super();
        this.platform = platform;
        this.sessionId = sessionId;
        this.accountId = accountId;
        this.outbox = outbox;
    }
    nextId(prefix) {
        return `${prefix}-${++this.seq}`;
    }
    record(kind, chatId, extra = {}) {
        const rec = {
            id: this.nextId("out"),
            platform: this.platform,
            sessionId: this.sessionId,
            chatId,
            kind,
            at: Date.now(),
            ...extra
        };
        this.outbox.push(rec);
        try {
            this.emit("sent", rec);
        }
        catch { }
        return rec;
    }
    previewText(content) {
        return (0, content_js_1.isUnifiedContent)(content) ? (0, content_js_1.unifiedText)(content, this.platform) : (0, message_js_1.textOf)(content);
    }
    recordSend(kind, chatId, content) {
        const rec = this.record(kind, chatId, { content, text: this.previewText(content) });
        this.lastSentId.set(chatId, rec.id);
        return rec;
    }
    editTarget(chatId, messageId, content) {
        const rec = this.record("edit", chatId, {
            content,
            text: this.previewText(content),
            targetId: messageId
        });
        const original = this.outbox.find((r) => r.id === messageId);
        if (original) {
            original.content = content;
            original.text = this.previewText(content);
        }
        return rec;
    }
    makeHandle(chatId, id) {
        return {
            id,
            chatId,
            edit: async (content) => this.editTarget(chatId, id, content),
            delete: async () => this.record("delete", chatId, { targetId: id }),
            react: async (emoji) => this.record("react", chatId, { emoji, targetId: id }),
            send: async (content) => {
                const rec = this.recordSend("send", chatId, content);
                return this.makeHandle(chatId, rec.id);
            },
            typing: async (durationMs) => this.typing(chatId, durationMs)
        };
    }
    async typing(chatId, durationMs) {
        const rec = this.record("typing", chatId, {});
        const interval = durationMs ? Math.min(4000, Math.max(25, Math.floor(durationMs / 3))) : 4000;
        const loop = (0, actions_js_1.scheduleTyping)(() => {
            this.record("typing", chatId, {});
        }, durationMs, interval);
        return loop ? { sent: true, loop } : rec;
    }
    async initialize() {
        // Nothing to prepare.
    }
    async connect() {
        if (this.status === "online")
            return;
        this.setStatus("connecting");
        if (this.status === "connecting" || this.status === "starting")
            this.setStatus("online");
        this.emitEvent("ready", { message: "memory adapter ready" });
    }
    async disconnect() {
        if (this.status === "stopped" || this.status === "stopping")
            return;
        this.setStatus("stopping");
        this.setStatus("stopped");
    }
    async destroy() {
        await this.disconnect();
        this.removeAllListeners();
    }
    async sendMessage(chatId, content, _opts) {
        const rec = this.recordSend("send", String(chatId), content);
        return this.makeHandle(String(chatId), rec.id);
    }
    /** Commands pushed to this adapter via `syncCommands` (for tests). */
    syncedCommands = [];
    syncedOptions = {};
    async syncCommands(commands, opts = {}) {
        this.syncedCommands.length = 0;
        this.syncedCommands.push(...commands);
        this.syncedOptions = { ...opts };
        return { count: commands.length };
    }
    getCapabilities() {
        return [
            "sendMessage",
            "reply",
            "edit",
            "typing",
            "react",
            "delete",
            "forward",
            "read",
            "syncCommands",
            "memory"
        ];
    }
    async isBotAdmin(_chatId) {
        return !!this.botAdmin;
    }
    /** Build a normalized incoming message without emitting it. */
    buildIncoming(partial = {}) {
        const adapter = this;
        const chatId = String(partial.chatId ?? partial.chat?.id ?? "chat-1");
        const chatType = partial.chat?.type ?? partial.chatType ?? "private";
        const chat = {
            id: chatId,
            type: chatType,
            ...(partial.chat?.name ? { name: String(partial.chat.name) } : {})
        };
        const sender = {
            id: String(partial.userId ?? partial.sender?.id ?? "user-1"),
            name: String(partial.userName ?? partial.sender?.name ?? "Test User"),
            ...(partial.sender?.username ? { username: String(partial.sender.username) } : {})
        };
        const message = {
            id: String(partial.messageId ?? partial.message?.id ?? this.nextId("in")),
            text: String(partial.text ?? partial.message?.text ?? ""),
            timestamp: Number(partial.message?.timestamp ?? Date.now())
        };
        const fields = {
            chat,
            sender,
            message,
            ...(partial.command
                ? {
                    command: {
                        name: String(partial.command.name),
                        args: (partial.command.args || []).map(String),
                        ...(partial.command.named ? { named: partial.command.named } : {})
                    }
                }
                : {}),
            ...(partial.media ? { media: partial.media } : {}),
            download: partial.download ?? (async () => null),
            reply: async (content) => adapter.recordSend("reply", chatId, content),
            send: async (content) => adapter.recordSend("send", chatId, content),
            edit: async (content, opts) => {
                let targetId = adapter.lastSentId.get(chatId) ?? message.id;
                if (typeof opts === "string" || typeof opts === "number")
                    targetId = String(opts);
                else if (opts && typeof opts === "object" && opts.messageId !== undefined) {
                    targetId = String(opts.messageId);
                }
                return adapter.editTarget(chatId, targetId, content);
            },
            delete: async (messageId) => adapter.record("delete", chatId, { targetId: messageId ? String(messageId) : message.id }),
            react: async (emoji) => adapter.record("react", chatId, { emoji, targetId: message.id }),
            typing: async (durationMs) => adapter.typing(chatId, durationMs),
            read: async () => adapter.record("read", chatId, { targetId: message.id }),
            forward: async (targetChatId) => adapter.record("forward", chatId, { to: String(targetChatId), targetId: message.id }),
            raw: partial.raw ?? { simulated: true, platform: this.platform }
        };
        let interactionFields;
        if (partial.interaction) {
            const spec = partial.interaction;
            interactionFields = {
                kind: spec.kind || "button",
                id: String(spec.id || "button"),
                ...(spec.value !== undefined ? { value: String(spec.value) } : {}),
                ...(spec.values ? { values: spec.values.map(String) } : {}),
                ...(spec.fields ? { fields: { ...spec.fields } } : {}),
                messageId: String(spec.messageId || message.id),
                chat,
                sender,
                reply: fields.reply,
                send: fields.send,
                edit: fields.edit,
                delete: fields.delete,
                raw: fields.raw
            };
            fields.interaction = interactionFields;
        }
        const interaction = interactionFields
            ? {
                ...interactionFields,
                platform: this.platform,
                sessionId: this.sessionId,
                accountId: this.accountId
            }
            : undefined;
        const { interaction: _rawInteraction, ...fieldsWithoutInteraction } = fields;
        return {
            ...fieldsWithoutInteraction,
            ...(interaction ? { interaction } : {}),
            platform: this.platform,
            sessionId: this.sessionId,
            accountId: this.accountId
        };
    }
    /** Build a normalized incoming message and emit it as a `message` event. */
    inject(partial = {}) {
        const msg = this.buildIncoming(partial);
        this.emitMessage(msg);
        return msg;
    }
    /** Build a standalone interaction (button/select/modal submit). */
    buildInteraction(input = {}) {
        const msg = this.buildIncoming({
            ...(input.chatId !== undefined ? { chatId: input.chatId } : {}),
            ...(input.userId !== undefined ? { userId: input.userId } : {}),
            ...(input.userName !== undefined ? { userName: input.userName } : {}),
            ...(input.chatType !== undefined ? { chatType: input.chatType } : {}),
            ...(input.messageId !== undefined ? { messageId: input.messageId } : {}),
            ...(input.chat ? { chat: input.chat } : {}),
            ...(input.sender ? { sender: input.sender } : {}),
            ...(input.raw !== undefined ? { raw: input.raw } : {}),
            interaction: {
                kind: input.kind || "button",
                id: input.id || "button",
                ...(input.value !== undefined ? { value: input.value } : {}),
                ...(input.values ? { values: input.values } : {}),
                ...(input.fields ? { fields: input.fields } : {})
            }
        });
        return msg.interaction;
    }
    /** Build and emit a standalone interaction event. */
    injectInteraction(input = {}) {
        const interaction = this.buildInteraction(input);
        this.emitInteraction(interaction);
        return interaction;
    }
}
exports.MemoryAdapter = MemoryAdapter;
function createMemoryAdapter(platform, opts = {}) {
    const accountId = opts.accountId || "test";
    const sessionId = opts.sessionId || `${platform}:${accountId}`;
    return new MemoryAdapter(platform, sessionId, accountId, opts.outbox);
}
const ALL_PLATFORMS = ["telegram", "discord", "whatsapp"];
/**
 * In-memory bot for testing commands, middleware and integrations without
 * real tokens or network access.
 *
 * ```js
 * const tb = await createTestBot({ prefix: "!" })
 * tb.command("ping", { execute: (ctx) => ctx.reply("Pong!") })
 * await tb.send("!ping")
 * tb.lastReply().text // "Pong!"
 * await tb.close()
 * ```
 */
class TestBot {
    bot;
    outbox = [];
    adapters = {};
    platforms;
    accountId;
    tempDir;
    constructor(opts = {}) {
        const { platforms, accountId, ...botOpts } = opts;
        this.platforms = platforms && platforms.length ? [...platforms] : [...ALL_PLATFORMS];
        this.accountId = accountId || "test";
        this.tempDir = node_fs_1.default.mkdtempSync(node_path_1.default.join(node_os_1.default.tmpdir(), "hashan-sdk-test-"));
        this.bot = (0, bot_js_1.createBot)({
            ...botOpts,
            sessions: {
                ...(botOpts.sessions || {}),
                dir: node_path_1.default.join(this.tempDir, "sessions"),
                adapterFactory: (platform, sessionId, acctId) => {
                    const adapter = new MemoryAdapter(platform, sessionId, acctId, this.outbox);
                    this.adapters[platform] = adapter;
                    return adapter;
                }
            }
        });
    }
    /** Add + connect the test sessions (called automatically by `createTestBot`). */
    async start(platforms = this.platforms) {
        for (const platform of platforms) {
            if (this.adapters[platform])
                continue;
            await this.bot.platform(platform).add({ id: this.accountId });
            await this.bot.start(`${platform}:${this.accountId}`);
        }
        return this;
    }
    /** Toggle the `isBotAdmin` result for a platform's memory adapter. */
    setBotAdmin(platform, value = true) {
        const adapter = this.adapters[platform];
        if (adapter)
            adapter.botAdmin = value;
        return this;
    }
    /** Register a command quickly (same options as `bot.commands.register`). */
    command(name, definition = {}, category = "general") {
        this.bot.commands.register({ name, ...definition }, category);
        return this;
    }
    /** Simulate an incoming message and run it through the bot's command dispatch. */
    async send(textOrInput = "", overrides = {}) {
        const input = typeof textOrInput === "string" ? { text: textOrInput } : { ...textOrInput };
        const merged = { ...input, ...overrides };
        const platform = (merged.platform || "telegram");
        const adapter = this.adapters[platform];
        if (!adapter) {
            throw new Error(`Test platform "${platform}" is not enabled (enabled: ${Object.keys(this.adapters).join(", ") || "none"})`);
        }
        const msg = adapter.buildIncoming(merged);
        const result = await this.bot.dispatch(msg);
        return {
            matched: !!(result && result.matched),
            result: result ? result.result : undefined,
            error: result ? result.error : undefined,
            message: msg
        };
    }
    /** Simulate a standalone interaction (button, select menu or modal submit). */
    async interaction(input = {}) {
        const platform = (input.platform || "telegram");
        const adapter = this.adapters[platform];
        if (!adapter) {
            throw new Error(`Test platform "${platform}" is not enabled (enabled: ${Object.keys(this.adapters).join(", ") || "none"})`);
        }
        const interaction = adapter.buildInteraction(input);
        const result = await this.bot.dispatchInteraction(interaction);
        return { ...result, interaction };
    }
    /** Outbox records, optionally filtered by chat id and/or kind. */
    outboxFor(filter = {}) {
        return this.outbox.filter((r) => (filter.chatId === undefined || r.chatId === filter.chatId) &&
            (filter.kind === undefined || r.kind === filter.kind) &&
            (filter.platform === undefined || r.platform === filter.platform));
    }
    /** Last reply/send record (optionally for one chat). */
    lastReply(chatId) {
        for (let i = this.outbox.length - 1; i >= 0; i--) {
            const r = this.outbox[i];
            if (chatId !== undefined && r.chatId !== chatId)
                continue;
            if (r.kind === "reply" || r.kind === "send")
                return r;
        }
        return undefined;
    }
    /** All reply/send records (optionally for one chat). */
    replies(chatId) {
        return this.outbox.filter((r) => (r.kind === "reply" || r.kind === "send") && (chatId === undefined || r.chatId === chatId));
    }
    clearOutbox() {
        this.outbox.length = 0;
    }
    /** Shut the bot down and remove the temporary session directory. */
    async close() {
        try {
            await this.bot.shutdown();
        }
        catch { }
        try {
            node_fs_1.default.rmSync(this.tempDir, { recursive: true, force: true });
        }
        catch { }
        this.bot.removeAllListeners();
    }
}
exports.TestBot = TestBot;
/** Create a ready-to-use in-memory bot with test sessions connected. */
async function createTestBot(opts = {}) {
    const tb = new TestBot(opts);
    await tb.start();
    return tb;
}
