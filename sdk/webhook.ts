import http from "node:http";
import crypto from "node:crypto";
import type { SessionPlatform, PlatformAdapter, SessionInfo } from "./session-types.js";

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
  onRequest?: (info: { method: string; path: string; status: number }) => void;
  /** Maximum accepted request body in bytes (default `1_000_000`). */
  maxBodyBytes?: number;
  /** Per-request timeout in ms (`0` disables; default `30_000`). */
  requestTimeoutMs?: number;
  /** Time allowed to receive request headers in ms (`0` disables; default `15_000`). */
  headersTimeoutMs?: number;
  /** Keep-alive idle timeout in ms (default `5_000`). */
  keepAliveTimeoutMs?: number;
  /** How long `close()` waits for in-flight requests before aborting sockets (default `5_000`). */
  shutdownTimeoutMs?: number;
}

/** Case-insensitive header lookup for Node-style header bags. */
export function headerOf(headers: Record<string, string | string[] | undefined>, name: string): string {
  if (!headers) return "";
  const want = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() !== want) continue;
    const v = headers[key];
    return Array.isArray(v) ? String(v[0] ?? "") : String(v ?? "");
  }
  return "";
}

const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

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
export function verifyDiscordSignature(
  publicKeyHex: string,
  signatureHex: string,
  timestamp: string,
  body: string | Buffer,
  options: VerifyDiscordSignatureOptions = {}
): boolean {
  try {
    if (!publicKeyHex || !signatureHex || !timestamp) return false;
    const rawTimestamp = String(timestamp).trim();
    if (!/^\d+(?:\.\d+)?$/.test(rawTimestamp)) return false;
    const ts = Number(rawTimestamp);
    const tsMs = ts * 1000;
    if (!Number.isFinite(ts) || ts <= 0 || !Number.isFinite(tsMs)) return false;
    const maxAgeMs = options.maxAgeMs ?? 300_000;
    if (!Number.isFinite(maxAgeMs) || maxAgeMs < 0) return false;
    if (maxAgeMs > 0) {
      const now = options.now ?? Date.now();
      if (!Number.isFinite(now) || Math.abs(now - tsMs) > maxAgeMs) return false;
    }
    const pub = Buffer.from(publicKeyHex, "hex");
    if (pub.length !== 32) return false;
    const sig = Buffer.from(signatureHex, "hex");
    if (sig.length !== 64) return false;
    const key = crypto.createPublicKey({
      key: Buffer.concat([ED25519_SPKI_PREFIX, pub]),
      format: "der",
      type: "spki"
    });
    const msg = Buffer.concat([
      Buffer.from(timestamp),
      Buffer.isBuffer(body) ? body : Buffer.from(String(body))
    ]);
    return crypto.verify(null, msg, key, sig);
  } catch {
    return false;
  }
}

/** Read a Node request body into a UTF-8 string with a size limit. */
export function readRequestBody(req: http.IncomingMessage, limit = 1_000_000): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let settled = false;

    const cleanup = (): void => {
      req.off("data", onData);
      req.off("end", onEnd);
      req.off("error", onError);
    };
    const failTooLarge = (): void => {
      if (settled) return;
      settled = true;
      cleanup();
      // Drain the rest without storing it, so a 413 response can still be
      // written on the connection instead of resetting the socket.
      try {
        req.resume();
      } catch {}
      const error = new Error("request body too large") as Error & { code?: string };
      error.code = "BODY_TOO_LARGE";
      reject(error);
    };
    const onData = (chunk: Buffer | string): void => {
      if (settled) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += buf.length;
      if (size > limit) {
        failTooLarge();
        return;
      }
      chunks.push(buf);
    };
    const onEnd = (): void => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(Buffer.concat(chunks).toString("utf8"));
    };
    const onError = (err: Error): void => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const declaredRaw = req.headers?.["content-length"];
    const declared = Number(Array.isArray(declaredRaw) ? declaredRaw[0] : declaredRaw);
    if (Number.isFinite(declared) && declared > limit) {
      failTooLarge();
      return;
    }
    req.on("data", onData);
    req.on("end", onEnd);
    req.on("error", onError);
  });
}

function jsonResponse(status: number, body: unknown, headers?: Record<string, string>): WebhookResponse {
  return { status, body, ...(headers ? { headers } : {}) };
}

