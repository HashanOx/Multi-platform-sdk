import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createBot } from "../dist/cjs/sdk/bot.js";
import { createSessionManager } from "../dist/cjs/sdk/session-manager.js";
import { BaseAdapter } from "../dist/cjs/sdk/adapters/base.js";
import { createWebhookServer } from "../dist/cjs/sdk/webhook.js";
import { toSyncCommands, toGenericCommands } from "../dist/cjs/sdk/commands/sync.js";
import {
  parseSessionId,
  qualifySessionId,
  validatePlatformName,
  isBuiltinPlatform,
  BUILTIN_PLATFORMS
} from "../dist/cjs/sdk/session-types.js";

const cleanup = [];
afterEach(async () => {
  while (cleanup.length) {
    const fn = cleanup.pop();
    try {
      await fn();
    } catch {}
  }
});

function tmpDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hashan-custom-"));
  cleanup.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

class SlackAdapter extends BaseAdapter {
  constructor(sessionId, accountId, opts = {}) {
    super();
    this.platform = "slack";
    this.sessionId = sessionId;
    this.accountId = accountId;
    this.opts = opts;
    this.sent = [];
    this.syncedCommands = [];
    this.syncedOptions = null;
  }

  async initialize() {}

  async connect() {
    if (this.status === "online") return;
    this.setStatus("connecting");
    this.setStatus("online");
    this.emitEvent("ready", { message: "slack ready" });
  }

  async disconnect() {
    if (this.status === "stopped" || this.status === "stopping") return;
    this.setStatus("stopping");
    this.setStatus("stopped");
  }

  async destroy() {
    await this.disconnect();
    this.removeAllListeners();
  }

  async sendMessage(chatId, content) {
    const rec = { chatId, content };
    this.sent.push(rec);
    return rec;
  }

  getCapabilities() {
    return ["sendMessage", "syncCommands", "webhook"];
  }

  async syncCommands(commands, opts) {
    this.syncedCommands = [...commands];
    this.syncedOptions = opts;
    return { count: commands.length };
  }

  async handleWebhook(req) {
    return { status: 200, body: { ok: true, platform: "slack", url: req.url } };
  }

  incoming(text, extra = {}) {
    const replies = [];
    this.emitMessage({
      chat: { id: "C1", type: "channel", name: "general" },
      sender: { id: "U1", name: "Alice", username: "alice" },
      message: { id: "m1", text, timestamp: Date.now() },
      reply: async (content) => {
        replies.push(content);
        return content;
      },
      send: async (content) => content,
      edit: async () => undefined,
      delete: async () => undefined,
      react: async () => undefined,
      typing: async () => undefined,
      read: async () => undefined,
      forward: async () => undefined,
      raw: { fixture: true, ...extra }
    });
    return replies;
  }
}

const slackFactory = () => (platform, sessionId, accountId, opts) => {
  const adapter = new SlackAdapter(sessionId, accountId, opts);
  adapter.platform = platform;
  return adapter;
};

