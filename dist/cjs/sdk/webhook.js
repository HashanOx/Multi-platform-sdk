"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.WebhookServer = void 0;
exports.headerOf = headerOf;
exports.verifyDiscordSignature = verifyDiscordSignature;
exports.readRequestBody = readRequestBody;
exports.createWebhookServer = createWebhookServer;
const node_http_1 = __importDefault(require("node:http"));
const node_crypto_1 = __importDefault(require("node:crypto"));
/** Case-insensitive header lookup for Node-style header bags. */
function headerOf(headers, name) {
    if (!headers)
        return "";
    const want = name.toLowerCase();
    for (const key of Object.keys(headers)) {
        if (key.toLowerCase() !== want)
            continue;
        const v = headers[key];
        return Array.isArray(v) ? String(v[0] ?? "") : String(v ?? "");
    }
    return "";
}
const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");
/**
 * Verify a Discord interaction HTTP request signature (Ed25519) and reject
 * stale or future timestamps to prevent replay attacks.
 * `publicKeyHex` is the application's public key from the Discord Developer Portal.
 */
function verifyDiscordSignature(publicKeyHex, signatureHex, timestamp, body, options = {}) {
    try {
        if (!publicKeyHex || !signatureHex || !timestamp)
            return false;
        const rawTimestamp = String(timestamp).trim();
        if (!/^\d+(?:\.\d+)?$/.test(rawTimestamp))
            return false;
        const ts = Number(rawTimestamp);
        const tsMs = ts * 1000;
        if (!Number.isFinite(ts) || ts <= 0 || !Number.isFinite(tsMs))
            return false;
        const maxAgeMs = options.maxAgeMs ?? 300_000;
        if (!Number.isFinite(maxAgeMs) || maxAgeMs < 0)
            return false;
        if (maxAgeMs > 0) {
            const now = options.now ?? Date.now();
            if (!Number.isFinite(now) || Math.abs(now - tsMs) > maxAgeMs)
                return false;
        }
        const pub = Buffer.from(publicKeyHex, "hex");
        if (pub.length !== 32)
            return false;
        const sig = Buffer.from(signatureHex, "hex");
        if (sig.length !== 64)
            return false;
        const key = node_crypto_1.default.createPublicKey({
            key: Buffer.concat([ED25519_SPKI_PREFIX, pub]),
            format: "der",
            type: "spki"
        });
        const msg = Buffer.concat([
            Buffer.from(timestamp),
            Buffer.isBuffer(body) ? body : Buffer.from(String(body))
        ]);
        return node_crypto_1.default.verify(null, msg, key, sig);
    }
    catch {
        return false;
    }
}
/** Read a Node request body into a UTF-8 string with a size limit. */
function readRequestBody(req, limit = 1_000_000) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        let size = 0;
        req.on("data", (chunk) => {
            const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            size += buf.length;
            if (size > limit) {
                const error = new Error("request body too large");
                error.code = "BODY_TOO_LARGE";
                reject(error);
                try {
                    req.destroy();
                }
                catch { }
                return;
            }
            chunks.push(buf);
        });
        req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
        req.on("error", (err) => reject(err));
    });
}
function jsonResponse(status, body, headers) {
    return { status, body, ...(headers ? { headers } : {}) };
}
function tokenEquals(expected, provided) {
    if (!expected || !provided)
        return false;
    const a = node_crypto_1.default.createHash("sha256").update(expected).digest();
    const b = node_crypto_1.default.createHash("sha256").update(provided).digest();
    return node_crypto_1.default.timingSafeEqual(a, b);
}
function monitoringAuthorized(headers, expected) {
    const authorization = headerOf(headers, "authorization").trim();
    const bearer = /^Bearer\s+(.+)$/i.exec(authorization)?.[1];
    const provided = (bearer || headerOf(headers, "x-monitoring-token")).trim();
    return tokenEquals(expected, provided);
}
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
class WebhookServer {
    bot;
    basePath;
    opts;
    server = null;
    constructor(bot, opts = {}) {
        this.bot = bot;
        this.opts = opts;
        let base = String(opts.basePath || "/webhooks").trim();
        if (!base.startsWith("/"))
            base = "/" + base;
        if (base.length > 1 && base.endsWith("/"))
            base = base.slice(0, -1);
        this.basePath = base;
    }
    /** Handle a parsed webhook request (no live HTTP server required). */
    async handleRequest(req) {
        let pathname = String(req.url || "/").split("?")[0];
        // Accept both path-only and absolute URLs (e.g. from a proxy or framework).
        if (/^[a-z][a-z0-9+.-]*:\/\//i.test(pathname)) {
            try {
                pathname = new URL(pathname).pathname;
            }
            catch { }
        }
        // Only routes under the configured basePath are accepted (default /webhooks).
        const base = this.basePath === "/" ? "" : this.basePath;
        if (base && pathname !== base && !pathname.startsWith(base + "/")) {
            return jsonResponse(404, { ok: false, error: "not found" });
        }
        const relative = (base ? pathname.slice(base.length) : pathname).replace(/^\/+/, "");
        const m = /^([a-z][a-z0-9_-]{0,31})\/([^/]+)\/?$/.exec(relative);
        if (!m)
            return jsonResponse(404, { ok: false, error: "not found" });
        const platform = m[1];
        let accountId = m[2];
        try {
            accountId = decodeURIComponent(accountId);
        }
        catch { }
        if (!accountId)
            return jsonResponse(404, { ok: false, error: "not found" });
        const sessionId = `${platform}:${accountId}`;
        const adapter = this.bot.getSession(sessionId);
        if (!adapter)
            return jsonResponse(404, { ok: false, error: `session not found: ${sessionId}` });
        if (typeof adapter.handleWebhook !== "function") {
            return jsonResponse(400, { ok: false, error: `session does not support webhooks: ${sessionId}` });
        }
        try {
            return await adapter.handleWebhook({ ...req, url: pathname });
        }
        catch (e) {
            return jsonResponse(500, { ok: false, error: String(e?.message || e) });
        }
    }
    /** Node http request handler. */
    async handle(req, res) {
        const method = String(req.method || "GET").toUpperCase();
        const pathname = String(req.url || "/").split("?")[0];
        const send = (out) => {
            const headers = { "content-type": "application/json", ...(out.headers || {}) };
            res.writeHead(out.status, headers);
            res.end(out.body === undefined ? "" : JSON.stringify(out.body));
            if (typeof this.opts.onRequest === "function") {
                try {
                    this.opts.onRequest({ method, path: pathname, status: out.status });
                }
                catch {
                    // A monitoring hook must never affect the HTTP response.
                }
            }
        };
        const healthPath = pathname === `${this.basePath}/health` || pathname === "/health";
        const metricsPath = pathname === `${this.basePath}/metrics` || pathname === "/metrics";
        if (method === "GET" && (healthPath || metricsPath)) {
            const monitoringToken = String(this.opts.monitoringToken || "").trim();
            if (monitoringToken) {
                if (!monitoringAuthorized(req.headers, monitoringToken)) {
                    send(jsonResponse(401, { ok: false, error: "unauthorized" }, { "www-authenticate": "Bearer" }));
                    return;
                }
            }
            else if (!this.opts.allowPublicMonitoring) {
                if (healthPath)
                    send(jsonResponse(200, { ok: true }));
                else
                    send(jsonResponse(404, { ok: false, error: "not found" }));
                return;
            }
            if (healthPath) {
                const sessions = (this.bot.listSessions?.() || []).map((s) => ({
                    sessionId: s.sessionId,
                    platform: s.platform,
                    status: s.status
                }));
                let health;
                try {
                    health = typeof this.bot.health === "function" ? this.bot.health() : undefined;
                }
                catch { }
                let metrics;
                try {
                    metrics = typeof this.bot.metrics === "function" ? this.bot.metrics() : undefined;
                }
                catch { }
                send(jsonResponse(200, {
                    ok: true,
                    sessions,
                    ...(health !== undefined ? { health } : {}),
                    ...(metrics !== undefined ? { metrics } : {})
                }));
                return;
            }
            let metrics = {};
            try {
                metrics = typeof this.bot.metrics === "function" ? this.bot.metrics() : {};
            }
            catch { }
            send(jsonResponse(200, { ok: true, ...metrics }));
            return;
        }
        if (method !== "POST") {
            send(jsonResponse(405, { ok: false, error: "method not allowed" }));
            return;
        }
        let body;
        try {
            body = await readRequestBody(req);
        }
        catch (e) {
            const tooLarge = e?.code === "BODY_TOO_LARGE";
            send(jsonResponse(tooLarge ? 413 : 400, { ok: false, error: String(e?.message || e) }));
            return;
        }
        const out = await this.handleRequest({ body, headers: req.headers, method, url: req.url });
        send(out);
    }
    /** Start the HTTP server. Resolves once it is listening. */
    async listen(port, host) {
        if (this.server)
            throw new Error("WebhookServer is already listening");
        const p = port ?? this.opts.port ?? 3000;
        const h = host ?? this.opts.host ?? "0.0.0.0";
        const server = node_http_1.default.createServer((req, res) => {
            this.handle(req, res).catch((err) => {
                try {
                    res.writeHead(500, { "content-type": "application/json" });
                    res.end(JSON.stringify({ ok: false, error: String(err?.message || err) }));
                }
                catch { }
            });
        });
        this.server = server;
        try {
            await new Promise((resolve, reject) => {
                const onError = (err) => reject(err);
                server.once("error", onError);
                server.listen(p, h, () => {
                    server.off("error", onError);
                    resolve();
                });
            });
        }
        catch (e) {
            // A failed bind (e.g. EADDRINUSE/invalid host) must not leave the
            // server marked as listening, otherwise a retry throws "already
            // listening" forever.
            if (this.server === server)
                this.server = null;
            try {
                server.close();
            }
            catch { }
            throw e;
        }
        const addr = server.address();
        const actualPort = addr && typeof addr === "object" ? addr.port : p;
        return { port: actualPort, host: h, basePath: this.basePath };
    }
    /** Stop the HTTP server, if running. */
    async close() {
        const server = this.server;
        this.server = null;
        if (!server)
            return;
        await new Promise((resolve) => {
            try {
                server.close(() => resolve());
                if (typeof server.closeAllConnections === "function")
                    server.closeAllConnections();
            }
            catch {
                resolve();
            }
        });
    }
    get listening() {
        return !!this.server && this.server.listening;
    }
}
exports.WebhookServer = WebhookServer;
function createWebhookServer(bot, opts = {}) {
    return new WebhookServer(bot, opts);
}
