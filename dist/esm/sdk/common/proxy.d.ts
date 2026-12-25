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
export declare function proxyFetch(url: string, opts?: RequestInit & ProxyOptions): Promise<Response>;
