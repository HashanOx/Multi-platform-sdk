import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { TelegramAdapter } from "../dist/cjs/sdk/adapters/telegram.js";
import { DiscordAdapter } from "../dist/cjs/sdk/adapters/discord.js";
import { WebhookServer, createWebhookServer, verifyDiscordSignature } from "../dist/cjs/sdk/webhook.js";
import { createBot } from "../dist/cjs/sdk/bot.js";

const BOT_INFO = {
  id: 1,
  is_bot: true,
  first_name: "Test",
  username: "test_bot",
  can_join_groups: true,
  can_read_all_group_messages: false,
  supports_inline_queries: false
};

const botsToClose = [];
const tmpDirs = [];

function newSessionsDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hashan-webhook-"));
  tmpDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (botsToClose.length) {
    const bot = botsToClose.pop();
    try {
      await bot.shutdown();
    } catch {}
  }
  while (tmpDirs.length) {
    try {
      fs.rmSync(tmpDirs.pop(), { recursive: true, force: true });
    } catch {}
  }
});

function telegramUpdate(updateId, text, chatId = 42, userId = 7) {
  return {
    update_id: updateId,
    message: {
      message_id: 10 + updateId,
      date: Math.floor(Date.now() / 1000),
      chat: { id: chatId, type: "private", first_name: "Alice" },
      from: { id: userId, is_bot: false, first_name: "Alice", username: "alice" },
      text
    }
  };
}

function makeDiscordKeys() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  const der = publicKey.export({ format: "der", type: "spki" });
  return { publicKeyHex: der.subarray(der.length - 32).toString("hex"), privateKey };
}

function signDiscord(privateKey, body, ts) {
  return crypto.sign(null, Buffer.concat([Buffer.from(ts), Buffer.from(body)]), privateKey).toString("hex");
}

describe("verifyDiscordSignature", () => {
  it("accepts a valid signature and rejects tampering", () => {
    const { publicKeyHex, privateKey } = makeDiscordKeys();
    const now = 1_700_000_000_000;
    const ts = "1700000000";
    const body = JSON.stringify({ type: 1 });
    const sig = signDiscord(privateKey, body, ts);
    assert.equal(verifyDiscordSignature(publicKeyHex, sig, ts, body, { now }), true);
    assert.equal(verifyDiscordSignature(publicKeyHex, sig, ts, body + " ", { now }), false);
    assert.equal(verifyDiscordSignature(publicKeyHex, sig, "1700000001", body, { now }), false);
    const other = makeDiscordKeys().publicKeyHex;
    assert.equal(verifyDiscordSignature(other, sig, ts, body, { now }), false);
    assert.equal(verifyDiscordSignature("", sig, ts, body, { now }), false);
    assert.equal(verifyDiscordSignature(publicKeyHex, "zz", ts, body, { now }), false);
  });

  it("rejects stale, future and malformed timestamps", () => {
    const { publicKeyHex, privateKey } = makeDiscordKeys();
    const baseMs = 1_700_000_000_000;
    const ts = "1700000000";
    const body = JSON.stringify({ type: 1 });
    const sig = signDiscord(privateKey, body, ts);
    assert.equal(verifyDiscordSignature(publicKeyHex, sig, ts, body, { now: baseMs + 300_001 }), false);
    assert.equal(verifyDiscordSignature(publicKeyHex, sig, ts, body, { now: baseMs - 300_001 }), false);
    assert.equal(verifyDiscordSignature(publicKeyHex, sig, ts, body, { now: baseMs + 299_000 }), true);
    assert.equal(verifyDiscordSignature(publicKeyHex, sig, ts, body, { now: baseMs, maxAgeMs: 0 }), true);
    assert.equal(verifyDiscordSignature(publicKeyHex, sig, ts, body, { now: baseMs, maxAgeMs: -1 }), false);
    assert.equal(verifyDiscordSignature(publicKeyHex, sig, "not-a-timestamp", body, { now: baseMs }), false);
    assert.equal(verifyDiscordSignature(publicKeyHex, sig, "0", body, { now: baseMs }), false);
  });
});

