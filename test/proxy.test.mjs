import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import {
  getProxyUrl,
  parseNoProxy,
  shouldProxy,
  normalizeProxyUrl,
  getProxyAgent,
  createProxyAgent,
  getFetchAgent,
  getProxyDispatcher,
  closeProxyDispatchers,
  proxyFetch,
  fetchViaProxy,
  fetchWithRetry
} from "../dist/cjs/sdk/common/proxy.js";

const require = createRequire(import.meta.url);
const PROXY_ENV_KEYS = [
  "HTTPS_PROXY",
  "https_proxy",
  "HTTP_PROXY",
  "http_proxy",
  "ALL_PROXY",
  "all_proxy",
  "NO_PROXY",
  "no_proxy"
];

const cleanup = [];
const savedEnv = {};
for (const key of PROXY_ENV_KEYS) savedEnv[key] = process.env[key];

function clearProxyEnv() {
  for (const key of PROXY_ENV_KEYS) delete process.env[key];
}

function restoreEnv() {
  for (const key of PROXY_ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
}

afterEach(async () => {
  restoreEnv();
  while (cleanup.length) {
    try {
      await cleanup.pop()();
    } catch {}
  }
});

/** Start an HTTP origin server. */
function startTarget(handler) {
  const server = http.createServer(handler);
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      cleanup.push(() => new Promise((r) => server.close(() => r())));
      resolve(`http://127.0.0.1:${server.address().port}`);
    });
  });
}

/** Start a tiny HTTP CONNECT proxy that records the destinations it tunnels to. */
function startConnectProxy() {
  const connects = [];
  const sockets = new Set();
  const server = net.createServer((client) => {
    sockets.add(client);
    client.on("close", () => sockets.delete(client));
    client.on("error", () => {});
    let header = Buffer.alloc(0);
    const onData = (chunk) => {
      header = Buffer.concat([header, chunk]);
      const end = header.indexOf("\r\n\r\n");
      if (end === -1) return;
      client.off("data", onData);
      const first = header.subarray(0, end).toString("latin1").split("\r\n")[0];
      const [method, dest] = first.split(" ");
      if (method !== "CONNECT") {
        client.end("HTTP/1.1 405 Method Not Allowed\r\n\r\n");
        return;
      }
      connects.push(dest);
      const [host, port] = dest.split(":");
      const upstream = net.connect(Number(port), host, () => {
        client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        const rest = header.subarray(end + 4);
        if (rest.length) upstream.write(rest);
        client.pipe(upstream);
        upstream.pipe(client);
      });
      sockets.add(upstream);
      upstream.on("close", () => sockets.delete(upstream));
      upstream.on("error", () => client.destroy());
      client.on("error", () => upstream.destroy());
    };
    client.on("data", onData);
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      cleanup.push(
        () =>
          new Promise((r) => {
            for (const s of sockets) s.destroy();
            server.close(() => r());
          })
      );
      resolve({ url: `http://127.0.0.1:${server.address().port}`, connects });
    });
  });
}

