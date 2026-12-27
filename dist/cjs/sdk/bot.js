"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.AkanoBot = exports.HashanBot = void 0;
exports.createBot = createBot;
const node_events_1 = require("node:events");
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const session_manager_js_1 = require("./session-manager.js");
const registry_js_1 = require("./commands/registry.js");
const loader_js_1 = require("./commands/loader.js");
const plugins_js_1 = require("./plugins.js");
const session_types_js_1 = require("./session-types.js");
const webhook_js_1 = require("./webhook.js");
const broadcast_js_1 = require("./broadcast.js");
const logger_js_1 = require("./logger.js");
const sync_js_1 = require("./commands/sync.js");
const version_js_1 = require("./version.js");
const interactions_js_1 = require("./interactions.js");
const define_js_1 = require("./commands/define.js");
function resolvePluginsOption(input) {
    const defaultDir = node_path_1.default.join(process.cwd(), "plugins");
    if (input === false)
        return { dir: null, watch: false, autoLoad: false };
    if (typeof input === "string") {
        return { dir: node_path_1.default.resolve(input || defaultDir), watch: true, autoLoad: true };
    }
    if (input === true)
        return { dir: node_path_1.default.resolve(defaultDir), watch: true, autoLoad: true };
    if (input && typeof input === "object") {
        return {
            dir: node_path_1.default.resolve(input.dir || defaultDir),
            watch: input.watch !== false,
            autoLoad: input.autoLoad !== false,
            extensions: input.extensions,
            maxFileSize: input.maxFileSize
        };
    }
    try {
        if (node_fs_1.default.statSync(defaultDir).isDirectory()) {
            return { dir: node_path_1.default.resolve(defaultDir), watch: true, autoLoad: true };
        }
    }
    catch { }
    return { dir: null, watch: false, autoLoad: false };
}
class HashanBot extends node_events_1.EventEmitter {
    session;
    commands;
    plugins;
    whatsapp;
    telegram;
    discord;
    interactions;
    logger;
    startedAt;
    shuttingDown = false;
    webhookServer = null;
    autoSyncOnStart;
    counters;
    shutdownTimeoutMs;
    shutdownPromise = null;
    activeDispatches = 0;
    drainWaiters = [];
    customHandles = new Map();
    constructor(opts = {}) {
        super();
        this.startedAt = Date.now();
        this.autoSyncOnStart = !!(opts.syncCommandsOnStart ?? opts.commands?.syncOnStart);
        const drainMs = Number(opts.shutdownTimeoutMs ?? 5000);
        this.shutdownTimeoutMs = Number.isFinite(drainMs) ? Math.max(0, drainMs) : 5000;
        this.logger =
            opts.logger ||
                (opts.logLevel
                    ? (0, logger_js_1.createLogger)({ level: opts.logLevel, sink: opts.logSink, name: "hashan-bot" })
                    : logger_js_1.silentLogger);
        this.counters = {
            startedAt: this.startedAt,
            messagesReceived: 0,
            commandsExecuted: 0,
            commandErrors: 0,
            unknownCommands: 0,
            webhookRequests: 0,
            errors: 0
        };
        const sessionsDir = opts.sessions?.dir || opts.sessions?.directory || "./sessions";
        this.session = new session_manager_js_1.SessionManager({
            dir: sessionsDir,
            onEvent: opts.onEvent,
            adapterFactory: opts.sessions?.adapterFactory,
            encryption: opts.sessions?.encryption,
            customPlatforms: opts.sessions?.customPlatforms,
            lock: opts.sessions?.lock,
            reconnect: opts.sessions?.reconnect
        });
        const prefix = opts.commands?.prefix ?? opts.prefix ?? ".";
        const registry = new registry_js_1.CommandRegistry({
            prefix,
            owners: opts.owners ?? opts.commands?.owners,
            admins: opts.admins ?? opts.commands?.admins,
            premium: opts.premium ?? opts.commands?.premium,
            isRegistered: opts.commands?.isRegistered
        });
        const loader = new loader_js_1.CommandLoader({
            dir: opts.commands?.dir,
            registry,
            watch: opts.commands?.watch,
            onLoad: (cat, count) => {
                this.logger.debug("commands loaded", { category: cat, count });
                this.emitSafe("commands:loaded", { category: cat, count });
            },
            onError: (file, err) => {
                this.logger.error("commands error", { file, error: String(err.message) });
                this.emitSafe("commands:error", { file, error: String(err.message) });
            }
        });
        this.commands = {
            registry,
            loader,
            load: (dir) => {
                if (dir)
                    loader.setDir(dir);
                return loader.load();
            },
            reload: () => loader.reload(),
            register: (cmd, category) => registry.register(cmd, category),
            registerCategory: (cat) => registry.registerCategory(cat),
            unregister: (name) => registry.unregister(name),
            get: (name) => registry.get(name),
            list: () => registry.listCommands(),
            use: (mw) => registry.use(mw),
            parse: (text, p) => registry.parse(text, p),
            help: (o) => registry.getHelp(o),
            setPrefix: (p) => registry.setPrefix(p),
            getPrefix: () => registry.getPrefix(),
            sync: (o) => this.syncCommands(o)
        };
        const pluginOptions = resolvePluginsOption(opts.plugins);
        let pluginLoader = null;
        if (pluginOptions.dir) {
            pluginLoader = new plugins_js_1.PluginLoader({
                dir: pluginOptions.dir,
                registry,
                watch: pluginOptions.watch,
                ...(pluginOptions.extensions ? { extensions: pluginOptions.extensions } : {}),
                ...(pluginOptions.maxFileSize !== undefined ? { maxFileSize: pluginOptions.maxFileSize } : {}),
                onLoad: (category, count) => {
                    this.logger.debug("plugin loaded", { category, count });
                    this.emitSafe("plugins:loaded", { category, count });
                },
                onError: (file, err) => {
                    this.logger.error("plugin error", { file, error: String(err.message) });
                    this.emitSafe("plugins:error", { file, error: String(err.message) });
                }
            });
        }
        this.plugins = {
            dir: pluginOptions.dir,
            enabled: !!pluginLoader,
            loader: pluginLoader,
            load: () => (pluginLoader ? pluginLoader.load() : { categories: 0, commands: 0 }),
            reload: () => (pluginLoader ? pluginLoader.reload() : { categories: 0, commands: 0 }),
            list: () => (pluginLoader ? pluginLoader.listLoaded() : []),
            stop: () => pluginLoader?.stopWatch()
        };
        if (pluginLoader && pluginOptions.autoLoad) {
            try {
                pluginLoader.load();
            }
            catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                this.logger.error("plugin error", { file: pluginOptions.dir, error: message });
                this.emitSafe("plugins:error", { file: pluginOptions.dir || "", error: message });
            }
        }
        this.whatsapp = this.createPlatformHandle("whatsapp");
        this.telegram = this.createPlatformHandle("telegram");
        this.discord = this.createPlatformHandle("discord");
        this.interactions = (0, interactions_js_1.createInteractionRouter)();
        for (const evt of [
            "status",
            "error",
            "ready",
            "prepare",
            "connect",
            "reconnecting",
            "disconnected",
            "failed",
            "destroyed",
            "stopped",
            "started",
            "reconnect",
            "message_update",
            "storage:error"
        ]) {
            this.session.on(evt, (data) => {
                if (evt === "error" || evt === "failed") {
                    this.logger.error("session " + evt, {
                        sessionId: data?.sessionId,
                        detail: data?.error || data?.message
                    });
                }
                else if (evt === "ready" || evt === "started") {
                    this.logger.info("session " + evt, { sessionId: data?.sessionId });
                }
                else {
                    this.logger.debug("session " + evt, { sessionId: data?.sessionId, status: data?.status });
                }
                this.emitSafe("session:" + evt, data);
            });
        }
        // Incoming messages from any platform flow into the command registry.
        this.session.on("message", (msg) => {
            this.dispatch(msg).catch((err) => this.safeError(err));
        });
        this.session.on("interaction", (interaction) => {
            this.dispatchInteraction(interaction).catch((err) => this.safeError(err));
        });
    }
    on(event, listener) {
        return super.on(event, listener);
    }
    once(event, listener) {
        return super.once(event, listener);
    }
    off(event, listener) {
        return super.off(event, listener);
    }
    emit(event, ...args) {
        return super.emit(event, ...args);
    }
    emitSafe(event, ...args) {
        try {
            this.emit(event, ...args);
        }
        catch (error) {
            this.logger.error("event listener failed", {
                event,
                error: error?.message || String(error)
            });
        }
    }
    safeError(err) {
        const error = err instanceof Error ? err : new Error(String(err));
        this.counters.errors++;
        this.logger.error("bot error", { error: error.message });
        const data = { error };
        try {
            if (this.listenerCount("error") > 0)
                this.emitSafe("error", error);
        }
        catch { }
        try {
            this.emitSafe("bot:error", data);
        }
        catch { }
    }
    createPlatformHandle(platform) {
        return {
            add: (o) => this.addSession(platform, o),
            start: (ref) => this.start(this.resolveRef(platform, ref)),
            stop: (ref) => this.stop(this.resolveRef(platform, ref)),
            destroy: (ref) => this.destroy(this.resolveRef(platform, ref)),
            restart: (ref) => this.restart(this.resolveRef(platform, ref)),
            get: (ref) => this.session.getSession(this.resolveRef(platform, ref)),
            status: (ref) => this.session.getStatus(this.resolveRef(platform, ref)),
            list: () => this.session.listSessions().filter((s) => s.platform === platform)
        };
    }
    /**
     * Handle for any platform, including custom ones registered with
     * `bot.registerPlatform()` / `sessions.customPlatforms`.
     */
    platform(name) {
        if (name === "whatsapp")
            return this.whatsapp;
        if (name === "telegram")
            return this.telegram;
        if (name === "discord")
            return this.discord;
        let handle = this.customHandles.get(name);
        if (!handle) {
            handle = this.createPlatformHandle(name);
            this.customHandles.set(name, handle);
        }
        return handle;
    }
    /** Register a custom platform adapter factory (see `SessionManager#registerPlatform`). */
    registerPlatform(name, factory) {
        this.session.registerPlatform(name, factory);
        return this;
    }
    async addSession(platform, opts) {
        const { id, auth, ...rest } = opts || {};
        const accountId = String(rest.accountId || id || "");
        const session_dir = typeof rest.session_dir === "string" && rest.session_dir ? rest.session_dir : auth;
        return this.session.add({
            ...rest,
            ...(session_dir ? { session_dir } : {}),
            accountId,
            platform
        });
    }
    resolveRef(platform, ref) {
        if (ref) {
            if (ref.includes(":"))
                return ref;
            return (0, session_types_js_1.qualifySessionId)(platform, ref);
        }
        const list = this.session.listSessions().filter((s) => s.platform === platform);
        if (list.length === 1)
            return list[0].sessionId;
        throw new Error(`Session id required for ${platform} (have ${list.length} sessions)`);
    }
    /** Dispatch a unified interaction to the interaction router and emit it to listeners. */
    async dispatchInteraction(interaction) {
        if (!interaction || this.shuttingDown)
            return { matched: false };
        this.activeDispatches++;
        try {
            try {
                this.emitSafe("interaction", interaction);
            }
            catch { }
            return await this.interactions.handle(interaction);
        }
        finally {
            this.finishDispatch();
        }
    }
    /** Dispatch a normalized incoming message through the command registry. */
    async dispatch(msg) {
        if (!msg || !msg.message)
            return null;
        if (this.shuttingDown)
            return null;
        this.activeDispatches++;
        try {
            return await this.dispatchMessage(msg);
        }
        finally {
            this.finishDispatch();
        }
    }
    finishDispatch() {
        this.activeDispatches = Math.max(0, this.activeDispatches - 1);
        if (this.activeDispatches > 0)
            return;
        const waiters = this.drainWaiters;
        this.drainWaiters = [];
        for (const waiter of waiters) {
            if (waiter.timer)
                clearTimeout(waiter.timer);
            waiter.resolve(true);
        }
    }
    /**
     * Wait for in-flight command dispatches to finish. Resolves `true` when all
     * drained in time, `false` when the timeout elapsed first.
     */
    async drain(timeoutMs = this.shutdownTimeoutMs) {
        if (this.activeDispatches === 0)
            return true;
        const raw = Number(timeoutMs);
        const ms = Number.isFinite(raw) ? Math.max(0, raw) : this.shutdownTimeoutMs;
        if (ms === 0)
            return false;
        return new Promise((resolve) => {
            const waiter = {
                resolve,
                timer: null
            };
            waiter.timer = setTimeout(() => {
                this.drainWaiters = this.drainWaiters.filter((w) => w !== waiter);
                resolve(false);
            }, ms);
            this.drainWaiters.push(waiter);
        });
    }
    async dispatchMessage(msg) {
        if (!msg || !msg.message)
            return null;
        const sessionOpts = this.session.peekSessionOptions(msg.sessionId);
        const prefix = (sessionOpts && typeof sessionOpts.prefix === "string" ? sessionOpts.prefix : undefined) ??
            this.commands.registry.getPrefix();
        this.counters.messagesReceived++;
        if (this.logger.enabled("debug")) {
            this.logger.debug("message received", {
                platform: msg.platform,
                sessionId: msg.sessionId,
                chatId: msg.chat?.id,
                senderId: msg.sender?.id
            });
        }
        this.emitSafe("message", msg);
        const parsed = msg.command
            ? {
                command: String(msg.command.name).toLowerCase(),
                args: Array.isArray(msg.command.args) ? msg.command.args.map(String) : [],
                named: msg.command.named,
                prefix: "/",
                raw: "/" + msg.command.name
            }
            : this.commands.registry.parse(msg.message.text, prefix);
        if (!parsed)
            return null;
        const cmd = this.commands.registry.resolveCommand(parsed.command);
        const adapter = this.session.getSession(msg.sessionId);
        const named = parsed.named ||
            (0, define_js_1.buildNamedArgs)(cmd?.options || undefined, parsed.args);
        let botAdmin;
        if (cmd && cmd.botAdminOnly) {
            try {
                botAdmin =
                    adapter && typeof adapter.isBotAdmin === "function"
                        ? !!(await adapter.isBotAdmin(msg.chat.id, msg.raw))
                        : false;
            }
            catch {
                botAdmin = false;
            }
        }
        const ctx = {
            platform: msg.platform,
            sessionId: msg.sessionId,
            accountId: msg.accountId,
            sender: msg.sender,
            chat: msg.chat,
            message: {
                id: msg.message.id,
                text: msg.message.text,
                timestamp: msg.message.timestamp,
                raw: msg.raw
            },
            args: parsed.args,
            named,
            command: { name: parsed.command, aliases: (cmd && cmd.aliases) || [] },
            prefix: parsed.prefix,
            reply: msg.reply,
            send: msg.send,
            react: msg.react,
            delete: msg.delete,
            edit: msg.edit,
            typing: msg.typing,
            read: msg.read,
            forward: msg.forward,
            ...(msg.media ? { media: msg.media } : {}),
            ...(msg.download ? { download: msg.download } : {}),
            ...(msg.interaction ? { interaction: msg.interaction } : {}),
            ...(msg.showModal ? { showModal: msg.showModal } : {}),
            ...(botAdmin !== undefined ? { botAdmin } : {}),
            adapter,
            raw: msg.raw
        };
        const startedAt = Date.now();
        const result = await this.commands.registry.execute(ctx);
        const durationMs = Date.now() - startedAt;
        const resolved = cmd ? cmd.name : parsed.command;
        if (!result.matched) {
            this.counters.unknownCommands++;
            if (this.logger.enabled("debug")) {
                this.logger.debug("unknown command", { command: parsed.command, platform: msg.platform });
            }
            this.emitSafe("unknown", { command: parsed.command, ctx, durationMs });
            return result;
        }
        this.emitSafe("command:duration", {
            command: parsed.command,
            resolved,
            platform: msg.platform,
            sessionId: msg.sessionId,
            durationMs
        });
        if (result.error) {
            this.counters.commandErrors++;
            if (this.logger.enabled("warn")) {
                this.logger.warn("command failed", {
                    command: resolved,
                    platform: msg.platform,
                    durationMs,
                    error: result.error.message
                });
            }
            this.emitSafe("command", { command: parsed.command, resolved, ctx, result, durationMs });
            this.emitSafe("command:error", {
                command: parsed.command,
                resolved,
                ctx,
                error: result.error,
                durationMs
            });
        }
        else {
            this.counters.commandsExecuted++;
            if (this.logger.enabled("info")) {
                this.logger.info("command executed", {
                    command: resolved,
                    platform: msg.platform,
                    durationMs
                });
            }
            this.emitSafe("command", { command: parsed.command, resolved, ctx, result, durationMs });
            this.emitSafe("command:executed", {
                command: parsed.command,
                resolved,
                ctx,
                result: result.result,
                durationMs
            });
        }
        return result;
    }
    // Backwards-compatible convenience methods.
    async whatsappAdd(opts) {
        return this.addSession("whatsapp", opts);
    }
    async telegramAdd(opts) {
        return this.addSession("telegram", opts);
    }
    async discordAdd(opts) {
        return this.addSession("discord", opts);
    }
    async start(sessionId) {
        const started = new Set();
        if (!sessionId) {
            const ids = this.session
                .listSessions()
                .filter((s) => s.status === "stopped" ||
                s.status === "failed" ||
                s.status === "logged_out" ||
                s.status === "offline")
                .map((s) => s.sessionId);
            for (const id of ids) {
                await this.session.start(id);
                const parsed = (0, session_types_js_1.parseSessionId)(id);
                if (parsed)
                    started.add(parsed.platform);
            }
        }
        else {
            await this.session.start(sessionId);
            const parsed = (0, session_types_js_1.parseSessionId)(sessionId);
            if (parsed)
                started.add(parsed.platform);
        }
        if (this.autoSyncOnStart && started.size) {
            try {
                await this.syncCommands({ platforms: [...started] });
            }
            catch (e) {
                this.safeError(e);
            }
        }
    }
    async stop(sessionId) {
        return this.session.stop(sessionId);
    }
    async destroy(sessionId) {
        return this.session.destroy(sessionId);
    }
    async restart(sessionId) {
        await this.session.restart(sessionId);
    }
    async stopAll() {
        await this.session.stopAll();
    }
    async destroyAll() {
        await this.session.destroyAll();
    }
    shutdown(timeoutMs = this.shutdownTimeoutMs) {
        if (this.shutdownPromise)
            return this.shutdownPromise;
        this.shuttingDown = true;
        this.shutdownPromise = (async () => {
            await this.closeWebhookServer();
            const drained = await this.drain(timeoutMs);
            if (!drained) {
                this.logger.warn("shutdown drain timed out", { activeDispatches: this.activeDispatches });
            }
            try {
                this.emitSafe("shutdown", { drained, activeDispatches: this.activeDispatches });
            }
            catch { }
            try {
                this.commands.loader.stopWatch();
            }
            catch { }
            try {
                this.plugins.stop();
            }
            catch { }
            await this.session.shutdown();
        })();
        return this.shutdownPromise;
    }
    /**
     * Start an HTTP server that receives platform webhooks and routes them to
     * the matching session adapter (`/webhooks/:platform/:accountId`, e.g.
     * `/webhooks/telegram/:accountId`, `/webhooks/discord/:accountId`, plus
     * `GET /webhooks/health` and `GET /webhooks/metrics`).
     */
    async startWebhookServer(opts = {}) {
        if (this.webhookServer)
            await this.webhookServer.close();
        const userOnRequest = opts.onRequest;
        const server = new webhook_js_1.WebhookServer(this, {
            ...opts,
            onRequest: (info) => {
                this.counters.webhookRequests++;
                try {
                    userOnRequest?.(info);
                }
                catch { }
            }
        });
        this.webhookServer = server;
        let info;
        try {
            info = await server.listen(opts.port, opts.host);
        }
        catch (e) {
            if (this.webhookServer === server)
                this.webhookServer = null;
            throw e;
        }
        this.logger.info("webhook server listening", info);
        this.emitSafe("webhook:listening", info);
        return info;
    }
    /** Stop the webhook HTTP server started by `startWebhookServer()`. */
    async closeWebhookServer() {
        const server = this.webhookServer;
        this.webhookServer = null;
        if (server)
            await server.close();
    }
    /**
     * Handle one webhook request yourself (for Express/Fastify/other HTTP
     * frameworks). `req.url` must end with `/<platform>/:accountId`; for Discord
     * pass the raw body string so the signature can be verified.
     */
    async handleWebhookRequest(req, opts = {}) {
        this.counters.webhookRequests++;
        const server = new webhook_js_1.WebhookServer(this, opts);
        return server.handleRequest(req);
    }
    /**
     * Wire SIGINT/SIGTERM to graceful `shutdown()` (v1 Platform did this globally).
     * Returns an uninstall function.
     */
    installShutdownHandlers(signals = ["SIGINT", "SIGTERM"]) {
        const handlers = [];
        for (const signal of signals) {
            const handler = () => {
                void this.shutdown().then(() => {
                    try {
                        process.exit(0);
                    }
                    catch { }
                }, (error) => {
                    this.safeError(error);
                    try {
                        process.exit(1);
                    }
                    catch { }
                });
            };
            try {
                process.on(signal, handler);
                handlers.push({ signal, handler });
            }
            catch { }
        }
        return () => {
            for (const { signal, handler } of handlers) {
                try {
                    process.off(signal, handler);
                }
                catch { }
            }
        };
    }
    /**
     * Modern replacement for the v1 runtime RAM watchdog: polls RSS and calls
     * `onLimit(rssMb)` (and emits `memory:limit`) whenever it reaches `limitMb`.
     * The timer is unref'd; returns a stop function.
     */
    watchMemory(opts) {
        if (!opts || typeof opts !== "object")
            throw new TypeError("watchMemory requires an options object");
        const limitMb = Number(opts.limitMb) || 0;
        const intervalMs = Math.max(10, Number(opts.intervalMs) || 60000);
        const timer = setInterval(() => {
            if (limitMb <= 0)
                return;
            const rssMb = process.memoryUsage().rss / (1024 * 1024);
            if (rssMb >= limitMb) {
                try {
                    this.emitSafe("memory:limit", { rssMb, limitMb });
                }
                catch { }
                try {
                    opts.onLimit?.(rssMb, limitMb);
                }
                catch { }
            }
        }, intervalMs);
        if (typeof timer.unref === "function")
            timer.unref();
        return () => clearInterval(timer);
    }
    /** Create a cross-platform broadcast engine bound to this bot. */
    createBroadcast(opts = {}) {
        return new broadcast_js_1.BroadcastEngine(this, { logger: this.logger, ...opts });
    }
    /**
     * Push the command registry to platform command menus: Telegram
     * `setMyCommands` and Discord application slash commands.
     */
    async syncCommands(opts = {}) {
        const platforms = opts.platforms && opts.platforms.length ? opts.platforms : this.session.listPlatforms();
        const all = this.commands.registry.listCommands();
        const results = [];
        for (const session of this.session.listSessions()) {
            if (!platforms.includes(session.platform))
                continue;
            const adapter = this.session.getSession(session.sessionId);
            if (!adapter || typeof adapter.syncCommands !== "function") {
                results.push({
                    sessionId: session.sessionId,
                    platform: session.platform,
                    ok: false,
                    error: "syncCommands is not supported on this adapter"
                });
                continue;
            }
            const commands = (0, sync_js_1.toSyncCommands)(all, session.platform, opts);
            try {
                const out = await adapter.syncCommands(commands, opts);
                const count = out && typeof out.count === "number" ? out.count : commands.length;
                this.logger.info("commands synced", { sessionId: session.sessionId, count });
                results.push({ sessionId: session.sessionId, platform: session.platform, ok: true, count });
            }
            catch (e) {
                const error = String(e?.message || e);
                this.logger.warn("command sync failed", { sessionId: session.sessionId, error });
                results.push({ sessionId: session.sessionId, platform: session.platform, ok: false, error });
            }
        }
        return results;
    }
    /** Snapshot of runtime counters. */
    metrics() {
        return {
            messagesReceived: this.counters.messagesReceived,
            commandsExecuted: this.counters.commandsExecuted,
            commandErrors: this.counters.commandErrors,
            unknownCommands: this.counters.unknownCommands,
            webhookRequests: this.counters.webhookRequests,
            errors: this.counters.errors,
            uptimeMs: Date.now() - this.startedAt
        };
    }
    /** Health/status snapshot for monitoring endpoints (`GET /webhooks/health`). */
    health() {
        const sessions = this.session.listSessions();
        const byStatus = {};
        let online = 0;
        for (const s of sessions) {
            byStatus[s.status] = (byStatus[s.status] || 0) + 1;
            if (s.status === "online")
                online++;
        }
        let commands = 0;
        try {
            commands = this.commands.registry.listCommands().length;
        }
        catch { }
        let categories = 0;
        try {
            categories = this.commands.registry.listCategories().length;
        }
        catch { }
        const mem = process.memoryUsage();
        const anyFailed = sessions.some((s) => s.status === "failed");
        const status = sessions.length === 0 ? "idle" : anyFailed && online === 0 ? "degraded" : "running";
        return {
            ok: status !== "degraded",
            status,
            version: version_js_1.SDK_VERSION,
            startedAt: this.startedAt,
            uptimeMs: Date.now() - this.startedAt,
            sessions: { total: sessions.length, online, byStatus, list: sessions },
            commands: { total: commands, categories },
            webhook: { listening: !!this.webhookServer?.listening },
            memory: { rss: mem.rss, heapUsed: mem.heapUsed, heapTotal: mem.heapTotal },
            metrics: {
                messagesReceived: this.counters.messagesReceived,
                commandsExecuted: this.counters.commandsExecuted,
                commandErrors: this.counters.commandErrors,
                unknownCommands: this.counters.unknownCommands,
                webhookRequests: this.counters.webhookRequests,
                errors: this.counters.errors
            }
        };
    }
    getStatus(sessionId) {
        return this.session.getStatus(sessionId);
    }
    getSession(sessionId) {
        return this.session.getSession(sessionId);
    }
    listSessions() {
        return this.session.listSessions();
    }
    async recover() {
        return this.session.recover();
    }
}
exports.HashanBot = HashanBot;
exports.AkanoBot = HashanBot;
function createBot(opts = {}) {
    return new HashanBot(opts);
}
