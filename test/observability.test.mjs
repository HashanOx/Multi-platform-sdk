import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { Logger, createLogger, silentLogger } from "../dist/cjs/sdk/logger.js";
import { SDK_VERSION } from "../dist/cjs/sdk/version.js";
import { createBot } from "../dist/cjs/sdk/bot.js";
import { createTestBot } from "../dist/cjs/sdk/testing.js";

const bots = [];
const tmpDirs = [];
function tmpDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hashan-obs-"));
  tmpDirs.push(dir);
  return dir;
}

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

describe("Logger", () => {
  it("filters by level, adds bindings and children", () => {
    const records = [];
    const log = createLogger({
      level: "info",
      sink: (r) => records.push(r),
      name: "test",
      bindings: { a: 1 }
    });
    assert.ok(log instanceof Logger);
    log.debug("nope");
    log.info("hello", { b: 2 });
    log.warn("careful");
    log.error("boom");
    assert.equal(records.length, 3);
    assert.equal(records[0].level, "info");
    assert.equal(records[0].msg, "hello");
    assert.equal(records[0].a, 1);
    assert.equal(records[0].b, 2);
    assert.equal(records[0].name, "test");
    assert.ok(records[0].time > 0);

    const child = log.child({ sessionId: "telegram:main" }, "child");
    child.warn("child msg");
    assert.equal(records.at(-1).sessionId, "telegram:main");
    assert.equal(records.at(-1).name, "child");
    assert.equal(records.at(-1).a, 1);

    assert.equal(silentLogger.enabled("error"), false);
    silentLogger.error("nothing thrown");
  });
});

describe("Bot observability", () => {
  it("exposes health() and metrics() on a bare bot", () => {
    const bot = createBot({ sessions: { dir: tmpDir() } });
    bots.push({ close: async () => bot.shutdown() });
    const h = bot.health();
    assert.equal(h.ok, true);
    assert.equal(h.status, "idle");
    assert.equal(h.version, SDK_VERSION);
    assert.equal(h.sessions.total, 0);
    assert.equal(h.commands.total, 0);
    assert.equal(h.webhook.listening, false);
    assert.ok(h.memory.rss > 0);
    assert.ok(h.uptimeMs >= 0);
    assert.equal(h.metrics.messagesReceived, 0);

    const m = bot.metrics();
    assert.equal(m.commandsExecuted, 0);
    assert.equal(m.webhookRequests, 0);
    assert.ok(m.uptimeMs >= 0);
  });

  it("counts messages, commands, unknown and failing commands", async () => {
    const sink = [];
    const tb = await createTestBot({
      prefix: "!",
      platforms: ["telegram"],
      logLevel: "debug",
      logSink: (r) => sink.push(r)
    });
    bots.push(tb);
    tb.command("ping", { execute: async () => "pong" });
    tb.command("boom", {
      execute: async () => {
        throw new Error("kapow");
      }
    });

    await tb.send("!ping");
    await tb.send("!boom");
    await tb.send("!doesnotexist");

    const m = tb.bot.metrics();
    assert.equal(m.messagesReceived, 3);
    assert.equal(m.commandsExecuted, 1);
    assert.equal(m.commandErrors, 1);
    assert.equal(m.unknownCommands, 1);

    const h = tb.bot.health();
    assert.equal(h.status, "running");
    assert.equal(h.sessions.online, 1);
    assert.equal(h.commands.total, 2);
    assert.equal(h.metrics.commandsExecuted, 1);

    const messages = sink.map((r) => r.msg);
    assert.ok(messages.includes("message received"));
    assert.ok(messages.includes("command executed"));
    assert.ok(messages.includes("command failed"));
    const executedLog = sink.find((r) => r.msg === "command executed");
    assert.equal(executedLog.command, "ping");
    assert.equal(typeof executedLog.durationMs, "number");
  });

  it("emits command durations and passes durationMs on command events", async () => {
    const tb = await createTestBot({ prefix: "!", platforms: ["telegram"] });
    bots.push(tb);
    tb.command("slowish", {
      execute: async () => {
        await new Promise((r) => setTimeout(r, 15));
        return 42;
      }
    });
    const durations = [];
    const executed = [];
    tb.bot.on("command:duration", (e) => durations.push(e));
    tb.bot.on("command:executed", (e) => executed.push(e));

    await tb.send("!slowish");
    assert.equal(durations.length, 1);
    assert.equal(durations[0].command, "slowish");
    assert.equal(durations[0].platform, "telegram");
    assert.ok(durations[0].durationMs >= 10, `durationMs was ${durations[0].durationMs}`);
    assert.equal(executed.length, 1);
    assert.equal(executed[0].result, 42);
    assert.ok(executed[0].durationMs >= 10);
  });

  it("serves health and metrics over the webhook server", async () => {
    const tb = await createTestBot({ prefix: "!", platforms: ["telegram"] });
    bots.push(tb);
    tb.command("ping", { execute: async () => "pong" });
    await tb.send("!ping");
    const info = await tb.bot.startWebhookServer({
      port: 0,
      host: "127.0.0.1",
      basePath: "/webhooks",
      monitoringToken: "obs-secret"
    });
    const base = `http://127.0.0.1:${info.port}${info.basePath}`;
    const auth = { headers: { authorization: "Bearer obs-secret" } };

    const healthRes = await fetch(`${base}/health`, auth);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.ok, true);
    assert.ok(health.sessions.some((s) => s.sessionId === "telegram:test"));
    assert.equal(health.health.status, "running");
    assert.equal(health.health.version, SDK_VERSION);
    assert.equal(health.health.lease.enabled, true);
    assert.equal(health.health.lease.held, true);
    assert.equal(health.health.lease.store, "file");
    assert.equal(typeof health.health.lease.epoch, "number");
    assert.equal(health.metrics.messagesReceived, 1);

    const metricsRes = await fetch(`${base}/metrics`, auth);
    assert.equal(metricsRes.status, 200);
    const metrics = await metricsRes.json();
    assert.equal(metrics.ok, true);
    assert.equal(metrics.messagesReceived, 1);
    assert.equal(metrics.commandsExecuted, 1);
    assert.ok(metrics.webhookRequests >= 1);
    assert.ok(tb.bot.metrics().webhookRequests >= 2);
    assert.ok(metrics.uptimeMs >= 0);

    await tb.bot.closeWebhookServer();
  });

  it("package version matches SDK_VERSION", () => {
    const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
    assert.equal(pkg.version, SDK_VERSION);
  });
});

