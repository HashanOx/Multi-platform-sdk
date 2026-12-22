import { EventEmitter } from "node:events";
import type {
  CommandContext,
  CommandDefinition,
  CommandCategory,
  CommandMiddleware,
  CommandRegistryOptions,
  CommandMatch,
  CommandPlatform
} from "./types.js";
import { Cooldown } from "../common/cooldown.js";
import { getPermission } from "../common/permission.js";

export class CommandRegistry extends EventEmitter {
  private commands = new Map<string, CommandDefinition>();
  private categories = new Map<string, CommandCategory>();
  private aliases = new Map<string, string>();
  private prefix: string;
  private owners: string[] = [];
  private cooldowns: Cooldown;
  private middleware: CommandMiddleware[] = [];

  constructor(opts: CommandRegistryOptions = {}) {
    super();
    this.prefix = opts.prefix || ".";
    this.owners = opts.owners || [];
    this.cooldowns = new Cooldown(5000);
  }

  setPrefix(prefix: string): void {
    this.prefix = prefix;
  }

  setOwners(owners: string[]): void {
    this.owners = owners;
  }

  use(middleware: CommandMiddleware): void {
    this.middleware.push(middleware);
  }

  register(command: CommandDefinition, category: string): void {
    if (!command.name) throw new Error("Command must have a name");
    const key = String(command.name).toLowerCase();
    if (this.commands.has(key)) {
      throw new Error(`Command already registered: ${command.name}`);
    }
    this.commands.set(key, command);
    for (const alias of (command.aliases || [])) {
      const ak = String(alias).toLowerCase();
      if (this.aliases.has(ak)) {
        throw new Error(`Alias already registered: ${alias}`);
      }
      this.aliases.set(ak, key);
    }
    let cat = this.categories.get(category);
    if (!cat) {
      cat = { category, commands: [] };
      this.categories.set(category, cat);
    }
    cat.commands.push(command);
    this.emit("register", { command: command.name, category });
  }

  registerCategory(cat: CommandCategory): void {
    for (const cmd of cat.commands) {
      this.register(cmd, cat.category);
    }
    this.emit("category", cat);
  }

  unregister(name: string): boolean {
    const key = String(name).toLowerCase();
    const cmd = this.commands.get(key);
    if (!cmd) return false;
    for (const alias of (cmd.aliases || [])) {
      this.aliases.delete(String(alias).toLowerCase());
    }
    this.commands.delete(key);
    const cat = this.categories.get(cmd.category || "uncategorized");
    if (cat) {
      cat.commands = cat.commands.filter((c) => String(c.name).toLowerCase() !== key);
    }
    this.emit("unregister", { command: cmd.name, category: cmd.category });
    return true;
  }

  get(name: string): CommandDefinition | null {
    const key = String(name).toLowerCase();
    return this.commands.get(key) || null;
  }

  resolveAlias(alias: string): string | null {
    return this.aliases.get(String(alias).toLowerCase()) || null;
  }

  listCommands(): CommandDefinition[] {
    return [...this.commands.values()];
  }

  listCategories(): CommandCategory[] {
    return [...this.categories.values()];
  }

  has(name: string): boolean {
    return this.commands.has(String(name).toLowerCase());
  }

  private checkPermissions(ctx: CommandContext, cmd: CommandDefinition): { ok: boolean; reason?: string } {
    if (cmd.ownerOnly && !this.owners.includes(ctx.sender.id)) {
      return { ok: false, reason: "owner_only" };
    }
    if (cmd.permissions && cmd.permissions.length) {
      const level = getPermission(ctx.sender.id, { owners: this.owners });
      const hasPerm = cmd.permissions.some((p) => {
        if (p === "owner") return level === "owner";
        if (p === "admin") return level === "owner" || level === "admin";
        if (p === "premium") return level === "owner" || level === "premium" || level === "admin";
        return true;
      });
      if (!hasPerm) return { ok: false, reason: "insufficient_permissions" };
    }
    return { ok: true };
  }

  private checkCooldown(ctx: CommandContext, cmd: CommandDefinition): { ok: boolean; remaining?: number } {
    const ms = cmd.cooldown || 0;
    if (!ms || !ctx.sender.id) return { ok: true };
    const key = `${ctx.sender.id}:${cmd.name}`;
    const remaining = this.cooldowns.get(ctx.sender.id, cmd.name);
    if (remaining > 0) return { ok: false, remaining: Math.ceil(remaining / 1000) };
    this.cooldowns.set(ctx.sender.id, cmd.name, ms);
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
      this.emit("unknown", { command: cmdName, sessionId: ctx.sessionId });
      return { matched: false };
    }

    if (!this.checkPlatform(ctx, cmd)) {
      this.emit("platform_restricted", { command: cmd.name, sessionId: ctx.sessionId, platform: ctx.platform });
      return { matched: true, error: new Error("Command not available on this platform") };
    }

    const perm = this.checkPermissions(ctx, cmd);
    if (!perm.ok) {
      this.emit("permission_denied", { command: cmd.name, sessionId: ctx.sessionId, reason: perm.reason });
      return { matched: true, error: new Error(perm.reason || "permission denied") };
    }

    const cd = this.checkCooldown(ctx, cmd);
    if (!cd.ok) {
      this.emit("cooldown", { command: cmd.name, sessionId: ctx.sessionId, remaining: cd.remaining });
      return { matched: true, error: new Error(`Cooldown active, wait ${cd.remaining}s`) };
    }

    let index = 0;
    const runMiddleware = async (): Promise<unknown> => {
      if (index < this.middleware.length) {
        const mw = this.middleware[index++];
        return mw(ctx, runMiddleware);
      }
      return cmd.execute(ctx);
    };

    try {
      const result = await runMiddleware();
      this.emit("executed", { command: cmd.name, sessionId: ctx.sessionId });
      return { matched: true, result };
    } catch (e: any) {
      this.emit("command_error", { command: cmd.name, sessionId: ctx.sessionId, error: e });
      return { matched: true, error: e instanceof Error ? e : new Error(String(e)) };
    }
  }

  getPrefix(): string {
    return this.prefix;
  }

  getOwners(): string[] {
    return this.owners;
  }
}

export function createCommandRegistry(opts: CommandRegistryOptions = {}): CommandRegistry {
  return new CommandRegistry(opts);
}
