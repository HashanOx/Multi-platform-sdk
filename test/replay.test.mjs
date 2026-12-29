import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  ScenarioRecorder,
  createRecorder,
  replayScenario,
  replayScenarioFile,
  saveScenario,
  loadScenario,
  WebhookSimulator,
  createWebhookSimulator,
  createDiscordKeyPair,
  createTelegramUpdate,
  snapshot,
  snapshotContent,
  assertSnapshot,
  SnapshotMismatchError,
  runAdapterContract,
  assertAdapterContract
} from "../dist/cjs/sdk/replay.js";
import { verifyDiscordSignature } from "../dist/cjs/sdk/webhook.js";
import { FakeClock } from "../dist/cjs/sdk/clock.js";
import { Cooldown } from "../dist/cjs/sdk/common/cooldown.js";
import { createTestBot, createMemoryAdapter } from "../dist/cjs/sdk/testing.js";
import { DiscordAdapter } from "../dist/cjs/sdk/adapters/discord.js";
import { TelegramAdapter } from "../dist/cjs/sdk/adapters/telegram.js";

const dirs = [];
const bots = [];
function tmpDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hashan-replay-"));
  dirs.push(dir);
  return dir;
}
afterEach(async () => {
  while (bots.length) {
    try {
      await bots.pop().close();
    } catch {}
  }
  while (dirs.length) {
    try {
      fs.rmSync(dirs.pop(), { recursive: true, force: true });
    } catch {}
  }
});

const BOT_INFO = {
  id: 1,
  is_bot: true,
  first_name: "Test",
  username: "test_bot",
  can_join_groups: true,
  can_read_all_group_messages: false,
  supports_inline_queries: false
};

function setupCommands(tb) {
  tb.command("ping", { execute: () => "pong" });
  tb.bot.interactions
    .onButton("confirm", (i) => i.reply(`confirmed:${i.value}`))
    .onSubmit("feedback", (i) => i.reply(`feedback:${i.fields.name}`));
}

describe("FakeClock", () => {
  it("runs timeouts and intervals deterministically", () => {
    const clock = new FakeClock(1000);
    const fired = [];
    const t1 = clock.setTimeout((x) => fired.push(["timeout", x]), 50, "a");
    clock.setTimeout(() => fired.push(["cancelled"]), 20);
    const interval = clock.setInterval(() => fired.push(["interval"]), 100);
    assert.equal(clock.pendingTimeouts, 2);
    assert.equal(clock.pending, 3);
    clock.tick(99);
    assert.deepEqual(fired, [["cancelled"], ["timeout", "a"]]);
    clock.tick(1);
    assert.deepEqual(fired.at(-1), ["interval"]);
    clock.clearInterval(interval);
    clock.clearTimeout(t1);
    clock.tick(500);
    assert.equal(clock.pending, 0);
    assert.equal(clock.now(), 1600);
  });

  it("can install and restore global timers and Date.now", () => {
    const clock = new FakeClock(5000);
    const restore = clock.install();
    try {
      assert.equal(Date.now(), 5000);
      const fired = [];
      setTimeout(() => fired.push("t"), 25);
      const id = setInterval(() => fired.push("i"), 10);
      clock.tick(30);
      assert.ok(fired.includes("t"));
      assert.ok(fired.filter((x) => x === "i").length >= 2);
      clearInterval(id);
      const cd = new Cooldown(1000);
      cd.set("u", "cmd");
      assert.equal(cd.has("u", "cmd"), true);
      clock.tick(1000);
      assert.equal(cd.has("u", "cmd"), false);
    } finally {
      restore();
    }
    assert.ok(Date.now() > 1_000_000_000_000);
  });
});

