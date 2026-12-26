import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const loader = require("../dist/cjs/sdk/loader.js");
const origNeed = loader.need;
const legacy = require("../dist/cjs/legacy/index.js");
const { defineCommand } = require("../dist/cjs/sdk/commands/define.js");
const { SessionManager } = require("../dist/cjs/sdk/session-manager.js");
const { MemoryAdapter } = require("../dist/cjs/sdk/testing.js");
const { Notifier } = require("../dist/cjs/sdk/common/permission.js");
const { Connection } = require("../dist/cjs/lib/connection.js");
const { TelegramAdapter } = require("../dist/cjs/sdk/adapters/telegram.js");
const { AuthFileCorruptError } = require("../dist/cjs/lib/auth.js");
const proxy = require("../dist/cjs/sdk/common/proxy.js");
const senders = require("../dist/cjs/sdk/senders.js");

const cleanup = [];
afterEach(async () => {
  loader.need = origNeed;
  while (cleanup.length) {
    try {
      await cleanup.pop()();
    } catch {}
  }
});

const wait = (ms = 10) => new Promise((resolve) => setTimeout(resolve, ms));

function tmpDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hashan-hardening-"));
  cleanup.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// `lib/connection` caches the Baileys module for the process, so keep one
// mutable fake and swap the socket/calls per test.
let currentSock = null;
let currentCalls = null;
const fakeBaileys = {
  makeWASocket: (opts) => {
    currentCalls.push(opts);
    return currentSock;
  },
  initAuthCreds: () => ({ registered: false, me: null }),
  BufferJSON: { replacer: (_k, v) => v, reviver: (_k, v) => v },
  proto: { Message: { AppStateSyncKeyData: { fromObject: (v) => v } } },
  fetchLatestBaileysVersion: async () => ({ version: [2, 3000, 0] }),
  DisconnectReason: { loggedOut: 401 },
  Browsers: { macOS: (browser) => ["Mac OS", browser, "14.4.1"] },
  jidNormalizedUser: (jid) => jid,
  getContentType: () => undefined,
  normalizeMessageContent: (c) => c,
  makeCacheableSignalKeyStore: (k) => k
};

function stubBaileys(overrides = {}) {
  currentSock = {
    ev: new EventEmitter(),
    ws: { close() {}, isClosed: false, readyState: 1 },
    sendPresenceUpdate: async () => {},
    authState: { creds: { registered: true } }
  };
  currentCalls = [];
  Object.assign(fakeBaileys, overrides);
  loader.need = (id) => (id === "@whiskeysockets/baileys" || id === "baileys" ? fakeBaileys : origNeed(id));
  return { fake: fakeBaileys, fakeSock: currentSock, calls: currentCalls };
}

describe("handler validation", () => {
  it("rejects modern commands and legacy plugins without a handler", () => {
    assert.throws(() => defineCommand({ name: "noop" }), /must define an execute or run handler/);
    assert.throws(() => legacy.define({ name: "noop" }), /must define a run\(\) handler/);
    assert.throws(() => legacy.defineBot({ name: "noop" }), /must define a run\(\) or async\(\) handler/);
    assert.equal(typeof defineCommand({ name: "ok", run: async () => {} }).execute, "function");
    assert.equal(typeof legacy.define({ name: "ok", run: async () => {} }).run, "function");
    assert.ok(legacy.defineBot({ name: "ok", async: async () => {} }));
  });
});

describe("session metadata failures", () => {
  it("reports storage:error for corrupt session.json during recover()", async () => {
    const dir = tmpDir();
    const broken = path.join(dir, "telegram", "broken");
    fs.mkdirSync(broken, { recursive: true });
    fs.writeFileSync(path.join(broken, "session.json"), "{not json");
    const events = [];
    const mgr = new SessionManager({
      dir,
      adapterFactory: (platform, sessionId, accountId) => new MemoryAdapter(platform, sessionId, accountId),
      onEvent: (sessionId, evt, data) => events.push({ sessionId, evt, data })
    });
    cleanup.push(() => mgr.shutdown());
    const result = await mgr.recover();
    assert.deepEqual(result.recovered, []);
    const err = events.find((e) => e.evt === "storage:error");
    assert.ok(err);
    assert.equal(err.sessionId, "telegram:broken");
    assert.equal(err.data.action, "read");
    assert.equal(err.data.file, "session.json");
    assert.equal(typeof err.data.error, "string");
  });

  it("reports storage:error for non-object session metadata", async () => {
    const dir = tmpDir();
    const broken = path.join(dir, "telegram", "array");
    fs.mkdirSync(broken, { recursive: true });
    fs.writeFileSync(path.join(broken, "session.json"), "[]");
    const events = [];
    const mgr = new SessionManager({
      dir,
      adapterFactory: (platform, sessionId, accountId) => new MemoryAdapter(platform, sessionId, accountId),
      onEvent: (sessionId, evt, data) => events.push({ sessionId, evt, data })
    });
    cleanup.push(() => mgr.shutdown());
    await mgr.recover();
    const err = events.find((e) => e.evt === "storage:error");
    assert.ok(err);
    assert.match(err.data.error, /JSON object/);
  });
});

describe("Notifier timer", () => {
  it("unrefs the inter-message delay timer", async () => {
    const sent = [];
    const sock = {
      sendMessage: async (jid, content) => {
        sent.push([jid, content]);
      }
    };
    const notifier = new Notifier(sock, "owner@s.whatsapp.net");
    const realSetTimeout = globalThis.setTimeout;
    let timer = null;
    globalThis.setTimeout = (fn, ms, ...args) => {
      const t = realSetTimeout(fn, ms, ...args);
      if (ms === 1000) timer = t;
      return t;
    };
    try {
      await notifier.send("one");
      await wait(15);
      assert.deepEqual(sent, [["owner@s.whatsapp.net", { text: "one" }]]);
      assert.ok(timer, "expected the queue delay timer");
      assert.equal(timer.hasRef(), false);
      clearTimeout(timer);
    } finally {
      globalThis.setTimeout = realSetTimeout;
    }
  });
});

