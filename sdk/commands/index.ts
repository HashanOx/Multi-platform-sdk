export { CommandRegistry, createCommandRegistry } from "./registry.js";
export {
  defineCommand,
  commandFromExport,
  buildNamedArgs,
  missingRequiredOptions,
  normalizeOption,
  normalizeOptionType,
  discordOptionType
} from "./define.js";
export type { DefineCommandInput, ExportCommandResult } from "./define.js";
export type { ParsedCommand, HelpOptions } from "./registry.js";
export { CommandLoader, createCommandLoader } from "./loader.js";
export type { CommandLoaderOptions, LoadedFileInfo } from "./loader.js";
export type {
  CommandContext,
  CommandDefinition,
  CommandCategory,
  CommandMiddleware,
  CommandRegistryOptions,
  CommandMatch,
  CommandPlatform,
  CommandOption
} from "./types.js";
export {
  toSyncCommands,
  toTelegramCommands,
  toDiscordCommands,
  toGenericCommands,
  isSyncableCommand
} from "./sync.js";
export type { SyncCommand, SyncCommandsOptions, DiscordSyncOptions, SyncResult } from "./sync.js";
