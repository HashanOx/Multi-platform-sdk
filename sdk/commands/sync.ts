import type { CommandDefinition } from "./types.js";
import type { SessionPlatform } from "../session-types.js";

/** A command reduced to what platform command menus need. */
export interface SyncCommand {
  name: string;
  description: string;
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
}

export interface DiscordSyncOptions {
  guildIds?: string | string[];
  applicationId?: string;
}

export interface SyncResult {
  sessionId: string;
  platform: SessionPlatform;
  ok: boolean;
  count?: number;
  error?: string;
}

export const TELEGRAM_COMMAND_RE = /^[a-z0-9_]{1,32}$/;
export const DISCORD_COMMAND_RE = /^[a-z0-9_-]{1,32}$/;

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
    out.push({ name, description: (desc || name).slice(0, 100) });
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
  return [];
}
