import type {
  CommandContext,
  CommandDefinition,
  CommandMiddleware,
  CommandOption,
  CommandPlatform
} from "./types.js";

function asList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String).filter(Boolean);
  if (typeof value === "string" && value.trim()) return [value.trim()];
  return [];
}

function exportNames(m: Record<string, any>): string[] {
  const out: string[] = [];
  for (const value of [m.names, m.command, m.name]) {
    for (const name of asList(value)) if (!out.includes(name)) out.push(name);
  }
  return out;
}

const OPTION_TYPE_NAMES = ["string", "integer", "number", "boolean", "user", "channel"] as const;
type OptionTypeName = (typeof OPTION_TYPE_NAMES)[number];

/** Normalize string or Discord numeric option types to a single name. */
export function normalizeOptionType(type: unknown): OptionTypeName {
  if (typeof type === "string") {
    const t = type.toLowerCase();
    if ((OPTION_TYPE_NAMES as readonly string[]).includes(t)) return t as OptionTypeName;
    return "string";
  }
  // Discord ApplicationCommandOptionType: 3 string, 4 integer, 5 boolean, 6 user, 7 channel
  if (type === 4) return "integer";
  if (type === 10) return "number";
  if (type === 5) return "boolean";
  if (type === 6) return "user";
  if (type === 7) return "channel";
  return "string";
}

/** Convert string/number option types to Discord's numeric option types. */
export function discordOptionType(type: unknown): number {
  const t = normalizeOptionType(type);
  if (t === "integer") return 4;
  if (t === "number") return 10;
  if (t === "boolean") return 5;
  if (t === "user") return 6;
  if (t === "channel") return 7;
  return 3;
}

export function normalizeOption(opt: CommandOption | Record<string, unknown>): CommandOption {
  const o = opt as Record<string, unknown>;
  const name = String(o.name || "").trim();
  if (!name) throw new Error("Command option requires a name");
  const type = normalizeOptionType(o.type);
  const out: CommandOption = {
    name,
    description: String(o.description ?? o.desc ?? name),
    type
  };
  if (o.required) out.required = true;
  if (Array.isArray(o.choices)) {
    out.choices = (o.choices as unknown[]).map((c) =>
      typeof c === "string" ? { name: c, value: c } : (c as { name: string; value: unknown })
    );
  }
  return out;
}

function coerceValue(opt: CommandOption, raw: unknown): unknown {
  if (raw === undefined || raw === null || raw === "") return raw;
  const type = normalizeOptionType(opt.type);
  if (type === "integer" || type === "number") {
    const n = Number(raw);
    if (!Number.isNaN(n)) return type === "integer" ? Math.trunc(n) : n;
  }
  if (type === "boolean") {
    if (typeof raw === "boolean") return raw;
    return /^(true|1|yes|on)$/i.test(String(raw));
  }
  if (Array.isArray(opt.choices) && opt.choices.length) {
    const hit = opt.choices.find((c) => {
      if (typeof c === "string") return c === String(raw);
      return String(c.value) === String(raw) || c.name === String(raw);
    });
    if (hit && typeof hit !== "string") return hit.value;
  }
  return raw;
}

/** Map positional args to the command's option schema (coercing numbers/booleans). */
export function buildNamedArgs(
  options: CommandOption[] | undefined,
  args: unknown[] | undefined
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const list = Array.isArray(options) ? options : [];
  const argv = Array.isArray(args) ? args : [];
  for (let i = 0; i < list.length; i++) {
    const opt = list[i];
    if (!opt || !opt.name) continue;
    if (i < argv.length && argv[i] !== undefined) out[opt.name] = coerceValue(opt, argv[i]);
  }
  return out;
}

