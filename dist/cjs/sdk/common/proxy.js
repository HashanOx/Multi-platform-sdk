"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.getProxyUrl = getProxyUrl;
exports.parseNoProxy = parseNoProxy;
exports.shouldProxy = shouldProxy;
exports.normalizeProxyUrl = normalizeProxyUrl;
exports.getProxyAgent = getProxyAgent;
exports.createProxyAgent = createProxyAgent;
exports.getFetchAgent = getFetchAgent;
exports.getProxyDispatcher = getProxyDispatcher;
exports.proxyFetch = proxyFetch;
exports.fetchWithRetry = fetchWithRetry;
exports.fetchViaProxy = fetchViaProxy;
const node_module_1 = require("node:module");
const loader_js_1 = require("../loader.js");
function getProxyUrl(opts = {}) {
    if (opts.proxy)
        return opts.proxy;
    const fromEnv = process.env.HTTPS_PROXY ||
        process.env.https_proxy ||
        process.env.HTTP_PROXY ||
        process.env.http_proxy ||
        process.env.ALL_PROXY ||
        process.env.all_proxy ||
        null;
    if (fromEnv)
        return fromEnv;
    return null;
}
function parseNoProxy() {
    const raw = process.env.NO_PROXY || process.env.no_proxy || "";
    if (!raw)
        return [];
    return raw
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
}
/** Strip an optional `:port`, IPv6 brackets and a leading dot from a NO_PROXY entry. */
function noProxyHost(entry) {
    let e = entry.trim().toLowerCase();
    if (e.startsWith("[")) {
        const end = e.indexOf("]");
        return end === -1 ? e : e.slice(1, end);
    }
    if ((e.match(/:/g) || []).length === 1)
        e = e.replace(/:\d+$/, "");
    return e;
}
function shouldProxy(targetUrl) {
    const list = parseNoProxy();
    if (list.length === 0)
        return true;
    let host = "";
    try {
        host = new URL(targetUrl).hostname.toLowerCase().replace(/^\[|\]$/g, "");
    }
    catch { }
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
        if (!raw)
            continue;
        if (raw === "*")
            return false;
        const entry = noProxyHost(raw);
        if (!entry)
            continue;
        if (entry.startsWith(".")) {
            const bare = entry.slice(1);
            if (host === bare || targetWithDots.endsWith(entry))
                return false;
        }
        else if (host === entry) {
            return false;
        }
        else if (targetWithDots.endsWith(`.${entry}`)) {
            return false;
        }
        if (entry.includes("*")) {
            const pattern = entry
                .split("*")
                .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
                .join(".*");
            let re = null;
            try {
                re = new RegExp(`^${pattern}$`);
            }
            catch { }
            if (re && re.test(host))
                return false;
        }
    }
    return true;
}
function normalizeProxyUrl(url) {
    if (!url)
        return null;
    let u = String(url).trim();
    if (!u)
        return null;
    if (!/^\w+:\/\//.test(u))
        u = `http://${u}`;
    try {
        new URL(u);
        return u;
    }
    catch {
        return null;
    }
}
function getProxyAgent(targetUrl = "https://web.whatsapp.com", opts = {}) {
    const raw = getProxyUrl(opts);
    const proxyUrl = normalizeProxyUrl(raw);
    if (!proxyUrl)
        return undefined;
    if (!shouldProxy(targetUrl))
        return undefined;
    if (isSocksProxy(proxyUrl)) {
        try {
            const { SocksProxyAgent } = (0, loader_js_1.need)("socks-proxy-agent");
            return new SocksProxyAgent(proxyUrl);
        }
        catch {
            return undefined;
        }
    }
    try {
        const { HttpsProxyAgent } = (0, loader_js_1.need)("https-proxy-agent");
        return new HttpsProxyAgent(proxyUrl);
    }
    catch {
        try {
            const { HttpProxyAgent } = (0, loader_js_1.need)("https-proxy-agent");
            return new HttpProxyAgent(proxyUrl);
        }
        catch { }
        return undefined;
    }
}
function createProxyAgent(opts = {}) {
    const target = opts.target || opts.url || "https://web.whatsapp.com";
    return getProxyAgent(target, opts);
}
function getFetchAgent(targetUrl, opts = {}) {
    return getProxyAgent(targetUrl, opts);
}
function isSocksProxy(proxyUrl) {
    return /^socks(?:4a?|5h?)?:\/\//i.test(proxyUrl);
}
/** Load undici from the SDK's require chain, falling back to discord.js's own dependency. */
function loadUndici() {
    try {
        const mod = (0, loader_js_1.need)("undici");
        if (mod && typeof mod.ProxyAgent === "function")
            return mod;
    }
    catch { }
    try {
        const sdkReq = (0, loader_js_1.chainRequire)();
        const resolve = sdkReq.resolve;
        if (typeof resolve === "function") {
            for (const dep of ["discord.js", "@discordjs/rest"]) {
                try {
                    const resolved = resolve(dep);
                    const mod = (0, node_module_1.createRequire)(resolved)("undici");
                    if (mod && typeof mod.ProxyAgent === "function")
                        return mod;
                }
                catch { }
            }
        }
    }
    catch { }
    return null;
}
/**
 * undici Dispatcher for the configured proxy, for modules that pass a
 * dispatcher to `fetch` (Discord REST and attachment downloads). SOCKS proxies
 * are not supported by undici and return `undefined`, as do NO_PROXY matches.
 */
function getProxyDispatcher(targetUrl = "https://discord.com/api/v10", opts = {}) {
    const proxyUrl = normalizeProxyUrl(getProxyUrl(opts));
    if (!proxyUrl)
        return undefined;
    if (!shouldProxy(targetUrl))
        return undefined;
    if (isSocksProxy(proxyUrl))
        return undefined;
    const undici = loadUndici();
    if (!undici)
        return undefined;
    try {
        return new undici.ProxyAgent(proxyUrl);
    }
    catch {
        return undefined;
    }
}
async function proxyFetch(url, opts = {}) {
    const { proxy: _proxy, target: _target, url: _url, timeoutMs, ...rest } = opts;
    const init = { ...rest };
    const ms = timeoutMs === undefined ? 30000 : Number(timeoutMs);
    if (Number.isFinite(ms) && ms > 0 && !init.signal)
        init.signal = AbortSignal.timeout(ms);
    const proxyUrl = normalizeProxyUrl(getProxyUrl(opts));
    if (proxyUrl && shouldProxy(url) && !isSocksProxy(proxyUrl)) {
        const undici = loadUndici();
        if (undici) {
            try {
                init.dispatcher = new undici.ProxyAgent(proxyUrl);
            }
            catch { }
        }
    }
    return fetch(url, init);
}
function delayFor(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}
function retryAfterMs(value, maxDelayMs) {
    const raw = String(value || "").trim();
    if (!raw)
        return 0;
    let ms = Number(raw);
    if (Number.isFinite(ms))
        ms *= 1000;
    else
        ms = Date.parse(raw) - Date.now();
    if (!Number.isFinite(ms) || ms <= 0)
        return 0;
    return Math.min(Math.floor(ms), maxDelayMs);
}
/**
 * Fetch with per-attempt timeout and retries on network errors, 408/429 and
 * 5xx responses (honouring `Retry-After` when present). Uses {@link proxyFetch}
 * so the configured proxy and dispatcher still apply.
 */
async function fetchWithRetry(url, init = {}, opts = {}) {
    const attempts = Math.max(1, Math.floor(Number(opts.attempts) || 3));
    const baseDelay = Math.max(0, Number(opts.retryDelayMs ?? 250));
    const maxDelay = Math.max(0, Number(opts.maxDelayMs ?? 5000));
    const timeoutMs = opts.timeoutMs === undefined ? 30000 : Number(opts.timeoutMs);
    const statusList = Array.isArray(opts.retryStatuses) ? opts.retryStatuses : null;
    const retryStatus = (status) => {
        if (!Number.isFinite(status))
            return false;
        if (statusList)
            return statusList.includes(status);
        return status === 408 || status === 429 || status >= 500;
    };
    // Always pass timeoutMs through: when 0, proxyFetch must not substitute its
    // default 30s timeout.
    const proxyOpts = {
        timeoutMs,
        ...(opts.proxy ? { proxy: opts.proxy } : {})
    };
    let lastError;
    for (let attempt = 1; attempt <= attempts; attempt++) {
        const attemptInit = { ...init };
        if (timeoutMs > 0 && !attemptInit.signal)
            attemptInit.signal = AbortSignal.timeout(timeoutMs);
        let res;
        try {
            res = await proxyFetch(url, { ...attemptInit, ...proxyOpts });
        }
        catch (error) {
            lastError = error;
            if (attempt >= attempts)
                throw error;
            await delayFor(Math.min(maxDelay, baseDelay * 2 ** (attempt - 1)));
            continue;
        }
        if (attempt < attempts && retryStatus(res.status)) {
            let wait = 0;
            try {
                wait = retryAfterMs(res.headers?.get?.("retry-after"), maxDelay);
            }
            catch { }
            try {
                res.body?.cancel?.();
            }
            catch { }
            await delayFor(wait || Math.min(maxDelay, baseDelay * 2 ** (attempt - 1)));
            continue;
        }
        return res;
    }
    throw lastError instanceof Error ? lastError : new Error("fetchWithRetry failed");
}
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
/**
 * GET a URL through the configured proxy using Node's `http`/`https` modules
 * (a Node `Agent` such as `HttpsProxyAgent`), so it works with platform SDKs
 * that do not use global `fetch`. Follows redirects.
 */
async function fetchViaProxy(url, opts = {}) {
    const http = await Promise.resolve().then(() => __importStar(require("node:http")));
    const https = await Promise.resolve().then(() => __importStar(require("node:https")));
    const agent = "agent" in opts ? opts.agent : getProxyAgent(url, opts);
    const maxRedirects = opts.maxRedirects ?? 5;
    const timeoutMs = opts.timeoutMs === undefined ? 30000 : Number(opts.timeoutMs);
    let current = String(url);
    let headers = opts.headers ? { ...opts.headers } : undefined;
    let previousOrigin = "";
    for (let i = 0;; i++) {
        const target = new URL(current);
        if (target.protocol !== "http:" && target.protocol !== "https:") {
            throw new Error(`Unsupported protocol for proxy fetch: ${target.protocol}`);
        }
        const origin = target.origin;
        if (previousOrigin && previousOrigin !== origin && headers) {
            // Never leak credentials to a different host on redirect.
            headers = { ...headers };
            for (const name of Object.keys(headers)) {
                if (/^(authorization|cookie|proxy-authorization)$/i.test(name))
                    delete headers[name];
            }
        }
        previousOrigin = origin;
        const mod = target.protocol === "http:" ? http : https;
        const res = await new Promise((resolve, reject) => {
            const req = mod.request(target, { method: "GET", agent: agent, headers }, (r) => {
                const chunks = [];
                r.on("data", (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
                r.on("end", () => resolve({ status: r.statusCode || 0, headers: r.headers || {}, body: Buffer.concat(chunks) }));
                r.on("error", reject);
            });
            req.on("error", reject);
            if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
                req.setTimeout(timeoutMs, () => {
                    req.destroy(new Error(`Request timed out after ${timeoutMs}ms`));
                });
            }
            req.end();
        });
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
                return body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength);
            },
            async text() {
                return body.toString("utf8");
            }
        };
    }
}
