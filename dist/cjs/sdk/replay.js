"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.SnapshotMismatchError = exports.WebhookSimulator = exports.ScenarioRecorder = void 0;
exports.createRecorder = createRecorder;
exports.serializeScenario = serializeScenario;
exports.saveScenario = saveScenario;
exports.loadScenario = loadScenario;
exports.replayScenario = replayScenario;
exports.replayScenarioFile = replayScenarioFile;
exports.createDiscordKeyPair = createDiscordKeyPair;
exports.signDiscordInteraction = signDiscordInteraction;
exports.telegramWebhookRequest = telegramWebhookRequest;
exports.customWebhookRequest = customWebhookRequest;
exports.createTelegramUpdate = createTelegramUpdate;
exports.createWebhookSimulator = createWebhookSimulator;
exports.snapshot = snapshot;
exports.snapshotContent = snapshotContent;
exports.assertSnapshot = assertSnapshot;
exports.runAdapterContract = runAdapterContract;
exports.assertAdapterContract = assertAdapterContract;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const node_crypto_1 = __importDefault(require("node:crypto"));
const testing_js_1 = require("./testing.js");
const content_js_1 = require("./content.js");
function safeRaw(value, include) {
    if (!include || value === undefined)
        return undefined;
    const seen = new WeakSet();
    try {
        const text = JSON.stringify(value, (_key, val) => {
            if (typeof val === "function")
                return undefined;
            if (typeof val === "bigint")
                return String(val);
            if (val && typeof val === "object") {
                if (seen.has(val))
                    return "[Circular]";
                seen.add(val);
            }
            return val;
        });
        return text === undefined ? undefined : JSON.parse(text);
    }
    catch {
        return undefined;
    }
}
function sourceEmitter(source) {
    if (source && typeof source.on === "function")
        return source;
    if (source && source.bot && typeof source.bot.on === "function")
        return source.bot;
    throw new Error("Recorder source must be an EventEmitter (HashanBot, adapter or TestBot)");
}
/**
 * Record normalized incoming messages and interactions from a live bot/adapter
 * into a JSON-safe scenario that can be replayed offline with `replayScenario()`.
 */