describe("TypeScript public types (strict fixture)", () => {
  it("typed events and strict APIs compile", () => {
    const dir = tmpDir();
    const indexJs = path.resolve("dist/cjs/index.js").replace(/\\/g, "/");
    const fixture = path.join(dir, "check.ts");
    fs.writeFileSync(
      fixture,
      `import { createBot, createTestBot, type IncomingMessage, type BotHealth } from "${indexJs}";

const bot = createBot({ logLevel: "debug" });
bot.on("message", (msg: IncomingMessage) => {
  const text: string = msg.message.text;
  const platform: string = msg.platform;
  void text; void platform;
});
bot.on("command:executed", (e) => {
  const command: string = e.command;
  const ms: number = e.durationMs;
  void command; void ms;
});
bot.on("command:duration", (e) => {
  const ms: number = e.durationMs;
  void ms;
});
bot.once("error", (err) => {
  const message: string = err.message;
  void message;
});
bot.on("custom:event", () => {});
const health: BotHealth = bot.health();
const ms: number = bot.metrics().uptimeMs;
void health; void ms;
void createTestBot;
`
    );
    const tsc = path.resolve("node_modules/typescript/bin/tsc");
    const res = spawnSync(
      process.execPath,
      [
        tsc,
        "--noEmit",
        "--strict",
        "--skipLibCheck",
        "--target",
        "ES2022",
        "--module",
        "commonjs",
        "--moduleResolution",
        "node",
        "--esModuleInterop",
        "--resolveJsonModule",
        fixture
      ],
      { encoding: "utf8", cwd: process.cwd() }
    );
    assert.equal(res.status, 0, `${res.stdout}\n${res.stderr}`);
  });
});