describe("TelegramAdapter webhook mode", () => {
  it("reports webhook capability and becomes online without polling", async () => {
    const adapter = new TelegramAdapter("telegram:wh", "wh", {
      token: "123456:TEST",
      mode: "webhook",
      botInfo: BOT_INFO,
      webhook: { secret: "s3cret" }
    });
    assert.equal(adapter.isWebhookMode, true);
    await adapter.initialize();
    await adapter.connect();
    assert.equal(adapter.status, "online");
    assert.ok(adapter.getCapabilities().includes("webhook"));
    assert.ok(!adapter.getCapabilities().includes("polling"));
    await adapter.destroy();
  });

  it("normalizes updates and enforces the secret token", async () => {
    const adapter = new TelegramAdapter("telegram:wh", "wh", {
      token: "123456:TEST",
      mode: "webhook",
      botInfo: BOT_INFO,
      webhook: { secret: "topsecret" }
    });
    await adapter.initialize();
    const received = [];
    adapter.on("message", (m) => received.push(m));

    const update = telegramUpdate(1, "hello webhook");
    const ok = await adapter.handleWebhook({
      body: JSON.stringify(update),
      headers: { "x-telegram-bot-api-secret-token": "topsecret" }
    });
    assert.equal(ok.status, 200);
    assert.equal(received.length, 1);
    const msg = received[0];
    assert.equal(msg.platform, "telegram");
    assert.equal(msg.chat.id, "42");
    assert.equal(msg.chat.type, "private");
    assert.equal(msg.sender.id, "7");
    assert.equal(msg.sender.name, "Alice");
    assert.equal(msg.message.text, "hello webhook");
    for (const fn of ["reply", "send", "edit", "react", "delete", "typing", "read", "forward"]) {
      assert.equal(typeof msg[fn], "function", `missing unified action: ${fn}`);
    }

    const badSecret = await adapter.handleWebhook({
      body: JSON.stringify(telegramUpdate(2, "nope")),
      headers: { "x-telegram-bot-api-secret-token": "wrong" }
    });
    assert.equal(badSecret.status, 401);
    assert.equal(received.length, 1);

    const badJson = await adapter.handleWebhook({
      body: "{not json",
      headers: { "x-telegram-bot-api-secret-token": "topsecret" }
    });
    assert.equal(badJson.status, 400);

    const badUpdate = await adapter.handleWebhook({
      body: JSON.stringify({ foo: "bar" }),
      headers: { "x-telegram-bot-api-secret-token": "topsecret" }
    });
    assert.equal(badUpdate.status, 400);

    await adapter.destroy();
  });
});

