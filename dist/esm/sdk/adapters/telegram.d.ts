import { Bot } from "grammy";
import type { SessionPlatform, SessionOptions } from "../session-types.js";
import { BaseAdapter } from "./base.js";
import type { IncomingMedia } from "../message.js";
import type { MediaSource } from "../content.js";
import type { SyncCommand } from "../commands/sync.js";
import type { WebhookRequest, WebhookResponse } from "../webhook.js";
export interface TelegramWebhookOptions {
    /** Public HTTPS URL Telegram should POST updates to (`setWebhook`). */
    url?: string;
    /** Secret token checked against `X-Telegram-Bot-Api-Secret-Token`. */
    secret?: string;
    /** Call `setWebhook` on connect (default `true` when `url` is set). */
    autoSet?: boolean;
    allowedUpdates?: string[];
    dropPendingUpdates?: boolean;
}
/** Options passed to `@grammyjs/auto-retry` for Telegram API calls. */
export interface TelegramAutoRetryOptions {
    /** Maximum number of retries per request (adapter default: `3`; grammY's own default is unlimited). */
    maxRetryAttempts?: number;
    /** Do not wait longer than this many seconds for a retry (adapter default: `60`). */
    maxDelaySeconds?: number;
    /** Rethrow HTTP/network errors instead of retrying them. */
    rethrowHttpErrors?: boolean;
    /** Rethrow 5xx API errors instead of retrying them. */
    rethrowInternalServerErrors?: boolean;
}
/** Extract normalized media metadata from a Telegram update context. */
export declare function extractTelegramMedia(ctx: any): IncomingMedia | undefined;
export declare class TelegramAdapter extends BaseAdapter {
    readonly platform: SessionPlatform;
    readonly sessionId: string;
    readonly accountId: string;
    private bot;
    private token;
    private initialized;
    private polling;
    private readonly webhookMode;
    private readonly webhook;
    private readonly botInfo?;
    private readonly proxy?;
    private readonly autoRetry?;
    private readonly lastSent;
    private meId;
    constructor(sessionId: string, accountId: string, opts?: Partial<SessionOptions>);
    /** True when this adapter receives updates through HTTP webhooks instead of polling. */
    get isWebhookMode(): boolean;
    private rememberSent;
    initialize(): Promise<void>;
    private handleUpdate;
    private handleCallbackQuery;
    connect(): Promise<void>;
    /**
     * Process one webhook POST (used by `WebhookServer` / `bot.handleWebhookRequest`).
     * Verifies the secret token when configured and feeds the update to grammY.
     */
    handleWebhook(req: WebhookRequest): Promise<WebhookResponse>;
    disconnect(): Promise<void>;
    destroy(): Promise<void>;
    private toTelegramMedia;
    /** Send unified rich content (text/markdown/media/buttons/poll). */
    sendContent(chatId: string, content: unknown, opts?: unknown): Promise<unknown>;
    sendMessage(chatId: string, content: unknown, opts?: unknown): Promise<unknown>;
    /** Push the bot command menu to Telegram (`setMyCommands`). */
    syncCommands(commands: SyncCommand[]): Promise<{
        count: number;
    }>;
    getCapabilities(): string[];
    get botInstance(): Bot | null;
    /** grammY Api instance for advanced/raw Telegram API calls. */
    get api(): any;
    private requireApi;
    /** True when the bot is an administrator/creator in the chat. */
    isBotAdmin(chatId: string): Promise<boolean>;
    /** Download a Telegram file by `file_id` into a Buffer. */
    downloadFile(fileId: string): Promise<Buffer | null>;
    /** Send a non-anonymous poll (v1 `sendVote` equivalent). */
    sendVote(chatId: string | number, question: string, options: string[], extra?: Record<string, unknown>): Promise<unknown>;
    /** Answer a callback query (v1 `answerTap`). */
    answerCallback(callbackQueryId: string, text?: string): Promise<unknown>;
    /** Remove the bot's reaction from a message (v1 `deleteMessageReaction`). */
    deleteReaction(chatId: string | number, messageId: number | string): Promise<unknown>;
    setBio(bio: string, languageCode?: string): Promise<unknown>;
    setName(name: string, languageCode?: string): Promise<unknown>;
    setShortDescription(desc: string, languageCode?: string): Promise<unknown>;
    /** Send a live photo when the connected Telegram API supports it. */
    sendLivePhoto(chatId: string | number, source: MediaSource, photo?: MediaSource, extra?: Record<string, unknown>): Promise<unknown>;
}
