import http from "node:http";
import type { PlatformAdapter, SessionInfo } from "./session-types.js";
/** A platform-agnostic webhook request (works for Node http or pre-parsed bodies). */
export interface WebhookRequest {
    body: string | Buffer | Record<string, unknown>;
    headers: Record<string, string | string[] | undefined>;
    method?: string;
    url?: string;
}
export interface WebhookResponse {
    status: number;
    body?: unknown;
    headers?: Record<string, string>;
}
export interface WebhookAdapter extends PlatformAdapter {
    handleWebhook?(req: WebhookRequest): Promise<WebhookResponse>;
}
export interface WebhookBotLike {
    getSession(sessionId: string): PlatformAdapter | null;
    listSessions?(): SessionInfo[];
    /** Optional health snapshot (HashanBot provides this). */
    health?(): unknown;
    /** Optional metrics snapshot (HashanBot provides this). */
    metrics?(): unknown;
}
export interface WebhookServerOptions {
    /** Base path for webhook routes (default `"/webhooks"`). */
    basePath?: string;
    /** Bind host (default `"0.0.0.0"`). */
    host?: string;
    /** Default port for `listen()` (default `3000`). */
    port?: number;
    /**
     * Token protecting `GET /health` and `GET /metrics`. Send it as
     * `Authorization: Bearer <token>` or `X-Monitoring-Token: <token>`.
     */
    monitoringToken?: string;
    /**
     * Explicitly expose full monitoring payloads without authentication.
     * Disabled by default: without a token, `/health` returns only `{ ok: true }`
     * and `/metrics` returns 404.
     */
    allowPublicMonitoring?: boolean;
    /** Optional hook called after every handled HTTP request. */
    onRequest?: (info: {
        method: string;
        path: string;
        status: number;
    }) => void;
}
/** Case-insensitive header lookup for Node-style header bags. */
export declare function headerOf(headers: Record<string, string | string[] | undefined>, name: string): string;
export interface VerifyDiscordSignatureOptions {
    /** Maximum allowed clock skew/age in milliseconds (default `300_000`). Set to `0` to disable. */
    maxAgeMs?: number;
    /** Current time in milliseconds (default `Date.now()`), useful for tests. */
    now?: number;
}
/**
 * Verify a Discord interaction HTTP request signature (Ed25519) and reject
 * stale or future timestamps to prevent replay attacks.
 * `publicKeyHex` is the application's public key from the Discord Developer Portal.
 */
export declare function verifyDiscordSignature(publicKeyHex: string, signatureHex: string, timestamp: string, body: string | Buffer, options?: VerifyDiscordSignatureOptions): boolean;
/** Read a Node request body into a UTF-8 string with a size limit. */
export declare function readRequestBody(req: http.IncomingMessage, limit?: number): Promise<string>;
/**
 * Tiny HTTP server that routes platform webhook POSTs to the matching
 * session adapter:
 *
 *   POST {basePath}/{platform}/{accountId} → adapter.handleWebhook
 *        (e.g. /webhooks/telegram/{accountId}, /webhooks/discord/{accountId},
 *        or any custom platform adapter that implements handleWebhook)
 *   GET  {basePath}/health                → { ok, sessions } (when monitoring authorized)
 *   GET  {basePath}/metrics               → counters (when monitoring authorized)
 *
 * Monitoring endpoints require `monitoringToken` (Bearer / X-Monitoring-Token)
 * unless `allowPublicMonitoring` is enabled. Without a token, `/health` returns
 * a minimal `{ ok: true }` liveness probe and `/metrics` returns 404.
 *
 * You can also call `handleRequest()` yourself from Express/Fastify instead of
 * using the built-in server.
 */
export declare class WebhookServer {
    readonly bot: WebhookBotLike;
    readonly basePath: string;
    private readonly opts;
    private server;
    constructor(bot: WebhookBotLike, opts?: WebhookServerOptions);
    /** Handle a parsed webhook request (no live HTTP server required). */
    handleRequest(req: WebhookRequest): Promise<WebhookResponse>;
    /** Node http request handler. */
    handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void>;
    /** Start the HTTP server. Resolves once it is listening. */
    listen(port?: number, host?: string): Promise<{
        port: number;
        host: string;
        basePath: string;
    }>;
    /** Stop the HTTP server, if running. */
    close(): Promise<void>;
    get listening(): boolean;
}
export declare function createWebhookServer(bot: WebhookBotLike, opts?: WebhookServerOptions): WebhookServer;
