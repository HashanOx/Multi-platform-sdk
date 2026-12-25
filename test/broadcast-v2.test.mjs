import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { BroadcastEngine } from "../dist/cjs/sdk/broadcast.js";
import { createTestBot } from "../dist/cjs/sdk/testing.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmpDirs = [];
function tmpDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hashan-bcast2-"));
  tmpDirs.push(dir);
  return dir;
}
const bots = [];

afterEach(async () => {
  while (bots.length) {
    try {
      await bots.pop().close();
    } catch {}
  }
  while (tmpDirs.length) {
    try {
      fs.rmSync(tmpDirs.pop(), { recursive: true, force: true });
    } catch {}
  }
});

function makeStubBot(handlers = {}) {
  const sent = [];
  const adapters = new Map();
  const sessions = [];
  for (const platform of ["telegram", "discord"]) {
    const sessionId = `${platform}:main`;
    adapters.set(sessionId, {
      platform,
      sessionId,
      status: "online",
      async sendMessage(chatId, content) {
        const rec = { platform, chatId, content };
        sent.push(rec);
        if (handlers.send) return handlers.send(rec, sent);
        return { message_id: `${platform}-${sent.length}` };
      }
    });
    sessions.push({ sessionId, platform, accountId: "main", status: "online", updatedAt: Date.now() });
  }
  const bot = new EventEmitter();
  bot.sent = sent;
  bot.getSession = (id) => adapters.get(id) || null;
  bot.listSessions = () => sessions;
  return bot;
}

describe("BroadcastEngine v2 — concurrency", () => {
  it("runs workers in parallel up to concurrency and keeps result order", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const bot = makeStubBot({
      send: async () => {
        inFlight++;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await sleep(25);
        inFlight--;
        return { message_id: "ok" };
      }
    });
    const engine = new BroadcastEngine(bot, { ratePerSecond: 0, concurrency: 3 });
    const recipients = Array.from({ length: 7 }, (_, i) => ({ platform: "telegram", chatId: String(i + 1) }));
    const result = await engine.broadcast(recipients, "hi {chatId}");
    assert.equal(result.sent, 7);
    assert.equal(result.results.length, 7);
    assert.deepEqual(
      result.results.map((r) => r.chatId),
      recipients.map((r) => r.chatId)
    );
    assert.ok(maxInFlight >= 2, `expected parallel workers, max in flight was ${maxInFlight}`);
    assert.ok(maxInFlight <= 3, `concurrency exceeded: ${maxInFlight}`);
    assert.equal(bot.sent.length, 7);
  });
});

describe("BroadcastEngine v2 — per-platform rate limits", () => {
  it("overrides the global rate with a per-platform rate", async () => {
    const bot = makeStubBot();
    // Global is very slow (1/s → 1s between sends), but telegram overrides to 500/s.
    const engine = new BroadcastEngine(bot, {
      ratePerSecond: 1,
      platformRateLimits: { telegram: 500, discord: 50 }
    });

    const t0 = Date.now();
    const tg = await engine.broadcast(
      [
        { platform: "telegram", chatId: "t1" },
        { platform: "telegram", chatId: "t2" },
        { platform: "telegram", chatId: "t3" }
      ],
      "fast"
    );
    const tgMs = Date.now() - t0;
    assert.equal(tg.sent, 3);
    assert.ok(tgMs < 500, `telegram override should be fast, took ${tgMs}ms`);

    const t1 = Date.now();
    const dc = await engine.broadcast(
      [
        { platform: "discord", chatId: "d1" },
        { platform: "discord", chatId: "d2" },
        { platform: "discord", chatId: "d3" }
      ],
      "slower"
    );
    const dcMs = Date.now() - t1;
    assert.equal(dc.sent, 3);
    // discord limited to 50/s → 20ms between 3 sends → at least 30ms after the first slot
    assert.ok(dcMs >= 25, `discord platform limit should throttle, took ${dcMs}ms`);
  });

  it("falls back to safe defaults for non-numeric options", async () => {
    const bot = makeStubBot();
    const engine = new BroadcastEngine(bot, { ratePerSecond: 0, maxRetries: 0 });
    const result = await engine.broadcast([{ platform: "telegram", chatId: "1" }], "hello", {
      concurrency: NaN,
      maxRetries: NaN,
      retryDelayMs: NaN,
      ratePerSecond: NaN
    });
    assert.equal(result.total, 1);
    assert.equal(result.sent, 1);
  });
});

