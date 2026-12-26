import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { WebhookServer } from "../dist/cjs/sdk/webhook.js";
import { DiscordAdapter } from "../dist/cjs/sdk/adapters/discord.js";

const cleanup = [];
afterEach(async () => {
  while (cleanup.length) {
    try {
      await cleanup.pop()();
    } catch {}
  }
});

function makeWebhookBot() {
  const seen = [];
  const adapter = {
    platform: "telegram",
    sessionId: "telegram:main",
    accountId: "main",
    status: "online",
    handleWebhook: async (req) => {
      seen.push(req.url);
      return { status: 200, body: { ok: true, url: req.url } };
    },
    on() {},
    off() {},
    initialize: async () => {},
    connect: async () => {},
    disconnect: async () => {},
    destroy: async () => {},
    sendMessage: async () => undefined,
    getCapabilities: () => []
  };
  const bot = {
    getSession: (id) => (id === "telegram:main" ? adapter : null),
    listSessions: () => []
  };
  return { bot, seen };
}

describe("WebhookServer basePath routing", () => {
  it("only routes paths under the configured basePath", async () => {
    const { bot, seen } = makeWebhookBot();
    const server = new WebhookServer(bot, { basePath: "/hooks" });
    const post = (url) => server.handleRequest({ method: "POST", url, headers: {}, body: "{}" });

    const ok = await post("/hooks/telegram/main");
    assert.equal(ok.status, 200);
    assert.equal(ok.body.url, "/hooks/telegram/main");

    assert.equal((await post("/webhooks/telegram/main")).status, 404);
    assert.equal((await post("/other/telegram/main")).status, 404);
    assert.equal((await post("/hooks")).status, 404);
    assert.equal((await post("/hooks/telegram/unknown")).status, 404);
    assert.deepEqual(seen, ["/hooks/telegram/main"]);
  });

  it("accepts absolute request URLs and matches their pathname", async () => {
    const { bot, seen } = makeWebhookBot();
    const server = new WebhookServer(bot, { basePath: "/hooks" });
    const ok = await server.handleRequest({
      method: "POST",
      url: "https://example.test/hooks/telegram/main?x=1",
      headers: {},
      body: "{}"
    });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.url, "/hooks/telegram/main");
    const outside = await server.handleRequest({
      method: "POST",
      url: "https://example.test/other/telegram/main",
      headers: {},
      body: "{}"
    });
    assert.equal(outside.status, 404);
    assert.deepEqual(seen, ["/hooks/telegram/main"]);
  });

  it("defaults to /webhooks and supports the root basePath", async () => {
    const { bot, seen } = makeWebhookBot();
    const defaults = new WebhookServer(bot);
    assert.equal((await defaults.handleRequest({ url: "/webhooks/telegram/main", body: "{}" })).status, 200);
    assert.equal((await defaults.handleRequest({ url: "/telegram/main", body: "{}" })).status, 404);
    assert.equal(
      (await defaults.handleRequest({ url: "/foo/webhooks/telegram/main", body: "{}" })).status,
      404
    );

    const root = new WebhookServer(bot, { basePath: "/" });
    assert.equal((await root.handleRequest({ url: "/telegram/main", body: "{}" })).status, 200);
    assert.deepEqual(seen, ["/webhooks/telegram/main", "/telegram/main"]);
  });
});

describe("Discord interaction reply errors", () => {
  function makeKeys() {
    const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
    const der = publicKey.export({ format: "der", type: "spki" });
    return { publicKeyHex: der.subarray(der.length - 32).toString("hex"), privateKey };
  }
  function sign(privateKey, body, ts) {
    return crypto.sign(null, Buffer.concat([Buffer.from(ts), Buffer.from(body)]), privateKey).toString("hex");
  }

  it("emits an error event when an interaction webhook reply returns non-2xx", async () => {
    const { publicKeyHex, privateKey } = makeKeys();
    const adapter = new DiscordAdapter("discord:err", "err", {
      token: "fake",
      mode: "webhook",
      webhook: { publicKey: publicKeyHex, applicationId: "app1" }
    });
    await adapter.initialize();
    cleanup.push(() => adapter.destroy());

    const messages = [];
    const errors = [];
    adapter.on("message", (m) => messages.push(m));
    adapter.on("error", (e) => errors.push(e));

    const body = JSON.stringify({
      type: 2,
      id: "i1",
      application_id: "app1",
      token: "tok",
      channel_id: "chan1",
      user: { id: "u1", username: "alice" },
      data: { name: "ping", options: [] }
    });
    const ts = String(Math.floor(Date.now() / 1000));
    const res = await adapter.handleWebhook({
      body,
      headers: { "x-signature-ed25519": sign(privateKey, body, ts), "x-signature-timestamp": ts },
      method: "POST",
      url: "/webhooks/discord/err"
    });
    assert.equal(res.status, 200);
    assert.equal(messages.length, 1);

    const origFetch = globalThis.fetch;
    globalThis.fetch = async () => ({ ok: false, status: 429, json: async () => ({}) });
    cleanup.push(() => {
      globalThis.fetch = origFetch;
    });

    assert.equal(await messages[0].reply("pong"), undefined);
    assert.ok(errors.length >= 1);
    assert.match(String(errors[0].error || errors[0].message), /HTTP 429/);
    assert.equal(await messages[0].send("again"), undefined);
    assert.equal(await messages[0].edit("changed"), undefined);
    assert.equal(errors.length, 3);
  });
});
