import crypto from "node:crypto";
import type { TestBot, TestBotOptions, TestIncomingInput } from "./testing.js";
import type { PreParsedCommand } from "./message.js";
import type { Interaction, InteractionKind } from "./interactions.js";
import type { SessionPlatform, PlatformAdapter } from "./session-types.js";
import type { WebhookRequest, WebhookResponse } from "./webhook.js";
import type { Clock } from "./clock.js";
export interface RecordedMessageEvent {
    kind: "message";
    at: number;
    platform: SessionPlatform;
    sessionId?: string;
    accountId?: string;
    chatId?: string;
    chatType?: "private" | "group" | "channel";
    chatName?: string;
    userId?: string;
    userName?: string;
    username?: string;
    text: string;
    messageId?: string;
    timestamp?: number;
    command?: PreParsedCommand;
    raw?: unknown;
}
export interface RecordedInteractionEvent {
    kind: "interaction";
    at: number;
    platform: SessionPlatform;
    sessionId?: string;
    accountId?: string;
    chatId?: string;
    chatType?: "private" | "group" | "channel";
    chatName?: string;
    userId?: string;
    userName?: string;
    username?: string;
    messageId?: string;
    interaction: {
        kind: InteractionKind;
        id: string;
        value?: string;
        values?: string[];
        fields?: Record<string, string>;
        messageId?: string;
    };
    raw?: unknown;
}
export type RecordedEvent = RecordedMessageEvent | RecordedInteractionEvent;
export interface Scenario {
    version: 1;
    name?: string;
    recordedAt: number;
    durationMs: number;
    events: RecordedEvent[];
}
export interface RecorderOptions {
    name?: string;
    includeRaw?: boolean;
    /** Optional virtual clock; event offsets use `clock.now()` when given. */
    clock?: Clock;
}
/**
 * Record normalized incoming messages and interactions from a live bot/adapter
 * into a JSON-safe scenario that can be replayed offline with `replayScenario()`.
 */
export declare class ScenarioRecorder {
    private readonly emitter;
    private readonly options;
    private readonly startedAt;
    private stopped;
    private events;
    private readonly onMessage;
    private readonly onInteraction;
    constructor(source: any, options?: RecorderOptions);
    private now;
    private at;
    private recordMessage;
    private recordInteraction;
    /** Current recording snapshot (does not stop the recorder). */
    get recording(): Scenario;
    /** Detach listeners and return the final scenario. */
    stop(): Scenario;
    /** Persist the recording to a scenario JSON file. */
    save(filePath: string): Promise<Scenario>;
}
/** Attach a scenario recorder to an HashanBot, TestBot, or adapter. */
export declare function createRecorder(source: any, options?: RecorderOptions): ScenarioRecorder;
export declare function serializeScenario(scenario: Scenario): string;
export declare function saveScenario(filePath: string, scenario: Scenario): Promise<void>;
export declare function loadScenario(input: string | Scenario): Promise<Scenario>;
export interface ReplayStepResult {
    event: RecordedEvent;
    matched: boolean;
    result?: unknown;
    error?: Error;
    interaction?: Interaction;
}
export interface ReplayResult {
    bot: TestBot;
    ownsBot: boolean;
    steps: ReplayStepResult[];
}
export interface ReplayOptions extends TestBotOptions {
    /** Existing TestBot to replay into (not created/closed by this call). */
    bot?: TestBot;
    /** Register commands and interaction handlers before replay. */
    setup?: (tb: TestBot) => void | Promise<void>;
    limit?: number;
    stepDelayMs?: number;
}
/**
 * Replay a recorded scenario against a fresh (or supplied) TestBot. Records
 * matched results for every step and returns the bot so tests can assert on
 * its outbox.
 */