describe("ScenarioRecorder and replay", () => {
  it("records messages and interactions and replays them into a fresh TestBot", async () => {
    const source = await createTestBot({ platforms: ["telegram"], prefix: "!" });
    bots.push(source);
    setupCommands(source);
    const recorder = createRecorder(source, { name: "demo" });
    assert.ok(recorder instanceof ScenarioRecorder);

    const first = await source.send("!ping");
    assert.equal(first.matched, true);
    await source.interaction({
      kind: "button",
      id: "confirm",
      value: "yes",
      chatId: "chat-7",
      userId: "u7",
      userName: "Ada"
    });
    await source.interaction({ kind: "submit", id: "feedback", fields: { name: "Ada" }, chatId: "chat-7" });

    const scenario = recorder.stop();
    assert.equal(scenario.version, 1);
    assert.equal(scenario.name, "demo");
    assert.equal(scenario.events.length, 3);
    assert.equal(scenario.events[0].kind, "message");
    assert.equal(scenario.events[0].text, "!ping");
    assert.equal(scenario.events[1].kind, "interaction");
    assert.equal(scenario.events[1].interaction.kind, "button");
    assert.equal(scenario.events[2].interaction.fields.name, "Ada");

    const file = path.join(tmpDir(), "scenario.json");
    await saveScenario(file, scenario);
    const loaded = await loadScenario(file);
    assert.deepEqual(loaded.events, scenario.events);

    const result = await replayScenarioFile(file, {
      platforms: ["telegram"],
      prefix: "!",
      setup: setupCommands
    });
    bots.push(result.bot);
    assert.equal(result.ownsBot, true);
    assert.equal(result.steps.length, 3);
    assert.equal(result.steps[0].matched, true);
    assert.equal(result.steps[0].result, "pong");
    assert.equal(result.steps[1].matched, true);
    assert.equal(result.steps[2].matched, true);
    const replies = result.bot.replies("chat-7").map((r) => r.text);
    assert.deepEqual(replies, ["confirmed:yes", "feedback:Ada"]);
  });

  it("preserves shared non-circular raw values and marks true cycles", async () => {
    const source = await createTestBot({ platforms: ["discord"], prefix: "!" });
    bots.push(source);
    const shared = { n: 1 };
    const loop = { name: "loop" };
    loop.self = loop;
    const recorder = new ScenarioRecorder(source, { includeRaw: true });
    await source.send({
      platform: "discord",
      text: "!ping",
      raw: { a: shared, b: shared, loop, big: 5n, fn: () => {} }
    });
    const scenario = recorder.stop();
    const raw = scenario.events[0].raw;
    assert.deepEqual(raw.a, { n: 1 });
    assert.deepEqual(raw.b, { n: 1 });
    assert.equal(raw.loop.self, "[Circular]");
    assert.equal(raw.big, "5");
    assert.equal(raw.fn, undefined);
  });

  it("records pre-parsed commands and raw payloads when requested, and replays into a supplied bot", async () => {
    const source = await createTestBot({ platforms: ["discord"], prefix: "!" });
    bots.push(source);
    setupCommands(source);
    const recorder = new ScenarioRecorder(source, { includeRaw: true });
    await source.send({
      platform: "discord",
      text: "/ping",
      command: { name: "ping", args: [] },
      raw: { ok: true }
    });
    const scenario = recorder.stop();
    assert.deepEqual(scenario.events[0].command, { name: "ping", args: [] });
    assert.deepEqual(scenario.events[0].raw, { ok: true });

    const target = await createTestBot({ platforms: ["discord"], prefix: "!" });
    bots.push(target);
    setupCommands(target);
    const result = await replayScenario(scenario, { bot: target });
    assert.equal(result.ownsBot, false);
    assert.equal(result.steps[0].matched, true);
    assert.equal(result.steps[0].result, "pong");
  });

  it("supports limits and nested TestBot recorder targets", async () => {
    const tb = await createTestBot({ platforms: ["telegram"], prefix: "!" });
    bots.push(tb);
    setupCommands(tb);
    const recorder = new ScenarioRecorder(tb);
    await tb.send("!ping");
    await tb.send("!ping");
    const scenario = recorder.stop();
    assert.equal(scenario.events.length, 2);
    const result = await replayScenario(scenario, {
      platforms: ["telegram"],
      prefix: "!",
      limit: 1,
      setup: setupCommands
    });
    bots.push(result.bot);
    assert.equal(result.steps.length, 1);
    assert.equal(result.bot.replies().length, 0);
  });
});

