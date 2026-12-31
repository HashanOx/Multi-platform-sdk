import { EventEmitter } from "node:events";
import type {
  CommandContext,
  CommandDefinition,
  CommandCategory,
  CommandMiddleware,
  CommandRegistryOptions,
  CommandPlatform
} from "./types.js";
import { Cooldown } from "../common/cooldown.js";
import { getPermission } from "../common/permission.js";
import { missingRequiredOptions } from "./define.js";

export interface ParsedCommand {
  command: string;
  args: string[];
  prefix: string;
  raw: string;
}

export interface HelpOptions {
  prefix?: string;
  category?: string;
  platform?: CommandPlatform;
  includeHidden?: boolean;
}

export class CommandRegistry extends EventEmitter {
  private commands = new Map<string, CommandDefinition>();
  private commandCategories = new Map<string, string>();
  private categories = new Map<string, CommandCategory>();
  private aliases = new Map<string, string>();
  private prefix: string;
  private owners: string[] = [];
  private admins: string[] = [];
  private premium: string[] = [];
  private isRegistered?: (ctx: CommandContext) => boolean | Promise<boolean>;
  private cooldowns: Cooldown;
  private middleware: CommandMiddleware[] = [];

  constructor(opts: CommandRegistryOptions = {}) {
    super();
    this.prefix = opts.prefix || ".";
    this.owners = opts.owners || [];
    this.admins = opts.admins || [];
    this.premium = opts.premium || [];
    this.isRegistered = opts.isRegistered;
    this.cooldowns = new Cooldown(5000, opts.cooldowns);
  }

  /** Set the default command prefix used by `parse()` and `getHelp()`. */
  setPrefix(prefix: string): void {
    this.prefix = prefix;
  }

  /** Get the default command prefix. */
  getPrefix(): string {
    return this.prefix;
  }

  setOwners(owners: string[]): void {
    this.owners = owners;
  }

  getOwners(): string[] {
    return this.owners;
  }

  /** Register global command middleware, run in order before every command. */
  use(middleware: CommandMiddleware): void {
    this.middleware.push(middleware);
  }

  /**
   * Parse a message into a command + args.
   * Returns null when the text does not start with the prefix.
   */
  parse(text: unknown, prefix?: string): ParsedCommand | null {
    const raw = String(text == null ? "" : text);
    const pfx = prefix === undefined ? this.prefix : prefix;
    if (!pfx) return null;
    const trimmed = raw.trimStart();
    if (!trimmed.startsWith(pfx)) return null;
    const body = trimmed.slice(pfx.length).trim();
    if (!body) return null;
    const parts = body.split(/\s+/);
    return {
      command: parts[0].toLowerCase(),
      args: parts.slice(1),
      prefix: pfx,
      raw
    };
  }

  private safeEmit(event: string, ...args: unknown[]): void {
    try {
      this.emit(event, ...args);
    } catch {}
  }