/** Names of required options that are missing or empty. */
export function missingRequiredOptions(
  options: CommandOption[] | undefined,
  named: Record<string, unknown> | undefined
): string[] {
  const list = Array.isArray(options) ? options : [];
  if (!list.length) return [];
  const values = named || {};
  return list
    .filter((o) => o && o.required)
    .filter((o) => values[o.name] === undefined || values[o.name] === null || values[o.name] === "")
    .map((o) => o.name);
}

export interface DefineCommandInput {
  name?: string | string[];
  names?: string | string[];
  command?: string | string[];
  description?: string;
  desc?: string;
  help?: string;
  usage?: string;
  use?: string;
  category?: string;
  tags?: string | string[];
  platform?: CommandPlatform | CommandPlatform[];
  aliases?: string[];
  ownerOnly?: boolean;
  owner?: boolean;
  premium?: boolean;
  admin?: boolean;
  permissions?: string[];
  groupOnly?: boolean;
  group?: boolean;
  privateOnly?: boolean;
  private?: boolean;
  botAdminOnly?: boolean;
  botAdmin?: boolean;
  registeredOnly?: boolean;
  reg?: boolean;
  cooldown?: number;
  hidden?: boolean;
  options?: Array<CommandOption | Record<string, unknown>>;
  middleware?: CommandMiddleware[];
  execute?: (ctx: CommandContext) => unknown | Promise<unknown>;
  run?: (ctx: CommandContext) => unknown | Promise<unknown>;
  /** Ignored legacy flags accepted for migration. */
  rowner?: boolean;
  limit?: boolean | number;
  wait?: boolean;
  example?: string;
  [key: string]: unknown;
}

function usageFromOptions(name: string, options: CommandOption[]): string {
  if (!options.length) return name;
  return (
    name +
    " " +
    options
      .map((o) => (o.required ? `<${o.name}>` : `[${o.name}]`))
      .join(" ")
  );
}

/**
 * Modern equivalent of v1 `define()` / `defineBot()`: builds a
 * `CommandDefinition` from a forgiving v1-style input object.
 */
export function defineCommand(input: DefineCommandInput = {}): CommandDefinition {
  const source = input.names ?? input.name ?? input.command;
  const names = asList(source);
  if (typeof input.name === "string" && !names.includes(input.name)) names.unshift(input.name);
  if (!names.length) throw new Error("defineCommand requires a name");
  const name = names[0];
  const aliases = [
    ...new Set(
      [...(input.aliases || []).map(String), ...names.slice(1), ...asList(input.command)]
        .filter((a) => a && a !== name)
    )
  ];
  const options = Array.isArray(input.options) ? input.options.map(normalizeOption) : [];
  const description = input.description ?? input.help ?? input.desc;
  const usage = input.usage ?? input.use ?? (options.length ? usageFromOptions(name, options) : undefined);

  const ownerOnly = input.ownerOnly ?? input.owner ?? false;
  const permissions = [...new Set((input.permissions || []).map(String))];
  if (input.admin && !permissions.includes("admin")) permissions.push("admin");
  if (input.premium && !permissions.includes("premium")) permissions.push("premium");
  if (ownerOnly && !permissions.includes("owner")) permissions.push("owner");

  const groupOnly = input.groupOnly ?? input.group ?? false;
  const privateOnly = input.privateOnly ?? input.private ?? false;
  const botAdminOnly = input.botAdminOnly ?? input.botAdmin ?? false;
  const registeredOnly = input.registeredOnly ?? input.reg ?? false;

  const category =
    input.category ||
    (Array.isArray(input.tags) ? String(input.tags[0] || "") : input.tags ? String(input.tags) : "") ||
    undefined;

  const execute =
    input.execute ||
    (typeof input.run === "function" ? (ctx: CommandContext) => input.run!(ctx) : undefined);
  if (typeof execute !== "function") {
    throw new Error(`Command "${name}" must define an execute or run handler`);
  }

  const def: CommandDefinition = {
    name,
    ...(aliases.length ? { aliases } : {}),
    ...(description ? { description } : {}),
    ...(usage ? { usage } : {}),
    ...(category ? { category } : {}),
    platform: input.platform || "all",
    ...(ownerOnly ? { ownerOnly: true } : {}),
    ...(permissions.length ? { permissions } : {}),
    ...(options.length ? { options } : {}),
    ...(groupOnly ? { groupOnly: true } : {}),
    ...(privateOnly ? { privateOnly: true } : {}),
    ...(botAdminOnly ? { botAdminOnly: true } : {}),
    ...(registeredOnly ? { registeredOnly: true } : {}),
    ...(input.cooldown ? { cooldown: Number(input.cooldown) } : {}),
    ...(input.hidden ? { hidden: true } : {}),
    ...(input.middleware?.length ? { middleware: input.middleware } : {}),
    execute
  };
  return def;
}

