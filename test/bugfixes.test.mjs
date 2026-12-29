import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const sdk = require("../dist/cjs/index.js");
const content = require("../dist/cjs/sdk/content.js");
const loader = require("../dist/cjs/sdk/loader.js");
const { createTestBot, MemoryAdapter } = require("../dist/cjs/sdk/testing.js");
const { createSessionManager } = require("../dist/cjs/sdk/session-manager.js");
const { DiscordAdapter } = require("../dist/cjs/sdk/adapters/discord.js");
const { PersistentStore } = require("../dist/cjs/sdk/store.js");
const { createModel } = require("../dist/cjs/sdk/models.js");
const { createPluginLoader, createCommandRegistry } = require("../dist/cjs/sdk/index.js");
const { authUrl } = require("../dist/cjs/lib/auth.js");
const { Database } = require("../dist/cjs/lib/database.js");

const tempDirs = [];
const originalNeed = loader.need;
const originalFetch = globalThis.fetch;

function tmpDir(prefix = "hashan-bugfix-") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(predicate, timeoutMs = 4000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (predicate()) return true;
    await sleep(20);
  }
  return false;
}

afterEach(() => {
  loader.need = originalNeed;
  globalThis.fetch = originalFetch;
  delete globalThis.__freshRequireHits;
  while (tempDirs.length) {
    try {
      fs.rmSync(tempDirs.pop(), { recursive: true, force: true });
    } catch {}
  }
});

