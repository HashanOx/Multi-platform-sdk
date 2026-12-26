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
Object.defineProperty(exports, "__esModule", { value: true });
exports.define = define;
exports.defineBot = defineBot;
const text = __importStar(require("./text.js"));
const core_js_1 = require("./core.js");
const discord_js_1 = require("./discord.js");
const EPHEMERAL_FLAG = 1 << 6; // discord.js MessageFlags.Ephemeral
const cooldowns = new Map();
function namesOf(m) {
    const raw = m.names || m.name || m.command;
    if (Array.isArray(raw))
        return raw;
    if (typeof raw === "string")
        return [raw];
    return ["unnamed"];
}
function checkCooldown(names, userId, seconds) {
    if (!seconds || !userId)
        return 0;
    const now = Date.now();
    for (const [k, exp] of cooldowns) {
        if (exp <= now)
            cooldowns.delete(k);
    }
    for (const n of names) {
        const k = String(n).toLowerCase() + ":" + String(userId);
        const left = (cooldowns.get(k) || 0) - now;
        if (left > 0)
            return Math.ceil(left / 1000);
    }
    for (const n of names) {
        const k = String(n).toLowerCase() + ":" + String(userId);
        cooldowns.set(k, now + seconds * 1000);
    }
    return 0;
}
function splitArgs(s) {
    return String(s || "")
        .trim()
        .split(/\s+/)
        .filter(Boolean);
}
function baseCtx(platform, content) {
    const t = String(content || "");
    return {
        platform,
        text: t,
        args: splitArgs(t),
        named: {},
        user: { id: "", name: "User" },
        reply: async () => { }
    };
}
function define(m = {}) {
    const names = namesOf(m);
    const run = m.run;
    if (typeof run !== "function") {
        throw new Error(`Plugin "${names[0] || "unnamed"}" must define a run() handler`);
    }
    const cooldown = m.cooldown || 0;
    const helpInput = Array.isArray(m.help)
        ? m.help.map(String)
        : typeof m.help === "string"
            ? [m.help]
            : names.slice();
    const desc = m.description || helpInput.join(", ") || names.join(", ");
    const tags = m.tags || m.category || "misc";
    const category = m.category || m.tags || "misc";
    const useStr = m.use || "";
    const fileStr = m.filePath || m.file || "";
    async function guarded(platform, ctx) {
        ctx.platform = platform;
        if (!ctx.args)
            ctx.args = splitArgs(ctx.text);
        const wait = checkCooldown(names, ctx.user && ctx.user.id, cooldown);
        if (wait > 0) {
            await ctx.reply("Slow down, wait " + wait + "s.");
            return;
        }
        await run(ctx);
    }
    const whatsapp = {
        name: names[0],
        names: names,
        command: names,
        description: desc,
        help: helpInput,
        tags: tags,
        category: category,
        use: useStr,
        filePath: fileStr,
        file: fileStr,
        run: async (msg, extra = {}) => {
            // Connection already parsed the command; use those args so ctx.text /
            // ctx.args never include the prefix or command name.
            const hasArgs = Array.isArray(extra && extra.args);
            const text = hasArgs ? extra.args.join(" ") : (extra && extra.text) || msg.text || msg.body || "";
            const ctx = baseCtx("whatsapp", text);
            if (hasArgs)
                ctx.args = extra.args.map(String);
            ctx.user = { id: String(msg.sender || ""), name: msg.pushName || "User" };
            ctx.named = (extra && extra.named) || {};
            ctx.reply = (t) => msg.reply(t);
            ctx.raw = msg;
            await guarded("whatsapp", ctx);
        }
    };
    const telegram = {
        name: names[0],
        names: names,
        command: names,
        description: desc,
        help: helpInput,
        tags: tags,
        category: category,
        use: useStr,
        filePath: fileStr,
        file: fileStr,
        run: async (gramCtx) => {
            const t = gramCtx.message || gramCtx.msg || {};
            const from = gramCtx.from || {};
            if (from.is_bot)
                return;
            const parts = String(t.text || "")
                .trim()
                .split(/\s+/);
            if (parts[0] && parts[0].startsWith("/"))
                parts.shift();
            const ctx = baseCtx("telegram", parts.join(" "));
            ctx.user = { id: String(from.id || ""), name: from.username || from.first_name || "User" };
            ctx.reply = (msg, opt) => gramCtx.reply(msg, opt);
            ctx.raw = gramCtx;
            await guarded("telegram", ctx);
        }
    };
    const discord = {
        name: names[0],
        names: names,
        command: names,
        description: desc,
        help: helpInput,
        tags: tags,
        category: category,
        use: useStr,
        filePath: fileStr,
        file: fileStr,
        options: m.options || [],
        run: async (interaction) => {
            if (interaction.user && interaction.user.bot)
                return;
            const parts = [];
            const named = {};
            const dig = (opts) => {
                for (const x of opts || []) {
                    if (x.type === 1 || x.type === 2) {
                        if (x.name)
                            parts.push(String(x.name));
                        dig(x.options);
                    }
                    else if (x.value !== undefined) {
                        parts.push(String(x.value));
                        if (x.name)
                            named[String(x.name)] = x.value;
                    }
                }
            };
            dig(interaction.options && interaction.options.data);
            const ctx = baseCtx("discord", parts.join(" "));
            ctx.named = named;
            ctx.user = {
                id: String((interaction.user && interaction.user.id) || ""),
                name: (interaction.user && interaction.user.username) || "User"
            };
            ctx.reply = (payload) => interaction.reply(payload);
            ctx.raw = interaction;
            await guarded("discord", ctx);
        }
    };
    return {
        names,
        name: names[0],
        command: names,
        description: desc,
        help: helpInput,
        tags: tags,
        category: category,
        use: useStr,
        filePath: fileStr,
        file: fileStr,
        options: m.options || [],
        cooldown,
        run,
        whatsapp,
        telegram,
        discord,
        wa: whatsapp,
        tg: telegram,
        dc: discord,
        text
    };
}
function botMapOpt(o) {
    const r = {
        name: o.name,
        type: o.type || 3,
        description: o.desc || o.description || o.name,
        required: !!o.required
    };
    if (o.choices)
        r.choices = o.choices;
    if (o.min_value !== undefined)
        r.min_value = o.min_value;
    if (o.max_value !== undefined)
        r.max_value = o.max_value;
    if (Array.isArray(o.options))
        r.options = o.options.map(botMapOpt);
    return r;
}
function botPassthrough(m) {
    const own = new Set([
        "name",
        "command",
        "help",
        "desc",
        "category",
        "options",
        "owner",
        "rowner",
        "premium",
        "group",
        "admin",
        "private",
        "botAdmin",
        "reg",
        "limit",
        "cooldown",
        "example",
        "wait",
        "run"
    ]);
    const extra = {};
    for (const k of Object.keys(m)) {
        if (!own.has(k) && m[k] !== undefined)
            extra[k] = m[k];
    }
    return extra;
}
function defaultBuilders() {
    let d;
    try {
        d = (0, discord_js_1.engine)();
    }
    catch {
        return null;
    }
    if (!d)
        return null;
    return {
        mbuilder: d.StringSelectMenuBuilder,
        bbuilder: d.ButtonBuilder,
        abuilder: d.ActionRowBuilder,
        ebuilder: d.EmbedBuilder,
        modal: d.ModalBuilder,
        textInput: d.TextInputBuilder,
        EmbedBuilder: d.EmbedBuilder,
        ActionRowBuilder: d.ActionRowBuilder,
        ButtonBuilder: d.ButtonBuilder,
        ButtonStyle: d.ButtonStyle,
        StringSelectMenuBuilder: d.StringSelectMenuBuilder,
        StringSelectMenuOptionBuilder: d.StringSelectMenuOptionBuilder,
        ModalBuilder: d.ModalBuilder,
        TextInputBuilder: d.TextInputBuilder,
        TextInputStyle: d.TextInputStyle,
        AttachmentBuilder: d.AttachmentBuilder,
        PermissionFlagsBits: d.PermissionFlagsBits,
        ChannelType: d.ChannelType,
        Colors: d.Colors,
        MessageFlags: d.MessageFlags,
        Collection: d.Collection,
        ComponentType: d.ComponentType
    };
}
function defineBot(m = {}, host = {}) {
    const g = typeof globalThis !== "undefined" ? globalThis : {};
    const settings = host.settings || g.settings || {};
    const config = host.config !== undefined ? host.config : g.config || null;
    const getDB = () => {
        try {
            return host.db ? host.db() : null;
        }
        catch {
            return null;
        }
    };
    const fmt = host.fmt || { texted: core_js_1.texted, status: core_js_1.status };
    const getBuilders = () => {
        try {
            if (host.loadBuilders)
                return host.loadBuilders() || {};
        }
        catch { }
        try {
            return defaultBuilders() || {};
        }
        catch {
            return {};
        }
    };
    const logError = (...a) => {
        try {
            const fn = host.logError || g.logError;
            if (typeof fn === "function")
                fn(...a);
        }
        catch { }
    };
    const names = m.usage
        ? Array.isArray(m.usage)
            ? m.usage
            : [m.usage]
        : Array.isArray(m.name)
            ? m.name
            : [m.name || m.command || "unnamed"];
    const run = m.run || m.async;
    if (typeof run !== "function") {
        throw new Error(`Bot plugin "${names[0] || "unnamed"}" must define a run() or async() handler`);
    }
    const gate = {
        owner: m.owner ?? false,
        rowner: m.rowner ?? false,
        premium: m.premium ?? false,
        group: m.group ?? false,
        admin: m.admin ?? false,
        private: m.private ?? false,
        botAdmin: m.botAdmin ?? false,
        reg: m.reg ?? false,
        limit: m.limit ?? false,
        cooldown: m.cooldown ?? 0
    };
    const options = (m.options || []).map(botMapOpt);
    const usage = () => names[0] + " " + options.map((o) => (o.required ? `<${o.name}>` : `[${o.name}]`)).join(" ");
    const mapNamed = (argsArray) => {
        const named = {};
        if (options.length) {
            for (let i = 0; i < options.length; i++)
                named[options[i].name] = argsArray[i];
        }
        return named;
    };
    const missingRequired = (named) => options.filter((o) => o.required && (named[o.name] === undefined || named[o.name] === ""));
    const phase = {
        __unified: true,
        name: names[0],
        description: m.help || m.desc || names.join(", "),
        help: m.help || m.desc || names.join(", "),
        command: names,
        tags: [m.category || "tools"],
        options,
        ...gate,
        example: m.example || m.use || "",
        wait: !!m.wait,
        error: 0,
        hidden: !!m.hidden,
        use: m.use || "",
        ...botPassthrough(m),
        async execute(interaction) {
            const named = {};
            const dig = (opts) => {
                for (const x of opts || []) {
                    if (x.type === 1 || x.type === 2)
                        dig(x.options);
                    else
                        named[x.name] = x.value;
                }
            };
            dig(interaction.options && interaction.options.data);
            const argsArray = Object.values(named);
            const djs = getBuilders();
            const pctx = {
                platform: "discord",
                interaction,
                ...djs,
                args: argsArray,
                named,
                text: argsArray.join(" "),
                user: interaction.user,
                userId: interaction.user && interaction.user.id,
                guild: interaction.guild,
                channel: interaction.channel,
                sock: interaction.client,
                client: interaction.client,
                Utils: fmt,
                setting: settings,
                Config: config,
                DB: getDB(),
                db: (() => {
                    try {
                        return host.db ? host.db().get() : null;
                    }
                    catch {
                        return null;
                    }
                })(),
                reply: (content, extra = {}) => new Promise((resolve) => {
                    try {
                        const result = interaction.reply({
                            content,
                            flags: extra.ephemeral ? EPHEMERAL_FLAG : undefined
                        });
                        (result && typeof result.then === "function" ? result : Promise.resolve())
                            .then(resolve)
                            .catch(() => resolve());
                    }
                    catch {
                        resolve(undefined);
                    }
                }),
                editReply: (content) => new Promise((resolve) => {
                    try {
                        const result = interaction.editReply({ content });
                        (result && typeof result.then === "function" ? result : Promise.resolve())
                            .then(resolve)
                            .catch(() => resolve());
                    }
                    catch {
                        resolve(undefined);
                    }
                }),
                usage,
                fmt
            };
            try {
                const missing = missingRequired(named);
                if (missing.length) {
                    return await pctx.reply("Missing required " +
                        missing.map((o) => o.name).join(", ") +
                        "\nUsage: " +
                        names[0] +
                        " " +
                        missing.map((o) => `<${o.name}>`).join(" "), { ephemeral: true });
                }
                await run(pctx);
            }
            catch (e) {
                logError("dc.plugin." + names[0], e);
                await pctx.reply(fmt.status("error"), { ephemeral: true }).catch(() => { });
            }
        },
        async run(_m, _cmd) {
            const isWa = !!(_m && ((_m.key && _m.key.id) || _m.mtype));
            if (isWa) {
                const cmd = _cmd || {};
                const argsArray = Array.isArray(cmd.args) ? cmd.args : [];
                const named = mapNamed(argsArray);
                const pctx = {
                    platform: "whatsapp",
                    m: _m,
                    that: this,
                    props: cmd,
                    args: argsArray,
                    named,
                    text: cmd.text || "",
                    command: cmd.command || "",
                    user: _m && _m.sender,
                    isOwner: cmd.isOwner,
                    isPrems: cmd.isPrems,
                    isAdmin: cmd.isAdmin,
                    isBotAdmin: cmd.isBotAdmin,
                    sock: cmd.sock,
                    client: cmd.sock,
                    Utils: fmt,
                    setting: settings,
                    Config: config,
                    DB: getDB(),
                    db: (() => {
                        try {
                            return host.db ? host.db().get() : null;
                        }
                        catch {
                            return null;
                        }
                    })(),
                    reply: (t) => _m.reply(t),
                    usage,
                    fmt
                };
                const missing = missingRequired(named);
                if (missing.length) {
                    return await _m.reply("Missing required: " + missing.map((o) => o.name).join(", ") + "\nUsage: " + usage());
                }
                return run(pctx);
            }
            const tg = _m || {};
            const rawCmd = Array.isArray(_cmd)
                ? _cmd
                : String(_cmd || "")
                    .split(/\s+/)
                    .filter(Boolean);
            const args = rawCmd;
            const named = mapNamed(args);
            const api = (tg && (tg.api || tg.telegram)) || null;
            const pctx = Object.create(tg);
            const overrides = {
                platform: "telegram",
                ctx: tg,
                args,
                named,
                text: args.join(" "),
                command: String((tg && tg.match && tg.match[0]) ||
                    ((tg &&
                        ((tg.msg && tg.msg.text) ||
                            (tg.msg && tg.msg.caption) ||
                            (tg.message && tg.message.caption))) ||
                        "").match(/^\/(\w+)/)?.[1] ||
                    "").replace(/^\//, ""),
                user: tg && tg.from && tg.from.id,
                sock: api,
                client: api,
                telegram: api,
                api,
                Utils: fmt,
                setting: settings,
                Config: config,
                DB: getDB(),
                db: (() => {
                    try {
                        return host.db ? host.db().get() : null;
                    }
                    catch {
                        return null;
                    }
                })(),
                usage,
                fmt
            };
            for (const [key, value] of Object.entries(overrides)) {
                try {
                    Object.defineProperty(pctx, key, { value, writable: true, enumerable: true, configurable: true });
                }
                catch { }
            }
            if (typeof pctx.reply !== "function") {
                pctx.reply = () => Promise.resolve();
            }
            const missing = missingRequired(named);
            if (missing.length) {
                return await tg.reply(fmt.texted("bold", "Missing required") +
                    ": " +
                    missing.map((o) => o.name).join(", ") +
                    "\n*Usage:* /" +
                    usage());
            }
            return run(pctx);
        }
    };
    if (m.defaultMemberPermissions !== undefined)
        phase["default_member_permissions"] = m.defaultMemberPermissions;
    // Platform adapters so Platform.startTelegram/startDiscord can load defineBot plugins.
    const meta = {
        name: names[0],
        names,
        command: names,
        description: phase.description,
        help: phase.help,
        category: m.category || "tools",
        options
    };
    const telegramHandler = {
        ...meta,
        run: async (ctx) => {
            const text = String((ctx && ctx.message && ctx.message.text) ||
                (ctx && ctx.msg && ctx.msg.text) ||
                (ctx && ctx.msg && ctx.msg.caption) ||
                "").trim();
            const parts = text.split(/\s+/).filter(Boolean);
            if (parts[0] && parts[0].startsWith("/"))
                parts.shift();
            return phase.run(ctx, parts);
        }
    };
    const discordHandler = {
        ...meta,
        options,
        run: (interaction) => phase.execute(interaction)
    };
    const whatsappHandler = {
        ...meta,
        run: (m, cmd) => phase.run(m, cmd)
    };
    phase.telegram = telegramHandler;
    phase.tg = telegramHandler;
    phase.discord = discordHandler;
    phase.dc = discordHandler;
    phase.whatsapp = whatsappHandler;
    phase.wa = whatsappHandler;
    return phase;
}
