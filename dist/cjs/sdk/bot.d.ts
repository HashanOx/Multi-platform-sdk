import { EventEmitter } from "node:events";
import { SessionManager } from "./session-manager.js";
import { CommandRegistry } from "./commands/registry.js";
import { CommandLoader } from "./commands/loader.js";
import type { LoadedFileInfo } from "./commands/loader.js";
import { PluginLoader } from "./plugins.js";
import type { WebhookRequest, WebhookResponse, WebhookServerOptions } from "./webhook.js";
import { BroadcastEngine } from "./broadcast.js";
import type { BroadcastOptions } from "./broadcast.js";
import { Logger } from "./logger.js";
import type { LogLevel, LogRecord } from "./logger.js";
import type { SyncCommandsOptions, SyncResult } from "./commands/sync.js";
import type { SessionPlatform, SessionStatus, SessionInfo, SessionOptions, SessionManagerOptions, PlatformAdapter, PlatformAdapterFactory } from "./session-types.js";
import type { CommandContext, CommandRegistryOptions } from "./commands/types.js";
import type { HelpOptions } from "./commands/registry.js";
import type { IncomingMessage } from "./message.js";
import type { Interaction } from "./interactions.js";
import { InteractionRouter } from "./interactions.js";
export interface PluginOptions {
    /** Directory containing drop-in plugin files (default: `./plugins`). */
    dir?: string;
    /** Hot-reload added/changed/removed plugin files (default: true when enabled). */
    watch?: boolean;
    /** Load plugins during `createBot()` (default: true). */
    autoLoad?: boolean;
    /** File extensions to load (default: `[".js", ".cjs"]`). */
    extensions?: string[];
    /** Max size per plugin file in bytes (default: 2 MiB, 0 disables). */
    maxFileSize?: number;
}
/** `true` loads `./plugins`, a string sets the directory, `false` disables plugins. */
export type PluginsOption = PluginOptions | string | boolean;
export interface BotPlugins {
    dir: string | null;
    enabled: boolean;
    loader: PluginLoader | null;
    load: () => {
        categories: number;
        commands: number;
    };
    reload: () => {
        categories: number;
        commands: number;
    };
    list: () => LoadedFileInfo[];
    stop: () => void;
}
export interface BotOptions {
    /** `dir` (or `directory`) is where per-session auth data is stored. */
    sessions?: SessionManagerOptions & {
        directory?: string;
    };
    commands?: CommandRegistryOptions & {
        dir?: string;
        watch?: boolean;
        syncOnStart?: boolean;
    };
    /** Drop-in plugins directory. Defaults to auto-loading `./plugins` when it exists. */
    plugins?: PluginsOption;
    /** Default command prefix (can also be set as `commands.prefix`). */
    prefix?: string;
    owners?: string[];
    admins?: string[];
    premium?: string[];
    onEvent?: (sessionId: string, event: string, data: unknown) => void;
    /** Structured logger (default: silent). */
    logger?: Logger;
    /** Shorthand: create a console logger at this level when `logger` is not set. */
    logLevel?: LogLevel;
    /** Custom sink for the logger created from `logLevel`. */
    logSink?: (record: LogRecord) => void;
    /** Call `syncCommands()` automatically after `start()` brings sessions online. */
    syncCommandsOnStart?: boolean;
    /** Max time (ms) to wait for in-flight commands during `shutdown()` (default `5000`). */
    shutdownTimeoutMs?: number;
}
export type AddSessionOptions = Omit<SessionOptions, "accountId"> & {
    accountId?: string;
    /** Alias for `accountId` (documented shorthand). */
    id?: string;
    /** Alias for `session_dir`. */
    auth?: string;
};
export interface PlatformHandle {
    add(opts: AddSessionOptions): Promise<PlatformAdapter>;
    start(ref?: string): Promise<void>;
    stop(ref?: string): Promise<boolean>;
    destroy(ref?: string): Promise<boolean>;
    restart(ref?: string): Promise<void>;
    get(ref: string): PlatformAdapter | null;
    status(ref: string): SessionStatus | null;
    list(): SessionInfo[];
}
export interface BotCommands {
    registry: CommandRegistry;
    loader: CommandLoader;
    load: (dir?: string) => {
        categories: number;
        commands: number;
    };
    reload: () => {
        categories: number;
        commands: number;
    };
    register: (cmd: any, category: string) => void;
    registerCategory: (cat: any) => void;
    unregister: (name: string) => boolean;
    get: (name: string) => any;
    list: () => any[];
    use: (mw: any) => void;
    parse: (text: unknown, prefix?: string) => ReturnType<CommandRegistry["parse"]>;
    help: (opts?: HelpOptions) => string;
    setPrefix: (prefix: string) => void;
    getPrefix: () => string;
    /** Push the registry to platform command menus (Telegram setMyCommands, Discord slash commands). */
    sync: (opts?: SyncCommandsOptions) => Promise<SyncResult[]>;
}
/** Typed payloads for `bot.on(...)` events (unknown events stay untyped). */
export interface BotEvents {
    message: IncomingMessage;
    interaction: Interaction;
    command: {
        command: string;
        resolved: string;
        ctx: CommandContext;
        result: {
            matched: boolean;
            result?: unknown;
            error?: Error;
        };
        durationMs: number;
    };
    "command:executed": {
        command: string;
        resolved: string;
        ctx: CommandContext;
        result: unknown;
        durationMs: number;
    };
    "command:error": {
        command: string;
        resolved: string;
        ctx: CommandContext;
        error: Error;
        durationMs: number;
    };
    "command:duration": {
        command: string;
        resolved: string;
        platform: string;
        sessionId: string;
        durationMs: number;
    };
    unknown: {
        command: string;
        ctx: CommandContext;
        durationMs: number;
    };
    "commands:loaded": {
        category: string;
        count: number;
    };
    "commands:error": {
        file: string;
        error: string;
    };
    "plugins:loaded": {
        category: string;
        count: number;
    };
    "plugins:error": {
        file: string;
        error: string;
    };
    "webhook:listening": {
        port: number;
        host: string;
        basePath: string;
    };
    "session:prepare": {
        sessionId: string;
        platform?: string;
        display?: string;
        message?: string;
        code?: string;
        qr?: string;
        number?: string;
    };
    "session:reconnect": {
        sessionId: string;
        state: "scheduled" | "attempt" | "recovered" | "exhausted";
        attempt?: number;
        attempts?: number;
        delayMs?: number;
        reason?: string;
    };
    shutdown: ShutdownInfo;
    "bot:error": {
        error: Error;
    };
    error: Error;
    [event: string]: unknown;
}
export interface BotMetrics {
    startedAt: number;
    messagesReceived: number;
    commandsExecuted: number;
    commandErrors: number;
    unknownCommands: number;
    webhookRequests: number;
    errors: number;
}
export interface ShutdownInfo {
    drained: boolean;
    activeDispatches: number;
}
export interface BotHealth {
    ok: boolean;
    status: "idle" | "running" | "degraded";
    version: string;
    startedAt: number;
    uptimeMs: number;
    sessions: {
        total: number;
        online: number;
        byStatus: Record<string, number>;
        list: SessionInfo[];
    };
    commands: {
        total: number;
        categories: number;
    };
    webhook: {
        listening: boolean;
    };
    memory: {
        rss: number;
        heapUsed: number;
        heapTotal: number;
    };
    metrics: Omit<BotMetrics, "startedAt">;
}
export declare class HashanBot extends EventEmitter {
    readonly session: SessionManager;
    readonly commands: BotCommands;
    readonly plugins: BotPlugins;
    readonly whatsapp: PlatformHandle;
    readonly telegram: PlatformHandle;
    readonly discord: PlatformHandle;
    readonly interactions: InteractionRouter;
    readonly logger: Logger;
    readonly startedAt: number;
    private shuttingDown;
    private webhookServer;
    private autoSyncOnStart;
    private counters;
    private shutdownTimeoutMs;
    private shutdownPromise;
    private activeDispatches;
    private drainWaiters;
    private customHandles;
    constructor(opts?: BotOptions);
    on<K extends keyof BotEvents>(event: K, listener: (payload: BotEvents[K]) => void): this;
    on(event: string | symbol, listener: (...args: any[]) => void): this;
    once<K extends keyof BotEvents>(event: K, listener: (payload: BotEvents[K]) => void): this;
    once(event: string | symbol, listener: (...args: any[]) => void): this;
    off<K extends keyof BotEvents>(event: K, listener: (payload: BotEvents[K]) => void): this;
    off(event: string | symbol, listener: (...args: any[]) => void): this;
    emit<K extends keyof BotEvents>(event: K, payload: BotEvents[K]): boolean;
    emit(event: string | symbol, ...args: any[]): boolean;
    private emitSafe;
    private safeError;
    private createPlatformHandle;
    /**
     * Handle for any platform, including custom ones registered with
     * `bot.registerPlatform()` / `sessions.customPlatforms`.
     */
    platform(name: SessionPlatform): PlatformHandle;
    /** Register a custom platform adapter factory (see `SessionManager#registerPlatform`). */
    registerPlatform(name: string, factory: PlatformAdapterFactory): this;
    private addSession;
    private resolveRef;
    /** Dispatch a unified interaction to the interaction router and emit it to listeners. */
    dispatchInteraction(interaction: Interaction): Promise<{
        matched: boolean;
        result?: unknown;
        error?: Error;
    }>;
    /** Dispatch a normalized incoming message through the command registry. */
    dispatch(msg: IncomingMessage): Promise<{
        matched: boolean;
        result?: unknown;
        error?: Error;
    } | null>;
    private finishDispatch;
    /**
     * Wait for in-flight command dispatches to finish. Resolves `true` when all
     * drained in time, `false` when the timeout elapsed first.
     */
    drain(timeoutMs?: number): Promise<boolean>;
    private dispatchMessage;
    whatsappAdd(opts: AddSessionOptions): Promise<PlatformAdapter>;
    telegramAdd(opts: AddSessionOptions): Promise<PlatformAdapter>;
    discordAdd(opts: AddSessionOptions): Promise<PlatformAdapter>;
    start(sessionId?: string): Promise<void>;
    stop(sessionId: string): Promise<boolean>;
    destroy(sessionId: string): Promise<boolean>;
    restart(sessionId: string): Promise<void>;
    stopAll(): Promise<void>;
    destroyAll(): Promise<void>;
    shutdown(timeoutMs?: number): Promise<void>;
    /**
     * Start an HTTP server that receives platform webhooks and routes them to
     * the matching session adapter (`/webhooks/:platform/:accountId`, e.g.
     * `/webhooks/telegram/:accountId`, `/webhooks/discord/:accountId`, plus
     * `GET /webhooks/health` and `GET /webhooks/metrics`).
     */
    startWebhookServer(opts?: WebhookServerOptions): Promise<{
        port: number;
        host: string;
        basePath: string;
    }>;
    /** Stop the webhook HTTP server started by `startWebhookServer()`. */
    closeWebhookServer(): Promise<void>;
    /**
     * Handle one webhook request yourself (for Express/Fastify/other HTTP
     * frameworks). `req.url` must end with `/<platform>/:accountId`; for Discord
     * pass the raw body string so the signature can be verified.
     */
    handleWebhookRequest(req: WebhookRequest, opts?: WebhookServerOptions): Promise<WebhookResponse>;
    /**
     * Wire SIGINT/SIGTERM to graceful `shutdown()` (v1 Platform did this globally).
     * Returns an uninstall function.
     */
    installShutdownHandlers(signals?: NodeJS.Signals[]): () => void;
    /**
     * Modern replacement for the v1 runtime RAM watchdog: polls RSS and calls
     * `onLimit(rssMb)` (and emits `memory:limit`) whenever it reaches `limitMb`.
     * The timer is unref'd; returns a stop function.
     */
    watchMemory(opts: {
        limitMb: number;
        intervalMs?: number;
        onLimit?: (rssMb: number, limitMb: number) => void;
    }): () => void;
    /** Create a cross-platform broadcast engine bound to this bot. */
    createBroadcast(opts?: BroadcastOptions): BroadcastEngine;
    /**
     * Push the command registry to platform command menus: Telegram
     * `setMyCommands` and Discord application slash commands.
     */
    syncCommands(opts?: SyncCommandsOptions): Promise<SyncResult[]>;
    /** Snapshot of runtime counters. */
    metrics(): Omit<BotMetrics, "startedAt"> & {
        uptimeMs: number;
    };
    /** Health/status snapshot for monitoring endpoints (`GET /webhooks/health`). */
    health(): BotHealth;
    getStatus(sessionId: string): SessionStatus | null;
    getSession(sessionId: string): PlatformAdapter | null;
    listSessions(): SessionInfo[];
    recover(): Promise<{
        recovered: string[];
        failed: {
            sessionId: string;
            error: string;
        }[];
    }>;
}
/** @deprecated Use HashanBot. Kept as an alias for backward compatibility. */
export { HashanBot as AkanoBot };
export declare function createBot(opts?: BotOptions): HashanBot;