describe("legacy Telegram auto-retry", () => {
  it("installs bounded autoRetry defaults", async () => {
    let retryOpts = null;
    const installed = [];
    class FakeBot {
      constructor(token, opts) {
        this.token = token;
        this.opts = opts;
        this.api = {
          config: { use: (plugin) => installed.push(plugin) },
          setMyCommands: async () => ({})
        };
      }
      command() {}
      use() {}
      on() {}
      catch() {}
      start() {
        return Promise.resolve();
      }
      stop() {
        return Promise.resolve();
      }
    }
    loader.need = (id) => {
      if (id === "grammy") return { Bot: FakeBot };
      if (id === "@grammyjs/auto-retry") {
        return {
          autoRetry: (opts) => {
            retryOpts = opts;
            return { name: "retry" };
          }
        };
      }
      if (id === "@grammyjs/files") return { hydrateFiles: () => ({ name: "files" }) };
      return origNeed(id);
    };
    const platform = new legacy.Platform({
      platform: "telegram",
      telegram_token: "123:TEST",
      plugins_dir: path.join(tmpDir(), "plugins")
    });
    await platform.startTelegram();
    assert.deepEqual(retryOpts, { maxRetryAttempts: 3, maxDelaySeconds: 60 });
    assert.ok(installed.length >= 1);
    await platform.stop();
  });
});

describe("Connection auth and store", () => {
  it("rejects corrupt credentials and non-directory session paths", async () => {
    const dir = tmpDir();
    const corrupt = path.join(dir, "corrupt-auth");
    fs.mkdirSync(corrupt, { recursive: true });
    fs.writeFileSync(path.join(corrupt, "creds.json"), "{oops");
    stubBaileys();
    const conn = new Connection({
      plugins_dir: path.join(dir, "plugins"),
      session_dir: corrupt,
      pairing: { state: false, number: "" }
    });
    await assert.rejects(
      () => conn.connect(),
      (err) => err instanceof AuthFileCorruptError
    );

    const file = path.join(dir, "not-a-dir");
    fs.writeFileSync(file, "x");
    const conn2 = new Connection({
      plugins_dir: path.join(dir, "plugins"),
      session_dir: file,
      pairing: { state: false, number: "" }
    });
    await assert.rejects(() => conn2.connect(), /not a directory/);
  });

  it("connects with makeWASocket, exposes proxy, keeps store null and persists creds", async () => {
    const dir = tmpDir();
    const authDir = path.join(dir, "auth");
    const { fakeSock, calls } = stubBaileys();
    const conn = new Connection({
      plugins_dir: path.join(dir, "plugins"),
      session_dir: authDir,
      pairing: { state: false, number: "" },
      proxy: "http://127.0.0.1:8080"
    });
    await conn.connect();
    assert.equal(conn.store, null);
    assert.equal(fakeSock.proxy, "http://127.0.0.1:8080");
    assert.equal(calls[0].browser[1], "Firefox");
    fakeSock.ev.emit("creds.update", {});
    await wait(20);
    const saved = JSON.parse(fs.readFileSync(path.join(authDir, "creds.json"), "utf8"));
    assert.equal(saved.registered, false);
    await conn.close();
  });
});

describe("network hardening", () => {
  it("retries Telegram downloads on retryable failures", async () => {
    const adapter = new TelegramAdapter("telegram:dl", "dl", {
      token: "123:TEST",
      mode: "webhook",
      botInfo: {
        id: 1,
        is_bot: true,
        first_name: "T",
        username: "t",
        can_join_groups: true,
        can_read_all_group_messages: false,
        supports_inline_queries: false
      }
    });
    await adapter.initialize();
    cleanup.push(() => adapter.destroy());
    adapter.api.getFile = async () => ({ file_path: "photos/a.jpg" });
    const realFetch = globalThis.fetch;
    let fetchCalls = 0;
    globalThis.fetch = async () => {
      fetchCalls++;
      if (fetchCalls === 1) return { ok: false, status: 503 };
      return { ok: true, status: 200, arrayBuffer: async () => Buffer.from("image") };
    };
    cleanup.push(() => {
      globalThis.fetch = realFetch;
    });
    const buf = await adapter.downloadFile("f1");
    assert.equal(buf.toString(), "image");
    assert.equal(fetchCalls, 2);
  });

  it("retries sender media fetches on retryable statuses", async () => {
    const original = proxy.proxyFetch;
    let fetchCalls = 0;
    proxy.proxyFetch = async () => {
      fetchCalls++;
      if (fetchCalls < 3) return { ok: false, status: 503, arrayBuffer: async () => Buffer.alloc(0) };
      return { ok: true, status: 200, arrayBuffer: async () => Buffer.from("pic") };
    };
    cleanup.push(() => {
      proxy.proxyFetch = original;
    });
    const sent = [];
    const sock = {
      getBusinessProfile: async () => ({}),
      profilePictureUrl: async () => "https://pic.test/a.png",
      sendMessage: async (...args) => {
        sent.push(args);
      }
    };
    await senders.sendContact(sock, "jid", [{ number: "15550005555", name: "Ed" }], {});
    assert.equal(fetchCalls, 3);
    assert.match(sent[0][1].contacts.contacts[0].vcard, /PHOTO;BASE64:/);
  });
});
