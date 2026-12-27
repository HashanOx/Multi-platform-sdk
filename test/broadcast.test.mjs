import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {
  BroadcastEngine,
  createBroadcastEngine,
  isOptOutMessage,
  optOutKey
} from "../dist/cjs/sdk/broadcast.js";
import { createTestBot } from "../dist/cjs/sdk/testing.js";

const tmpDirs = [];
function tmpFile(name) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hashan-broadcast-"));
  tmpDirs.push(dir);
  return path.join(dir, name);
}

afterEach(() => {
  while (tmpDirs.length) {
    try {
      fs.rmSync(tmpDirs.pop(), { recursive: true, force: true });
    } catch {}
  }
});

function makeStubBot(handlers = {}) {
  const sent = [];
  const adapters = new Map();
  const sessions = [
    {
      sessionId: "telegram:main",
      platform: "telegram",
      accountId: "main",
      status: "online",
      updatedAt: Date.now()
    }
  ];
  const telegramMain = {
    platform: "telegram",
    sessionId: "telegram:main",
    status: "online",
    async sendMessage(chatId, content) {
      sent.push({ chatId, content });
      if (handlers.send) return handlers.send(chatId, content, sent);
      return { message_id: sent.length };
    }
  };
  adapters.set("telegram:main", telegramMain);

  const bot = new EventEmitter();
  bot.sent = sent;
  bot.getSession = (id) => adapters.get(id) || null;
  bot.listSessions = () => sessions;
  bot.adapters = adapters;
  bot.sessions = sessions;
  return bot;
}

describe("Broadcast helpers", () => {
  it("recognises opt-out messages and builds keys", () => {
    assert.equal(isOptOutMessage("/stop"), true);
    assert.equal(isOptOutMessage("  /unsubscribe "), true);
    assert.equal(isOptOutMessage("STOP"), true);
    assert.equal(isOptOutMessage("hello"), false);
    assert.equal(isOptOutMessage(""), false);
    assert.equal(isOptOutMessage("/stop", [/^\/halt$/]), false);
    assert.equal(isOptOutMessage("/halt", [/^\/halt$/]), true);
    assert.equal(optOutKey("telegram", "123"), "telegram:123");
  });
});