describe("WebhookSimulator", () => {
  it("signs Discord interactions and builds Telegram updates", async () => {
    const keys = createDiscordKeyPair();
    const target = {
      requests: [],
      async handleWebhookRequest(req) {
        this.requests.push(req);
        return { status: 200, body: { ok: true } };
      }
    };
    const simulator = createWebhookSimulator(target, { keys, basePath: "/webhooks" });
    assert.ok(simulator instanceof WebhookSimulator);
    const payload = { type: 1 };
    const res = await simulator.discord("main", payload);
    assert.deepEqual(res, { status: 200, body: { ok: true } });
    const req = target.requests[0];
    assert.equal(req.url, "/webhooks/discord/main");
    assert.equal(req.headers["x-signature-timestamp"].length > 0, true);
    assert.equal(
      verifyDiscordSignature(
        keys.publicKeyHex,
        req.headers["x-signature-ed25519"],
        req.headers["x-signature-timestamp"],
        req.body
      ),
      true
    );
    await assert.rejects(() => createWebhookSimulator(target).discord("main", payload), /privateKey/);

    await simulator.telegram("main", createTelegramUpdate({ text: "hi" }), { secret: "s3" });
    assert.equal(target.requests[1].headers["x-telegram-bot-api-secret-token"], "s3");
    assert.equal(target.requests[1].url, "/webhooks/telegram/main");
    await simulator.post("slack", "team", { hello: "world" });
    assert.equal(target.requests[2].url, "/webhooks/slack/team");
    assert.match(target.requests[2].body, /hello/);
  });

  it("dispatches to real Telegram and Discord adapters", async () => {
    const tg = new TelegramAdapter("telegram:sim", "sim", {
      token: "123456:TEST",
      mode: "webhook",
      botInfo: BOT_INFO,
      webhook: { secret: "sec" }
    });
    await tg.initialize();
    const messages = [];
    tg.on("message", (m) => messages.push(m));
    const sim = new WebhookSimulator(tg);
    const tgRes = await sim.telegram("sim", createTelegramUpdate({ text: "hello sim" }), { secret: "sec" });
    assert.equal(tgRes.status, 200);
    assert.equal(messages.length, 1);
    assert.equal(messages[0].message.text, "hello sim");
    await tg.destroy();

    const keys = createDiscordKeyPair();
    const dc = new DiscordAdapter("discord:sim", "sim", {
      token: "fake",
      mode: "webhook",
      webhook: { publicKey: keys.publicKeyHex }
    });
    await dc.initialize();
    const dcRes = await new WebhookSimulator(dc, { keys }).discord("sim", { type: 1 });
    assert.equal(dcRes.status, 200);
    assert.deepEqual(dcRes.body, { type: 1 });
    await dc.destroy();
  });
});

describe("snapshots", () => {
  it("sorts keys, handles dates/buffers and content snapshots", () => {
    const value = { b: 1, a: { d: 4, c: 3 }, at: new Date("2026-01-01T00:00:00Z"), buf: Buffer.from("hi") };
    const snap = snapshot(value);
    assert.ok(snap.indexOf('"a"') < snap.indexOf('"b"'));
    assert.match(snap, /"\$buffer": "2:/);
    assert.match(snap, /2026-01-01T00:00:00\.000Z/);
    assert.equal(snapshot(value), snap, "snapshot output is deterministic");
    assert.match(snapshot(value, { buffers: "omit" }), /"\[Buffer\]"/);
    assert.match(snapshot(value, { buffers: "base64" }), /aGk=/);
    assert.match(
      snapshotContent({ markdown: "**hi**", buttons: [{ text: "Go", id: "go" }] }, "telegram"),
      /\*hi\*/
    );
    assert.equal(assertSnapshot({ a: 1 }, snapshot({ a: 1 })), snapshot({ a: 1 }));
    assert.throws(() => assertSnapshot({ a: 1 }, "different"), SnapshotMismatchError);
  });
});

describe("adapter contract checks", () => {
  it("passes for MemoryAdapter and fails clearly for incomplete adapters", async () => {
    const adapter = createMemoryAdapter("telegram");
    const report = await runAdapterContract(adapter);
    assert.equal(report.ok, true, JSON.stringify(report.checks));
    assert.ok(report.checks.some((c) => c.name === "normalized message"));
    assertAdapterContract(report);

    const broken = await runAdapterContract({ platform: "x", status: "stopped" });
    assert.equal(broken.ok, false);
    assert.throws(() => assertAdapterContract(broken), /Adapter contract failed/);
  });
});