describe("proxy helpers", () => {
  it("normalizes proxy URLs and rejects empty/invalid values", () => {
    assert.equal(normalizeProxyUrl("  http://host:8080  "), "http://host:8080");
    assert.equal(normalizeProxyUrl("host:8080"), "http://host:8080");
    assert.equal(normalizeProxyUrl("https://user:pass@host:8443"), "https://user:pass@host:8443");
    assert.equal(normalizeProxyUrl("socks5://host:1080"), "socks5://host:1080");
    assert.equal(normalizeProxyUrl(""), null);
    assert.equal(normalizeProxyUrl(null), null);
    assert.equal(normalizeProxyUrl(undefined), null);
  });

  it("resolves the proxy URL from options before environment variables", () => {
    clearProxyEnv();
    assert.equal(getProxyUrl(), null);
    assert.equal(getProxyUrl({ proxy: "http://opt:1" }), "http://opt:1");

    process.env.ALL_PROXY = "http://all:1";
    assert.equal(getProxyUrl(), "http://all:1");
    process.env.HTTP_PROXY = "http://http:1";
    assert.equal(getProxyUrl(), "http://http:1");
    process.env.HTTPS_PROXY = "http://https:1";
    assert.equal(getProxyUrl(), "http://https:1");
    assert.equal(getProxyUrl({ proxy: "http://opt:2" }), "http://opt:2");
  });

  it("parses NO_PROXY entries and applies suffix, wildcard, port and IPv6 rules", () => {
    clearProxyEnv();
    assert.deepEqual(parseNoProxy(), []);
    process.env.NO_PROXY = " localhost , .example.com ,, 10.0.0.1 ";
    assert.deepEqual(parseNoProxy(), ["localhost", ".example.com", "10.0.0.1"]);

    assert.equal(shouldProxy("https://api.telegram.org"), true);
    process.env.NO_PROXY = "*";
    assert.equal(shouldProxy("https://api.telegram.org"), false);

    process.env.NO_PROXY = "telegram.org";
    assert.equal(shouldProxy("https://api.telegram.org"), false);
    assert.equal(shouldProxy("https://telegram.org"), false);
    assert.equal(shouldProxy("https://nottelegram.org"), true);

    process.env.NO_PROXY = ".example.com";
    assert.equal(shouldProxy("https://example.com"), false);
    assert.equal(shouldProxy("https://api.example.com"), false);
    assert.equal(shouldProxy("https://badexample.com"), true);

    process.env.NO_PROXY = "*.internal";
    assert.equal(shouldProxy("https://svc.internal"), false);
    assert.equal(shouldProxy("https://svc.example.com"), true);

    process.env.NO_PROXY = "api.example.com:8443";
    assert.equal(shouldProxy("https://api.example.com/x"), false);
    assert.equal(shouldProxy("https://other.example.com/x"), true);

    process.env.NO_PROXY = "[::1]:8080";
    assert.equal(shouldProxy("http://[::1]:3000/x"), false);

    // Invalid target URLs fall back to matching the raw string.
    process.env.NO_PROXY = "localhost";
    assert.equal(shouldProxy("localhost"), false);
    assert.equal(shouldProxy("localhost:3000"), false);
  });

  it("creates proxy agents only when a proxy applies", () => {
    clearProxyEnv();
    assert.equal(getProxyAgent("https://web.whatsapp.com"), undefined);

    const agent = getProxyAgent("https://web.whatsapp.com", { proxy: "http://127.0.0.1:8080" });
    assert.equal(agent?.constructor?.name, "HttpsProxyAgent");

    process.env.HTTPS_PROXY = "http://127.0.0.1:9090";
    const envAgent = getFetchAgent("https://api.telegram.org");
    assert.equal(envAgent?.constructor?.name, "HttpsProxyAgent");
    assert.equal(createProxyAgent({ proxy: "http://127.0.0.1:1" })?.constructor?.name, "HttpsProxyAgent");

    process.env.NO_PROXY = "telegram.org";
    assert.equal(getProxyAgent("https://api.telegram.org"), undefined);
    assert.equal(getProxyAgent("https://web.whatsapp.com")?.constructor?.name, "HttpsProxyAgent");

    // Invalid proxy URL is ignored instead of throwing.
    assert.equal(getProxyAgent("https://web.whatsapp.com", { proxy: "http://[bad" }), undefined);

    // SOCKS needs the optional socks-proxy-agent package.
    let socksInstalled = false;
    try {
      require.resolve("socks-proxy-agent");
      socksInstalled = true;
    } catch {}
    const socksAgent = getProxyAgent("https://web.whatsapp.com", { proxy: "socks5://127.0.0.1:1080" });
    if (socksInstalled) assert.match(socksAgent?.constructor?.name || "", /Socks/);
    else assert.equal(socksAgent, undefined);
  });

  it("does not load proxy agents when no proxy is configured", () => {
    clearProxyEnv();
    const probe = `
      const proxy = require("./dist/cjs/sdk/common/proxy.js");
      proxy.getProxyAgent("https://web.whatsapp.com");
      console.log(JSON.stringify({ loaded: Object.keys(require.cache).some((k) => k.includes("https-proxy-agent")) }));
    `;
    const res = spawnSync(process.execPath, ["-e", probe], {
      encoding: "utf8",
      cwd: process.cwd(),
      env: { ...process.env, HTTPS_PROXY: "", HTTP_PROXY: "", ALL_PROXY: "", NO_PROXY: "" }
    });
    assert.equal(res.status, 0, res.stderr);
    assert.deepEqual(JSON.parse(res.stdout.trim()), { loaded: false });
  });
});

