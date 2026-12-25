import type { CommandContext, CommandDefinition, CommandMiddleware, CommandOption, CommandPlatform } from "./types.js";
declare const OPTION_TYPE_NAMES: readonly ["string", "integer", "number", "boolean", "user", "channel"];
type OptionTypeName = (typeof OPTION_TYPE_NAMES)[number];
/** Normalize string or Discord numeric option types to a single name. */
export declare function normalizeOptionType(type: unknown): OptionTypeName;
/** Convert string/number option types to Discord's numeric option types. */
export declare function discordOptionType(type: unknown): number;
export declare function normalizeOption(opt: CommandOption | Record<string, unknown>): CommandOption;
/** Map positional args to the command's option schema (coercing numbers/booleans). */
export declare function buildNamedArgs(options: CommandOption[] | undefined, args: unknown[] | undefined): Record<string, unknown>;
/** Names of required options that are missing or empty. */
export declare function missingRequiredOptions(options: CommandOption[] | undefined, named: Record<string, unknown> | undefined): string[];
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
/**
 * Modern equivalent of v1 `define()` / `defineBot()`: builds a
 * `CommandDefinition` from a forgiving v1-style input object.
 */
export declare function defineCommand(input?: DefineCommandInput): CommandDefinition;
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
export declare function commandFromExport(mod: unknown, fallbackName?: string): ExportCommandResult | null;
export {};