describe("DiscordAdapter webhook mode", () => {
  it("answers PING, verifies signatures and normalizes slash interactions", async () => {
    const { publicKeyHex, privateKey } = makeDiscordKeys();
    const adapter = new DiscordAdapter("discord:wh", "wh", {
      token: "fake-discord-token",
      mode: "webhook",
      webhook: { publicKey: publicKeyHex }
    });
    assert.equal(adapter.isWebhookMode, true);
    await adapter.initialize();
    await adapter.connect();
    assert.equal(adapter.status, "online");
    assert.ok(adapter.getCapabilities().includes("webhook"));
    assert.ok(adapter.getCapabilities().includes("interactions"));

    const ts = String(Math.floor(Date.now() / 1000));
    const pingBody = JSON.stringify({ type: 1 });
    const ping = await adapter.handleWebhook({
      body: pingBody,
      headers: { "x-signature-ed25519": signDiscord(privateKey, pingBody, ts), "x-signature-timestamp": ts }
    });
    assert.equal(ping.status, 200);
    assert.deepEqual(ping.body, { type: 1 });

    const staleTs = String(Math.floor(Date.now() / 1000) - 3600);
    const stale = await adapter.handleWebhook({
      body: pingBody,
      headers: {
        "x-signature-ed25519": signDiscord(privateKey, pingBody, staleTs),
        "x-signature-timestamp": staleTs
      }
    });
    assert.equal(stale.status, 401);

    const unsigned = await adapter.handleWebhook({
      body: pingBody,
      headers: { "x-signature-timestamp": ts }
    });
    assert.equal(unsigned.status, 401);

    const received = [];
    adapter.on("message", (m) => received.push(m));
    const payload = {
      id: "interaction-1",
      application_id: "app-1",
      type: 2,
      token: "tok",
      channel_id: "chan-1",
      guild_id: "guild-1",
      data: {
        name: "echo",
        options: [
          { name: "first", type: 3, value: "hello" },
          { name: "second", type: 3, value: "world" }
        ]
      },
      member: { user: { id: "u1", username: "ada", global_name: "Ada" } }
    };
    const slashBody = JSON.stringify(payload);
    const slash = await adapter.handleWebhook({
      body: slashBody,
      headers: { "x-signature-ed25519": signDiscord(privateKey, slashBody, ts), "x-signature-timestamp": ts }
    });
    assert.equal(slash.status, 200);
    assert.deepEqual(slash.body, { type: 5 });
    assert.equal(received.length, 1);
    const msg = received[0];
    assert.equal(msg.command.name, "echo");
    assert.deepEqual(msg.command.args, ["hello", "world"]);
    assert.equal(msg.message.text, "/echo hello world");
    assert.equal(msg.chat.id, "chan-1");
    assert.equal(msg.chat.type, "group");
    assert.equal(msg.sender.id, "u1");
    assert.equal(msg.sender.name, "Ada");
    for (const fn of ["reply", "edit", "typing", "read", "forward"]) {
      assert.equal(typeof msg[fn], "function", `missing unified action: ${fn}`);
    }

    // message component interaction (type 3) uses custom_id as command name
    const componentPayload = {
      id: "interaction-2",
      application_id: "app-1",
      type: 3,
      token: "tok",
      channel_id: "chan-2",
      data: { custom_id: "menu:help" },
      user: { id: "u2", username: "bob" }
    };
    const compBody = JSON.stringify(componentPayload);
    const comp = await adapter.handleWebhook({
      body: compBody,
      headers: { "x-signature-ed25519": signDiscord(privateKey, compBody, ts), "x-signature-timestamp": ts }
    });
    assert.equal(comp.status, 200);
    assert.equal(received.length, 2);
    assert.equal(received[1].command.name, "menu:help");
    assert.equal(received[1].chat.type, "private");

    await adapter.destroy();
  });

  it("rejects webhooks when no public key is configured", async () => {
    const adapter = new DiscordAdapter("discord:wh2", "wh2", { token: "fake", mode: "webhook" });
    await adapter.initialize();
    const res = await adapter.handleWebhook({ body: "{}", headers: {} });
    assert.equal(res.status, 500);
    assert.match(String(res.body.error), /publicKey/);
    await adapter.destroy();
  });
});

