export interface ProxyOptions {
    proxy?: string;
    target?: string;
    url?: string;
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
