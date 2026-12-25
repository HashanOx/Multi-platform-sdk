"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.createRuntime = createRuntime;
const connection_js_1 = __importDefault(require("../lib/connection.js"));
const database_js_1 = require("../lib/database.js");
const platform_class_js_1 = require("./platform-class.js");
function wanted(list, name) {
    return list.includes("all") || list.includes(name);
}
function createRuntime(opts = {}) {
    const platforms = String(opts.platforms || opts.platform || "whatsapp")
        .toLowerCase()
        .split(/[,\s]+/)
        .filter(Boolean);
    const system = database_js_1.Database.create(opts.databaseUrl || null, opts.databaseName || "sdk");
    const rt = {
        database: system.database,
        data: null,
        whatsapp: null,
        telegram: null,
        discord: null,
        timers: [],
        async start() {
            this.data = Object.assign({ users: {}, groups: {}, chats: {}, setting: {} }, (await system.database.fetch()) || {});
            await system.database.save(this.data);
            if (wanted(platforms, "whatsapp")) {
                this.whatsapp = new connection_js_1.default(Object.assign({ plugins_dir: "./plugins", session_dir: "./session-legacy", online: true }, opts.whatsapp || {}));
                if (typeof opts.onEvent === "function") {
                    for (const evt of ["prepare", "connect", "error", "import"])
                        this.whatsapp.on(evt, (x) => opts.onEvent("whatsapp", evt, x));
                }
                this.whatsapp.connect().catch(() => { });
            }
            if (wanted(platforms, "telegram") && (opts.telegramToken || opts.telegram_token)) {
                this.telegram = new platform_class_js_1.Platform({
                    platform: "telegram",
                    plugins_dir: "./plugins",
                    telegram_token: (opts.telegramToken || opts.telegram_token)
                });
                if (typeof opts.onEvent === "function") {
                    for (const evt of ["ready", "error", "message"])
                        this.telegram.on(evt, (x) => opts.onEvent("telegram", evt, x));
                }
                this.telegram.start().catch(() => { });
            }
            if (wanted(platforms, "discord") && (opts.discordToken || opts.discord_token)) {
                this.discord = new platform_class_js_1.Platform({
                    platform: "discord",
                    plugins_dir: "./plugins",
                    discord_token: (opts.discordToken || opts.discord_token)
                });
                if (typeof opts.onEvent === "function") {
                    for (const evt of ["ready", "error", "message"])
                        this.discord.on(evt, (x) => opts.onEvent("discord", evt, x));
                }
                this.discord.start().catch(() => { });
            }
            const saveEvery = Number(opts.saveInterval) > 0 ? Number(opts.saveInterval) : 120000;
            this.timers.push(setInterval(() => {
                if (this.data)
                    system.database.save(this.data).catch(() => { });
            }, saveEvery));
            if (opts.ramLimit) {
                const limit = typeof opts.ramLimit === "number" ? opts.ramLimit : 0;
                if (limit > 0) {
                    this.timers.push(setInterval(() => {
                        const rss = process.memoryUsage().rss;
                        if (rss >= limit && typeof opts.onMemoryLimit === "function")
                            opts.onMemoryLimit(rss);
                    }, 60000));
                }
            }
            return this;
        },
        async stop() {
            for (const t of this.timers)
                clearInterval(t);
            this.timers = [];
            if (this.data)
                await system.database.save(this.data).catch(() => { });
            if (this.whatsapp) {
                await this.whatsapp.close().catch(() => { });
                this.whatsapp = null;
            }
            if (this.telegram) {
                await this.telegram.stop().catch(() => { });
                this.telegram = null;
            }
            if (this.discord) {
                await this.discord.stop().catch(() => { });
                this.discord = null;
            }
            await database_js_1.Database.close(system);
        }
    };
    return rt;
}