class ScenarioRecorder {
    emitter;
    options;
    startedAt;
    stopped = false;
    events = [];
    onMessage;
    onInteraction;
    constructor(source, options = {}) {
        this.emitter = sourceEmitter(source);
        this.options = options;
        this.startedAt = this.now();
        this.onMessage = (msg) => this.recordMessage(msg);
        this.onInteraction = (interaction) => this.recordInteraction(interaction);
        this.emitter.on("message", this.onMessage);
        this.emitter.on("interaction", this.onInteraction);
    }
    now() {
        const value = this.options.clock?.now();
        return typeof value === "number" && Number.isFinite(value) ? value : Date.now();
    }
    at() {
        return Math.max(0, this.now() - this.startedAt);
    }
    recordMessage(msg) {
        if (this.stopped || !msg)
            return;
        const event = {
            kind: "message",
            at: this.at(),
            platform: msg.platform,
            ...(msg.sessionId ? { sessionId: msg.sessionId } : {}),
            ...(msg.accountId ? { accountId: msg.accountId } : {}),
            chatId: msg.chat?.id,
            chatType: msg.chat?.type,
            ...(msg.chat?.name ? { chatName: msg.chat.name } : {}),
            userId: msg.sender?.id,
            userName: msg.sender?.name,
            ...(msg.sender?.username ? { username: msg.sender.username } : {}),
            text: String(msg.message?.text ?? ""),
            ...(msg.message?.id ? { messageId: msg.message.id } : {}),
            ...(msg.message?.timestamp !== undefined && Number.isFinite(msg.message.timestamp)
                ? { timestamp: msg.message.timestamp }
                : {}),
            ...(msg.command
                ? {
                    command: {
                        name: String(msg.command.name),
                        args: (msg.command.args || []).map(String),
                        ...(msg.command.named ? { named: msg.command.named } : {})
                    }
                }
                : {})
        };
        const raw = safeRaw(msg.raw, !!this.options.includeRaw);
        if (raw !== undefined)
            event.raw = raw;
        this.events.push(event);
    }
    recordInteraction(interaction) {
        if (this.stopped || !interaction)
            return;
        const event = {
            kind: "interaction",
            at: this.at(),
            platform: interaction.platform,
            ...(interaction.sessionId ? { sessionId: interaction.sessionId } : {}),
            ...(interaction.accountId ? { accountId: interaction.accountId } : {}),
            chatId: interaction.chat?.id,
            chatType: interaction.chat?.type,
            ...(interaction.chat?.name ? { chatName: interaction.chat.name } : {}),
            userId: interaction.sender?.id,
            userName: interaction.sender?.name,
            ...(interaction.sender?.username ? { username: interaction.sender.username } : {}),
            ...(interaction.messageId ? { messageId: interaction.messageId } : {}),
            interaction: {
                kind: interaction.kind,
                id: interaction.id,
                ...(interaction.value !== undefined ? { value: interaction.value } : {}),
                ...(interaction.values ? { values: [...interaction.values] } : {}),
                ...(interaction.fields ? { fields: { ...interaction.fields } } : {}),
                ...(interaction.messageId ? { messageId: interaction.messageId } : {})
            }
        };
        const raw = safeRaw(interaction.raw, !!this.options.includeRaw);
        if (raw !== undefined)
            event.raw = raw;
        this.events.push(event);
    }
    /** Current recording snapshot (does not stop the recorder). */
    get recording() {
        return {
            version: 1,
            ...(this.options.name ? { name: this.options.name } : {}),
            recordedAt: this.startedAt,
            durationMs: this.at(),
            events: this.events.map((e) => ({ ...e }))
        };
    }
    /** Detach listeners and return the final scenario. */
    stop() {
        if (!this.stopped) {
            this.stopped = true;
            const detach = typeof this.emitter.off === "function"
                ? this.emitter.off.bind(this.emitter)
                : typeof this.emitter.removeListener === "function"
                    ? this.emitter.removeListener.bind(this.emitter)
                    : null;
            if (detach) {
                detach("message", this.onMessage);
                detach("interaction", this.onInteraction);
            }
        }
        return this.recording;
    }
    /** Persist the recording to a scenario JSON file. */
    async save(filePath) {
        const scenario = this.stop();
        await saveScenario(filePath, scenario);
        return scenario;
    }
}
exports.ScenarioRecorder = ScenarioRecorder;
/** Attach a scenario recorder to an HashanBot, TestBot, or adapter. */
function createRecorder(source, options = {}) {
    return new ScenarioRecorder(source, options);
}
function serializeScenario(scenario) {
    return JSON.stringify(scenario, null, 2);
}
async function saveScenario(filePath, scenario) {
    const file = node_path_1.default.resolve(String(filePath));
    await node_fs_1.default.promises.mkdir(node_path_1.default.dirname(file), { recursive: true });
    await node_fs_1.default.promises.writeFile(file, serializeScenario(scenario), "utf8");
}
async function loadScenario(input) {
    let raw = input;
    if (typeof input === "string") {
        raw = JSON.parse(await node_fs_1.default.promises.readFile(input, "utf8"));
    }
    const scenario = raw;
    if (!scenario || typeof scenario !== "object" || !Array.isArray(scenario.events)) {
        throw new Error("Invalid scenario: expected an object with an events array");
    }
    return {
        version: 1,
        ...(scenario.name ? { name: scenario.name } : {}),
        recordedAt: Number(scenario.recordedAt) || 0,
        durationMs: Number(scenario.durationMs) || 0,
        events: scenario.events.map((event) => ({ ...event }))
    };
}
function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}
/**
 * Replay a recorded scenario against a fresh (or supplied) TestBot. Records
 * matched results for every step and returns the bot so tests can assert on
 * its outbox.
 */
