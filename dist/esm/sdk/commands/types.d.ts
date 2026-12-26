import type { PlatformAdapter, SessionPlatform } from "../session-types.js";
import type { IncomingMedia, DownloadedMedia } from "../message.js";
import type { Interaction } from "../interactions.js";
import type { UnifiedModal } from "../content.js";
/** `"all"` restricts nothing; any registered platform name is also accepted. */
export type CommandPlatform = "all" | SessionPlatform | (string & {});
/** Argument schema for a command (also used for Discord slash options). */
export interface CommandOption {
    name: string;
    description?: string;
    type?: "string" | "integer" | "number" | "boolean" | "user" | "channel" | number;
    required?: boolean;
    choices?: Array<string | {
        name: string;
        value: unknown;
    }>;
}
export interface CommandContext {
    platform: CommandPlatform;
    sessionId: string;
    accountId: string;
    sender: {
        id: string;
        name: string;
        username?: string;
    };
    chat: {
        id: string;
        type: "private" | "group" | "channel";
        name?: string;
    };
    message: {
        id: string;
        text: string;
        timestamp: number;
        raw: unknown;
    };
    args: string[];
    /** Positional args mapped to the command's `options` schema (or Discord named options). */
    named: Record<string, unknown>;
    command: {
        name: string;
        aliases: string[];
    };
    prefix: string;
    reply: (content: unknown, opts?: unknown) => Promise<unknown>;
    send: (content: unknown, opts?: unknown) => Promise<unknown>;
    react: (emoji: string) => Promise<unknown>;
    delete: (messageId?: string) => Promise<unknown>;
    /** Edit a previously sent message (defaults to the last message sent to this chat). */
    edit: (content: unknown, opts?: unknown) => Promise<unknown>;
    /** Show a typing indicator; refreshes until `durationMs` elapses when given. */
    typing: (durationMs?: number) => Promise<unknown>;
    /** Mark the incoming message as read (best-effort). */
    read: () => Promise<unknown>;
    /** Forward the incoming message to another chat. */
    forward: (chatId: string) => Promise<unknown>;
    /** Incoming media metadata (when the message carries an attachment). */
    media?: IncomingMedia;
    /** Download incoming media (null when the message has none). */
    download?: () => Promise<DownloadedMedia | null>;
    /** True when the bot itself has admin rights in the chat (set when `botAdminOnly` is checked). */
    botAdmin?: boolean;
    /** Unified interaction carried by this message (buttons/selects/modals). */
    interaction?: Interaction;
    /** Open a modal/form when the platform supports it (Discord gateway). */
    showModal?: (modal: UnifiedModal) => Promise<unknown>;
    /** Pre-computed registration flag used by `registeredOnly` commands. */
    registered?: boolean;
    /** Session adapter handling this message (for platform-specific helpers). */
    adapter?: PlatformAdapter | null;
    raw: unknown;
}
export interface CommandDefinition {
    name: string;
    aliases?: string[];
    description?: string;
    usage?: string;
    category?: string;
    platform?: CommandPlatform | CommandPlatform[];
    ownerOnly?: boolean;
    permissions?: string[];
    /** Argument schema (exposed as `ctx.named`; also synced to Discord slash options). */
    options?: CommandOption[];
    /** Only run in group/channel chats. */
    groupOnly?: boolean;
    /** Only run in private chats. */
    privateOnly?: boolean;
    /** Only run when the bot is a chat admin (uses adapter.isBotAdmin when available). */
    botAdminOnly?: boolean;
    /** Only run when the registry `isRegistered` hook (or `ctx.registered`) accepts the sender. */
    registeredOnly?: boolean;
    /** Per-user cooldown in seconds. */
    cooldown?: number;
    hidden?: boolean;
    middleware?: CommandMiddleware[];
    execute: (ctx: CommandContext) => Promise<unknown> | unknown;
}
export interface CommandCategory {
    category: string;
    description?: string;
    commands: CommandDefinition[];
}
export type CommandMiddleware = (ctx: CommandContext, next: () => Promise<unknown>) => Promise<unknown>;
export interface CommandRegistryOptions {
    prefix?: string;
    owners?: string[];
    admins?: string[];
    premium?: string[];
    cooldowns?: Map<string, number>;
    /** Hook used by `registeredOnly` commands (e.g. check your user database). */
    isRegistered?: (ctx: CommandContext) => boolean | Promise<boolean>;
}
export interface CommandMatch {
    command: CommandDefinition;
    category: string;
}
