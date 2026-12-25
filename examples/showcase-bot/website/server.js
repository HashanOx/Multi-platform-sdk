"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { ShowcaseManager, HttpError } = require("./dashboard.js");

const SESSION_COOKIE = "showcase_session";
const SESSION_TTL_SEC = 7 * 24 * 60 * 60;
const MAX_BODY_BYTES = 64 * 1024;
const LOGIN_WINDOW_MS = 5 * 60 * 1000;
const LOGIN_MAX_FAILURES = 10;

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8"
};

function safeEqual(a, b) {
  const left = crypto.createHash("sha256").update(String(a == null ? "" : a)).digest();
  const right = crypto.createHash("sha256").update(String(b == null ? "" : b)).digest();
  return crypto.timingSafeEqual(left, right);
}

function parseCookies(header) {
  const out = {};
  for (const part of String(header || "").split(";")) {
    const index = part.indexOf("=");
    if (index === -1) continue;
    const key = part.slice(0, index).trim();
    if (!key) continue;
    out[key] = decodeURIComponent(part.slice(index + 1).trim());
  }
  return out;
}

function resolvePublicDir() {
  const candidates = [path.join(__dirname, "public"), path.join(__dirname, "..", "public")];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return candidates[0];
}

function sendJson(res, status, payload, extraHeaders = {}) {
  const body = Buffer.from(JSON.stringify(payload));
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": body.length,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...extraHeaders
  });
  res.end(body);
}

function sendText(res, status, text, extraHeaders = {}) {
  res.writeHead(status, {
    "Content-Type": "text/plain; charset=utf-8",
    "Content-Length": Buffer.byteLength(text),
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...extraHeaders
  });
  res.end(text);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let tooLarge = false;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        tooLarge = true;
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (tooLarge) return reject(new HttpError(413, "Request body is too large"));
      if (!chunks.length) return resolve({});
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        resolve(parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {});
      } catch {
        reject(new HttpError(400, "Invalid JSON body"));
      }
    });
    req.on("error", () => reject(new HttpError(400, "Could not read the request body")));
  });
}