function adapterOf(ctx: CommandContext): any {
  return ctx.adapter || null;
}

function legacyExtra(ctx: CommandContext): Record<string, unknown> {
  const adapter = adapterOf(ctx);
  const conn = adapter && adapter.conn ? adapter.conn : null;
  return {
    conn,
    sock: (conn && conn.sock) || conn || (adapter && (adapter.botInstance || adapter.clientInstance)) || null,
    args: ctx.args,
    command: ctx.command.name,
    text: ctx.message.text,
    named: ctx.named,
    reply: ctx.reply,
    ctx
  };
}

function legacyPlatformHandler(mod: Record<string, any>, platform: string): any {
  const short = platform === "whatsapp" ? "wa" : platform === "telegram" ? "tg" : "dc";
  const holder = mod[platform] || mod[short];
  return holder && typeof holder.run === "function" ? holder : null;
}

function fakeDiscordInteraction(ctx: CommandContext, mod: Record<string, any>): Record<string, unknown> {
  const raw = ctx.raw && typeof ctx.raw === "object" ? (ctx.raw as Record<string, unknown>) : {};
  if (typeof (raw as any).reply === "function" && (raw as any).options && (raw as any).user) return raw;
  const data = (Array.isArray(mod.options) ? mod.options : [])
    .map((o: any) => ({ name: o.name, type: o.type || 3, value: ctx.named[o.name] }))
    .filter((o: any) => o.value !== undefined && o.value !== "");
  return {
    ...raw,
    user: { id: ctx.sender.id, username: ctx.sender.username || ctx.sender.name, bot: false },
    options: { data },
    reply: (content: unknown, extra?: unknown) => ctx.reply(content, extra),
    editReply: (content: unknown) => ctx.edit(content),
    followUp: (content: unknown) => ctx.send(content)
  };
}

export interface ExportCommandResult {
  command: CommandDefinition;
  category: string;
}

/**
 * Build a `CommandDefinition` from a loaded plugin module. Supports:
 * - modern command files (`{ name, execute, ... }` / `defineCommand(...)`),
 * - v1 `define()` plugin objects (unified `run(DefineContext)` + handlers),
 * - v1 `defineBot()` plugin objects (`__unified`, gates, options),
 * - plain v1 plugin files (`{ name, command, run(m, extra) }` or platform handlers).
 */