describe("BroadcastEngine", () => {
  it("sends templated messages and returns per-recipient results", async () => {
    const bot = makeStubBot();
    const engine = createBroadcastEngine(bot, { ratePerSecond: 0 });
    assert.ok(engine instanceof BroadcastEngine);

    const result = await engine.broadcast(
      [
        { platform: "telegram", chatId: "1", name: "Ada" },
        { platform: "telegram", chatId: "2", name: "Bob", vars: { code: "XY" } }
      ],
      "Hi {name} ({code})"
    );
    assert.equal(result.total, 2);
    assert.equal(result.sent, 2);
    assert.equal(result.failed, 0);
    assert.equal(result.skipped, 0);
    assert.equal(result.results.length, 2);
    assert.equal(result.results[0].status, "sent");
    assert.equal(result.results[0].attempts, 1);
    assert.equal(result.results[0].messageId, "1");
    assert.equal(bot.sent[0].content, "Hi Ada ({code})");
    assert.equal(bot.sent[1].content, "Hi Bob (XY)");
    assert.ok(result.durationMs >= 0);
    assert.ok(result.finishedAt >= result.startedAt);
  });

  it("dedupes recipients by platform:chatId", async () => {
    const bot = makeStubBot();
    const engine = new BroadcastEngine(bot, { ratePerSecond: 0 });
    const result = await engine.broadcast(
      [
        { platform: "telegram", chatId: "1" },
        { platform: "telegram", chatId: "1" },
        { platform: "telegram", chatId: 1 }
      ],
      "once"
    );
    assert.equal(result.total, 1);
    assert.equal(bot.sent.length, 1);
  });

  it("skips opted-out chats and persists opt-outs to disk", async () => {
    const file = tmpFile("optouts.json");
    const bot = makeStubBot();
    const engine = new BroadcastEngine(bot, { ratePerSecond: 0, optOutFile: file });
    let events = 0;
    engine.on("optout", () => events++);
    assert.equal(engine.optOut("telegram", "2"), "telegram:2");
    assert.equal(engine.optOut("telegram", "2"), "telegram:2");
    assert.equal(events, 1);
    assert.equal(engine.isOptedOut("telegram", "2"), true);
    assert.deepEqual(engine.getOptOuts(), ["telegram:2"]);
    assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), ["telegram:2"]);

    const result = await engine.broadcast(
      [
        { platform: "telegram", chatId: "1" },
        { platform: "telegram", chatId: "2" }
      ],
      "hello"
    );
    assert.equal(result.sent, 1);
    assert.equal(result.skipped, 1);
    assert.equal(result.results[1].reason, "opted_out");

    // Reload from the file in a fresh engine.
    const engine2 = new BroadcastEngine(makeStubBot(), { ratePerSecond: 0, optOutFile: file });
    assert.equal(engine2.isOptedOut("telegram", "2"), true);
    assert.equal(engine2.optIn("telegram", "2"), true);
    assert.equal(engine2.optIn("telegram", "2"), false);
    assert.equal(engine2.isOptedOut("telegram", "2"), false);
    assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), []);
  });

  it("attach() opts chats out on incoming /stop messages", async () => {
    const bot = makeStubBot();
    const engine = new BroadcastEngine(bot, { ratePerSecond: 0 });
    const detach = engine.attach();
    bot.emit("message", { platform: "telegram", chat: { id: "77" }, message: { text: "/stop" } });
    bot.emit("message", { platform: "telegram", chat: { id: "78" }, message: { text: "STOP" } });
    bot.emit("message", { platform: "telegram", chat: { id: "79" }, message: { text: "hello" } });
    assert.equal(engine.isOptedOut("telegram", "77"), true);
    assert.equal(engine.isOptedOut("telegram", "78"), true);
    assert.equal(engine.isOptedOut("telegram", "79"), false);

    detach();
    bot.emit("message", { platform: "telegram", chat: { id: "80" }, message: { text: "/stop" } });
    assert.equal(engine.isOptedOut("telegram", "80"), false);
  });

  it("retries failed sends with backoff and reports final failures", async () => {
    let badAttempts = 0;
    const bot = makeStubBot({
      send(chatId) {
        if (chatId === "flaky") {
          badAttempts++;
          if (badAttempts === 1) throw new Error("temporary outage");
          return { message_id: "ok-after-retry" };
        }
        if (chatId === "dead") throw new Error("permanent failure");
        return { message_id: "fine" };
      }
    });
    const engine = new BroadcastEngine(bot, { ratePerSecond: 0, maxRetries: 2, retryDelayMs: 1 });
    const result = await engine.broadcast(
      [
        { platform: "telegram", chatId: "flaky" },
        { platform: "telegram", chatId: "dead" },
        { platform: "telegram", chatId: "good" }
      ],
      "hello"
    );
    assert.equal(result.sent, 2);
    assert.equal(result.failed, 1);
    const flaky = result.results.find((r) => r.chatId === "flaky");
    const dead = result.results.find((r) => r.chatId === "dead");
    assert.equal(flaky.status, "sent");
    assert.equal(flaky.attempts, 2);
    assert.equal(flaky.messageId, "ok-after-retry");
    assert.equal(dead.status, "failed");
    assert.equal(dead.attempts, 3); // 1 + maxRetries(2)
    assert.match(dead.error, /permanent failure/);
  });

  it("stopOnError halts after the first failure", async () => {
    const bot = makeStubBot({
      send: () => {
        throw new Error("boom");
      }
    });
    const engine = new BroadcastEngine(bot, { ratePerSecond: 0, maxRetries: 0, stopOnError: true });
    const result = await engine.broadcast(
      [
        { platform: "telegram", chatId: "1" },
        { platform: "telegram", chatId: "2" },
        { platform: "telegram", chatId: "3" }
      ],
      "hello"
    );
    assert.equal(result.total, 3);
    assert.equal(result.failed, 1);
    assert.equal(result.results.length, 1);
    assert.equal(bot.sent.length, 1);
  });

  it("rate-limits sends to ratePerSecond", async () => {
    const bot = makeStubBot();
    const engine = new BroadcastEngine(bot, { ratePerSecond: 100 }); // 10ms between sends
    const started = Date.now();
    const result = await engine.broadcast(
      [
        { platform: "telegram", chatId: "1" },
        { platform: "telegram", chatId: "2" },
        { platform: "telegram", chatId: "3" }
      ],
      "hello"
    );
    const elapsed = Date.now() - started;
    assert.equal(result.sent, 3);
    assert.ok(elapsed >= 15, `expected >= 15ms of throttling, got ${elapsed}ms`);
    assert.ok(elapsed < 1000, `unexpectedly slow: ${elapsed}ms`);
  });

  it("skips when no session or ambiguous sessions, resolves explicit accountId", async () => {
    const bot = makeStubBot();
    bot.sessions.push({
      sessionId: "telegram:alt",
      platform: "telegram",
      accountId: "alt",
      status: "online",
      updatedAt: Date.now()
    });
    const altSent = [];
    bot.adapters.set("telegram:alt", {
      platform: "telegram",
      sessionId: "telegram:alt",
      status: "online",
      async sendMessage(chatId, content) {
        altSent.push({ chatId, content });
        return { message_id: "alt-1" };
      }
    });

    const engine = new BroadcastEngine(bot, { ratePerSecond: 0 });
    const result = await engine.broadcast(
      [
        { platform: "telegram", chatId: "ambig" },
        { platform: "telegram", chatId: "chosen", accountId: "alt" },
        { platform: "discord", chatId: "none" }
      ],
      "hey"
    );
    assert.equal(result.skipped, 2);
    assert.equal(result.sent, 1);
    assert.equal(result.results[0].reason, "ambiguous_session");
    assert.equal(result.results[1].status, "sent");
    assert.equal(result.results[1].sessionId, "telegram:alt");
    assert.equal(result.results[2].reason, "no_session");
    assert.equal(altSent.length, 1);
    assert.equal(altSent[0].chatId, "chosen");
  });

  it("supports render functions, raw content objects and progress callbacks", async () => {
    const bot = makeStubBot();
    const engine = new BroadcastEngine(bot, { ratePerSecond: 0 });
    const progress = [];
    await engine.broadcast(
      [{ platform: "telegram", chatId: "9" }],
      { render: (r) => ({ text: "obj:" + r.chatId }) },
      { onProgress: (p) => progress.push(p) }
    );
    assert.deepEqual(bot.sent[0].content, { text: "obj:9" });
    assert.equal(progress.length, 1);
    assert.equal(progress[0].total, 1);
    assert.equal(progress[0].sent, 1);
    assert.equal(progress[0].index, 0);
    assert.equal(progress[0].result.status, "sent");

    await engine.broadcast([{ platform: "telegram", chatId: "10" }], {
      content: { text: "raw-{chatId}" }
    });
    assert.equal(bot.sent[1].content.text, "raw-{chatId}", "object content is passed through untemplated");

    await engine.broadcast([{ platform: "telegram", chatId: "11" }], {
      render: () => {
        throw new Error("render broke");
      }
    });
    const last = bot.sent.length;
    assert.equal(last, 2); // nothing sent for the failing render
  });

  it("integrates with HashanBot via bot.createBroadcast()", async () => {
    const tb = await createTestBot({ platforms: ["telegram"] });
    try {
      const engine = tb.bot.createBroadcast({ ratePerSecond: 0 });
      const result = await engine.broadcast(
        [
          { platform: "telegram", chatId: "c42" },
          { platform: "telegram", chatId: "c43" }
        ],
        "Hello {chatId} from {platform}"
      );
      assert.equal(result.sent, 2);
      assert.equal(result.results[0].sessionId, "telegram:test");
      const out = tb.outboxFor({ chatId: "c42", kind: "send" });
      assert.equal(out.length, 1);
      assert.equal(out[0].text, "Hello c42 from telegram");
      assert.equal(tb.outboxFor({ chatId: "c43", kind: "send" }).length, 1);
    } finally {
      await tb.close();
    }
  });
});