describe("BroadcastEngine v2 — checkpoint / resume", () => {
  it("resumes a job from the state file without re-sending completed chats", async () => {
    const stateFile = path.join(tmpDir(), "broadcast-state.json");
    let failOnTwo = true;
    const bot = makeStubBot({
      send: ({ chatId }) => {
        if (failOnTwo && chatId === "2") throw new Error("temporary failure");
        return { message_id: "m-" + chatId };
      }
    });
    const engine = new BroadcastEngine(bot, { ratePerSecond: 0, maxRetries: 0 });
    const recipients = [
      { platform: "telegram", chatId: "1" },
      { platform: "telegram", chatId: "2" },
      { platform: "telegram", chatId: "3" }
    ];

    const first = await engine.broadcast(recipients, "hello", {
      stateFile,
      jobId: "job-abc",
      stopOnError: true
    });
    assert.equal(first.jobId, "job-abc");
    assert.equal(first.sent, 1);
    assert.equal(first.failed, 1);
    assert.equal(first.results.length, 2);
    assert.equal(bot.sent.map((s) => s.chatId).join(","), "1,2");

    const state = JSON.parse(fs.readFileSync(stateFile, "utf8"));
    assert.equal(state.jobId, "job-abc");
    assert.equal(state.completed["telegram:1"].status, "sent");
    assert.equal(state.completed["telegram:2"].status, "failed");

    // Second run: the "2" failure is fixed; "1" must be skipped (resumed).
    failOnTwo = false;
    const second = await engine.broadcast(recipients, "hello", { stateFile, resume: true });
    assert.equal(second.jobId, "job-abc", "same job id after resume");
    assert.equal(second.sent, 3);
    const resumed = second.results.find((r) => r.chatId === "1");
    assert.equal(resumed.resumed, true);
    assert.equal(resumed.status, "sent");
    assert.equal(resumed.attempts, 1);
    assert.equal(second.results.find((r) => r.chatId === "2").resumed, undefined);
    // chat "1" was not sent again; "2" and "3" were
    assert.deepEqual(
      bot.sent.map((s) => s.chatId),
      ["1", "2", "2", "3"]
    );

    // A fresh job (no resume) sends everything again.
    const third = await engine.broadcast(recipients, "again", { stateFile });
    assert.equal(third.sent, 3);
    assert.notEqual(third.jobId, "job-abc");
  });

  it("treats a malformed checkpoint as a fresh job instead of crashing", async () => {
    const stateFile = path.join(tmpDir(), "bad-state.json");
    fs.writeFileSync(stateFile, JSON.stringify({ jobId: "bad", completed: null }));
    const bot = makeStubBot();
    const engine = new BroadcastEngine(bot, { ratePerSecond: 0, maxRetries: 0 });
    const result = await engine.broadcast([{ platform: "telegram", chatId: "1" }], "hello", {
      stateFile,
      resume: true,
      jobId: "fresh"
    });
    assert.equal(result.total, 1);
    assert.equal(result.sent, 1);
    assert.equal(result.jobId, "fresh");
  });
});

describe("BroadcastEngine v2 — rich content", () => {
  it("sends unified media content through the adapter with templates via render()", async () => {
    const tb = await createTestBot({ platforms: ["telegram"] });
    bots.push(tb);
    const engine = tb.bot.createBroadcast({ ratePerSecond: 0 });
    const result = await engine.broadcast(
      [
        { platform: "telegram", chatId: "c1", name: "Ada" },
        { platform: "telegram", chatId: "c2", name: "Bob" }
      ],
      { render: (r) => ({ image: "https://example.com/a.png", caption: `Hi ${r.name}` }) }
    );
    assert.equal(result.sent, 2);
    const out = tb.outboxFor({ chatId: "c1", kind: "send" })[0];
    assert.deepEqual(out.content, { image: "https://example.com/a.png", caption: "Hi Ada" });
    assert.equal(out.text, "Hi Ada");
    assert.equal(tb.outboxFor({ chatId: "c2", kind: "send" })[0].text, "Hi Bob");
  });
});
