"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.getProxyUrl = getProxyUrl;
exports.parseNoProxy = parseNoProxy;
exports.shouldProxy = shouldProxy;
exports.normalizeProxyUrl = normalizeProxyUrl;
exports.getProxyAgent = getProxyAgent;
exports.createProxyAgent = createProxyAgent;
exports.getFetchAgent = getFetchAgent;
exports.proxyFetch = proxyFetch;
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
function shouldProxy(targetUrl) {
    const list = parseNoProxy();
    if (list.length === 0)
        return true;
    let host;
    try {
        host = new URL(targetUrl).hostname.toLowerCase();
    }
    catch {
        host = String(targetUrl).toLowerCase();
    }
    const targetWithDots = `.${host}`;
    for (const entryRaw of list) {
        const entry = entryRaw.toLowerCase().trim();
        if (!entry)
            continue;
        if (entry === "*")
            return false;
        if (entry.startsWith(".")) {
            if (host === entry.slice(1) || targetWithDots.endsWith(entry))
                return false;
        }
        else if (host === entry) {
            return false;
        }
        else if (targetWithDots.endsWith(`.${entry}`)) {
            return false;
        }
        if (entry.includes("*")) {
            const re = new RegExp(`^${entry.replace(/\./g, "\\.").replace(/\*/g, ".*")}$`);
            if (re.test(host))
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
async function proxyFetch(url, opts = {}) {
    const proxyUrl = normalizeProxyUrl(getProxyUrl(opts));
    if (proxyUrl && shouldProxy(url)) {
        try {
            const { ProxyAgent } = (0, loader_js_1.need)("undici");
            opts.dispatcher = new ProxyAgent(proxyUrl);
        }
        catch { }
    }
    return fetch(url, opts);
}
