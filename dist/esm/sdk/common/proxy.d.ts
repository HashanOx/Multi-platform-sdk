export interface ProxyOptions {
    proxy?: string;
    target?: string;
    url?: string;
    /** Per-request timeout in milliseconds (`0` disables; default `30000`). */
    timeoutMs?: number;
    [key: string]: unknown;
}
export declare function getProxyUrl(opts?: ProxyOptions): string | null;
export declare function parseNoProxy(): string[];
export declare function shouldProxy(targetUrl: string): boolean;
export declare function normalizeProxyUrl(url: unknown): string | null;
export declare function getProxyAgent(targetUrl?: string, opts?: ProxyOptions): unknown;
export declare function createProxyAgent(opts?: ProxyOptions): unknown;
export declare function getFetchAgent(targetUrl: string, opts?: ProxyOptions): unknown;
/**
 * undici Dispatcher for the configured proxy, for modules that pass a
 * dispatcher to `fetch` (Discord REST and attachment downloads). SOCKS proxies
 * are not supported by undici and return `undefined`, as do NO_PROXY matches.
 */
export declare function getProxyDispatcher(targetUrl?: string, opts?: ProxyOptions): unknown;
export declare function proxyFetch(url: string, opts?: RequestInit & ProxyOptions): Promise<Response>;
export interface FetchRetryOptions {
    /** Total attempts including the first (default `3`). */
    attempts?: number;
    /** Base backoff delay in ms (default `250`). */
    retryDelayMs?: number;
    /** Maximum backoff delay in ms (default `5000`). */
    maxDelayMs?: number;
    /** Per-attempt timeout in ms (default `30000`; `0` disables). */
    timeoutMs?: number;
    /** Explicit HTTP status list to retry; defaults to 408, 429 and 5xx. */
    retryStatuses?: number[];
}
/**
 * Fetch with per-attempt timeout and retries on network errors, 408/429 and
 * 5xx responses (honouring `Retry-After` when present). Uses {@link proxyFetch}
 * so the configured proxy and dispatcher still apply.
 */
export declare function fetchWithRetry(url: string, init?: RequestInit, opts?: FetchRetryOptions & ProxyOptions): Promise<Response>;
/** Minimal fetch-compatible response returned by {@link fetchViaProxy}. */
export interface ProxyFetchResponse {
    ok: boolean;
    status: number;
    headers: Record<string, string | string[] | undefined>;
    arrayBuffer(): Promise<ArrayBuffer>;
    text(): Promise<string>;
}
export interface FetchViaProxyOptions extends ProxyOptions {
    /** Extra request headers. */
    headers?: Record<string, string>;
    /** Maximum redirects to follow (default `5`). */
    maxRedirects?: number;
    /** Pre-built agent (from {@link getProxyAgent}); bypasses proxy resolution. */
    agent?: unknown;
}
/**
 * GET a URL through the configured proxy using Node's `http`/`https` modules
 * (a Node `Agent` such as `HttpsProxyAgent`), so it works with platform SDKs
 * that do not use global `fetch`. Follows redirects.
 */
export declare function fetchViaProxy(url: string, opts?: FetchViaProxyOptions): Promise<ProxyFetchResponse>;