export function commandFromExport(
  mod: unknown,
  fallbackName?: string
): ExportCommandResult | null {
  if (!mod || typeof mod !== "object") return null;
  const m = mod as Record<string, any>;

  // v1 defineBot() output: platform-specific raw execution.
  if (m.__unified === true && typeof m.execute === "function") {
    const names = exportNames(m);
    const category = String(
      (Array.isArray(m.tags) ? m.tags[0] : m.tags) || m.category || "misc"
    );
    const execute = async (ctx: CommandContext): Promise<unknown> => {
      if (ctx.platform === "whatsapp") return m.run(ctx.raw, legacyExtra(ctx));
      if (ctx.platform === "telegram") return m.run(ctx.raw, ctx.args);
      return m.execute(fakeDiscordInteraction(ctx, m));
    };
    const command = defineCommand({
      names: names.length ? names : [fallbackName || "unnamed"],
      description: m.description || m.help,
      category,
      options: Array.isArray(m.options) ? m.options : undefined,
      ownerOnly: !!m.owner,
      admin: !!m.admin,
      premium: !!m.premium,
      groupOnly: !!m.group,
      privateOnly: !!m.private,
      botAdminOnly: !!m.botAdmin,
      registeredOnly: !!m.reg,
      cooldown: Number(m.cooldown) || 0,
      hidden: !!m.hidden,
      execute
    });
    return { command, category };
  }

  // Modern single-command module: `{ name, execute }` or `defineCommand()` output.
  if (typeof m.execute === "function") {
    const names = exportNames(m);
    const command = defineCommand({
      ...m,
      names: names.length ? names : [fallbackName || "unnamed"],
      execute: m.execute
    });
    const category = String(
      command.category || (Array.isArray(m.tags) ? m.tags[0] : m.tags) || "misc"
    );
    return { command, category };
  }

  // v1 define() output: has a unified run(DefineContext) and/or platform handlers.
  const hasPlatformHandlers = !!(
    m.whatsapp ||
    m.telegram ||
    m.discord ||
    m.wa ||
    m.tg ||
    m.dc
  );
  const names = exportNames(m);
  if (!names.length && fallbackName) names.push(String(fallbackName));
  if (!names.length) return null;
  const category = String(
    (Array.isArray(m.tags) ? m.tags[0] : m.tags) || m.category || "misc"
  );

  if (hasPlatformHandlers && typeof m.run === "function") {
    const execute = async (ctx: CommandContext): Promise<unknown> =>
      m.run({
        platform: ctx.platform,
        text: ctx.args.join(" "),
        args: ctx.args,
        named: ctx.named,
        user: { id: ctx.sender.id, name: ctx.sender.username || ctx.sender.name },
        command: ctx.command.name,
        chat: ctx.chat,
        sender: ctx.sender,
        reply: (msg: unknown, opts?: unknown) => ctx.reply(msg, opts),
        raw: ctx.raw,
        ctx
      });
    const command = defineCommand({
      names,
      description: m.description || m.help,
      category,
      options: Array.isArray(m.options) ? m.options : undefined,
      ownerOnly: !!m.owner,
      admin: !!m.admin,
      premium: !!m.premium,
      groupOnly: !!m.group,
      privateOnly: !!m.private,
      botAdminOnly: !!m.botAdmin,
      registeredOnly: !!m.reg,
      cooldown: Number(m.cooldown) || 0,
      hidden: !!m.hidden,
      execute
    });
    return { command, category };
  }

  // Plain legacy plugin file: `{ name, command, description, run(m, extra) }`
  // or platform-specific handlers `{ telegram: { run(ctx) }, ... }`.
  if (typeof m.run === "function" || hasPlatformHandlers) {
    const execute = async (ctx: CommandContext): Promise<unknown> => {
      const handler = legacyPlatformHandler(m, ctx.platform);
      if (handler) return handler.run(ctx.raw, legacyExtra(ctx));
      if (typeof m.run === "function") return m.run(ctx.raw, legacyExtra(ctx));
      return undefined;
    };
    const command = defineCommand({
      names,
      description: m.description || m.help || m.desc,
      category,
      usage: m.use || m.usage,
      options: Array.isArray(m.options) ? m.options : undefined,
      ownerOnly: !!m.owner,
      admin: !!m.admin,
      premium: !!m.premium,
      groupOnly: !!m.group,
      privateOnly: !!m.private,
      botAdminOnly: !!m.botAdmin,
      registeredOnly: !!m.reg,
      cooldown: Number(m.cooldown) || 0,
      hidden: !!m.hidden,
      execute
    });
    return { command, category };
  }
  return null;
}
