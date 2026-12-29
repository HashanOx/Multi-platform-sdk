import type { CommandDefinition, CommandOption } from "./types.js";
import type { SessionPlatform } from "../session-types.js";
import { discordOptionType } from "./define.js";

export interface SyncCommandOption {
  name: string;
  description: string;
  type: number;
  required?: boolean;
  choices?: Array<{ name: string; value: string | number }>;
}

/** A command reduced to what platform command menus need. */
export interface SyncCommand {
  name: string;
  description: string;
  /** Discord slash command options (from `CommandDefinition.options`). */
  options?: SyncCommandOption[];
}

function toDiscordOptions(options: CommandOption[] | undefined): SyncCommandOption[] {
  if (!Array.isArray(options) || !options.length) return [];
  const out: SyncCommandOption[] = [];
  for (const opt of options.slice(0, 25)) {
    if (!opt || !opt.name) continue;
    const name = String(opt.name)
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, "_")
      .slice(0, 32);
    if (!name) continue;
    const item: SyncCommandOption = {
      name,
      description: String(opt.description || opt.name).slice(0, 100),
      type: discordOptionType(opt.type)
    };
    if (opt.required) item.required = true;
    if (Array.isArray(opt.choices) && opt.choices.length) {
      const choices = opt.choices
        .slice(0, 25)
        .map((c) =>
          typeof c === "string"
            ? { name: String(c).slice(0, 100), value: c }
            : { name: String(c.name).slice(0, 100), value: c.value as string | number }
        )
        .filter((c) => typeof c.value === "string" || typeof c.value === "number");
      if (choices.length) item.choices = choices;
    }
    out.push(item);
  }
  return out;
}

export interface SyncCommandsOptions {
  /** Include commands marked `hidden: true` (default false). */
  includeHidden?: boolean;
  /** Include commands marked `ownerOnly: true` (default false). */
  includeOwnerOnly?: boolean;
  /** Restrict to specific platforms (default: all sessions). */
  platforms?: SessionPlatform[];
  /** Discord: register commands for these guild ids instead of globally. */
  guildIds?: string | string[];
  /** Discord: explicit application id (needed in webhook mode). */
  applicationId?: string;
  /**
   * Discord: when no `guildIds` are given and the bot is in a small number of
   * guilds, register per-guild commands (and clear the global list) so the
   * slash-command picker updates immediately instead of waiting for Discord's
   * global command propagation. Set to `false` to force global commands.
   */
  autoGuildSync?: boolean;
}

export interface DiscordSyncOptions {
  guildIds?: string | string[];
  applicationId?: string;
  autoGuildSync?: boolean;
}

export interface DiscordSyncResult {
  count: number;
  /** Where the commands were registered. */
  scope?: "global" | "guild";
  /** Number of guilds registered when `scope` is `guild`. */
  guilds?: number;
  /** Non-fatal note, e.g. guild registration failed and fell back to global. */
  warning?: string;
}

export interface SyncResult {
  sessionId: string;
  platform: SessionPlatform;
  ok: boolean;
  count?: number;
  error?: string;
  warning?: string;
}

export const TELEGRAM_COMMAND_RE = /^[a-z0-9_]{1,32}$/;
export const DISCORD_COMMAND_RE = /^[a-z0-9_-]{1,32}$/;
export const GENERIC_COMMAND_RE = /^[a-z0-9_-]{1,64}$/;

export function isSyncableCommand(
  cmd: CommandDefinition,
  platform: SessionPlatform,
  opts: SyncCommandsOptions = {}
): boolean {
  if (!cmd || !cmd.name) return false;
  if (cmd.hidden && !opts.includeHidden) return false;
  if (cmd.ownerOnly && !opts.includeOwnerOnly) return false;
  const p = cmd.platform;
  if (p) {
    const list = Array.isArray(p) ? p : [p];
    if (!list.includes("all") && !list.includes(platform)) return false;
  }
  return true;
}

function descriptionOf(cmd: CommandDefinition): string {
  const d = String(cmd.description || cmd.usage || cmd.name || "").trim();
  return d || String(cmd.name);
}

export function toTelegramCommands(commands: CommandDefinition[], opts: SyncCommandsOptions = {}): SyncCommand[] {
  const seen = new Set<string>();
  const out: SyncCommand[] = [];
  for (const cmd of commands || []) {
    if (!isSyncableCommand(cmd, "telegram", opts)) continue;
    const name = String(cmd.name).toLowerCase();
    if (!TELEGRAM_COMMAND_RE.test(name) || seen.has(name)) continue;
    seen.add(name);
    out.push({ name, description: descriptionOf(cmd).slice(0, 256) });
    if (out.length >= 100) break;
  }
  return out;
}

export function toDiscordCommands(commands: CommandDefinition[], opts: SyncCommandsOptions = {}): SyncCommand[] {
  const seen = new Set<string>();
  const out: SyncCommand[] = [];
  for (const cmd of commands || []) {
    if (!isSyncableCommand(cmd, "discord", opts)) continue;
    const name = String(cmd.name).toLowerCase();
    if (!DISCORD_COMMAND_RE.test(name) || seen.has(name)) continue;
    seen.add(name);
    const desc = descriptionOf(cmd);
    const options = toDiscordOptions(cmd.options);
    out.push({ name, description: (desc || name).slice(0, 100), ...(options.length ? { options } : {}) });
    if (out.length >= 100) break;
  }
  return out;
}

/**
 * Convert registry command definitions to the generic `{ name, description }`
 * menu payload used for custom platform adapters.
 */
export function toGenericCommands(
  commands: CommandDefinition[],
  platform: SessionPlatform,
  opts: SyncCommandsOptions = {}
): SyncCommand[] {
  const seen = new Set<string>();
  const out: SyncCommand[] = [];
  for (const cmd of commands || []) {
    if (!isSyncableCommand(cmd, platform, opts)) continue;
    const name = String(cmd.name).toLowerCase();
    if (!GENERIC_COMMAND_RE.test(name) || seen.has(name)) continue;
    seen.add(name);
    out.push({ name, description: descriptionOf(cmd).slice(0, 256) });
    if (out.length >= 100) break;
  }
  return out;
}

/** Convert registry command definitions to the payload for a platform's command menu. */
export function toSyncCommands(
  commands: CommandDefinition[],
  platform: SessionPlatform,
  opts: SyncCommandsOptions = {}
): SyncCommand[] {
  if (platform === "telegram") return toTelegramCommands(commands, opts);
  if (platform === "discord") return toDiscordCommands(commands, opts);
  // WhatsApp has no slash-command menu; custom platforms receive generic menus.
  if (platform === "whatsapp") return [];
  return toGenericCommands(commands, platform, opts);
}
