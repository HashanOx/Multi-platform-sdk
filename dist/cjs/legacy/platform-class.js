"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.Platform = void 0;
exports.loadPlugins = loadPlugins;
exports.namesOf = namesOf;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const connection_js_1 = require("../lib/connection.js");
const loader_js_1 = require("../sdk/loader.js");
const proxy = __importStar(require("../sdk/common/proxy.js"));
const PLUGIN_EXTENSIONS = new Set([".js", ".cjs"]);
const MAX_PLUGIN_FILE_SIZE = 2 * 1024 * 1024;
function isPluginFileName(name) {
    if (!name || name.startsWith(".") || name.startsWith("#") || name.endsWith("~") || name.endsWith(".swp")) {
        return false;
    }
    return PLUGIN_EXTENSIONS.has(node_path_1.default.extname(name).toLowerCase());
}
function isValidBotPlugin(pl) {
    if (!pl || typeof pl !== "object" || Array.isArray(pl))
        return false;
    const plugin = pl;
    const handlers = [plugin.whatsapp, plugin.wa, plugin.telegram, plugin.tg, plugin.discord, plugin.dc].filter((handler) => !!handler && typeof handler === "object");
    const hasRun = typeof plugin.run === "function" || handlers.some((handler) => typeof handler.run === "function");
    if (!hasRun)
        return false;
    return (namesOf(plugin).length > 0 || handlers.some((handler) => namesOf(handler).length > 0));
}
function loadPlugins(dir) {
    const out = [];
    const root = node_path_1.default.resolve(dir);
    let files;
    try {
        files = node_fs_1.default
            .readdirSync(root)
            .filter((f) => isPluginFileName(f))
            .sort();
    }
    catch {
        return out;
    }
    for (const f of files) {
        try {
            const full = node_path_1.default.resolve(root, f);
            const rel = node_path_1.default.relative(root, full);
            if (rel.startsWith("..") || node_path_1.default.isAbsolute(rel))
                continue;
            const lstat = node_fs_1.default.lstatSync(full);
            if (lstat.isSymbolicLink()) {
                const realRoot = node_fs_1.default.realpathSync(root);
                const realFile = node_fs_1.default.realpathSync(full);
                const realRel = node_path_1.default.relative(realRoot, realFile);
                if (realRel.startsWith("..") || node_path_1.default.isAbsolute(realRel))
                    continue;
            }
            const stat = node_fs_1.default.statSync(full);
            if (!stat.isFile() || stat.size > MAX_PLUGIN_FILE_SIZE)
                continue;
            const loaded = (0, loader_js_1.freshRequire)(full);
            let pl = loaded;
            if (pl && typeof pl === "object" && !Array.isArray(pl) && "default" in pl) {
                const others = Object.keys(pl).filter((key) => key !== "default" && key !== "__esModule");
                if (!others.length)
                    pl = pl.default;
            }
            if (isValidBotPlugin(pl))
                out.push(pl);
        }
        catch { }
    }
    return out;
}
function namesOf(pl) {
    if (Array.isArray(pl.names) && pl.names.length)
        return pl.names;
    if (Array.isArray(pl.command) && pl.command.length)
        return pl.command;
    if (typeof pl.name === "string" && pl.name)
        return [pl.name];
    if (typeof pl.command === "string" && pl.command)
        return [pl.command];
    return [];
}
function guildIds(v) {
    if (!v)
        return [];
    const list = Array.isArray(v) ? v : String(v).split(/[,\s]+/);
    return list.map((g) => String(g).trim()).filter(Boolean);
}
let globalShutdownArmed = false;
function armGlobalShutdown() {
    if (globalShutdownArmed)
        return;
    globalShutdownArmed = true;
    const stop = () => {
        for (const b of globalShutdownBots) {
            try {
                if (!b)
                    continue;
                if (typeof b.stop === "function")
                    b.stop();
                else if (typeof b.close === "function")
                    b.close();
                else if (typeof b.destroy === "function")
                    b.destroy();
            }
            catch { }
        }
    };
    try {
        process.once("SIGINT", stop);
        process.once("SIGTERM", stop);
    }
    catch { }
}
const globalShutdownBots = [];
class Platform {
    opts;
    extra;
    events;
    client = null;
    plugins = [];
    shutdownBots = [];
    constructor(opts = {}, extra = {}) {
        this.opts = Object.assign({
            platform: "all",
            plugins_dir: "./bot/plugins",
            session_dir: "./session-legacy",
            online: false,
            presence: false,
            pairing: { state: false, number: "" },
            token: "",
            telegram_token: "",
            discord_token: ""
        }, opts);
        if (this.opts.token) {
            if (!this.opts.telegram_token)
                this.opts.telegram_token = this.opts.token;
            if (!this.opts.discord_token)
                this.opts.discord_token = this.opts.token;
        }
        const optExtra = opts.extra;
        this.extra = Object.assign({}, optExtra && typeof optExtra === "object" ? optExtra : {}, extra || {});
        this.events = {};
    }
    translatedEvents() {
        const platform = String(this.opts.platform || "all").toLowerCase();
        if (platform === "telegram" || platform === "tg")
            return ["ready", "error", "message"];
        if (platform === "discord" || platform === "dc")
            return ["ready", "error", "message"];
        if (platform === "whatsapp" || platform === "wa")
            return ["prepare", "ready", "connect", "error", "call", "reconnecting"];
        return ["prepare", "ready", "connect", "error", "call", "reconnecting", "message"];
    }
    attachStoredToClient() {
        if (!this.client || typeof this.client.on !== "function")
            return;
        const translated = new Set(this.translatedEvents());
        for (const evt of Object.keys(this.events)) {
            if (translated.has(evt))
                continue; // Platform.emit already dispatches these
            for (const fn of this.events[evt]) {
                try {
                    this.client.on(evt, fn);
                }
                catch { }
            }
        }
    }
    on(evt, fn) {
        if (!this.events[evt])
            this.events[evt] = [];
        this.events[evt].push(fn);
        if (this.client && typeof this.client.on === "function" && !new Set(this.translatedEvents()).has(evt)) {
            try {
                this.client.on(evt, fn);
            }
            catch { }
        }
        return this;
    }
    off(evt, fn) {
        if (this.events[evt]) {
            this.events[evt] = this.events[evt].filter((f) => f !== fn);
            if (this.events[evt].length === 0)
                delete this.events[evt];
        }
        if (this.client && typeof this.client.off === "function") {
            try {
                this.client.off(evt, fn);
            }
            catch { }
        }
        return this;
    }
    emit(evt, data) {
        for (const fn of this.events[evt] || []) {
            try {
                fn(data);
            }
            catch { }
        }
    }
    registerShutdown(bot) {
        if (bot)
            this.shutdownBots.push(bot);
        armGlobalShutdown();
        globalShutdownBots.push(bot);
    }
    async stop() {
        const targets = new Set([...this.shutdownBots, this.client]);
        for (const b of targets) {
            if (!b)
                continue;
            for (const method of ["stop", "close", "destroy"]) {
                if (typeof b[method] !== "function")
                    continue;
                try {
                    const res = b[method]();
                    if (res && typeof res.then === "function")
                        await res.catch(() => { });
                }
                catch { }
                break;
            }
        }
        this.client = null;
        this.events = {};
        this.shutdownBots = [];
        this.plugins = [];
    }
    loadPlugins() {
        const dir = node_path_1.default.isAbsolute(this.opts.plugins_dir)
            ? this.opts.plugins_dir
            : node_path_1.default.join(process.cwd(), this.opts.plugins_dir);
        this.plugins = loadPlugins(dir);
        return this.plugins;
    }
    async start() {
        const raw = String(this.opts.platform || "all").toLowerCase();
        const platform = raw === "tg" ? "telegram" : raw === "dc" ? "discord" : raw === "wa" ? "whatsapp" : raw;
        this.loadPlugins();
        if (platform === "telegram")
            return this.startTelegram();
        if (platform === "discord")
            return this.startDiscord();
        if (platform === "whatsapp")
            return this.startWhatsapp();
        const out = {
            whatsapp: null,
            telegram: null,
            discord: null,
            wa: null,
            tg: null,
            dc: null
        };
        const tasks = [];
        tasks.push(this.startWhatsapp()
            .then((inst) => {
            out.whatsapp = inst;
            out.wa = inst;
        })
            .catch((e) => {
            this.emit("error", { message: "[whatsapp] " + String((e && e.message) || e).slice(0, 80) });
        }));
        if (this.opts.telegram_token) {
            tasks.push(this.startTelegram()
                .then((inst) => {
                out.telegram = inst;
                out.tg = inst;
            })
                .catch((e) => this.emit("error", e)));
        }
        else {
            this.emit("ready", { message: "[telegram] skipped (no telegram_token)" });
        }
        if (this.opts.discord_token) {
            tasks.push(this.startDiscord()
                .then((inst) => {
                out.discord = inst;
                out.dc = inst;
            })
                .catch((e) => this.emit("error", e)));
        }
        else {
            this.emit("ready", { message: "[discord] skipped (no discord_token)" });
        }
        await Promise.all(tasks);
        return out;
    }
    async startWhatsapp() {
        const inst = new connection_js_1.Connection(Object.assign({
            plugins_dir: this.opts.plugins_dir,
            session_dir: this.opts.session_dir,
            online: this.opts.online,
            presence: this.opts.presence,
            pairing: this.opts.pairing
        }, this.extra));
        this.client = inst;
        inst.on("prepare", (x) => this.emit("ready", x));
        inst.on("connect", (x) => {
            this.emit("connect", x);
            if (x && x.display === "connect")
                this.emit("ready", x);
        });
        inst.on("reconnecting", (x) => this.emit("reconnecting", x));
        inst.on("error", (x) => this.emit("error", x));
        inst.on("call", (x) => this.emit("call", x));
        this.attachStoredToClient();
        this.registerShutdown(inst);
        inst.connect().catch((e) => {
            this.emit("error", { message: "[whatsapp] " + String((e && e.message) || e).slice(0, 120) });
        });
        return inst;
    }
    async rejectCall(callId, callFrom) {
        const client = this.client;
        if (client && typeof client.rejectCall === "function")
            return client.rejectCall(callId, callFrom);
        if (client && client.sock && typeof client.sock.rejectCall === "function")
            return client.sock.rejectCall(callId, callFrom);
        if (client && !client.sock)
            throw new Error("WhatsApp socket is not connected yet.");
        throw new Error("No WhatsApp client started.");
    }
    watchCalls(fn) {
        this.on("call", (calls) => {
            for (const c of calls || []) {
                if (c.status === "offer")
                    fn(c);
            }
        });
    }
    watchPoll(fn) {
        const client = this.client;
        if (client && typeof client.watchPoll === "function") {
            if (!client.sock)
                throw new Error("WhatsApp socket is not connected yet.");
            return client.watchPoll(fn);
        }
        throw new Error("No WhatsApp client started.");
    }
    getCachedMessage(key) {
        const client = this.client;
        if (client && typeof client.getCachedMessage === "function")
            return client.getCachedMessage(key);
        return undefined;
    }
    async startTelegram() {
        const token = this.opts.telegram_token;
        if (!token)
            throw new Error("set telegram_token in config");
        const { Bot } = (0, loader_js_1.need)("grammy");
        const botOpts = Object.assign({}, this.extra.botOptions || {});
        const proxyAgent = proxy.getProxyAgent("https://api.telegram.org", this.opts);
        if (proxyAgent) {
            const client = Object.assign({}, botOpts.client);
            client.baseFetchConfig = Object.assign({}, client.baseFetchConfig, { agent: proxyAgent });
            botOpts.client = client;
        }
        const bot = new Bot(token, botOpts);
        this.client = bot;
        this.attachStoredToClient();
        try {
            const { autoRetry } = (0, loader_js_1.need)("@grammyjs/auto-retry");
            if (autoRetry && bot.api && bot.api.config) {
                // Bounded defaults (grammY's own default is unlimited); matches the modern adapter.
                bot.api.config.use(autoRetry({ maxRetryAttempts: 3, maxDelaySeconds: 60 }));
            }
        }
        catch { }
        try {
            const { hydrateFiles } = (0, loader_js_1.need)("@grammyjs/files");
            if (hydrateFiles && bot.api && bot.api.config)
                bot.api.config.use(hydrateFiles(token));
        }
        catch { }
        if (this.opts.presence) {
            bot.use(async (ctx, next) => {
                try {
                    await ctx.replyWithChatAction("typing");
                }
                catch { }
                await next();
            });
        }
        const commands = [];
        for (const pl of this.plugins) {
            const handler = (pl.telegram || pl.tg);
            if (handler && typeof handler.run === "function") {
                for (const n of namesOf(handler)) {
                    try {
                        bot.command(n, (ctx) => handler.run(ctx));
                    }
                    catch { }
                    if (!commands.some((c) => c.command === n)) {
                        commands.push({
                            command: n,
                            description: String(pl.description || handler.description || n).slice(0, 256)
                        });
                    }
                }
            }
        }
        if (commands.length) {
            bot.api.setMyCommands(commands).catch(() => { });
        }
        this.registerShutdown(bot);
        bot.catch((e) => this.emit("error", e));
        bot.on("message", (ctx) => this.emit("message", ctx));
        bot.start().catch((e) => this.emit("error", e));
        this.emit("ready", { message: "telegram polling started" });
        return bot;
    }
    async startTg() {
        return this.startTelegram();
    }
    async startDiscord() {
        const token = this.opts.discord_token;
        if (!token)
            throw new Error("set discord_token in config");
        const { Client, GatewayIntentBits, REST, Routes } = (0, loader_js_1.need)("discord.js");
        const defaultIntents = [
            GatewayIntentBits.Guilds,
            GatewayIntentBits.GuildMessages,
            GatewayIntentBits.MessageContent,
            GatewayIntentBits.DirectMessages,
            GatewayIntentBits.GuildMessageReactions
        ];
        const client = new Client(Object.assign({ intents: defaultIntents }, this.extra.clientOptions || {}));
        this.client = client;
        client.on("error", (e) => this.emit("error", e));
        this.attachStoredToClient();
        this.registerShutdown(client);
        const routes = [];
        for (const pl of this.plugins) {
            const handler = (pl.discord || pl.dc);
            if (handler && typeof handler.run === "function") {
                const n = namesOf(handler)[0];
                if (n)
                    routes.push({
                        name: n,
                        description: String(pl.description || handler.description || n).slice(0, 100),
                        options: handler.options || []
                    });
            }
        }
        const byName = {};
        for (const pl of this.plugins) {
            const handler = (pl.discord || pl.dc);
            if (handler)
                for (const n of namesOf(handler))
                    byName[n] = handler;
        }
        client.on("interactionCreate", async (interaction) => {
            try {
                if (interaction.isChatInputCommand() && byName[interaction.commandName]) {
                    await byName[interaction.commandName].run(interaction);
                }
            }
            catch { }
            this.emit("message", interaction);
        });
        client.once("clientReady", async () => {
            try {
                if (this.opts.presence || this.opts.online) {
                    const data = typeof this.opts.presence === "object" && this.opts.presence !== null
                        ? this.opts.presence
                        : { status: "online" };
                    client.user.setPresence(data);
                }
                const rest = new REST().setToken(token);
                const guilds = guildIds(this.opts.discord_guild_id ?? this.extra.discordGuildId);
                if (guilds.length) {
                    for (const gid of guilds)
                        await rest.put(Routes.applicationGuildCommands(client.user.id, gid), { body: routes });
                }
                else {
                    await rest.put(Routes.applicationCommands(client.user.id), { body: routes });
                }
                this.emit("ready", { message: "discord logged in as " + client.user.tag });
            }
            catch (e) {
                this.emit("error", e);
            }
        });
        await client.login(token);
        return client;
    }
    async startDc() {
        return this.startDiscord();
    }
    async startWa() {
        return this.startWhatsapp();
    }
}
exports.Platform = Platform;
