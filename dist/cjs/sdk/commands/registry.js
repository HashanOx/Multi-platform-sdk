"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.CommandRegistry = void 0;
exports.createCommandRegistry = createCommandRegistry;
const node_events_1 = require("node:events");
const cooldown_js_1 = require("../common/cooldown.js");
const permission_js_1 = require("../common/permission.js");
const define_js_1 = require("./define.js");
class CommandRegistry extends node_events_1.EventEmitter {
    commands = new Map();
    commandCategories = new Map();
    categories = new Map();
    aliases = new Map();
    prefix;
    owners = [];
    admins = [];
    premium = [];
    isRegistered;
    cooldowns;
    middleware = [];
    constructor(opts = {}) {
        super();
        this.prefix = opts.prefix || ".";
        this.owners = opts.owners || [];
        this.admins = opts.admins || [];
        this.premium = opts.premium || [];
        this.isRegistered = opts.isRegistered;
        this.cooldowns = new cooldown_js_1.Cooldown(5000);
    }
    setPrefix(prefix) {
        this.prefix = prefix;
    }
    getPrefix() {
        return this.prefix;
    }
    setOwners(owners) {
        this.owners = owners;
    }
    getOwners() {
        return this.owners;
    }
    use(middleware) {
        this.middleware.push(middleware);
    }
    /**
     * Parse a message into a command + args.
     * Returns null when the text does not start with the prefix.
     */
    parse(text, prefix) {
        const raw = String(text == null ? "" : text);
        const pfx = prefix === undefined ? this.prefix : prefix;
        if (!pfx)
            return null;
        const trimmed = raw.trimStart();
        if (!trimmed.startsWith(pfx))
            return null;
        const body = trimmed.slice(pfx.length).trim();
        if (!body)
            return null;
        const parts = body.split(/\s+/);
        return {
            command: parts[0].toLowerCase(),
            args: parts.slice(1),
            prefix: pfx,
            raw
        };
    }
    safeEmit(event, ...args) {
        try {
            this.emit(event, ...args);
        }
        catch { }
    }
    register(command, category) {
        if (!command || !command.name)
            throw new Error("Command must have a name");
        const key = String(command.name).toLowerCase();
        if (this.commands.has(key)) {
            throw new Error(`Command already registered: ${command.name}`);
        }
        if (this.aliases.has(key)) {
            throw new Error(`Command already registered: ${command.name}`);
        }
        for (const alias of (command.aliases || [])) {
            const ak = String(alias).toLowerCase();
            if (ak === key)
                continue;
            if (this.aliases.has(ak) || this.commands.has(ak)) {
                throw new Error(`Alias already registered: ${alias}`);
            }
        }
        for (const alias of (command.aliases || [])) {
            const ak = String(alias).toLowerCase();
            if (ak !== key)
                this.aliases.set(ak, key);
        }
        this.commands.set(key, command);
        this.commandCategories.set(key, category);
        let cat = this.categories.get(category);
        if (!cat) {
            cat = { category, commands: [] };
            this.categories.set(category, cat);
        }
        cat.commands.push(command);
        this.safeEmit("register", { command: command.name, category });
    }
    registerCategory(cat) {
        if (!cat || !cat.category || !Array.isArray(cat.commands))
            return;
        const existing = this.categories.get(cat.category);
        if (existing)
            existing.description = cat.description || existing.description;
        for (const cmd of cat.commands) {
            if (this.has(cmd.name))
                continue;
            this.register(cmd, cat.category);
        }
        this.safeEmit("category", cat);
    }
    unregister(name) {
        const key = String(name).toLowerCase();
        const cmd = this.commands.get(key);
        if (!cmd)
            return false;
        for (const alias of (cmd.aliases || [])) {
            const ak = String(alias).toLowerCase();
            if (this.aliases.get(ak) === key)
                this.aliases.delete(ak);
        }
        this.commands.delete(key);
        const categoryName = this.commandCategories.get(key) || cmd.category || "uncategorized";
        this.commandCategories.delete(key);
        const cat = this.categories.get(categoryName);
        if (cat) {
            cat.commands = cat.commands.filter((c) => String(c.name).toLowerCase() !== key);
            if (cat.commands.length === 0)
                this.categories.delete(categoryName);
        }
        this.safeEmit("unregister", { command: cmd.name, category: categoryName });
        return true;
    }
    /** Remove every command belonging to a category. Returns number removed. */
    unregisterCategory(category) {
        const cat = this.categories.get(category);
        if (!cat)
            return 0;
        const names = cat.commands.map((c) => c.name);
        let removed = 0;
        for (const n of names) {
            if (this.unregister(n))
                removed += 1;
        }
        this.categories.delete(category);
        return removed;
    }
    get(name) {
        const key = String(name).toLowerCase();
        return this.commands.get(key) || null;
    }
    resolveAlias(alias) {
        return this.aliases.get(String(alias).toLowerCase()) || null;
    }
    listCommands() {
        return [...this.commands.values()];
    }
    listCategories() {
        return [...this.categories.values()];
    }
    has(name) {
        return this.commands.has(String(name).toLowerCase());
    }
    /** Find the registered command for a parsed command name (following aliases). */
    resolveCommand(name) {
        const key = String(name).toLowerCase();
        const resolved = this.resolveAlias(key) || key;
        return this.get(resolved);
    }
    /** Build a human-readable command list. */
    getHelp(opts = {}) {
        const prefix = opts.prefix === undefined ? this.prefix : opts.prefix;
        const lines = [];
        const cats = [...this.categories.values()].filter((c) => !opts.category || c.category === opts.category);
        for (const cat of cats) {
            const cmds = cat.commands.filter((c) => {
                if (!opts.includeHidden && c.hidden)
                    return false;
                if (opts.platform && c.platform) {
                    const list = Array.isArray(c.platform) ? c.platform : [c.platform];
                    if (!list.includes("all") && !list.includes(opts.platform))
                        return false;
                }
                return true;
            });
            if (!cmds.length)
                continue;
            if (lines.length)
                lines.push("");
            lines.push(`**${cat.category}**${cat.description ? " — " + cat.description : ""}`);
            for (const cmd of cmds) {
                const usage = cmd.usage || cmd.name;
                const aliases = cmd.aliases && cmd.aliases.length ? ` (aliases: ${cmd.aliases.join(", ")})` : "";
                lines.push(`  ${prefix}${usage}${cmd.description ? " — " + cmd.description : ""}${aliases}`);
            }
        }
        return lines.join("\n");
    }
    checkPermissions(ctx, cmd) {
        const level = (0, permission_js_1.getPermission)(ctx.sender.id, {
            owners: this.owners,
            admins: this.admins,
            premium: this.premium
        });
        if (cmd.ownerOnly && level !== "owner") {
            return { ok: false, reason: "owner_only" };
        }
        if (cmd.permissions && cmd.permissions.length) {
            const hasPerm = cmd.permissions.some((p) => {
                if (p === "owner")
                    return level === "owner";
                if (p === "admin")
                    return level === "owner" || level === "admin";
                if (p === "premium")
                    return level === "owner" || level === "premium" || level === "admin";
                return false;
            });
            if (!hasPerm)
                return { ok: false, reason: "insufficient_permissions" };
        }
        return { ok: true };
    }
    checkCooldown(ctx, cmd) {
        // Cooldowns are expressed in seconds (matches define() and the README).
        const seconds = Number(cmd.cooldown) || 0;
        if (seconds <= 0 || !ctx.sender.id)
            return { ok: true };
        // Cooldowns are per session + user so two accounts/platforms stay isolated.
        const userKey = `${ctx.sessionId}:${ctx.sender.id}`;
        const remainingMs = this.cooldowns.get(userKey, cmd.name);
        if (remainingMs > 0)
            return { ok: false, remaining: Math.ceil(remainingMs / 1000) };
        this.cooldowns.set(userKey, cmd.name, seconds * 1000);
        return { ok: true };
    }
    checkPlatform(ctx, cmd) {
        const p = cmd.platform;
        if (!p)
            return true;
        const list = Array.isArray(p) ? p : [p];
        return list.includes("all") || list.includes(ctx.platform);
    }
    async execute(ctx) {
        const cmdName = ctx.command.name;
        const resolved = this.resolveAlias(cmdName) || cmdName;
        const cmd = this.get(resolved);
        if (!cmd) {
            this.safeEmit("unknown", { command: cmdName, sessionId: ctx.sessionId });
            return { matched: false };
        }
        if (!this.checkPlatform(ctx, cmd)) {
            this.safeEmit("platform_restricted", { command: cmd.name, sessionId: ctx.sessionId, platform: ctx.platform });
            return { matched: true, error: new Error("Command not available on this platform") };
        }
        const perm = this.checkPermissions(ctx, cmd);
        if (!perm.ok) {
            this.safeEmit("permission_denied", { command: cmd.name, sessionId: ctx.sessionId, reason: perm.reason });
            return { matched: true, error: new Error(perm.reason || "permission denied") };
        }
        const denied = (reason) => {
            this.safeEmit("permission_denied", { command: cmd.name, sessionId: ctx.sessionId, reason });
            return { matched: true, error: new Error(reason) };
        };
        if (cmd.groupOnly && (!ctx.chat || ctx.chat.type === "private"))
            return denied("group_only");
        if (cmd.privateOnly && (!ctx.chat || ctx.chat.type !== "private"))
            return denied("private_only");
        if (cmd.botAdminOnly && ctx.botAdmin !== true)
            return denied("bot_admin_required");
        if (cmd.registeredOnly) {
            let ok = typeof ctx.registered === "boolean" ? ctx.registered : false;
            if (!ok && typeof ctx.registered !== "boolean" && this.isRegistered) {
                try {
                    ok = !!(await this.isRegistered(ctx));
                }
                catch {
                    ok = false;
                }
            }
            if (!ok)
                return denied("not_registered");
        }
        const missing = (0, define_js_1.missingRequiredOptions)(cmd.options, ctx.named);
        if (missing.length) {
            this.safeEmit("missing_options", { command: cmd.name, sessionId: ctx.sessionId, missing });
            return { matched: true, error: new Error("missing_required: " + missing.join(", ")) };
        }
        const cd = this.checkCooldown(ctx, cmd);
        if (!cd.ok) {
            this.safeEmit("cooldown", { command: cmd.name, sessionId: ctx.sessionId, remaining: cd.remaining });
            return { matched: true, error: new Error(`Cooldown active, wait ${cd.remaining}s`) };
        }
        const chain = [...this.middleware, ...(cmd.middleware || [])];
        let index = 0;
        const runMiddleware = async () => {
            if (index < chain.length) {
                const mw = chain[index++];
                return mw(ctx, runMiddleware);
            }
            return cmd.execute(ctx);
        };
        try {
            const result = await runMiddleware();
            this.safeEmit("executed", { command: cmd.name, sessionId: ctx.sessionId });
            return { matched: true, result };
        }
        catch (e) {
            this.safeEmit("command_error", { command: cmd.name, sessionId: ctx.sessionId, error: e });
            return { matched: true, error: e instanceof Error ? e : new Error(String(e)) };
        }
    }
}
exports.CommandRegistry = CommandRegistry;
function createCommandRegistry(opts = {}) {
    return new CommandRegistry(opts);
}
