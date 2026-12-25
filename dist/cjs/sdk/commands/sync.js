"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.GENERIC_COMMAND_RE = exports.DISCORD_COMMAND_RE = exports.TELEGRAM_COMMAND_RE = void 0;
exports.isSyncableCommand = isSyncableCommand;
exports.toTelegramCommands = toTelegramCommands;
exports.toDiscordCommands = toDiscordCommands;
exports.toGenericCommands = toGenericCommands;
exports.toSyncCommands = toSyncCommands;
const define_js_1 = require("./define.js");
function toDiscordOptions(options) {
    if (!Array.isArray(options) || !options.length)
        return [];
    const out = [];
    for (const opt of options.slice(0, 25)) {
        if (!opt || !opt.name)
            continue;
        const name = String(opt.name)
            .toLowerCase()
            .replace(/[^a-z0-9_-]/g, "_")
            .slice(0, 32);
        if (!name)
            continue;
        const item = {
            name,
            description: String(opt.description || opt.name).slice(0, 100),
            type: (0, define_js_1.discordOptionType)(opt.type)
        };
        if (opt.required)
            item.required = true;
        if (Array.isArray(opt.choices) && opt.choices.length) {
            const choices = opt.choices
                .slice(0, 25)
                .map((c) => typeof c === "string"
                ? { name: String(c).slice(0, 100), value: c }
                : { name: String(c.name).slice(0, 100), value: c.value })
                .filter((c) => typeof c.value === "string" || typeof c.value === "number");
            if (choices.length)
                item.choices = choices;
        }
        out.push(item);
    }
    return out;
}
exports.TELEGRAM_COMMAND_RE = /^[a-z0-9_]{1,32}$/;
exports.DISCORD_COMMAND_RE = /^[a-z0-9_-]{1,32}$/;
exports.GENERIC_COMMAND_RE = /^[a-z0-9_-]{1,64}$/;
function isSyncableCommand(cmd, platform, opts = {}) {
    if (!cmd || !cmd.name)
        return false;
    if (cmd.hidden && !opts.includeHidden)
        return false;
    if (cmd.ownerOnly && !opts.includeOwnerOnly)
        return false;
    const p = cmd.platform;
    if (p) {
        const list = Array.isArray(p) ? p : [p];
        if (!list.includes("all") && !list.includes(platform))
            return false;
    }
    return true;
}
function descriptionOf(cmd) {
    const d = String(cmd.description || cmd.usage || cmd.name || "").trim();
    return d || String(cmd.name);
}
function toTelegramCommands(commands, opts = {}) {
    const seen = new Set();
    const out = [];
    for (const cmd of commands || []) {
        if (!isSyncableCommand(cmd, "telegram", opts))
            continue;
        const name = String(cmd.name).toLowerCase();
        if (!exports.TELEGRAM_COMMAND_RE.test(name) || seen.has(name))
            continue;
        seen.add(name);
        out.push({ name, description: descriptionOf(cmd).slice(0, 256) });
        if (out.length >= 100)
            break;
    }
    return out;
}
function toDiscordCommands(commands, opts = {}) {
    const seen = new Set();
    const out = [];
    for (const cmd of commands || []) {
        if (!isSyncableCommand(cmd, "discord", opts))
            continue;
        const name = String(cmd.name).toLowerCase();
        if (!exports.DISCORD_COMMAND_RE.test(name) || seen.has(name))
            continue;
        seen.add(name);
        const desc = descriptionOf(cmd);
        const options = toDiscordOptions(cmd.options);
        out.push({ name, description: (desc || name).slice(0, 100), ...(options.length ? { options } : {}) });
        if (out.length >= 100)
            break;
    }
    return out;
}
/**
 * Convert registry command definitions to the generic `{ name, description }`
 * menu payload used for custom platform adapters.
 */
function toGenericCommands(commands, platform, opts = {}) {
    const seen = new Set();
    const out = [];
    for (const cmd of commands || []) {
        if (!isSyncableCommand(cmd, platform, opts))
            continue;
        const name = String(cmd.name).toLowerCase();
        if (!exports.GENERIC_COMMAND_RE.test(name) || seen.has(name))
            continue;
        seen.add(name);
        out.push({ name, description: descriptionOf(cmd).slice(0, 256) });
        if (out.length >= 100)
            break;
    }
    return out;
}
/** Convert registry command definitions to the payload for a platform's command menu. */
function toSyncCommands(commands, platform, opts = {}) {
    if (platform === "telegram")
        return toTelegramCommands(commands, opts);
    if (platform === "discord")
        return toDiscordCommands(commands, opts);
    // WhatsApp has no slash-command menu; custom platforms receive generic menus.
    if (platform === "whatsapp")
        return [];
    return toGenericCommands(commands, platform, opts);
}