function tokenEquals(expected: string, provided: string): boolean {
  if (!expected || !provided) return false;
  const a = crypto.createHash("sha256").update(expected).digest();
  const b = crypto.createHash("sha256").update(provided).digest();
  return crypto.timingSafeEqual(a, b);
}

function monitoringAuthorized(
  headers: Record<string, string | string[] | undefined>,
  expected: string
): boolean {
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
export class WebhookServer {
  readonly bot: WebhookBotLike;
  readonly basePath: string;
  private readonly opts: WebhookServerOptions;
  private server: http.Server | null = null;
  private readonly closingServers = new WeakSet<http.Server>();

  constructor(bot: WebhookBotLike, opts: WebhookServerOptions = {}) {
    this.bot = bot;
    this.opts = opts;
    let base = String(opts.basePath || "/webhooks").trim();
    if (!base.startsWith("/")) base = "/" + base;
    if (base.length > 1 && base.endsWith("/")) base = base.slice(0, -1);
    this.basePath = base;
  }

  /** Handle a parsed webhook request (no live HTTP server required). */
  async handleRequest(req: WebhookRequest): Promise<WebhookResponse> {
    let pathname = String(req.url || "/").split("?")[0];
    // Accept both path-only and absolute URLs (e.g. from a proxy or framework).
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(pathname)) {
      try {
        pathname = new URL(pathname).pathname;
      } catch {}
    }
    // Only routes under the configured basePath are accepted (default /webhooks).
    const base = this.basePath === "/" ? "" : this.basePath;
    if (base && pathname !== base && !pathname.startsWith(base + "/")) {
      return jsonResponse(404, { ok: false, error: "not found" });
    }
    const relative = (base ? pathname.slice(base.length) : pathname).replace(/^\/+/, "");
    const m = /^([a-z][a-z0-9_-]{0,31})\/([^/]+)\/?$/.exec(relative);
    if (!m) return jsonResponse(404, { ok: false, error: "not found" });
    const platform = m[1] as SessionPlatform;
    let accountId = m[2];
    try {
      accountId = decodeURIComponent(accountId);
    } catch {}
    if (!accountId) return jsonResponse(404, { ok: false, error: "not found" });
    const sessionId = `${platform}:${accountId}`;
    const adapter = this.bot.getSession(sessionId) as WebhookAdapter | null;
    if (!adapter) return jsonResponse(404, { ok: false, error: `session not found: ${sessionId}` });
    if (typeof adapter.handleWebhook !== "function") {
      return jsonResponse(400, { ok: false, error: `session does not support webhooks: ${sessionId}` });
    }
    try {
      return await adapter.handleWebhook({ ...req, url: pathname });
    } catch (e: any) {
      return jsonResponse(500, { ok: false, error: String(e?.message || e) });
    }
  }

  /** Node http request handler. */
  async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const method = String(req.method || "GET").toUpperCase();
    const pathname = String(req.url || "/").split("?")[0];
    const send = (out: WebhookResponse) => {
      const headers: Record<string, string> = { "content-type": "application/json", ...(out.headers || {}) };
      res.writeHead(out.status, headers);
      res.end(out.body === undefined ? "" : JSON.stringify(out.body));
      if (typeof this.opts.onRequest === "function") {
        try {
          this.opts.onRequest({ method, path: pathname, status: out.status });
        } catch {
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
      } else if (!this.opts.allowPublicMonitoring) {
        if (healthPath) send(jsonResponse(200, { ok: true }));
        else send(jsonResponse(404, { ok: false, error: "not found" }));
        return;
      }
      if (healthPath) {
        const sessions = (this.bot.listSessions?.() || []).map((s) => ({
          sessionId: s.sessionId,
          platform: s.platform,
          status: s.status
        }));
        let health: unknown;
        try {
          health = typeof this.bot.health === "function" ? this.bot.health() : undefined;
        } catch {}
        let metrics: unknown;
        try {
          metrics = typeof this.bot.metrics === "function" ? this.bot.metrics() : undefined;
        } catch {}
        send(
          jsonResponse(200, {
            ok: true,
            sessions,
            ...(health !== undefined ? { health } : {}),
            ...(metrics !== undefined ? { metrics } : {})
          })
        );
        return;
      }
      let metrics: unknown = {};
      try {
        metrics = typeof this.bot.metrics === "function" ? this.bot.metrics() : {};
      } catch {}
      send(jsonResponse(200, { ok: true, ...(metrics as object) }));
      return;
    }
    if (method !== "POST") {
      send(jsonResponse(405, { ok: false, error: "method not allowed" }));
      return;
    }
    let body: string;
    try {
      const rawLimit = Number(this.opts.maxBodyBytes);
      const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.trunc(rawLimit) : 1_000_000;
      body = await readRequestBody(req, limit);
    } catch (e: any) {
      const tooLarge = e?.code === "BODY_TOO_LARGE";
      send(jsonResponse(tooLarge ? 413 : 400, { ok: false, error: String(e?.message || e) }));
      return;
    }
    const out = await this.handleRequest({ body, headers: req.headers, method, url: req.url });
    send(out);
  }

  /** Start the HTTP server. Resolves once it is listening. */
  async listen(port?: number, host?: string): Promise<{ port: number; host: string; basePath: string }> {
    if (this.server) throw new Error("WebhookServer is already listening");
    const p = port ?? this.opts.port ?? 3000;
    const h = host ?? this.opts.host ?? "0.0.0.0";
    const server = http.createServer((req, res) => {
      res.once("finish", () => {
        if (!this.closingServers.has(server)) return;
        setImmediate(() => {
          try {
            (server as any).closeIdleConnections?.();
          } catch {}
        });
      });
      this.handle(req, res).catch((err: any) => {
        try {
          res.writeHead(500, { "content-type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(err?.message || err) }));
        } catch {}
      });
    });
    const timeoutOpt = (value: unknown, fallback: number): number => {
      const n = Number(value);
      return Number.isFinite(n) && n >= 0 ? Math.trunc(n) : fallback;
    };
    server.requestTimeout = timeoutOpt(this.opts.requestTimeoutMs, 30_000);
    server.headersTimeout = timeoutOpt(this.opts.headersTimeoutMs, 15_000);
    server.keepAliveTimeout = timeoutOpt(this.opts.keepAliveTimeoutMs, 5_000);
    this.server = server;
    try {
      await new Promise<void>((resolve, reject) => {
        const onError = (err: Error) => reject(err);
        server.once("error", onError);
        server.listen(p, h, () => {
          server.off("error", onError);
          resolve();
        });
      });
    } catch (e) {
      // A failed bind (e.g. EADDRINUSE/invalid host) must not leave the
      // server marked as listening, otherwise a retry throws "already
      // listening" forever.
      if (this.server === server) this.server = null;
      try {
        server.close();
      } catch {}
      throw e;
    }
    const addr = server.address();
    const actualPort = addr && typeof addr === "object" ? addr.port : p;
    return { port: actualPort, host: h, basePath: this.basePath };
  }

  /** Stop the HTTP server, if running. */
  async close(): Promise<void> {
    const server = this.server;
    this.server = null;
    if (!server) return;
    await new Promise<void>((resolve) => {
      let settled = false;
      let forceTimer: ReturnType<typeof setTimeout> | undefined;
      const finish = (): void => {
        if (settled) return;
        settled = true;
        if (forceTimer) clearTimeout(forceTimer);
        resolve();
      };
      try {
        this.closingServers.add(server);
        server.close(() => finish());
        // Close idle keep-alive sockets now; active requests get a grace
        // period to finish before their sockets are forcibly closed.
        (server as any).closeIdleConnections?.();
        const rawGrace = Number(this.opts.shutdownTimeoutMs);
        const grace = Number.isFinite(rawGrace) && rawGrace >= 0 ? Math.trunc(rawGrace) : 5_000;
        if (grace > 0 && typeof (server as any).closeAllConnections === "function") {
          forceTimer = setTimeout(() => {
            try {
              (server as any).closeAllConnections();
            } catch {}
            finish();
          }, grace);
          forceTimer.unref?.();
        }
      } catch {
        finish();
      }
    });
  }

  get listening(): boolean {
    return !!this.server && this.server.listening;
  }
}

export function createWebhookServer(bot: WebhookBotLike, opts: WebhookServerOptions = {}): WebhookServer {
  return new WebhookServer(bot, opts);
}
