import { createRequire } from "node:module";
import { chainRequire, need } from "../loader.js";

export interface ProxyOptions {
  proxy?: string;
  target?: string;
  url?: string;
  /** Per-request timeout in milliseconds (`0` disables; default `30000`). */
  timeoutMs?: number;
  [key: string]: unknown;
}

export function getProxyUrl(opts: ProxyOptions = {}): string | null {
  if (opts.proxy) return opts.proxy;
  const fromEnv =
    process.env.HTTPS_PROXY ||
    process.env.https_proxy ||
    process.env.HTTP_PROXY ||
    process.env.http_proxy ||
    process.env.ALL_PROXY ||
    process.env.all_proxy ||
    null;
  if (fromEnv) return fromEnv;
  return null;
}

export function parseNoProxy(): string[] {
  const raw = process.env.NO_PROXY || process.env.no_proxy || "";
  if (!raw) return [];
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Strip an optional `:port`, IPv6 brackets and a leading dot from a NO_PROXY entry. */
function noProxyHost(entry: string): string {
  let e = entry.trim().toLowerCase();
  if (e.startsWith("[")) {
    const end = e.indexOf("]");
    return end === -1 ? e : e.slice(1, end);
  }
  if ((e.match(/:/g) || []).length === 1) e = e.replace(/:\d+$/, "");
  return e;
}

export function shouldProxy(targetUrl: string): boolean {
  const list = parseNoProxy();
  if (list.length === 0) return true;
  let host = "";
  try {
    host = new URL(targetUrl).hostname.toLowerCase().replace(/^\[|\]$/g, "");
  } catch {}
  if (!host) {
    // Not a valid absolute URL (or a scheme-only URL like "localhost:3000").
    host = String(targetUrl)
      .toLowerCase()
      .replace(/[/?#].*$/, "")
      .replace(/^\[([^\]]+)\](?::\d+)?$/, "$1")
      .replace(/:\d+$/, "");
  }
  const targetWithDots = `.${host}`;
  for (const entryRaw of list) {
    const raw = entryRaw.toLowerCase().trim();
    if (!raw) continue;
    if (raw === "*") return false;
    const entry = noProxyHost(raw);
    if (!entry) continue;
    if (entry.startsWith(".")) {
      const bare = entry.slice(1);
      if (host === bare || targetWithDots.endsWith(entry)) return false;
    } else if (host === entry) {
      return false;
    } else if (targetWithDots.endsWith(`.${entry}`)) {
      return false;
    }
    if (entry.includes("*")) {
      const pattern = entry
        .split("*")
        .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
        .join(".*");
      let re: RegExp | null = null;
      try {
        re = new RegExp(`^${pattern}$`);
      } catch {}
      if (re && re.test(host)) return false;
    }
  }
  return true;
}

export function normalizeProxyUrl(url: unknown): string | null {
  if (!url) return null;
  let u = String(url).trim();
  if (!u) return null;
  if (!/^\w+:\/\//.test(u)) u = `http://${u}`;
  try {
    new URL(u);
    return u;
  } catch {
    return null;
  }
}

export function getProxyAgent(targetUrl = "https://web.whatsapp.com", opts: ProxyOptions = {}): unknown {
  const raw = getProxyUrl(opts);
  const proxyUrl = normalizeProxyUrl(raw);
  if (!proxyUrl) return undefined;
  if (!shouldProxy(targetUrl)) return undefined;
  if (isSocksProxy(proxyUrl)) {
    try {
      const { SocksProxyAgent } = need("socks-proxy-agent");
      return new SocksProxyAgent(proxyUrl);
    } catch {
      return undefined;
    }
  }
  try {
    const { HttpsProxyAgent } = need("https-proxy-agent");
    return new HttpsProxyAgent(proxyUrl);
  } catch {
    try {
      const { HttpProxyAgent } = need("https-proxy-agent");
      return new HttpProxyAgent(proxyUrl);
    } catch {}
    return undefined;
  }
}

export function createProxyAgent(opts: ProxyOptions = {}): unknown {
  const target = (opts.target as string) || (opts.url as string) || "https://web.whatsapp.com";
  return getProxyAgent(target, opts);
}

export function getFetchAgent(targetUrl: string, opts: ProxyOptions = {}): unknown {
  return getProxyAgent(targetUrl, opts);
}

function isSocksProxy(proxyUrl: string): boolean {
  return /^socks(?:4a?|5h?)?:\/\//i.test(proxyUrl);
}

/** Load undici from the SDK's require chain, falling back to discord.js's own dependency. */
function loadUndici(): any {
  try {
    const mod = need("undici");
    if (mod && typeof mod.ProxyAgent === "function") return mod;
  } catch {}
  try {
    const sdkReq = chainRequire();
    const resolve = sdkReq.resolve;
    if (typeof resolve === "function") {
      for (const dep of ["discord.js", "@discordjs/rest"]) {
        try {
          const resolved = resolve(dep);
          const mod = createRequire(resolved)("undici");
          if (mod && typeof mod.ProxyAgent === "function") return mod;
        } catch {}
      }
    }
  } catch {}
  return null;
}

/**
 * Reuse one undici ProxyAgent per proxy URL. Creating a fresh agent on every
 * fetch leaks its connection pool/event handlers, which eventually exhausts
 * sockets and triggers MaxListenersExceeded warnings under load.
 */
const sharedDispatchers = new Map<string, any>();

function sharedProxyDispatcher(proxyUrl: string, undici?: any): unknown {
  const mod = undici || loadUndici();
  if (!mod || typeof mod.ProxyAgent !== "function") return undefined;
  const cached = sharedDispatchers.get(proxyUrl);
  if (cached) return cached;
  try {
    const dispatcher = new mod.ProxyAgent(proxyUrl);
    sharedDispatchers.set(proxyUrl, dispatcher);
    return dispatcher;
  } catch {
    return undefined;
  }
}

/** Close cached proxy dispatchers (for graceful bot shutdown and tests). */
export async function closeProxyDispatchers(): Promise<void> {
  const dispatchers = [...sharedDispatchers.values()];
  sharedDispatchers.clear();
  await Promise.allSettled(
    dispatchers.map(async (dispatcher) => {
      if (typeof dispatcher?.close === "function") await dispatcher.close();
      else if (typeof dispatcher?.destroy === "function") await dispatcher.destroy();
    })
  );
}

/**
 * undici Dispatcher for the configured proxy, for modules that pass a
 * dispatcher to `fetch` (Discord REST and attachment downloads). SOCKS proxies
 * are not supported by undici and return `undefined`, as do NO_PROXY matches.
 */
export function getProxyDispatcher(
  targetUrl = "https://discord.com/api/v10",
  opts: ProxyOptions = {}
): unknown {
  const proxyUrl = normalizeProxyUrl(getProxyUrl(opts));
  if (!proxyUrl) return undefined;
  if (!shouldProxy(targetUrl)) return undefined;
  if (isSocksProxy(proxyUrl)) return undefined;
  return sharedProxyDispatcher(proxyUrl);
}

export async function proxyFetch(url: string, opts: RequestInit & ProxyOptions = {}): Promise<Response> {
  const {
    proxy: _proxy,
    target: _target,
    url: _url,
    timeoutMs,
    ...rest
  } = opts as RequestInit & ProxyOptions;
  const init: RequestInit = { ...(rest as RequestInit) };
  const ms = timeoutMs === undefined ? 30000 : Number(timeoutMs);
  if (Number.isFinite(ms) && ms > 0 && !init.signal) init.signal = AbortSignal.timeout(ms);
  const proxyUrl = normalizeProxyUrl(getProxyUrl(opts));
  if (
    proxyUrl &&
    shouldProxy(url) &&
    !isSocksProxy(proxyUrl) &&
    !(init as Record<string, unknown>).dispatcher
  ) {
    const dispatcher = sharedProxyDispatcher(proxyUrl);
    if (dispatcher) (init as Record<string, unknown>).dispatcher = dispatcher;
  }
  return fetch(url, init);
}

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

function delayFor(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function retryAfterMs(value: string | null | undefined, maxDelayMs: number): number {
  const raw = String(value || "").trim();
  if (!raw) return 0;
  let ms = Number(raw);
  if (Number.isFinite(ms)) ms *= 1000;
  else ms = Date.parse(raw) - Date.now();
  if (!Number.isFinite(ms) || ms <= 0) return 0;
  return Math.min(Math.floor(ms), maxDelayMs);
}

/**
 * Fetch with per-attempt timeout and retries on network errors, 408/429 and
 * 5xx responses (honouring `Retry-After` when present). Uses {@link proxyFetch}
 * so the configured proxy and dispatcher still apply.
 */
export async function fetchWithRetry(
  url: string,
  init: RequestInit = {},
  opts: FetchRetryOptions & ProxyOptions = {}
): Promise<Response> {
  const attempts = Math.max(1, Math.floor(Number(opts.attempts) || 3));
  const baseDelay = Math.max(0, Number(opts.retryDelayMs ?? 250));
  const maxDelay = Math.max(0, Number(opts.maxDelayMs ?? 5000));
  const timeoutMs = opts.timeoutMs === undefined ? 30000 : Number(opts.timeoutMs);
  const statusList = Array.isArray(opts.retryStatuses) ? opts.retryStatuses : null;
  const retryStatus = (status: number): boolean => {
    if (!Number.isFinite(status)) return false;
    if (statusList) return statusList.includes(status);
    return status === 408 || status === 429 || status >= 500;
  };
  // Always pass timeoutMs through: when 0, proxyFetch must not substitute its
  // default 30s timeout.
  const proxyOpts: RequestInit & ProxyOptions = {
    timeoutMs,
    ...(opts.proxy ? { proxy: opts.proxy } : {})
  };
  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const attemptInit: RequestInit = { ...init };
    if (timeoutMs > 0 && !attemptInit.signal) attemptInit.signal = AbortSignal.timeout(timeoutMs);
    let res: Response;
    try {
      res = await proxyFetch(url, { ...attemptInit, ...proxyOpts });
    } catch (error) {
      lastError = error;
      if (attempt >= attempts) throw error;
      await delayFor(Math.min(maxDelay, baseDelay * 2 ** (attempt - 1)));
      continue;
    }
    if (attempt < attempts && retryStatus(res.status)) {
      let wait = 0;
      try {
        wait = retryAfterMs(res.headers?.get?.("retry-after"), maxDelay);
      } catch {}
      try {
        (res as any).body?.cancel?.();
      } catch {}
      await delayFor(wait || Math.min(maxDelay, baseDelay * 2 ** (attempt - 1)));
      continue;
    }
    return res;
  }
  throw lastError instanceof Error ? lastError : new Error("fetchWithRetry failed");
}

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

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

/**
 * GET a URL through the configured proxy using Node's `http`/`https` modules
 * (a Node `Agent` such as `HttpsProxyAgent`), so it works with platform SDKs
 * that do not use global `fetch`. Follows redirects.
 */
export async function fetchViaProxy(
  url: string,
  opts: FetchViaProxyOptions = {}
): Promise<ProxyFetchResponse> {
  const http = await import("node:http");
  const https = await import("node:https");
  const agent = "agent" in opts ? opts.agent : getProxyAgent(url, opts);
  const maxRedirects = opts.maxRedirects ?? 5;
  const timeoutMs = opts.timeoutMs === undefined ? 30000 : Number(opts.timeoutMs);
  let current = String(url);
  let headers: Record<string, string> | undefined = opts.headers ? { ...opts.headers } : undefined;
  let previousOrigin = "";
  for (let i = 0; ; i++) {
    const target = new URL(current);
    if (target.protocol !== "http:" && target.protocol !== "https:") {
      throw new Error(`Unsupported protocol for proxy fetch: ${target.protocol}`);
    }
    const origin = target.origin;
    if (previousOrigin && previousOrigin !== origin && headers) {
      // Never leak credentials to a different host on redirect.
      headers = { ...headers };
      for (const name of Object.keys(headers)) {
        if (/^(authorization|cookie|proxy-authorization)$/i.test(name)) delete headers[name];
      }
    }
    previousOrigin = origin;
    const mod = target.protocol === "http:" ? http : https;
    const res = await new Promise<{ status: number; headers: Record<string, any>; body: Buffer }>(
      (resolve, reject) => {
        const req = mod.request(target, { method: "GET", agent: agent as any, headers }, (r: any) => {
          const chunks: Buffer[] = [];
          r.on("data", (c: Buffer | string) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
          r.on("end", () =>
            resolve({ status: r.statusCode || 0, headers: r.headers || {}, body: Buffer.concat(chunks) })
          );
          r.on("error", reject);
        });
        req.on("error", reject);
        if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
          req.setTimeout(timeoutMs, () => {
            req.destroy(new Error(`Request timed out after ${timeoutMs}ms`));
          });
        }
        req.end();
      }
    );
    const location = res.headers.location;
    if (REDIRECT_STATUSES.has(res.status) && location && i < maxRedirects) {
      current = new URL(String(Array.isArray(location) ? location[0] : location), current).toString();
      continue;
    }
    const body = res.body;
    return {
      ok: res.status >= 200 && res.status < 300,
      status: res.status,
      headers: res.headers,
      async arrayBuffer() {
        return body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) as ArrayBuffer;
      },
      async text() {
        return body.toString("utf8");
      }
    };
  }
}