async function replayScenario(input, options = {}) {
    const scenario = await loadScenario(input);
    const { bot: providedBot, setup, limit, stepDelayMs, ...testOpts } = options;
    const ownsBot = !providedBot;
    const tb = providedBot || (await (0, testing_js_1.createTestBot)(testOpts));
    if (setup)
        await setup(tb);
    const steps = [];
    const events = scenario.events.slice(0, limit === undefined ? scenario.events.length : Math.max(0, limit));
    for (const event of events) {
        if (event.kind === "message") {
            const input = {
                platform: event.platform,
                text: event.text,
                ...(event.chatId ? { chatId: event.chatId } : {}),
                ...(event.chatType ? { chatType: event.chatType } : {}),
                ...(event.chatName ? { chat: { name: event.chatName } } : {}),
                ...(event.userId ? { userId: event.userId } : {}),
                ...(event.userName ? { userName: event.userName } : {}),
                ...(event.username ? { sender: { username: event.username } } : {}),
                ...(event.messageId ? { messageId: event.messageId } : {}),
                ...(event.command ? { command: event.command } : {}),
                ...(event.timestamp ? { message: { timestamp: event.timestamp } } : {}),
                ...(event.raw !== undefined ? { raw: event.raw } : {})
            };
            const res = await tb.send(input);
            steps.push({ event, matched: res.matched, result: res.result, error: res.error });
        }
        else {
            const input = {
                platform: event.platform,
                kind: event.interaction.kind,
                id: event.interaction.id,
                ...(event.interaction.value !== undefined ? { value: event.interaction.value } : {}),
                ...(event.interaction.values ? { values: event.interaction.values } : {}),
                ...(event.interaction.fields ? { fields: event.interaction.fields } : {}),
                ...(event.chatId ? { chatId: event.chatId } : {}),
                ...(event.chatType ? { chatType: event.chatType } : {}),
                ...(event.chatName ? { chat: { name: event.chatName } } : {}),
                ...(event.userId ? { userId: event.userId } : {}),
                ...(event.userName ? { userName: event.userName } : {}),
                ...(event.username ? { sender: { username: event.username } } : {}),
                ...(event.messageId ? { messageId: event.messageId } : {})
            };
            const res = await tb.interaction(input);
            steps.push({
                event,
                matched: res.matched,
                result: res.result,
                error: res.error,
                interaction: res.interaction
            });
        }
        if (stepDelayMs && stepDelayMs > 0)
            await sleep(stepDelayMs);
    }
    return { bot: tb, ownsBot, steps };
}
async function replayScenarioFile(filePath, options = {}) {
    return replayScenario(await loadScenario(filePath), options);
}
function createDiscordKeyPair() {
    const { publicKey, privateKey } = node_crypto_1.default.generateKeyPairSync("ed25519");
    const der = publicKey.export({ format: "der", type: "spki" });
    return { publicKeyHex: der.subarray(der.length - 32).toString("hex"), privateKey };
}
function signDiscordInteraction(privateKey, payload, options = {}) {
    const body = typeof payload === "string" || Buffer.isBuffer(payload) ? payload : JSON.stringify(payload ?? {});
    const timestamp = options.timestamp ?? String(Math.floor((options.clock?.now() ?? Date.now()) / 1000));
    const signature = node_crypto_1.default
        .sign(null, Buffer.concat([Buffer.from(timestamp), Buffer.isBuffer(body) ? body : Buffer.from(String(body))]), privateKey)
        .toString("hex");
    const base = String(options.basePath || "/webhooks").replace(/\/+$/, "");
    const url = options.url || `${base}/discord/${encodeURIComponent(String(options.accountId || "main"))}`;
    return {
        method: "POST",
        url,
        headers: {
            "content-type": "application/json",
            "x-signature-ed25519": signature,
            "x-signature-timestamp": timestamp
        },
        body: Buffer.isBuffer(body) ? body.toString("utf8") : String(body)
    };
}
function telegramWebhookRequest(update, options = {}) {
    const base = String(options.basePath || "/webhooks").replace(/\/+$/, "");
    const url = options.url || `${base}/telegram/${encodeURIComponent(String(options.accountId || "main"))}`;
    return {
        method: "POST",
        url,
        headers: {
            "content-type": "application/json",
            ...(options.secret ? { "x-telegram-bot-api-secret-token": String(options.secret) } : {})
        },
        body: JSON.stringify(update ?? {})
    };
}
function customWebhookRequest(platform, accountId, payload, options = {}) {
    const base = String(options.basePath || "/webhooks").replace(/\/+$/, "");
    const body = typeof payload === "string" || Buffer.isBuffer(payload) ? payload : JSON.stringify(payload ?? {});
    return {
        method: options.method || "POST",
        url: options.url ||
            `${base}/${encodeURIComponent(String(platform))}/${encodeURIComponent(String(accountId))}`,
        headers: { "content-type": "application/json", ...(options.headers || {}) },
        body: Buffer.isBuffer(body) ? body.toString("utf8") : String(body)
    };
}
/** Build a minimal Telegram update for webhook tests. */
function createTelegramUpdate(options = {}) {
    const updateId = Number(options.updateId ?? 1);
    const messageId = Number(options.messageId ?? 1);
    const date = Number(options.date ?? Math.floor(Date.now() / 1000));
    const rawChat = options.chatId ?? 42;
    const rawUser = options.userId ?? 7;
    const chatId = typeof rawChat === "string" && !/^-?\d+$/.test(rawChat) ? rawChat : Number(rawChat);
    const userId = typeof rawUser === "string" && !/^-?\d+$/.test(rawUser) ? rawUser : Number(rawUser);
    const firstName = String(options.userName || "Tester");
    const from = {
        id: userId,
        is_bot: false,
        first_name: firstName,
        username: options.userName?.toLowerCase()
    };
    if (options.callbackData !== undefined) {
        return {
            update_id: updateId,
            callback_query: {
                id: `cb-${updateId}`,
                from,
                data: String(options.callbackData),
                message: {
                    message_id: messageId,
                    date,
                    chat: { id: chatId, type: "private", first_name: firstName }
                }
            }
        };
    }
    return {
        update_id: updateId,
        message: {
            message_id: messageId,
            date,
            chat: { id: chatId, type: "private", first_name: firstName },
            from,
            text: String(options.text ?? "")
        }
    };
}
/** Dispatch simulated Telegram/Discord/custom webhook requests to a bot or adapter. */
class WebhookSimulator {
    target;
    options;
    constructor(target, options = {}) {
        this.target = target;
        this.options = options;
    }
    async dispatch(req) {
        if (typeof this.target.handleWebhookRequest === "function") {
            return this.target.handleWebhookRequest(req);
        }
        if (typeof this.target.handleRequest === "function") {
            return this.target.handleRequest(req);
        }
        if (typeof this.target.handleWebhook === "function") {
            return this.target.handleWebhook(req);
        }
        throw new Error("Webhook target must provide handleWebhookRequest(), handleRequest() or handleWebhook()");
    }
    async telegram(accountId, update, options = {}) {
        const req = telegramWebhookRequest(update, {
            accountId,
            ...(this.options.basePath ? { basePath: this.options.basePath } : {}),
            ...options
        });
        return this.dispatch(req);
    }
    async discord(accountId, payload, options = {}) {
        const privateKey = options.privateKey || this.options.keys?.privateKey;
        if (!privateKey) {
            throw new Error("Discord simulator needs a privateKey (pass keys or options.privateKey)");
        }
        const req = signDiscordInteraction(privateKey, payload, {
            accountId,
            ...(this.options.basePath ? { basePath: this.options.basePath } : {}),
            ...(this.options.clock && !options.timestamp ? { clock: this.options.clock } : {}),
            ...options
        });
        return this.dispatch(req);
    }
    async post(platform, accountId, payload, options = {}) {
        const req = customWebhookRequest(platform, accountId, payload, {
            ...(this.options.basePath ? { basePath: this.options.basePath } : {}),
            ...options
        });
        return this.dispatch(req);
    }
}
exports.WebhookSimulator = WebhookSimulator;
function createWebhookSimulator(target, options = {}) {
    return new WebhookSimulator(target, options);
}
function snapshotValue(value, options, seen) {
    if (value === null)
        return null;
    if (value === undefined)
        return undefined;
    const type = typeof value;
    if (type === "function")
        return "[Function]";
    if (type === "bigint")
        return `${String(value)}n`;
    if (type === "symbol")
        return String(value);
    if (type === "number") {
        if (Number.isNaN(value))
            return "NaN";
        if (value === Infinity)
            return "Infinity";
        if (value === -Infinity)
            return "-Infinity";
        if (Object.is(value, -0))
            return 0;
        return value;
    }
    if (type === "string" || type === "boolean")
        return value;
    if (value instanceof Date)
        return value.toISOString();
    if (Buffer.isBuffer(value)) {
        if (options.buffers === "omit")
            return "[Buffer]";
        if (options.buffers === "base64")
            return { $buffer: value.toString("base64") };
        const digest = node_crypto_1.default.createHash("sha256").update(value).digest("hex");
        return { $buffer: `${value.length}:${digest}` };
    }
    if (seen.has(value))
        return "[Circular]";
    seen.add(value);
    try {
        if (Array.isArray(value)) {
            return value.map((item) => snapshotValue(item, options, seen));
        }
        if (value instanceof Map) {
            const entries = [...value.entries()].map(([k, v]) => [
                snapshotValue(k, options, seen),
                snapshotValue(v, options, seen)
            ]);
            entries.sort((a, b) => JSON.stringify(a[0]).localeCompare(JSON.stringify(b[0])));
            return { $map: entries };
        }
        if (value instanceof Set) {
            const entries = [...value].map((item) => snapshotValue(item, options, seen));
            entries.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
            return { $set: entries };
        }
        const out = {};
        for (const key of Object.keys(value).sort()) {
            const normalized = snapshotValue(value[key], options, seen);
            if (normalized !== undefined)
                out[key] = normalized;
        }
        return out;
    }
    finally {
        seen.delete(value);
    }
}
/** Deterministic JSON snapshot with sorted keys, stable dates and buffer hashing. */
function snapshot(value, options = {}) {
    const normalized = snapshotValue(value, { buffers: "hash", ...options }, new WeakSet());
    return JSON.stringify(normalized, null, options.indent ?? 2);
}
/** Snapshot normalized unified content (menus, cards, formatted messages, ...). */
function snapshotContent(content, platform = "plain", options = {}) {
    return snapshot((0, content_js_1.normalizeContent)(content, platform), options);
}
class SnapshotMismatchError extends Error {
    expected;
    actual;
    constructor(expected, actual) {
        super("Snapshot mismatch");
        this.name = "SnapshotMismatchError";
        this.expected = expected;
        this.actual = actual;
    }
}
exports.SnapshotMismatchError = SnapshotMismatchError;
/** Compare `actual` with an expected snapshot string, throwing on mismatch. */
function assertSnapshot(actual, expected, options = {}) {
    const got = snapshot(actual, options);
    if (got !== expected)
        throw new SnapshotMismatchError(expected, got);
    return got;
}
/** Run structural/action contract checks on an adapter (full action checks on MemoryAdapter). */
async function runAdapterContract(adapter, input = {}) {
    const checks = [];
    const add = async (name, fn) => {
        try {
            const result = await fn();
            checks.push({ name, ok: result !== false });
        }
        catch (error) {
            checks.push({ name, ok: false, error: String(error?.message || error) });
        }
    };
    await add("adapter shape", () => {
        const required = [
            "initialize",
            "connect",
            "disconnect",
            "destroy",
            "sendMessage",
            "getCapabilities",
            "on",
            "off"
        ];
        const missing = required.filter((name) => typeof adapter[name] !== "function");
        if (missing.length)
            throw new Error(`missing methods: ${missing.join(", ")}`);
        return true;
    });
    await add("capabilities", () => {
        const caps = adapter.getCapabilities();
        if (!Array.isArray(caps) || !caps.includes("sendMessage")) {
            throw new Error("getCapabilities() must return an array containing sendMessage");
        }
        return true;
    });
    await add("status", () => {
        if (typeof adapter.status !== "string")
            throw new Error("adapter.status must be a string");
        return true;
    });
    const testable = adapter;
    if (typeof testable.buildIncoming === "function") {
        await add("normalized message", () => {
            const msg = testable.buildIncoming({ text: input.text ?? "contract", ...input });
            if (!msg || msg.platform !== adapter.platform || msg.sessionId !== adapter.sessionId) {
                throw new Error("invalid normalized message identity");
            }
            for (const action of ["reply", "send", "edit", "delete", "react", "typing", "read", "forward"]) {
                if (typeof msg[action] !== "function")
                    throw new Error(`missing unified action: ${action}`);
            }
            return true;
        });
        await add("sendMessage returns promise/result", async () => {
            const chatId = input.chatId || "contract-chat";
            const result = await adapter.sendMessage(chatId, "contract");
            if (result === undefined)
                throw new Error("sendMessage resolved undefined");
            return true;
        });
    }
    return { ok: checks.every((c) => c.ok), checks };
}
function assertAdapterContract(report) {
    if (report.ok)
        return;
    const failures = report.checks.filter((c) => !c.ok);
    throw new Error(`Adapter contract failed: ${failures.map((f) => `${f.name}${f.error ? ` (${f.error})` : ""}`).join("; ")}`);
}