describe("fetchViaProxy", () => {
  it("fetches directly when no proxy is configured", async () => {
    clearProxyEnv();
    const base = await startTarget((req, res) => {
      if (req.url === "/redirect") {
        res.writeHead(302, { location: "/hello" });
        res.end();
        return;
      }
      if (req.url === "/missing") {
        res.writeHead(404);
        res.end("nope");
        return;
      }
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("hello world");
    });
    const ok = await fetchViaProxy(`${base}/hello`);
    assert.equal(ok.ok, true);
    assert.equal(ok.status, 200);
    assert.equal(await ok.text(), "hello world");
    assert.equal(Buffer.from(await ok.arrayBuffer()).toString(), "hello world");

    const redirected = await fetchViaProxy(`${base}/redirect`);
    assert.equal(redirected.status, 200);
    assert.equal(await redirected.text(), "hello world");

    const missing = await fetchViaProxy(`${base}/missing`);
    assert.equal(missing.ok, false);
    assert.equal(missing.status, 404);

    const noFollow = await fetchViaProxy(`${base}/redirect`, { maxRedirects: 0 });
    assert.equal(noFollow.status, 302);
  });

  it("tunnels requests through an HTTP proxy and honors NO_PROXY", async () => {
    clearProxyEnv();
    const base = await startTarget((req, res) => {
      res.writeHead(200);
      res.end("via-proxy");
    });
    const proxy = await startConnectProxy();
    const res = await fetchViaProxy(`${base}/x`, { proxy: proxy.url });
    assert.equal(await res.text(), "via-proxy");
    assert.equal(proxy.connects.length, 1);
    assert.match(proxy.connects[0], /^127\.0\.0\.1:\d+$/);

    process.env.NO_PROXY = "127.0.0.1";
    const direct = await fetchViaProxy(`${base}/y`, { proxy: proxy.url });
    assert.equal(await direct.text(), "via-proxy");
    assert.equal(proxy.connects.length, 1);
  });

  it("proxyFetch uses the proxy for global fetch", async () => {
    clearProxyEnv();
    const base = await startTarget((req, res) => {
      res.writeHead(200);
      res.end("pf-ok");
    });
    const proxy = await startConnectProxy();
    const res = await proxyFetch(`${base}/x`, { proxy: proxy.url });
    assert.equal(res.status, 200);
    assert.equal(await res.text(), "pf-ok");
    assert.equal(proxy.connects.length, 1);
  });

  it("reuses one ProxyAgent per proxy URL and respects a caller dispatcher", async () => {
    clearProxyEnv();
    const originalFetch = globalThis.fetch;
    const seen = [];
    globalThis.fetch = async (_url, init) => {
      seen.push(init?.dispatcher);
      return new Response("ok");
    };
    try {
      const proxy = "http://127.0.0.1:18080";
      await proxyFetch("https://example.com/a", { proxy });
      await proxyFetch("https://example.com/b", { proxy });
      const dispatcher = getProxyDispatcher("https://discord.com/api/v10", { proxy });
      assert.ok(dispatcher);
      assert.equal(seen[0], seen[1]);
      assert.equal(seen[0], dispatcher);

      const custom = { dispatch() {} };
      await proxyFetch("https://example.com/c", { proxy, dispatcher: custom });
      assert.equal(seen[2], custom);
    } finally {
      globalThis.fetch = originalFetch;
      await closeProxyDispatchers();
    }
  });
});

describe("fetch timeout and retries", () => {
  it("fetchViaProxy and proxyFetch enforce timeouts", async () => {
    clearProxyEnv();
    const base = await startTarget(() => {});
    await assert.rejects(() => fetchViaProxy(`${base}/slow`, { timeoutMs: 40 }), /timed out/i);
    await assert.rejects(() => proxyFetch(`${base}/slow`, { timeoutMs: 40 }), /abort|timeout/i);
  });

  it("fetchWithRetry retries statuses, network errors and honours retry-after", async () => {
    clearProxyEnv();
    let attempts = 0;
    let rateAttempts = 0;
    const base = await startTarget((req, res) => {
      attempts++;
      if (req.url === "/eventual") {
        if (attempts < 3) {
          res.writeHead(503);
          res.end("busy");
          return;
        }
        res.writeHead(200);
        res.end("ok");
        return;
      }
      if (req.url === "/always") {
        res.writeHead(500);
        res.end("bad");
        return;
      }
      if (req.url === "/rate") {
        rateAttempts++;
        if (rateAttempts === 1) {
          res.writeHead(429, { "retry-after": "0.01" });
          res.end("slow down");
          return;
        }
        res.writeHead(200);
        res.end("rate-ok");
        return;
      }
      req.socket.destroy();
    });

    const ok = await fetchWithRetry(`${base}/eventual`, {}, { attempts: 3, retryDelayMs: 1 });
    assert.equal(ok.status, 200);
    assert.equal(await ok.text(), "ok");
    assert.equal(attempts, 3);

    attempts = 0;
    const failed = await fetchWithRetry(`${base}/always`, {}, { attempts: 2, retryDelayMs: 1 });
    assert.equal(failed.status, 500);
    assert.equal(await failed.text(), "bad");
    assert.equal(attempts, 2);

    const rate = await fetchWithRetry(`${base}/rate`, {}, { attempts: 2, retryDelayMs: 1, maxDelayMs: 20 });
    assert.equal(rate.status, 200);
    assert.equal(await rate.text(), "rate-ok");
    assert.equal(rateAttempts, 2);

    await assert.rejects(
      () => fetchWithRetry(`${base}/reset`, {}, { attempts: 2, retryDelayMs: 1 }),
      /fetch failed|socket|ECONN|closed/i
    );
  });
});

