import type { CommandDefinition } from "./types.js";
import type { SessionPlatform } from "../session-types.js";
export interface SyncCommandOption {
    name: string;
    description: string;
    type: number;
    required?: boolean;
    choices?: Array<{
        name: string;
        value: string | number;
    }>;
}
/** A command reduced to what platform command menus need. */
export interface SyncCommand {
    name: string;
    description: string;
    /** Discord slash command options (from `CommandDefinition.options`). */
    options?: SyncCommandOption[];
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
export declare const TELEGRAM_COMMAND_RE: RegExp;
export declare const DISCORD_COMMAND_RE: RegExp;
export declare const GENERIC_COMMAND_RE: RegExp;
export declare function isSyncableCommand(cmd: CommandDefinition, platform: SessionPlatform, opts?: SyncCommandsOptions): boolean;
export declare function toTelegramCommands(commands: CommandDefinition[], opts?: SyncCommandsOptions): SyncCommand[];
export declare function toDiscordCommands(commands: CommandDefinition[], opts?: SyncCommandsOptions): SyncCommand[];
/**
 * Convert registry command definitions to the generic `{ name, description }`
 * menu payload used for custom platform adapters.
 */
export declare function toGenericCommands(commands: CommandDefinition[], platform: SessionPlatform, opts?: SyncCommandsOptions): SyncCommand[];
/** Convert registry command definitions to the payload for a platform's command menu. */
export declare function toSyncCommands(commands: CommandDefinition[], platform: SessionPlatform, opts?: SyncCommandsOptions): SyncCommand[];