describe("WebhookServer + HashanBot integration", () => {
  it("routes Telegram webhook POSTs over HTTP, exposes health, and dispatches commands", async () => {
    const bot = createBot({ sessions: { dir: newSessionsDir() }, commands: { prefix: "!" } });
    botsToClose.push(bot);
    const seen = [];
    let executed = null;
    let executedEvent = null;
    bot.on("message", (msg) => seen.push(msg));
    bot.on("command:executed", (e) => (executedEvent = e));
    bot.commands.register(
      {
        name: "ping",
        platform: "all",
        execute: async (ctx) => {
          executed = ctx;
          return "pong-result";
        }
      },
      "general"
    );

    await bot.telegram.add({
      id: "main",
      token: "123456:TEST",
      mode: "webhook",
      botInfo: BOT_INFO,
      webhook: { secret: "s3cret" }
    });
    await bot.start("telegram:main");
    assert.equal(bot.getStatus("telegram:main"), "online");

    const info = await bot.startWebhookServer({
      port: 0,
      host: "127.0.0.1",
      basePath: "/webhooks",
      monitoringToken: "monitor-secret"
    });
    const base = `http://127.0.0.1:${info.port}${info.basePath}`;

    const health = await fetch(`${base}/health`);
    assert.equal(health.status, 401);
    assert.equal(health.headers.get("www-authenticate"), "Bearer");
    const healthJson = await (
      await fetch(`${base}/health`, { headers: { authorization: "Bearer monitor-secret" } })
    ).json();
    assert.equal(healthJson.ok, true);
    assert.ok(healthJson.sessions.some((s) => s.sessionId === "telegram:main"));

    const res = await fetch(`${base}/telegram/main`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": "s3cret" },
      body: JSON.stringify(telegramUpdate(1, "!ping arg1"))
    });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true });

    for (let i = 0; i < 20 && !executed; i++) await new Promise((r) => setTimeout(r, 10));
    assert.ok(executed, "command should execute from webhook update");
    assert.equal(executed.command.name, "ping");
    assert.deepEqual(executed.args, ["arg1"]);
    assert.equal(executedEvent.command, "ping");
    assert.equal(executedEvent.result, "pong-result");
    assert.equal(seen.length, 1);
    assert.equal(seen[0].platform, "telegram");

    const forbidden = await fetch(`${base}/telegram/main`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": "bad" },
      body: JSON.stringify(telegramUpdate(2, "!ping"))
    });
    assert.equal(forbidden.status, 401);

    const missing = await fetch(`${base}/telegram/nope`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}"
    });
    assert.equal(missing.status, 404);

    // Manual request handling (Express-style), without the built-in server.
    const manual = await bot.handleWebhookRequest({
      method: "POST",
      url: "/webhooks/telegram/main",
      headers: { "x-telegram-bot-api-secret-token": "s3cret" },
      body: JSON.stringify(telegramUpdate(3, "second"))
    });
    assert.equal(manual.status, 200);
    for (let i = 0; i < 20 && seen.length < 2; i++) await new Promise((r) => setTimeout(r, 10));
    assert.equal(seen.length, 2);

    await bot.closeWebhookServer();
  });

  it("dispatches Discord slash interactions through the command registry", async () => {
    const { publicKeyHex, privateKey } = makeDiscordKeys();
    const bot = createBot({ sessions: { dir: newSessionsDir() }, commands: { prefix: "." } });
    botsToClose.push(bot);
    let executed = null;
    bot.commands.register(
      {
        name: "hello",
        platform: "all",
        execute: async (ctx) => {
          executed = ctx;
          return "hi";
        }
      },
      "general"
    );
    await bot.discord.add({
      id: "main",
      token: "fake-token",
      mode: "webhook",
      webhook: { publicKey: publicKeyHex }
    });
    await bot.start("discord:main");
    assert.equal(bot.getStatus("discord:main"), "online");

    const ts = String(Math.floor(Date.now() / 1000));
    const payload = {
      id: "i1",
      application_id: "app1",
      type: 2,
      token: "tok",
      channel_id: "chan-9",
      data: { name: "hello", options: [{ name: "who", type: 3, value: "there" }] },
      user: { id: "u9", username: "zoe" }
    };
    const body = JSON.stringify(payload);
    const res = await bot.handleWebhookRequest({
      method: "POST",
      url: "/webhooks/discord/main",
      headers: {
        "x-signature-ed25519": signDiscord(privateKey, body, ts),
        "x-signature-timestamp": ts
      },
      body
    });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { type: 5 });

    for (let i = 0; i < 20 && !executed; i++) await new Promise((r) => setTimeout(r, 10));
    assert.ok(executed, "slash command should execute");
    assert.equal(executed.platform, "discord");
    assert.equal(executed.prefix, "/");
    assert.equal(executed.command.name, "hello");
    assert.deepEqual(executed.args, ["there"]);
  });

  it("protects health and metrics by default and supports monitoring auth", async () => {
    const bot = createBot({ sessions: { dir: newSessionsDir() } });
    botsToClose.push(bot);

    let info = await bot.startWebhookServer({ port: 0, host: "127.0.0.1" });
    let base = `http://127.0.0.1:${info.port}${info.basePath}`;
    let res = await fetch(`${base}/health`);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true });
    res = await fetch(`${base}/metrics`);
    assert.equal(res.status, 404);
    await bot.closeWebhookServer();

    info = await bot.startWebhookServer({ port: 0, host: "127.0.0.1", monitoringToken: "mon-secret" });
    base = `http://127.0.0.1:${info.port}${info.basePath}`;
    assert.equal((await fetch(`${base}/health`)).status, 401);
    assert.equal(
      (await fetch(`${base}/metrics`, { headers: { authorization: "Bearer wrong" } })).status,
      401
    );
    const authHealth = await fetch(`${base}/health`, {
      headers: { authorization: "Bearer mon-secret" }
    });
    assert.equal(authHealth.status, 200);
    assert.ok(Array.isArray((await authHealth.json()).sessions));
    const authMetrics = await fetch(`${base}/metrics`, {
      headers: { "x-monitoring-token": "mon-secret" }
    });
    assert.equal(authMetrics.status, 200);
    assert.equal((await authMetrics.json()).ok, true);
    await bot.closeWebhookServer();

    info = await bot.startWebhookServer({ port: 0, host: "127.0.0.1", allowPublicMonitoring: true });
    base = `http://127.0.0.1:${info.port}${info.basePath}`;
    assert.equal((await fetch(`${base}/health`)).status, 200);
    assert.equal((await fetch(`${base}/metrics`)).status, 200);
    await bot.closeWebhookServer();
  });

  it("WebhookServer.handleRequest returns 404 for unknown routes", async () => {
    const bot = createBot({ sessions: { dir: newSessionsDir() } });
    botsToClose.push(bot);
    const server = createWebhookServer(bot, { basePath: "/webhooks" });
    const res = await server.handleRequest({
      method: "POST",
      url: "/webhooks/slack/x",
      headers: {},
      body: "{}"
    });
    assert.equal(res.status, 404);
    assert.ok(server instanceof WebhookServer);
  });

  it("clears failed listen state so WebhookServer and bot can retry", async () => {
    const bot = createBot({ sessions: { dir: newSessionsDir() } });
    botsToClose.push(bot);
    const blocker = createWebhookServer(bot, { basePath: "/webhooks" });
    const blocker2 = createWebhookServer(bot, { basePath: "/webhooks" });
    try {
      const taken = await blocker.listen(0, "127.0.0.1");
      const server = createWebhookServer(bot, { basePath: "/webhooks" });
      await assert.rejects(() => server.listen(taken.port, "127.0.0.1"), /EADDRINUSE/);
      const info = await server.listen(0, "127.0.0.1");
      assert.ok(info.port > 0);
      await server.close();

      const taken2 = await blocker2.listen(0, "127.0.0.1");
      await assert.rejects(
        () => bot.startWebhookServer({ port: taken2.port, host: "127.0.0.1" }),
        /EADDRINUSE/
      );
      const started = await bot.startWebhookServer({ port: 0, host: "127.0.0.1" });
      assert.ok(started.port > 0);
      await bot.closeWebhookServer();
    } finally {
      await blocker.close().catch(() => {});
      await blocker2.close().catch(() => {});
    }
  });
});