function createDashboardServer(manager, options = {}) {
  if (!manager || typeof manager.getState !== "function") {
    throw new Error("createDashboardServer requires a ShowcaseManager");
  }
  const password = String(
    options.password !== undefined ? options.password : process.env.DASHBOARD_PASSWORD || ""
  );
  if (!password) throw new Error("DASHBOARD_PASSWORD is required");
  const sessionSecret = String(
    options.sessionSecret || process.env.SESSION_SECRET || crypto.randomBytes(32).toString("hex")
  );
  const publicDir = options.publicDir || resolvePublicDir();
  const cookieSecure = options.cookieSecure === true;
  const loginFailures = new Map();

  function signSession(expires) {
    const nonce = crypto.randomBytes(8).toString("hex");
    const payload = `${expires}.${nonce}`;
    const signature = crypto.createHmac("sha256", sessionSecret).update(payload).digest("base64url");
    return `${payload}.${signature}`;
  }

  function verifySessionToken(token) {
    const parts = String(token || "").split(".");
    if (parts.length !== 3) return false;
    const [expires, nonce, signature] = parts;
    if (!/^\d+$/.test(expires) || !/^[a-f0-9]+$/.test(nonce)) return false;
    if (Number(expires) * 1000 < Date.now()) return false;
    const expected = crypto
      .createHmac("sha256", sessionSecret)
      .update(`${expires}.${nonce}`)
      .digest("base64url");
    try {
      return crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
    } catch {
      return false;
    }
  }

  function isAuthenticated(req) {
    const authHeader = String(req.headers.authorization || "");
    if (/^Bearer\s+/i.test(authHeader)) {
      const candidate = authHeader.replace(/^Bearer\s+/i, "").trim();
      if (safeEqual(candidate, password)) return true;
    }
    const cookies = parseCookies(req.headers.cookie);
    return verifySessionToken(cookies[SESSION_COOKIE]);
  }

  function requestIsSecure(req) {
    if (cookieSecure) return true;
    return String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim() === "https";
  }

  function sessionCookie(req, value, maxAge) {
    const parts = [
      `${SESSION_COOKIE}=${encodeURIComponent(value)}`,
      "Path=/",
      "HttpOnly",
      "SameSite=Lax",
      `Max-Age=${maxAge}`
    ];
    if (requestIsSecure(req)) parts.push("Secure");
    return parts.join("; ");
  }

  function clientIp(req) {
    const forwarded = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
    return forwarded || (req.socket && req.socket.remoteAddress) || "unknown";
  }

  function loginAllowed(ip) {
    const now = Date.now();
    const entry = loginFailures.get(ip);
    if (!entry) return true;
    if (entry.resetAt <= now) {
      loginFailures.delete(ip);
      return true;
    }
    return entry.count < LOGIN_MAX_FAILURES;
  }

  function noteLoginFailure(ip) {
    const now = Date.now();
    const entry = loginFailures.get(ip);
    if (!entry || entry.resetAt <= now) {
      loginFailures.set(ip, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
    } else {
      entry.count += 1;
    }
  }

  function safeStaticPath(pathname) {
    let decoded;
    try {
      decoded = decodeURIComponent(pathname);
    } catch {
      return null;
    }
    if (decoded.includes("\0")) return null;
    const relative = decoded === "/" ? "index.html" : decoded.replace(/^\/+/, "");
    const resolved = path.resolve(publicDir, relative);
    if (resolved !== publicDir && !resolved.startsWith(publicDir + path.sep)) return null;
    return resolved;
  }

  function serveStatic(req, res, pathname) {
    const filePath = safeStaticPath(pathname);
    if (!filePath) return sendText(res, 404, "Not found");
    let stat;
    try {
      stat = fs.statSync(filePath);
    } catch {
      return sendText(res, 404, "Not found");
    }
    if (stat.isDirectory()) return sendText(res, 404, "Not found");
    const type = MIME_TYPES[path.extname(filePath).toLowerCase()] || "application/octet-stream";
    res.writeHead(200, {
      "Content-Type": type,
      "Content-Length": stat.size,
      "Cache-Control": "no-cache",
      "X-Content-Type-Options": "nosniff"
    });
    if (req.method === "HEAD") {
      res.end();
      return;
    }
    fs.createReadStream(filePath).pipe(res);
  }

  async function handleApi(req, res, url) {
    const method = req.method || "GET";
    const pathname = url.pathname;
    const route = pathname.slice(4); // after "/api"

    if (pathname === "/api/health" && method === "GET") {
      return sendJson(res, 200, {
        ok: true,
        name: "showcase-bot-dashboard",
        time: Date.now()
      });
    }

    if (pathname === "/api/auth" && method === "GET") {
      return sendJson(res, 200, {
        authenticated: isAuthenticated(req),
        passwordRequired: true
      });
    }

    if (pathname === "/api/login" && method === "POST") {
      const ip = clientIp(req);
      if (!loginAllowed(ip)) {
        return sendJson(res, 429, { error: "Too many failed attempts. Try again in a few minutes." });
      }
      const body = await readJsonBody(req);
      const candidate = typeof body.password === "string" ? body.password : "";
      if (!safeEqual(candidate, password)) {
        noteLoginFailure(ip);
        return sendJson(res, 401, { error: "Incorrect password" });
      }
      loginFailures.delete(ip);
      const expires = Math.floor(Date.now() / 1000) + SESSION_TTL_SEC;
      const token = signSession(expires);
      res.setHeader("Set-Cookie", sessionCookie(req, token, SESSION_TTL_SEC));
      return sendJson(res, 200, { ok: true });
    }

    if (pathname === "/api/logout" && method === "POST") {
      res.setHeader("Set-Cookie", sessionCookie(req, "", 0));
      return sendJson(res, 200, { ok: true });
    }

    if (pathname.startsWith("/api/") && !isAuthenticated(req)) {
      return sendJson(res, 401, { error: "Authentication required" });
    }

    if (pathname === "/api/state" && method === "GET") {
      return sendJson(res, 200, manager.getState({ since: url.searchParams.get("since") || 0 }));
    }

    if (pathname === "/api/sessions" && method === "POST") {
      const body = await readJsonBody(req);
      const session = await manager.addSession(body);
      return sendJson(res, 201, { session });
    }

    if (pathname === "/api/sync" && method === "POST") {
      const results = await manager.syncCommands();
      return sendJson(res, 200, { results });
    }

    const actionMatch = /^\/api\/sessions\/(.+)\/(start|stop|restart)$/.exec(pathname);
    if (actionMatch && method === "POST") {
      let sessionId;
      try {
        sessionId = decodeURIComponent(actionMatch[1]);
      } catch {
        throw new HttpError(400, "Invalid session ID");
      }
      const action = actionMatch[2];
      const session =
        action === "start"
          ? await manager.startSession(sessionId)
          : action === "stop"
            ? await manager.stopSession(sessionId)
            : await manager.restartSession(sessionId);
      return sendJson(res, 200, { session });
    }

    const deleteMatch = /^\/api\/sessions\/(.+)$/.exec(pathname);
    if (deleteMatch && method === "DELETE") {
      let sessionId;
      try {
        sessionId = decodeURIComponent(deleteMatch[1]);
      } catch {
        throw new HttpError(400, "Invalid session ID");
      }
      const result = await manager.removeSession(sessionId);
      return sendJson(res, 200, result);
    }

    if (route === "" && method === "GET") {
      return sendJson(res, 200, { ok: true, name: "showcase-bot-dashboard" });
    }

    return sendJson(res, 404, { error: "API endpoint not found" });
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || "/", "http://localhost");
      if (url.pathname.startsWith("/api/")) {
        await handleApi(req, res, url);
        return;
      }
      if (req.method !== "GET" && req.method !== "HEAD") {
        return sendText(res, 405, "Method not allowed");
      }
      return serveStatic(req, res, url.pathname);
    } catch (error) {
      if (res.headersSent) {
        try {
          res.end();
        } catch {}
        return;
      }
      if (error instanceof HttpError) {
        return sendJson(res, error.status, { error: error.message });
      }
      console.error("[dashboard] request failed:", error);
      return sendJson(res, 500, { error: "Internal server error" });
    }
  });

  function listen(port = 0, host = "127.0.0.1") {
    return new Promise((resolve, reject) => {
      const onError = (error) => {
        server.off("listening", onListening);
        reject(error);
      };
      const onListening = () => {
        server.off("error", onError);
        const address = server.address();
        resolve({
          port: address && typeof address === "object" ? address.port : port,
          host
        });
      };
      server.once("error", onError);
      server.once("listening", onListening);
      server.listen(port, host);
    });
  }

  function close() {
    return new Promise((resolve) => {
      if (!server.listening) return resolve();
      server.close(() => resolve());
    });
  }

  return { server, listen, close, manager, publicDir };
}

async function main() {
  if (!process.env.DASHBOARD_PASSWORD) {
    console.error("DASHBOARD_PASSWORD is required. Set it in the environment or /etc/showcase-bot.env");
    process.exit(1);
  }
  const port = Number(process.env.PORT) || 4310;
  const host = process.env.HOST || "127.0.0.1";
  const manager = new ShowcaseManager();
  await manager.init();
  const dashboard = createDashboardServer(manager, {
    password: process.env.DASHBOARD_PASSWORD,
    sessionSecret: process.env.SESSION_SECRET
  });
  const address = await dashboard.listen(port, host);
  console.log(`Showcase bot dashboard listening on http://${address.host}:${address.port}`);
  console.log(`Commands: ${manager.commandsDir}`);
  console.log(`Sessions: ${manager.sessionsDir}`);

  let closing = false;
  async function shutdown(signal) {
    if (closing) return;
    closing = true;
    console.log(`Shutting down (${signal})...`);
    try {
      await dashboard.close();
    } catch {}
    try {
      await manager.close();
    } catch {}
    process.exit(0);
  }
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}

module.exports = { createDashboardServer, main };
