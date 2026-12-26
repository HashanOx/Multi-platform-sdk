import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { DiscordAdapter } from "../dist/cjs/sdk/adapters/discord.js";
import { getProxyDispatcher } from "../dist/cjs/sdk/common/proxy.js";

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
const savedEnv = {};
for (const key of PROXY_ENV_KEYS) savedEnv[key] = process.env[key];

function clearProxyEnv() {
  for (const key of PROXY_ENV_KEYS) delete process.env[key];
}

const cleanup = [];
afterEach(async () => {
  clearProxyEnv();
  while (cleanup.length) {
    try {
      await cleanup.pop()();
    } catch {}
  }
});

function restoreEnvOnExit() {
  for (const key of PROXY_ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
}
cleanup.push(restoreEnvOnExit);

function isDispatcher(value) {
  return !!value && typeof value.dispatch === "function" && value.constructor.name.includes("ProxyAgent");
}

function makeDiscordKeys() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  const der = publicKey.export({ format: "der", type: "spki" });
  return { publicKeyHex: der.subarray(der.length - 32).toString("hex"), privateKey };
}

function signDiscord(privateKey, body, ts) {
  return crypto.sign(null, Buffer.concat([Buffer.from(ts), Buffer.from(body)]), privateKey).toString("hex");
}

describe("Discord proxy support", () => {
  it("getProxyDispatcher honours proxy, NO_PROXY and ignores SOCKS", () => {
    clearProxyEnv();
    assert.equal(getProxyDispatcher("https://discord.com/api/v10"), undefined);
    const dispatcher = getProxyDispatcher("https://discord.com/api/v10", { proxy: "http://127.0.0.1:8080" });
    assert.ok(isDispatcher(dispatcher));

    process.env.NO_PROXY = "discord.com";
    assert.equal(
      getProxyDispatcher("https://discord.com/api/v10", { proxy: "http://127.0.0.1:8080" }),
      undefined
    );
    clearProxyEnv();

    assert.equal(
      getProxyDispatcher("https://discord.com/api/v10", { proxy: "socks5://127.0.0.1:1080" }),
      undefined
    );
  });

  it("webhook-mode adapter configures REST and fetch headers with the proxy dispatcher", async () => {
    clearProxyEnv();
    const adapter = new DiscordAdapter("discord:wh", "wh", {
      token: "fake",
      mode: "webhook",
      proxy: "http://127.0.0.1:8080"
    });
    await adapter.initialize();
    cleanup.push(() => adapter.destroy());
    assert.ok(isDispatcher(adapter.rest.agent));
    assert.ok(isDispatcher(adapter.withDispatcher({}).dispatcher));

    const plain = new DiscordAdapter("discord:plain", "plain", { token: "fake", mode: "webhook" });
    await plain.initialize();
    cleanup.push(() => plain.destroy());
    assert.equal(plain.rest.agent, null);
    assert.equal(plain.withDispatcher({}).dispatcher, undefined);
  });

  it("gateway-mode adapter passes the proxy dispatcher to its REST client", async () => {
    clearProxyEnv();
    const adapter = new DiscordAdapter("discord:gw", "gw", {
      token: "fake",
      proxy: "http://127.0.0.1:8080"
    });
    await adapter.initialize();
    cleanup.push(() => adapter.destroy());
    assert.ok(isDispatcher(adapter.clientInstance.rest.agent));
  });

  it("webhook interaction replies include the dispatcher in fetch options", async () => {
    clearProxyEnv();
    const { publicKeyHex, privateKey } = makeDiscordKeys();
    const adapter = new DiscordAdapter("discord:int", "int", {
      token: "fake",
      mode: "webhook",
      proxy: "http://127.0.0.1:8080",
      webhook: { publicKey: publicKeyHex, applicationId: "app1" }
    });
    await adapter.initialize();
    cleanup.push(() => adapter.destroy());

    const messages = [];
    adapter.on("message", (m) => messages.push(m));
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
      headers: {
        "x-signature-ed25519": signDiscord(privateKey, body, ts),
        "x-signature-timestamp": ts
      },
      method: "POST",
      url: "/webhooks/discord/int"
    });
    assert.equal(res.status, 200);
    assert.equal(messages.length, 1);

    const origFetch = globalThis.fetch;
    const fetchCalls = [];
    globalThis.fetch = async (url, init) => {
      fetchCalls.push({ url: String(url), init: init || {} });
      return { ok: true, json: async () => ({ id: "m1" }) };
    };
    cleanup.push(() => {
      globalThis.fetch = origFetch;
    });
    await messages[0].reply("pong");
    assert.equal(fetchCalls.length, 1);
    assert.match(fetchCalls[0].url, /webhooks\/app1\/tok\/messages\/@original/);
    assert.ok(isDispatcher(fetchCalls[0].init.dispatcher));
  });
});
