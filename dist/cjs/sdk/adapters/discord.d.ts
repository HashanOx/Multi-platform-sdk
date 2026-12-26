import { Client } from "discord.js";
import type { SessionPlatform, SessionOptions } from "../session-types.js";
import { BaseAdapter } from "./base.js";
import type { IncomingMedia } from "../message.js";
import type { SyncCommand, DiscordSyncOptions } from "../commands/sync.js";
import type { WebhookRequest, WebhookResponse } from "../webhook.js";
export interface DiscordWebhookOptions {
    /** Application public key from the Discord Developer Portal (required for interaction verification). */
    publicKey?: string;
}
/** Extract normalized media metadata from a Discord message or payload. */
export declare function extractDiscordMedia(raw: any): IncomingMedia | undefined;
export declare class DiscordAdapter extends BaseAdapter {
    readonly platform: SessionPlatform;
    readonly sessionId: string;
    readonly accountId: string;
    private client;
    private rest;
    private token;
    private initialized;
    private readonly intentsOverride?;
    private readonly webhookMode;
    private readonly publicKey;
    private readonly applicationId;
    private readonly proxy?;
    private proxyDispatcherCache;
    private readonly sentMessages;
    constructor(sessionId: string, accountId: string, opts?: Partial<SessionOptions>);
    /** True when this adapter receives HTTP interactions instead of a gateway connection. */
    get isWebhookMode(): boolean;
    /** Resolved undici dispatcher for REST/HTTP requests (undefined when no proxy applies). */
    private restDispatcher;
    private createRest;
    /** Merge the proxy dispatcher into a fetch init when a proxy applies. */
    private withDispatcher;
    /** Fetch a Discord webhook/API URL with the proxy dispatcher, timeout and retries. */
    private webhookFetch;
    private rememberSent;
    initialize(): Promise<void>;
    private handleMessage;
    private sendChannel;
    /**
     * Process one Discord HTTP interaction request.
     * Verifies the Ed25519 signature, answers PING, and converts slash/component
     * interactions into normalized incoming messages (pre-parsed `command`).
     */
    handleWebhook(req: WebhookRequest): Promise<WebhookResponse>;
    private handleInteraction;
    connect(): Promise<void>;
    disconnect(): Promise<void>;
    destroy(): Promise<void>;
    /** Build a Discord message payload from unified content (or legacy text). */
    private discordPayload;
    /** Send unified rich content (text/markdown/media/buttons) on Discord. */
    sendContent(chatId: string, content: unknown, opts?: unknown): Promise<unknown>;
    private dispatchPayload;
    private handleGatewayInteraction;
    sendMessage(chatId: string, content: unknown, opts?: unknown): Promise<unknown>;
    /** Push slash commands to Discord (global by default, or per guild). */
    syncCommands(commands: SyncCommand[], opts?: DiscordSyncOptions): Promise<{
        count: number;
    }>;
    /** True when the bot has administrator/manage-messages permissions in the guild/channel. */
    isBotAdmin(chatId: string, raw?: unknown): Promise<boolean>;
    getCapabilities(): string[];
    get clientInstance(): Client | null;
}