describe("WebhookServer production guards", () => {
  function makeServerBot(handleWebhook) {
    const adapter = {
      platform: "telegram",
      sessionId: "telegram:main",
      accountId: "main",
      status: "online",
      handleWebhook,
      on() {},
      off() {},
      initialize: async () => {},
      connect: async () => {},
      disconnect: async () => {},
      destroy: async () => {},
      sendMessage: async () => undefined,
      getCapabilities: () => []
    };
    return { getSession: (id) => (id === "telegram:main" ? adapter : null), listSessions: () => [] };
  }

  it("rejects oversized bodies with 413 and keeps the connection usable", async () => {
    const bot = makeServerBot(async () => ({ status: 200, body: { ok: true } }));
    const server = new WebhookServer(bot, { basePath: "/webhooks", maxBodyBytes: 16 });
    const info = await server.listen(0, "127.0.0.1");
    const url = `http://127.0.0.1:${info.port}/webhooks/telegram/main`;
    try {
      const tooLarge = await fetch(url, { method: "POST", body: "x".repeat(64) });
      assert.equal(tooLarge.status, 413);
      assert.match((await tooLarge.json()).error, /too large/i);
      const ok = await fetch(url, { method: "POST", body: "{}" });
      assert.equal(ok.status, 200);
    } finally {
      await server.close();
    }
  });

  it("waits for in-flight requests during graceful close", async () => {
    let entered;
    const started = new Promise((r) => (entered = r));
    let release;
    const gate = new Promise((r) => (release = r));
    let finished = false;
    const bot = makeServerBot(async () => {
      entered();
      await gate;
      finished = true;
      return { status: 200, body: { ok: true } };
    });
    const server = new WebhookServer(bot, { shutdownTimeoutMs: 1000 });
    const info = await server.listen(0, "127.0.0.1");
    const url = `http://127.0.0.1:${info.port}/webhooks/telegram/main`;
    const responsePromise = fetch(url, { method: "POST", body: "{}" });
    await started;
    let closeDone = false;
    const closing = server.close().then(() => {
      closeDone = true;
    });
    try {
      await new Promise((r) => setTimeout(r, 25));
      assert.equal(closeDone, false);
      const releasedAt = Date.now();
      release();
      const res = await responsePromise;
      assert.equal(res.status, 200);
      await closing;
      assert.equal(closeDone, true);
      assert.equal(finished, true);
      assert.ok(Date.now() - releasedAt < 500, "close should not wait for the force timeout");
    } finally {
      release();
      await responsePromise.catch(() => {});
      await closing.catch(() => {});
    }
  });
});
