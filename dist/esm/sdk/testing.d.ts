import { BaseAdapter } from "./adapters/base.js";
import type { SessionPlatform } from "./session-types.js";
import type { IncomingMessage, PreParsedCommand } from "./message.js";
import type { Interaction, InteractionKind } from "./interactions.js";
import type { SyncCommand, SyncCommandsOptions } from "./commands/sync.js";
import { HashanBot } from "./bot.js";
import type { BotOptions } from "./bot.js";
export interface OutboxRecord {
    id: string;
    platform: SessionPlatform;
    sessionId: string;
    chatId: string;
    kind: "send" | "reply" | "edit" | "delete" | "react" | "typing" | "read" | "forward";
    content?: unknown;
    text?: string;
    emoji?: string;
    targetId?: string;
    to?: string;
    at: number;
}
export interface TestIncomingInput {
    text?: string;
    chatId?: string;
    userId?: string;
    userName?: string;
    chatType?: "private" | "group" | "channel";
    messageId?: string;
    chat?: Partial<IncomingMessage["chat"]>;
    sender?: Partial<IncomingMessage["sender"]>;
    message?: Partial<IncomingMessage["message"]>;
    /** Pre-parsed command (simulates a Discord slash command). */
    command?: PreParsedCommand;
    /** Attach a simulated interaction (button/select/modal) to the incoming message. */
    interaction?: {
        kind?: InteractionKind;
        id?: string;
        value?: string;
        values?: string[];
        fields?: Record<string, string>;
        messageId?: string;
    };
    /** Incoming media metadata for the simulated message. */
    media?: IncomingMessage["media"];
    /** Custom download implementation for the simulated media. */
    download?: IncomingMessage["download"];
    raw?: unknown;
}
export interface TestInteractionInput extends Pick<TestIncomingInput, "chatId" | "userId" | "userName" | "chatType" | "messageId" | "chat" | "sender" | "raw"> {
    kind?: InteractionKind;
    id?: string;
    value?: string;
    values?: string[];
    fields?: Record<string, string>;
}
export interface MemoryAdapterOptions {
    sessionId?: string;
    accountId?: string;
    outbox?: OutboxRecord[];
}
/**
 * In-memory platform adapter used by the test harness. It never touches the
 * network: incoming messages are simulated, outgoing actions are recorded in
 * an `outbox` array.
 */
export declare class MemoryAdapter extends BaseAdapter {
    readonly platform: SessionPlatform;
    readonly sessionId: string;
    readonly accountId: string;
    readonly outbox: OutboxRecord[];
    /** Value returned by `isBotAdmin()` (used to test `botAdminOnly` gates). */
    botAdmin: boolean;
    private seq;
    private readonly lastSentId;
    constructor(platform: SessionPlatform, sessionId: string, accountId: string, outbox?: OutboxRecord[]);
    private nextId;
    private record;
    private previewText;
    private recordSend;
    private editTarget;
    private makeHandle;
    typing(chatId: string, durationMs?: number): Promise<unknown>;
    initialize(): Promise<void>;
    connect(): Promise<void>;
    disconnect(): Promise<void>;
    destroy(): Promise<void>;
    sendMessage(chatId: string, content: unknown, _opts?: unknown): Promise<unknown>;
    /** Commands pushed to this adapter via `syncCommands` (for tests). */
    readonly syncedCommands: SyncCommand[];
    syncedOptions: Record<string, unknown>;
    syncCommands(commands: SyncCommand[], opts?: SyncCommandsOptions): Promise<{
        count: number;
    }>;
    getCapabilities(): string[];
    isBotAdmin(_chatId: string): Promise<boolean>;
    /** Build a normalized incoming message without emitting it. */
    buildIncoming(partial?: TestIncomingInput): IncomingMessage;
    /** Build a normalized incoming message and emit it as a `message` event. */
    inject(partial?: TestIncomingInput): IncomingMessage;
    /** Build a standalone interaction (button/select/modal submit). */
    buildInteraction(input?: TestInteractionInput): Interaction;
    /** Build and emit a standalone interaction event. */
    injectInteraction(input?: TestInteractionInput): Interaction;
}
export declare function createMemoryAdapter(platform: SessionPlatform, opts?: MemoryAdapterOptions): MemoryAdapter;
export interface TestSendOptions extends TestIncomingInput {
    platform?: SessionPlatform;
}
export interface TestSendResult {
    matched: boolean;
    result?: unknown;
    error?: Error;
    message: IncomingMessage;
}
export interface TestBotOptions extends Omit<BotOptions, "sessions"> {
    sessions?: BotOptions["sessions"];
    /** Platforms to register test adapters for (default: all three). */
    platforms?: SessionPlatform[];
    /** Account id used for the test sessions (default `"test"`). */
    accountId?: string;
}
/**
 * In-memory bot for testing commands, middleware and integrations without
 * real tokens or network access.
 *
 * ```js
 * const tb = await createTestBot({ prefix: "!" })
 * tb.command("ping", { execute: (ctx) => ctx.reply("Pong!") })
 * await tb.send("!ping")
 * tb.lastReply().text // "Pong!"
 * await tb.close()
 * ```
 */
export declare class TestBot {
    readonly bot: HashanBot;
    readonly outbox: OutboxRecord[];
    readonly adapters: Partial<Record<SessionPlatform, MemoryAdapter>>;
    readonly platforms: SessionPlatform[];
    readonly accountId: string;
    readonly tempDir: string;
    constructor(opts?: TestBotOptions);
    /** Add + connect the test sessions (called automatically by `createTestBot`). */
    start(platforms?: SessionPlatform[]): Promise<this>;
    /** Toggle the `isBotAdmin` result for a platform's memory adapter. */
    setBotAdmin(platform: SessionPlatform, value?: boolean): this;
    /** Register a command quickly (same options as `bot.commands.register`). */
    command(name: string, definition?: Record<string, unknown>, category?: string): this;
    /** Simulate an incoming message and run it through the bot's command dispatch. */
    send(textOrInput?: string | TestSendOptions, overrides?: TestSendOptions): Promise<TestSendResult>;
    /** Simulate a standalone interaction (button, select menu or modal submit). */
    interaction(input?: TestInteractionInput & {
        platform?: SessionPlatform;
    }): Promise<{
        matched: boolean;
        result?: unknown;
        error?: Error;
        interaction: Interaction;
    }>;
    /** Outbox records, optionally filtered by chat id and/or kind. */
    outboxFor(filter?: {
        chatId?: string;
        kind?: OutboxRecord["kind"];
        platform?: SessionPlatform;
    }): OutboxRecord[];
    /** Last reply/send record (optionally for one chat). */
    lastReply(chatId?: string): OutboxRecord | undefined;
    /** All reply/send records (optionally for one chat). */
    replies(chatId?: string): OutboxRecord[];
    clearOutbox(): void;
    /** Shut the bot down and remove the temporary session directory. */
    close(): Promise<void>;
}
/** Create a ready-to-use in-memory bot with test sessions connected. */
export declare function createTestBot(opts?: TestBotOptions): Promise<TestBot>;