describe("custom platform adapters", () => {
  it("validates and parses custom platform names", () => {
    assert.deepEqual([...BUILTIN_PLATFORMS], ["whatsapp", "telegram", "discord"]);
    assert.equal(isBuiltinPlatform("slack"), false);
    assert.equal(isBuiltinPlatform("discord"), true);
    assert.equal(validatePlatformName("slack"), true);
    assert.equal(validatePlatformName("matrix_2"), true);
    assert.equal(validatePlatformName("Bad Name"), false);
    assert.equal(validatePlatformName("../x"), false);

    assert.deepEqual(parseSessionId("slack:team1"), { platform: "slack", accountId: "team1" });
    assert.equal(qualifySessionId("slack", "team1"), "slack:team1");
    assert.equal(parseSessionId("bad name:team"), null);
    assert.equal(parseSessionId("no-colon"), null);
  });

  it("registers a custom platform through createBot options and runs commands", async () => {
    const dir = tmpDir();
    const bot = createBot({
      sessions: { dir, customPlatforms: { slack: slackFactory() } },
      prefix: "!"
    });
    cleanup.push(() => bot.shutdown());

    assert.ok(bot.session.listPlatforms().includes("slack"));
    assert.equal(bot.platform("slack"), bot.platform("slack"));
    assert.equal(bot.platform("telegram"), bot.telegram);

    const adapter = await bot.platform("slack").add({ id: "team1", token: "xoxb-test" });
    assert.equal(adapter.platform, "slack");
    assert.ok(
      bot
        .platform("slack")
        .list()
        .some((s) => s.sessionId === "slack:team1")
    );
    assert.ok(fs.existsSync(path.join(dir, "slack", "team1", "session.json")));

    const seen = [];
    bot.commands.register(
      {
        name: "hello",
        platform: "slack",
        execute: async (ctx) => {
          seen.push({ platform: ctx.platform, sessionId: ctx.sessionId, args: ctx.args });
          await ctx.reply(`hi ${ctx.args.join(" ")}`);
        }
      },
      "general"
    );
    bot.commands.register(
      { name: "tgonaly", platform: "telegram", execute: async () => seen.push("wrong") },
      "general"
    );

    await bot.platform("slack").start("team1");
    assert.equal(bot.getStatus("slack:team1"), "online");

    const replies = adapter.incoming("!hello slack world");
    await new Promise((r) => setTimeout(r, 25));
    assert.deepEqual(seen, [{ platform: "slack", sessionId: "slack:team1", args: ["slack", "world"] }]);
    assert.deepEqual(replies, ["hi slack world"]);

    adapter.incoming("!tgonaly");
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(seen.length, 1);

    await bot.platform("slack").stop("team1");
    assert.equal(bot.getStatus("slack:team1"), "stopped");
    const lease = JSON.parse(fs.readFileSync(path.join(dir, ".process.lease"), "utf8"));
    assert.equal(lease.owner, null);
    assert.equal(fs.existsSync(path.join(dir, "slack", "team1", ".session.lock")), false);

    const destroyed = await bot.platform("slack").destroy("team1");
    assert.equal(destroyed, true);
    assert.equal(fs.existsSync(path.join(dir, "slack", "team1")), false);
  });

  it("supports dynamic registerPlatform, validation and syncCommands", async () => {
    const dir = tmpDir();
    const bot = createBot({ sessions: { dir }, prefix: "!" });
    cleanup.push(() => bot.shutdown());

    bot.registerPlatform("slack", slackFactory());
    assert.ok(bot.session.listPlatforms().includes("slack"));
    assert.throws(() => bot.registerPlatform("Bad Name", () => {}), /Invalid platform name/);
    assert.throws(() => bot.registerPlatform("telegram", () => {}), /Built-in platform/);
    assert.throws(() => bot.registerPlatform("all", () => {}), /Reserved platform name/);
    assert.throws(() => bot.registerPlatform("slack", "nope"), /must be a function/);
    await assert.rejects(bot.session.add({ platform: "unknown", accountId: "x" }), /Unknown platform/);

    bot.commands.register(
      { name: "ping", description: "Ping", platform: "all", execute: async () => {} },
      "general"
    );
    bot.commands.register(
      { name: "slackonly", description: "Slack", platform: "slack", execute: async () => {} },
      "general"
    );
    bot.commands.register(
      { name: "hidden", description: "Hidden", hidden: true, execute: async () => {} },
      "general"
    );

    const adapter = await bot.platform("slack").add({ id: "web" });
    const results = await bot.syncCommands({ platforms: ["slack"] });
    assert.equal(results.length, 1);
    assert.equal(results[0].ok, true);
    assert.deepEqual(
      adapter.syncedCommands.map((c) => c.name),
      ["ping", "slackonly"]
    );

    const generic = toGenericCommands(
      [
        { name: "Ping", description: "P", platform: "all" },
        { name: "bad name", description: "x" },
        { name: "slackonly", description: "S", platform: "slack" },
        { name: "tg", description: "T", platform: "telegram" }
      ],
      "slack"
    );
    assert.deepEqual(
      generic.map((c) => c.name),
      ["ping", "slackonly"]
    );
    assert.deepEqual(toSyncCommands([{ name: "x", description: "x" }], "whatsapp"), []);
  });

  it("recovers custom platform sessions only when the adapter is registered", async () => {
    const dir = tmpDir();
    const m1 = createSessionManager({ dir, customPlatforms: { slack: slackFactory() } });
    await m1.add({
      platform: "slack",
      accountId: "recover1",
      token: "tok",
      workspace: "W1",
      signingSecret: "S1",
      nested: { team: "T1" },
      callback: () => "ignored"
    });
    await m1.shutdown();

    const m2 = createSessionManager({ dir });
    const skipped = await m2.recover();
    assert.deepEqual(skipped.recovered, []);
    await m2.shutdown();

    const m3 = createSessionManager({ dir, customPlatforms: { slack: slackFactory() } });
    cleanup.push(() => m3.shutdown());
    const rec = await m3.recover();
    assert.deepEqual(rec.recovered, ["slack:recover1"]);
    assert.equal(m3.getStatus("slack:recover1"), "online");
    const recovered = m3.getSession("slack:recover1");
    assert.equal(recovered.opts.token, "tok");
    assert.equal(recovered.opts.workspace, "W1");
    assert.equal(recovered.opts.signingSecret, "S1");
    assert.deepEqual(recovered.opts.nested, { team: "T1" });
    assert.equal(recovered.opts.callback, undefined);
  });

  it("routes custom platform webhooks through WebhookServer", async () => {
    const dir = tmpDir();
    const bot = createBot({ sessions: { dir, customPlatforms: { slack: slackFactory() } } });
    cleanup.push(() => bot.shutdown());
    await bot.platform("slack").add({ id: "web" });
    await bot.platform("slack").start("web");

    const server = createWebhookServer(bot, { basePath: "/webhooks" });
    const ok = await server.handleRequest({
      method: "POST",
      url: "/webhooks/slack/web",
      headers: {},
      body: "{}"
    });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.platform, "slack");
    assert.equal(ok.body.url, "/webhooks/slack/web");

    const missing = await server.handleRequest({
      method: "POST",
      url: "/webhooks/slack/nope",
      headers: {},
      body: "{}"
    });
    assert.equal(missing.status, 404);

    // A custom platform adapter without handleWebhook returns 400.
    bot.registerPlatform("plain", slackFactory());
    const plain = await bot.platform("plain").add({ id: "p1" });
    plain.handleWebhook = undefined;
    const unsupported = await server.handleRequest({
      method: "POST",
      url: "/webhooks/plain/p1",
      headers: {},
      body: "{}"
    });
    assert.equal(unsupported.status, 400);
  });
});