export declare function replayScenario(input: Scenario | string, options?: ReplayOptions): Promise<ReplayResult>;
export declare function replayScenarioFile(filePath: string, options?: ReplayOptions): Promise<ReplayResult>;
export interface DiscordKeyPair {
    publicKeyHex: string;
    privateKey: crypto.KeyObject;
}
export declare function createDiscordKeyPair(): DiscordKeyPair;
export interface DiscordInteractionRequestOptions {
    accountId?: string;
    basePath?: string;
    url?: string;
    timestamp?: string;
    clock?: Clock;
}
export declare function signDiscordInteraction(privateKey: crypto.KeyLike, payload: unknown, options?: DiscordInteractionRequestOptions): WebhookRequest;
export interface TelegramRequestOptions {
    accountId?: string;
    basePath?: string;
    url?: string;
    secret?: string;
}
export declare function telegramWebhookRequest(update: unknown, options?: TelegramRequestOptions): WebhookRequest;
export interface CustomWebhookRequestOptions {
    basePath?: string;
    url?: string;
    method?: string;
    headers?: Record<string, string>;
}
export declare function customWebhookRequest(platform: string, accountId: string, payload: unknown, options?: CustomWebhookRequestOptions): WebhookRequest;
export interface TelegramUpdateOptions {
    updateId?: number;
    messageId?: number;
    chatId?: number | string;
    userId?: number | string;
    userName?: string;
    text?: string;
    date?: number;
    callbackData?: string;
}
/** Build a minimal Telegram update for webhook tests. */
export declare function createTelegramUpdate(options?: TelegramUpdateOptions): Record<string, unknown>;
export interface WebhookSimulatorOptions {
    keys?: DiscordKeyPair;
    basePath?: string;
    clock?: Clock;
}
export interface WebhookTarget {
    handleWebhookRequest?: (req: WebhookRequest, opts?: unknown) => Promise<WebhookResponse>;
    handleRequest?: (req: WebhookRequest) => Promise<WebhookResponse>;
    handleWebhook?: (req: WebhookRequest) => Promise<WebhookResponse>;
}
/** Dispatch simulated Telegram/Discord/custom webhook requests to a bot or adapter. */
export declare class WebhookSimulator {
    readonly target: WebhookTarget;
    private readonly options;
    constructor(target: WebhookTarget, options?: WebhookSimulatorOptions);
    dispatch(req: WebhookRequest): Promise<WebhookResponse>;
    telegram(accountId: string, update: unknown, options?: TelegramRequestOptions): Promise<WebhookResponse>;
    discord(accountId: string, payload: unknown, options?: DiscordInteractionRequestOptions & {
        privateKey?: crypto.KeyLike;
    }): Promise<WebhookResponse>;
    post(platform: string, accountId: string, payload: unknown, options?: CustomWebhookRequestOptions): Promise<WebhookResponse>;
}
export declare function createWebhookSimulator(target: WebhookTarget, options?: WebhookSimulatorOptions): WebhookSimulator;
export interface SnapshotOptions {
    indent?: number;
    /** Buffer representation: content hash (default), base64, or placeholder. */
    buffers?: "hash" | "base64" | "omit";
}
/** Deterministic JSON snapshot with sorted keys, stable dates and buffer hashing. */
export declare function snapshot(value: unknown, options?: SnapshotOptions): string;
/** Snapshot normalized unified content (menus, cards, formatted messages, ...). */
export declare function snapshotContent(content: unknown, platform?: string, options?: SnapshotOptions): string;
export declare class SnapshotMismatchError extends Error {
    readonly expected: string;
    readonly actual: string;
    constructor(expected: string, actual: string);
}
/** Compare `actual` with an expected snapshot string, throwing on mismatch. */
export declare function assertSnapshot(actual: unknown, expected: string, options?: SnapshotOptions): string;
export interface AdapterContractCheck {
    name: string;
    ok: boolean;
    error?: string;
}
export interface AdapterContractReport {
    ok: boolean;
    checks: AdapterContractCheck[];
}
/** Run structural/action contract checks on an adapter (full action checks on MemoryAdapter). */
export declare function runAdapterContract(adapter: PlatformAdapter, input?: TestIncomingInput): Promise<AdapterContractReport>;
export declare function assertAdapterContract(report: AdapterContractReport): void;
