import { EventEmitter } from "node:events";
import type { CommandContext, CommandDefinition, CommandCategory, CommandMiddleware, CommandRegistryOptions, CommandPlatform } from "./types.js";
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
export declare class CommandRegistry extends EventEmitter {
    private commands;
    private commandCategories;
    private categories;
    private aliases;
    private prefix;
    private owners;
    private admins;
    private premium;
    private isRegistered?;
    private cooldowns;
    private middleware;
    constructor(opts?: CommandRegistryOptions);
    setPrefix(prefix: string): void;
    getPrefix(): string;
    setOwners(owners: string[]): void;
    getOwners(): string[];
    use(middleware: CommandMiddleware): void;
    /**
     * Parse a message into a command + args.
     * Returns null when the text does not start with the prefix.
     */
    parse(text: unknown, prefix?: string): ParsedCommand | null;
    private safeEmit;
    register(command: CommandDefinition, category: string): void;
    registerCategory(cat: CommandCategory): void;
    unregister(name: string): boolean;
    /** Remove every command belonging to a category. Returns number removed. */
    unregisterCategory(category: string): number;
    get(name: string): CommandDefinition | null;
    resolveAlias(alias: string): string | null;
    listCommands(): CommandDefinition[];
    listCategories(): CommandCategory[];
    has(name: string): boolean;
    /** Find the registered command for a parsed command name (following aliases). */
    resolveCommand(name: string): CommandDefinition | null;
    /** Build a human-readable command list. */
    getHelp(opts?: HelpOptions): string;
    private checkPermissions;
    private checkCooldown;
    private checkPlatform;
    execute(ctx: CommandContext): Promise<{
        matched: boolean;
        result?: unknown;
        error?: Error;
    }>;
}
export declare function createCommandRegistry(opts?: CommandRegistryOptions): CommandRegistry;
