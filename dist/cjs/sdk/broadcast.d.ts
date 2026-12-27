import { EventEmitter } from "node:events";
import type { PlatformAdapter, SessionInfo, SessionPlatform } from "./session-types.js";
import type { Logger } from "./logger.js";
export interface BroadcastRecipient {
    platform: SessionPlatform;
    /** Platform chat id (Telegram chat id, Discord channel id, WhatsApp jid). */
    chatId: string;
    /** Account id of the session to send from (optional when one session exists). */
    accountId?: string;
    /** Explicit session id (`platform:accountId`), overrides `accountId`. */
    sessionId?: string;
    /** Available as `{name}` in message templates. */
    name?: string;
    /** Extra template variables. */
    vars?: Record<string, string>;
}
export interface BroadcastMessage {
    /** Text template; supports `{name}`, `{chatId}`, `{platform}`, `{key}` and `vars`. */
    text?: string;
    /** Raw content passed to `adapter.sendMessage` as-is (objects are not templated). */
    content?: unknown;
    /** Full custom renderer; takes precedence over `text`/`content`. */
    render?: (recipient: BroadcastRecipient) => unknown | Promise<unknown>;
}
export interface BroadcastItemResult {
    platform: SessionPlatform;
    chatId: string;
    sessionId?: string;
    status: "sent" | "failed" | "skipped";
    attempts: number;
    messageId?: string | null;
    error?: string;
    reason?: string;
    /** True when the item was already completed in a previous (resumed) run. */
    resumed?: boolean;
}
export interface BroadcastProgress {
    index: number;
    total: number;
    result: BroadcastItemResult;
    sent: number;
    failed: number;
    skipped: number;
}
export interface BroadcastResult {
    total: number;
    sent: number;
    failed: number;
    skipped: number;
    results: BroadcastItemResult[];
    startedAt: number;
    finishedAt: number;
    durationMs: number;
    /** Job id (use with `stateFile` + `resume: true` to continue after a crash). */
    jobId: string;
}
export interface BroadcastOptions {
    /** Global messages per second (default 5; 0 disables throttling). */
    ratePerSecond?: number;
    /** Per-platform messages per second; overrides the global rate for that platform. */
    platformRateLimits?: Partial<Record<SessionPlatform, number>>;
    /** Parallel workers (default 1). Throttling still applies across workers. */
    concurrency?: number;
    /** Retries per recipient after the first failure (default 2). */
    maxRetries?: number;
    /** Base retry delay in ms, doubled each attempt (default 500). */
    retryDelayMs?: number;
    /** Stop processing recipients after the first failure. */
    stopOnError?: boolean;
    /** Drop duplicate `platform:chatId` recipients (default true). */
    dedupe?: boolean;
    /** JSON file used to persist opt-outs across restarts. */
    optOutFile?: string;
    /** Extra opt-out message patterns (defaults: `/stop`, `/unsubscribe`, `stop`). */
    optOutPatterns?: RegExp[];
    /** Called after every recipient is processed. */
    onProgress?: (progress: BroadcastProgress) => void;
    /** Checkpoint file: records per-recipient results so a job can be resumed. */
    stateFile?: string;
    /** Continue a previous job recorded in `stateFile` (skips already-completed chats). */
    resume?: boolean;
    /** Explicit job id (default generated). */
    jobId?: string;
    /** Optional structured logger. */
    logger?: Logger;
    /** Called when an opt-out or checkpoint file cannot be read or written. */
    onStorageError?: (error: unknown, info: {
        kind: "optout" | "checkpoint";
        action: "load" | "save";
        file: string;
    }) => void;
}
/** Anything bot-shaped: `HashanBot`, or a stub with `getSession` / `listSessions`. */
export interface BroadcastBotLike {
    getSession(sessionId: string): PlatformAdapter | null;
    listSessions(): SessionInfo[];
    on?(event: string, listener: (...args: any[]) => void): unknown;
    off?(event: string, listener: (...args: any[]) => void): unknown;
}
/** True when a message text is an unsubscribe request. */
export declare function isOptOutMessage(text: unknown, patterns?: RegExp[]): boolean;
export declare function optOutKey(platform: string, chatId: string): string;
/**
 * Cross-platform broadcast engine with throttling (global + per-platform),
 * concurrency, retries, opt-outs, checkpoint/resume and per-recipient results.
 * Accepts unified rich content (`{ image, caption, buttons }`, etc.) as well as
 * plain strings.
 */
export declare class BroadcastEngine extends EventEmitter {
    readonly bot: BroadcastBotLike;
    private readonly opts;
    private optOuts;
    constructor(bot: BroadcastBotLike, opts?: BroadcastOptions);
    /** Emit without letting a user listener break broadcast internals. */
    private emitSafe;
    private storageError;
    private loadOptOuts;
    private saveOptOuts;
    /** Record an opt-out for a chat. Persisted immediately when `optOutFile` is set. */
    optOut(platform: SessionPlatform | string, chatId: string): string;
    /** Remove an opt-out. Returns true when one existed. */
    optIn(platform: SessionPlatform | string, chatId: string): boolean;
    isOptedOut(platform: SessionPlatform | string, chatId: string): boolean;
    getOptOuts(): string[];
    /**
     * Listen to incoming messages and opt chats out automatically when they send
     * `/stop`, `/unsubscribe` or `stop`. Returns an unsubscribe function.
     */
    attach(bot?: BroadcastBotLike): () => void;
    private resolveContent;
    private resolveSession;
    private loadCheckpoint;
    private saveCheckpoint;
    /**
     * Send one message to many recipients. Per-recipient failures never throw —
     * inspect the returned `results`.
     */
    broadcast(recipients: BroadcastRecipient[], message: string | BroadcastMessage, overrides?: BroadcastOptions): Promise<BroadcastResult>;
}
export declare function createBroadcastEngine(bot: BroadcastBotLike, opts?: BroadcastOptions): BroadcastEngine;