  /**
   * Register one command under a category. Throws when the name or an alias
   * conflicts with an existing command, leaving the registry unchanged.
   */
  register(command: CommandDefinition, category: string): void {
    if (!command || !command.name) throw new Error("Command must have a name");
    const key = String(command.name).toLowerCase();
    if (this.commands.has(key)) {
      throw new Error(`Command already registered: ${command.name}`);
    }
    if (this.aliases.has(key)) {
      throw new Error(`Command already registered: ${command.name}`);
    }
    for (const alias of (command.aliases || [])) {
      const ak = String(alias).toLowerCase();
      if (ak === key) continue;
      if (this.aliases.has(ak) || this.commands.has(ak)) {
        throw new Error(`Alias already registered: ${alias}`);
      }
    }
    for (const alias of (command.aliases || [])) {
      const ak = String(alias).toLowerCase();
      if (ak !== key) this.aliases.set(ak, key);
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

  /**
   * Register every command in a category atomically. If any command is
   * invalid or conflicts with an existing name/alias, commands added by this
   * call are rolled back so the registry is never left half-updated.
   */
  registerCategory(cat: CommandCategory): void {
    if (!cat || !cat.category || !Array.isArray(cat.commands)) return;
    const added: string[] = [];
    try {
      for (const cmd of cat.commands) {
        if (cmd && this.has(cmd.name)) continue;
        this.register(cmd, cat.category);
        if (cmd && cmd.name) added.push(cmd.name);
      }
    } catch (error) {
      for (const name of added.reverse()) {
        try {
          this.unregister(name);
        } catch {}
      }
      throw error;
    }
    const existing = this.categories.get(cat.category);
    if (existing && cat.description) existing.description = cat.description;
    this.safeEmit("category", cat);
  }

  /** Remove a command and its aliases. Returns `false` when it was not found. */
  unregister(name: string): boolean {
    const key = String(name).toLowerCase();
    const cmd = this.commands.get(key);
    if (!cmd) return false;
    for (const alias of (cmd.aliases || [])) {
      const ak = String(alias).toLowerCase();
      if (this.aliases.get(ak) === key) this.aliases.delete(ak);
    }
    this.commands.delete(key);
    const categoryName = this.commandCategories.get(key) || cmd.category || "uncategorized";
    this.commandCategories.delete(key);
    const cat = this.categories.get(categoryName);
    if (cat) {
      cat.commands = cat.commands.filter((c) => String(c.name).toLowerCase() !== key);
      if (cat.commands.length === 0) this.categories.delete(categoryName);
    }
    this.safeEmit("unregister", { command: cmd.name, category: categoryName });
    return true;
  }

  /** Remove every command belonging to a category. Returns number removed. */
  unregisterCategory(category: string): number {
    const cat = this.categories.get(category);
    if (!cat) return 0;
    const names = cat.commands.map((c) => c.name);
    let removed = 0;
    for (const n of names) {
      if (this.unregister(n)) removed += 1;
    }
    this.categories.delete(category);
    return removed;
  }

  /** Look up a command by canonical name (aliases are not resolved). */
  get(name: string): CommandDefinition | null {
    const key = String(name).toLowerCase();
    return this.commands.get(key) || null;
  }

  /** Resolve an alias to its canonical command name, or `null`. */
  resolveAlias(alias: string): string | null {
    return this.aliases.get(String(alias).toLowerCase()) || null;
  }

  /** All registered commands. */
  listCommands(): CommandDefinition[] {
    return [...this.commands.values()];
  }

  /** All categories with their commands and descriptions. */
  listCategories(): CommandCategory[] {
    return [...this.categories.values()];
  }

  /** Whether a command with this canonical name is registered. */
  has(name: string): boolean {
    return this.commands.has(String(name).toLowerCase());
  }

  /** Find the registered command for a parsed command name (following aliases). */
  resolveCommand(name: string): CommandDefinition | null {
    const key = String(name).toLowerCase();
    const resolved = this.resolveAlias(key) || key;
    return this.get(resolved);
  }

  /** Build a human-readable command list. */
  getHelp(opts: HelpOptions = {}): string {
    const prefix = opts.prefix === undefined ? this.prefix : opts.prefix;
    const lines: string[] = [];
    const cats = [...this.categories.values()].filter((c) => !opts.category || c.category === opts.category);
    for (const cat of cats) {
      const cmds = cat.commands.filter((c) => {
        if (!opts.includeHidden && (c as any).hidden) return false;
        if (opts.platform && c.platform) {
          const list = Array.isArray(c.platform) ? c.platform : [c.platform];
          if (!list.includes("all") && !list.includes(opts.platform)) return false;
        }
        return true;
      });
      if (!cmds.length) continue;
      if (lines.length) lines.push("");
      lines.push(`**${cat.category}**${cat.description ? " — " + cat.description : ""}`);
      for (const cmd of cmds) {
        const usage = cmd.usage || cmd.name;
        const aliases = cmd.aliases && cmd.aliases.length ? ` (aliases: ${cmd.aliases.join(", ")})` : "";
        lines.push(`  ${prefix}${usage}${cmd.description ? " — " + cmd.description : ""}${aliases}`);
      }
    }
    return lines.join("\n");
  }

  private checkPermissions(ctx: CommandContext, cmd: CommandDefinition): { ok: boolean; reason?: string } {
    const level = getPermission(ctx.sender.id, {
      owners: this.owners,
      admins: this.admins,
      premium: this.premium
    });
    if (cmd.ownerOnly && level !== "owner") {
      return { ok: false, reason: "owner_only" };
    }
    if (cmd.permissions && cmd.permissions.length) {
      const hasPerm = cmd.permissions.some((p) => {
        if (p === "owner") return level === "owner";
        if (p === "admin") return level === "owner" || level === "admin";
        if (p === "premium") return level === "owner" || level === "premium" || level === "admin";
        return false;
      });
      if (!hasPerm) return { ok: false, reason: "insufficient_permissions" };
    }
    return { ok: true };
  }

  private checkCooldown(ctx: CommandContext, cmd: CommandDefinition): { ok: boolean; remaining?: number } {
    // Cooldowns are expressed in seconds (matches define() and the README).
    const seconds = Number(cmd.cooldown) || 0;
    if (seconds <= 0 || !ctx.sender.id) return { ok: true };
    // Cooldowns are per session + user so two accounts/platforms stay isolated.
    const userKey = `${ctx.sessionId}:${ctx.sender.id}`;
    const remainingMs = this.cooldowns.get(userKey, cmd.name);
    if (remainingMs > 0) return { ok: false, remaining: Math.ceil(remainingMs / 1000) };
    this.cooldowns.set(userKey, cmd.name, seconds * 1000);
    return { ok: true };
  }

  private checkPlatform(ctx: CommandContext, cmd: CommandDefinition): boolean {
    const p = cmd.platform;
    if (!p) return true;
    const list = Array.isArray(p) ? p : [p];
    return list.includes("all") || list.includes(ctx.platform);
  }

  async execute(ctx: CommandContext): Promise<{ matched: boolean; result?: unknown; error?: Error }> {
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

    const denied = (reason: string) => {
      this.safeEmit("permission_denied", { command: cmd.name, sessionId: ctx.sessionId, reason });
      return { matched: true, error: new Error(reason) };
    };
    if (cmd.groupOnly && (!ctx.chat || ctx.chat.type === "private")) return denied("group_only");
    if (cmd.privateOnly && (!ctx.chat || ctx.chat.type !== "private")) return denied("private_only");
    if (cmd.botAdminOnly && ctx.botAdmin !== true) return denied("bot_admin_required");
    if (cmd.registeredOnly) {
      let ok = typeof ctx.registered === "boolean" ? ctx.registered : false;
      if (!ok && typeof ctx.registered !== "boolean" && this.isRegistered) {
        try {
          ok = !!(await this.isRegistered(ctx));
        } catch {
          ok = false;
        }
      }
      if (!ok) return denied("not_registered");
    }

    const missing = missingRequiredOptions(cmd.options, ctx.named);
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
    const runMiddleware = async (): Promise<unknown> => {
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
    } catch (e: any) {
      this.safeEmit("command_error", { command: cmd.name, sessionId: ctx.sessionId, error: e });
      return { matched: true, error: e instanceof Error ? e : new Error(String(e)) };
    }
  }
}

export function createCommandRegistry(opts: CommandRegistryOptions = {}): CommandRegistry {
  return new CommandRegistry(opts);
}