describe("Telegram adapter proxy", () => {
  const BOT_INFO = {
    id: 1,
    is_bot: true,
    first_name: "Test",
    username: "test_bot",
    can_join_groups: true,
    can_read_all_group_messages: false,
    supports_inline_queries: false
  };

  it("configures grammy with a proxy agent and leaves it unset otherwise", async () => {
    clearProxyEnv();
    const { TelegramAdapter } = await import("../dist/cjs/sdk/adapters/telegram.js");

    const withProxy = new TelegramAdapter("telegram:p1", "p1", {
      token: "123456:TEST",
      mode: "webhook",
      botInfo: BOT_INFO,
      proxy: "http://127.0.0.1:8080"
    });
    await withProxy.initialize();
    cleanup.push(() => withProxy.destroy());
    const cfg = withProxy.botInstance.api.options;
    assert.equal(cfg.baseFetchConfig.agent?.constructor?.name, "HttpsProxyAgent");
    assert.equal(withProxy.botInstance.botInfo.id, 1);

    const without = new TelegramAdapter("telegram:p2", "p2", {
      token: "123456:TEST",
      mode: "webhook",
      botInfo: BOT_INFO
    });
    await without.initialize();
    cleanup.push(() => without.destroy());
    assert.equal(without.botInstance.api.options?.baseFetchConfig, undefined);
  });

  it("downloadFile routes through fetchViaProxy when a proxy applies", async () => {
    clearProxyEnv();
    const { TelegramAdapter } = await import("../dist/cjs/sdk/adapters/telegram.js");
    const proxyMod = require("../dist/cjs/sdk/common/proxy.js");
    const origGet = proxyMod.getProxyAgent;
    const origFetch = proxyMod.fetchViaProxy;
    const fakeAgent = { constructor: { name: "FakeAgent" } };
    const calls = [];
    proxyMod.getProxyAgent = () => fakeAgent;
    proxyMod.fetchViaProxy = async (url, opts) => {
      calls.push({ url, opts });
      return {
        ok: true,
        status: 200,
        headers: {},
        arrayBuffer: async () => Buffer.from("image-bytes"),
        text: async () => "image-bytes"
      };
    };
    cleanup.push(() => {
      proxyMod.getProxyAgent = origGet;
      proxyMod.fetchViaProxy = origFetch;
    });

    const adapter = new TelegramAdapter("telegram:p3", "p3", {
      token: "123:TEST",
      mode: "webhook",
      botInfo: BOT_INFO
    });
    await adapter.initialize();
    cleanup.push(() => adapter.destroy());
    adapter.api.getFile = async () => ({ file_path: "photos/a.jpg" });

    const buf = await adapter.downloadFile("f1");
    assert.equal(buf.toString(), "image-bytes");
    assert.equal(calls.length, 1);
    assert.match(calls[0].url, /^https:\/\/api\.telegram\.org\/file\/bot123:TEST\/photos\/a\.jpg$/);
    assert.equal(calls[0].opts.agent, fakeAgent);
  });
});

