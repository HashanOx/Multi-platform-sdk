import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { WhatsAppAdapter } from "../dist/cjs/sdk/adapters/whatsapp.js";
import { TelegramAdapter } from "../dist/cjs/sdk/adapters/telegram.js";
import { DiscordAdapter } from "../dist/cjs/sdk/adapters/discord.js";
import { qualifySessionId } from "../dist/cjs/sdk/session-types.js";

const testDir = "./.test-adapter-sessions";

afterEach(() => {
  try {
    fs.rmSync(testDir, { recursive: true, force: true });
  } catch {}
});

describe("WhatsAppAdapter", () => {
  it("initializes with correct session id and status", async () => {
    const adapter = new WhatsAppAdapter(qualifySessionId("whatsapp", "wa1"), "wa1", {
      session_dir: path.join(testDir, "whatsapp", "wa1"),
      token: ""
    });
    assert.equal(adapter.platform, "whatsapp");
    assert.equal(adapter.sessionId, "whatsapp:wa1");
    assert.equal(adapter.accountId, "wa1");
    assert.equal(adapter.status, "stopped");

    await adapter.initialize();
    assert.equal(adapter.status, "stopped");

    const caps = adapter.getCapabilities();
    assert.ok(caps.includes("sendMessage"));
    assert.ok(caps.includes("qr"));

    await adapter.destroy();
    assert.equal(adapter.status, "stopped");
  });

  it("emits status events", async () => {
    const adapter = new WhatsAppAdapter(qualifySessionId("whatsapp", "ev1"), "ev1", {
      session_dir: path.join(testDir, "whatsapp", "ev1")
    });
    const statuses = [];
    adapter.on("status", (info) => statuses.push(info.status));
    await adapter.initialize();
    await adapter.connect();
    await adapter.disconnect();
    assert.ok(statuses.includes("stopped"));
    assert.ok(statuses.includes("online") || statuses.includes("connecting"));
    await adapter.destroy();
  });
});

describe("TelegramAdapter", () => {
  it("initializes and reports status", async () => {
    const adapter = new TelegramAdapter(qualifySessionId("telegram", "tg1"), "tg1", {
      token: "fake-token"
    });
    assert.equal(adapter.platform, "telegram");
    assert.equal(adapter.sessionId, "telegram:tg1");
    assert.equal(adapter.status, "stopped");

    await adapter.initialize();
    assert.equal(adapter.status, "stopped");

    const caps = adapter.getCapabilities();
    assert.ok(caps.includes("sendMessage"));

    await adapter.destroy();
  });

  it("throws without token", async () => {
    const adapter = new TelegramAdapter(qualifySessionId("telegram", "notg"), "notg", {});
    await assert.rejects(adapter.initialize(), /token required/);
  });

  it("does not let a stale polling run clear the flag for a newer bot", async () => {
    const adapter = new TelegramAdapter(qualifySessionId("telegram", "pollrace"), "pollrace", {
      token: "fake-token"
    });
    await adapter.initialize();
    let finishOld;
    const oldStart = new Promise((resolve) => (finishOld = resolve));
    const oldBot = {
      isInited: () => true,
      init: async () => {},
      start: () => oldStart,
      stop: async () => {}
    };
    adapter.bot = oldBot;
    await adapter.connect();
    await adapter.disconnect();

    const newBot = {
      isInited: () => true,
      init: async () => {},
      start: () => new Promise(() => {}),
      stop: async () => {}
    };
    adapter.bot = newBot;
    await adapter.connect();
    assert.equal(adapter.polling, true);
    finishOld();
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(adapter.polling, true);
    await adapter.destroy();
  });
});

describe("DiscordAdapter", () => {
  it("initializes and reports status", async () => {
    const adapter = new DiscordAdapter(qualifySessionId("discord", "dc1"), "dc1", {
      token: "fake-token"
    });
    assert.equal(adapter.platform, "discord");
    assert.equal(adapter.sessionId, "discord:dc1");
    assert.equal(adapter.status, "stopped");

    await adapter.initialize();
    assert.equal(adapter.status, "stopped");

    const caps = adapter.getCapabilities();
    assert.ok(caps.includes("sendMessage"));

    await adapter.destroy();
  });

  it("throws without token", async () => {
    const adapter = new DiscordAdapter(qualifySessionId("discord", "nodc"), "nodc", {});
    await assert.rejects(adapter.initialize(), /token required/);
  });
});