describe("SDK bug fixes", () => {
  it("exports buildWhatsAppActionPayload from the package root", () => {
    assert.equal(typeof sdk.buildWhatsAppActionPayload, "function");
    assert.equal(sdk.buildWhatsAppActionPayload, content.buildWhatsAppActionPayload);
    const payload = sdk.buildWhatsAppActionPayload({
      text: "Pick one",
      buttons: [{ text: "Yes", id: "yes" }]
    });
    assert.ok(payload && typeof payload === "object");
  });

  it("runs component commands with named args once on replay", async () => {
    const register = (bot) =>
      bot.command("echo", {
        options: [{ name: "msg", required: true, type: "string" }],
        execute: async (ctx) => ctx.reply(`echo:${ctx.named.msg}`)
      });
    const source = await createTestBot({ platforms: ["telegram"], prefix: "!" });
    const target = await createTestBot({ platforms: ["telegram"], prefix: "!" });
    try {
      register(source);
      const recorder = new sdk.ScenarioRecorder(source);
      const direct = await source.interaction({
        platform: "telegram",
        kind: "button",
        id: "! echo hi",
        chatId: "c1"
      });
      assert.equal(direct.matched, true);
      assert.equal(direct.error, undefined);
      assert.deepEqual(
        source.replies("c1").map((r) => r.text),
        ["echo:hi"]
      );
      const scenario = recorder.stop();
      assert.deepEqual(
        scenario.events.map((event) => event.kind),
        ["interaction"]
      );

      register(target);
      const replay = await sdk.replayScenario(scenario, { bot: target });
      assert.equal(replay.steps.length, 1);
      assert.equal(replay.steps[0].error, undefined);
      assert.deepEqual(
        target.replies("c1").map((r) => r.text),
        ["echo:hi"]
      );
    } finally {
      await source.close();
      await target.close();
    }
  });

  for (const lock of [true, false]) {
    it(`fences events and actions from a stopped session while another stays active (lock: ${lock})`, async () => {
      const dir = tmpDir();
      const adapters = [];
      const mgr = createSessionManager({
        dir,
        ...(lock ? {} : { lock: false }),
        adapterFactory: (platform, sessionId, accountId) => {
          const adapter = new MemoryAdapter(platform, sessionId, accountId);
          adapters.push(adapter);
          return adapter;
        }
      });
      try {
        await mgr.add({ platform: "telegram", accountId: "a", token: "t" });
        await mgr.add({ platform: "telegram", accountId: "b", token: "t" });
        await mgr.start("telegram:a");
        await mgr.start("telegram:b");
        const received = [];
        let capturedReply = null;
        mgr.on("message", (message) => {
          received.push(message.sessionId);
          capturedReply = message.reply;
        });
        adapters[0].inject({ text: "before" });
        assert.deepEqual(received, ["telegram:a"]);

        await mgr.stop("telegram:a");
        adapters[0].inject({ text: "after" });
        assert.deepEqual(received, ["telegram:a"]);
        assert.throws(() => capturedReply("late"), /ownership lost/i);
        await assert.rejects(adapters[0].sendMessage("c", "late send"), /ownership lost/i);
        assert.equal(mgr.getStatus("telegram:a"), "stopped");
        assert.equal(mgr.getStatus("telegram:b"), "online");
      } finally {
        await mgr.shutdown();
      }
    });
  }

  it("does not double-validate TypedModel.patch values", async () => {
    const dir = tmpDir();
    const store = await PersistentStore.open({ url: path.join(dir, "model.json") });
    try {
      let validations = 0;
      const Model = createModel({
        name: "counted",
        store,
        validate: (value) => {
          validations++;
          return { ...value };
        }
      });
      Model.set("id", { n: 1 });
      validations = 0;
      const patched = Model.patch("id", { n: 2 });
      assert.equal(patched.n, 2);
      assert.equal(validations, 2);
    } finally {
      await store.close();
    }
  });

  it("keeps inline image buffers on Discord interaction replies and emoji-only poll answers", async () => {
    const gateway = new DiscordAdapter("discord:gateway-fix", "gateway-fix", { token: "t" });
    let incoming = null;
    gateway.on("message", (message) => {
      incoming = message;
    });
    let gatewayReply = null;
    gateway.handleGatewayInteraction({
      isChatInputCommand: () => true,
      isMessageComponent: () => false,
      isModalSubmit: () => false,
      commandName: "card",
      customId: undefined,
      options: { data: [] },
      channelId: "chan",
      user: { id: "u1", username: "ada" },
      id: "int1",
      replied: false,
      deferred: false,
      reply: async (payload) => {
        gatewayReply = payload;
        return { id: "reply-1" };
      }
    });
    assert.ok(incoming);
    await incoming.reply({ text: "hi", image: Buffer.from("image-bytes") });
    assert.equal(gatewayReply.files.length, 1);
    assert.match(gatewayReply.embeds[0].image.url, /^attachment:\/\//);
    assert.equal(gatewayReply.files[0].attachment.toString(), "image-bytes");

    const webhook = new DiscordAdapter("discord:webhook-fix", "webhook-fix", {
      token: "t",
      mode: "webhook",
      applicationId: "app"
    });
    await webhook.initialize();
    const restCalls = [];
    webhook.rest = {
      post: async (url, request) => {
        restCalls.push({ url, request });
        return { id: "sent" };
      }
    };
    await webhook.sendContent(
      "chan",
      { text: "poll", poll: { question: "Q?", options: ["A", "B"] } },
      {
        poll: {
          question: { text: "Q?" },
          answers: [{ emoji: { name: "👍" } }, { poll_media: { text: "", emoji: { name: "🔥" } } }],
          duration: 24,
          allowMultiselect: false
        }
      }
    );
    assert.deepEqual(restCalls[0].request.body.poll.answers, [
      { poll_media: { emoji: { name: "👍" } } },
      { poll_media: { emoji: { name: "🔥" } } }
    ]);

    let webhookMessage = null;
    webhook.on("message", (message) => {
      webhookMessage = message;
    });
    webhook.handleInteraction({
      id: "i2",
      application_id: "app",
      type: 2,
      token: "tok",
      channel_id: "chan",
      data: { name: "card" },
      user: { id: "u2", username: "grace" }
    });
    assert.ok(webhookMessage);
    let fetchInit = null;
    globalThis.fetch = async (_url, init) => {
      fetchInit = init;
      return { ok: true, status: 200, json: async () => ({ id: "webhook-reply" }) };
    };
    await webhookMessage.reply({ text: "hi", image: Buffer.from("webhook-image") });
    assert.equal(typeof fetchInit.body.get, "function");
    const body = JSON.parse(fetchInit.body.get("payload_json"));
    assert.match(body.embeds[0].image.url, /^attachment:\/\//);
    assert.equal(body.attachments[0].filename, body.embeds[0].image.url.slice("attachment://".length));
    assert.equal(fetchInit.body.get("files[0]").size, "webhook-image".length);
    await webhook.destroy();
  });

  it("supports zero-min selects, capped polls and bounded modal lengths", () => {
    const select = content.normalizeSelects({ id: "s", options: ["a", "b"], min: 0 })[0];
    assert.equal(select.min, 0);
    assert.equal(select.max, 1);
    const discordSelect = content.buildDiscordContent(
      content.normalizeContent({ selects: { id: "s", options: ["a", "b"], min: 0 } }, "discord")
    ).components[0].components[0];
    assert.equal(discordSelect.min_values, 0);
    assert.equal(discordSelect.max_values, 1);

    const telegramPoll = content.buildTelegramContent(
      "c",
      content.normalizeContent(
        {
          poll: {
            question: "q".repeat(400),
            options: Array.from({ length: 15 }, (_, index) => String(index).repeat(150))
          }
        },
        "telegram"
      )
    );
    assert.equal(telegramPoll.question.length, 300);
    assert.equal(telegramPoll.options.length, 10);
    assert.equal(telegramPoll.options[0].length, 100);

    const whatsappPoll = content.buildWhatsAppContent(
      content.normalizeContent(
        {
          poll: {
            question: "q",
            options: Array.from({ length: 15 }, (_, index) => "o" + index)
          }
        },
        "whatsapp"
      )
    );
    assert.equal(whatsappPoll.poll.values.length, 12);

    const modal = content.buildDiscordModal({
      title: "Form",
      fields: [{ id: "f", label: "Field", minLength: 5000, maxLength: 10 }]
    });
    assert.equal(modal.components[0].components[0].min_length, 4000);
    assert.equal(modal.components[0].components[0].max_length, 4000);
    assert.equal(
      content.normalizeContent({ image: "https://example.com/pic.png#frag" }, "telegram").media.filename,
      "pic.png"
    );
  });

  it("reloads atomic unlink+add plugin saves without leaving stale commands", async () => {
    const dir = path.join(tmpDir(), "plugins");
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, "atomic.js");
    const source = (name) => `module.exports = { name: ${JSON.stringify(name)}, execute: async () => {} };`;
    fs.writeFileSync(file, source("alpha"));
    const registry = createCommandRegistry({ prefix: "!" });
    const pluginLoader = createPluginLoader({
      dir,
      registry,
      watch: true,
      watchDebounceMs: 400
    });
    try {
      pluginLoader.load();
      assert.equal(registry.has("alpha"), true);
      await sleep(100);
      fs.rmSync(file);
      fs.writeFileSync(file, source("gamma"));
      assert.equal(await waitFor(() => registry.has("gamma") && !registry.has("alpha"), 5000), true);
    } finally {
      pluginLoader.stopWatch();
    }
  });

  it("executes a throwing freshRequired module only once", () => {
    const dir = tmpDir();
    const file = path.join(dir, "throws.cjs");
    fs.writeFileSync(
      file,
      "globalThis.__freshRequireHits = (globalThis.__freshRequireHits || 0) + 1; throw new Error('boom-load');"
    );
    globalThis.__freshRequireHits = 0;
    assert.throws(() => loader.freshRequire(file), /boom-load/);
    assert.equal(globalThis.__freshRequireHits, 1);
  });

  it("builds postgres URLs for pg auth and fixes size/cooldown/fetch edge cases", async () => {
    assert.equal(authUrl("pg", "user:pass@localhost/db"), "postgres://user:pass@localhost/db");
    assert.equal(authUrl("pg", "postgres://already/url"), "postgres://already/url");

    assert.equal(sdk.sizeLimit("100 bytes", 1).oversize, false);
    assert.equal(sdk.sizeLimit("100 bytes", 1).bytes, 100);
    assert.equal(sdk.sizeLimit("1 GB", 1024).oversize, false);
    assert.equal(sdk.sizeLimit("2 GB", 1024).oversize, true);
    assert.equal(sdk.sizeLimit("500 KB", 1).bytes, 500 * 1024);

    const cooldown = new sdk.Cooldown(5000);
    cooldown.set("u", "c", 0);
    assert.equal(cooldown.has("u", "c"), false);

    globalThis.fetch = (url, init) =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(() => resolve(new Response("ok", { status: 200 })), 25);
        init?.signal?.addEventListener?.("abort", () => {
          clearTimeout(timer);
          const error = new Error("aborted");
          error.name = "AbortError";
          reject(error);
        });
      });
    const response = await sdk.fetchUrl("https://example.com/ok", { timeout: 0 });
    assert.equal(await response.text(), "ok");
  });

  it("refcounts shared database clients across Database handles", async () => {
    let closed = 0;
    class FakeMongoClient {
      async connect() {}
      db() {
        return {
          collection: () => ({
            find: () => ({ toArray: async () => [] }),
            deleteMany: async () => ({}),
            bulkWrite: async () => ({})
          })
        };
      }
      async close() {
        closed++;
      }
    }
    loader.need = (id) => (id === "mongodb" ? { MongoClient: FakeMongoClient } : originalNeed(id));
    const url = "mongodb://localhost/shared-" + Math.random();
    const first = Database.create(url, "one");
    const second = Database.create(url, "two");
    await first.database.fetch();
    await second.database.fetch();
    await Database.close(first);
    assert.equal(closed, 0);
    await second.database.save({ x: 1 });
    assert.equal(closed, 0);
    await Database.close(second);
    assert.equal(closed, 1);
  });
});