describe("WhatsApp and session proxy wiring", () => {
  const loader = require("../dist/cjs/sdk/loader.js");
  const origNeed = loader.need;
  const fakeSock = {
    ev: new EventEmitter(),
    ws: { close() {}, isClosed: false, readyState: 1 },
    authState: { creds: { registered: true } },
    sendPresenceUpdate: async () => {}
  };
  let captured = null;
  const fakeBaileys = {
    makeWASocket(opts) {
      captured = opts;
      return fakeSock;
    },
    initAuthCreds: () => ({ registered: true }),
    BufferJSON: { replacer: (_k, v) => v, reviver: (_k, v) => v },
    proto: { Message: { AppStateSyncKeyData: { fromObject: (v) => v } } },
    fetchLatestBaileysVersion: async () => ({ version: [2, 3000, 0] }),
    DisconnectReason: { loggedOut: 401 },
    Browsers: { macOS: (browser) => ["Mac OS", browser, "14.4.1"] },
    jidNormalizedUser: (j) => j,
    getContentType: () => undefined,
    normalizeMessageContent: (c) => c,
    makeCacheableSignalKeyStore: (k) => k
  };
  async function connectWithOptions(opts) {
    loader.need = (id) => (id === "@whiskeysockets/baileys" || id === "baileys" ? fakeBaileys : origNeed(id));
    cleanup.push(() => {
      loader.need = origNeed;
    });
    captured = null;
    const { Connection } = require("../dist/cjs/lib/connection.js");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hashan-wa-proxy-"));
    cleanup.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    const conn = new Connection({
      plugins_dir: path.join(dir, "plugins"),
      session_dir: path.join(dir, "auth"),
      pairing: { state: false, number: "" },
      ...opts
    });
    await conn.connect();
    return conn;
  }

  it("passes the proxy agent to makeWASocket (explicit option and env)", async () => {
    clearProxyEnv();

    await connectWithOptions({ proxy: "http://127.0.0.1:8080" });
    assert.deepEqual(captured.browser, ["Mac OS", "Firefox", "14.4.1"]);
    assert.equal(captured.agent?.constructor?.name, "HttpsProxyAgent");
    assert.equal(captured.fetchAgent, captured.agent);
    assert.equal(String(captured.agent.proxy?.href || captured.agent.proxy), "http://127.0.0.1:8080/");

    clearProxyEnv();
    process.env.HTTPS_PROXY = "http://127.0.0.1:9090";
    await connectWithOptions({});
    assert.equal(captured.agent?.constructor?.name, "HttpsProxyAgent");
  });

  it("skips the agent when NO_PROXY matches or no proxy is configured", async () => {
    clearProxyEnv();

    await connectWithOptions({});
    assert.equal(captured.agent, undefined);
    assert.equal(captured.fetchAgent, undefined);

    clearProxyEnv();
    process.env.HTTPS_PROXY = "http://127.0.0.1:9090";
    process.env.NO_PROXY = "web.whatsapp.com";
    await connectWithOptions({});
    assert.equal(captured.agent, undefined);
  });

  it("WhatsAppAdapter forwards opts.proxy to its Connection", async () => {
    clearProxyEnv();
    const { WhatsAppAdapter } = await import("../dist/cjs/sdk/adapters/whatsapp.js");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hashan-wa-opt-"));
    cleanup.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    const adapter = new WhatsAppAdapter("whatsapp:p1", "p1", {
      session_dir: dir,
      plugins_dir: path.join(dir, "plugins"),
      proxy: "http://127.0.0.1:8080"
    });
    await adapter.initialize();
    cleanup.push(() => adapter.destroy());
    assert.equal(adapter._conn.opts.proxy, "http://127.0.0.1:8080");
  });

  it("persists proxy in session.json and restores it on recover()", async () => {
    clearProxyEnv();
    const { SessionManager } = await import("../dist/cjs/sdk/session-manager.js");
    const { MemoryAdapter } = await import("../dist/cjs/sdk/testing.js");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hashan-proxy-meta-"));
    cleanup.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    const seen = [];
    const factory = (platform, sessionId, accountId, opts) => {
      seen.push(opts.proxy);
      return new MemoryAdapter(platform, sessionId, accountId);
    };
    const m1 = new SessionManager({ dir, adapterFactory: factory });
    await m1.add({
      platform: "telegram",
      accountId: "px",
      token: "t",
      proxy: "http://127.0.0.1:3128"
    });
    const meta = JSON.parse(fs.readFileSync(path.join(dir, "telegram", "px", "session.json"), "utf8"));
    assert.equal(meta.proxy, "http://127.0.0.1:3128");
    await m1.shutdown();

    const m2 = new SessionManager({ dir, adapterFactory: factory });
    cleanup.push(() => m2.shutdown());
    const rec = await m2.recover();
    assert.deepEqual(rec.recovered, ["telegram:px"]);
    assert.ok(seen.includes("http://127.0.0.1:3128"));
  });
});
