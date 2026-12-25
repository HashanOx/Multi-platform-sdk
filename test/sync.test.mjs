import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import {
  toTelegramCommands,
  toDiscordCommands,
  toSyncCommands,
  isSyncableCommand
} from "../dist/cjs/sdk/commands/sync.js";
import { createTestBot } from "../dist/cjs/sdk/testing.js";
import { TelegramAdapter } from "../dist/cjs/sdk/adapters/telegram.js";
import { DiscordAdapter } from "../dist/cjs/sdk/adapters/discord.js";

const bots = [];
afterEach(async () => {
  while (bots.length) {
    try {
      await bots.pop().close();
    } catch {}
  }
});

const COMMANDS = [
  { name: "ping", description: "Ping the bot", platform: "all" },
  { name: "admin", description: "Admin only", ownerOnly: true },
  { name: "hidden", description: "", hidden: true },
  { name: "my-cmd", description: "Hyphenated", platform: "all" },
  { name: "tgonly", description: "Telegram only", platform: "telegram" },
  { name: "dconly", description: "Discord only", platform: ["discord"] },
  { name: "UPPER", description: "Uppercase name" },
  { name: "bad name", description: "Invalid" },
  { name: "ping", description: "Duplicate" }
];

describe("command sync conversion", () => {
  it("filters hidden, owner-only, platform-restricted and invalid names", () => {
    const tg = toTelegramCommands(COMMANDS);
    assert.deepEqual(
      tg.map((c) => c.name),
      ["ping", "tgonly", "upper"]
    );

    const dc = toDiscordCommands(COMMANDS);
    assert.deepEqual(
      dc.map((c) => c.name),
      ["ping", "my-cmd", "dconly", "upper"]
    );

    assert.deepEqual(toSyncCommands(COMMANDS, "whatsapp"), []);
  });

  it("optionally includes hidden / owner-only commands", () => {
    const opts = { includeHidden: true, includeOwnerOnly: true };
    assert.deepEqual(
      toTelegramCommands(COMMANDS, opts).map((c) => c.name),
      ["ping", "admin", "hidden", "tgonly", "upper"]
    );
    assert.deepEqual(
      toDiscordCommands(COMMANDS, opts).map((c) => c.name),
      ["ping", "admin", "hidden", "my-cmd", "dconly", "upper"]
    );
  });

  it("truncates descriptions and respects platform restrictions", () => {
    const tg = toTelegramCommands([{ name: "long", description: "x".repeat(400) }]);
    assert.equal(tg[0].description.length, 256);
    const dc = toDiscordCommands([{ name: "long", description: "x".repeat(400) }]);
    assert.equal(dc[0].description.length, 100);

    assert.equal(isSyncableCommand({ name: "x", platform: "discord" }, "telegram"), false);
    assert.equal(isSyncableCommand({ name: "x", platform: "discord" }, "discord"), true);
    assert.equal(isSyncableCommand({ name: "x", platform: "all" }, "telegram"), true);
    assert.equal(isSyncableCommand({ name: "x" }, "telegram"), true);
  });
});

describe("bot.syncCommands via TestBot", () => {
  it("pushes the right commands to each platform session", async () => {
    const tb = await createTestBot({ prefix: "!" });
    bots.push(tb);
    tb.bot.commands.register(
      { name: "ping", description: "Ping", platform: "all", execute: async () => {} },
      "general"
    );
    tb.bot.commands.register(
      { name: "my-cmd", description: "Hyphen", platform: "all", execute: async () => {} },
      "general"
    );
    tb.bot.commands.register(
      { name: "tgonly", description: "TG", platform: "telegram", execute: async () => {} },
      "general"
    );
    tb.bot.commands.register(
      { name: "owneronly", description: "Owner", ownerOnly: true, execute: async () => {} },
      "owner"
    );
    tb.bot.commands.register(
      { name: "hidden", description: "Hidden", hidden: true, execute: async () => {} },
      "general"
    );

    const results = await tb.bot.syncCommands();
    assert.equal(results.length, 3); // telegram + discord + whatsapp
    for (const r of results) assert.equal(r.ok, true, r.error);

    const tgResult = results.find((r) => r.platform === "telegram");
    const dcResult = results.find((r) => r.platform === "discord");
    assert.equal(tgResult.count, 2); // ping + tgonly (hyphen invalid for Telegram)
    assert.deepEqual(
      tb.adapters.telegram.syncedCommands.map((c) => c.name),
      ["ping", "tgonly"]
    );
    assert.equal(dcResult.count, 2); // ping + my-cmd (tgonly is telegram-only)
    assert.deepEqual(
      tb.adapters.discord.syncedCommands.map((c) => c.name),
      ["ping", "my-cmd"]
    );

    // commands.sync alias + options forwarded
    const results2 = await tb.bot.commands.sync({
      includeOwnerOnly: true,
      includeHidden: true,
      platforms: ["telegram"]
    });
    assert.equal(results2.length, 1);
    assert.equal(results2[0].platform, "telegram");
    assert.deepEqual(
      tb.adapters.telegram.syncedCommands.map((c) => c.name),
      ["ping", "tgonly", "owneronly", "hidden"]
    );
  });
});

describe("adapter syncCommands payloads", () => {
  it("Telegram adapter calls setMyCommands with normalized names", async () => {
    const adapter = new TelegramAdapter("telegram:sync", "sync", {
      token: "123456:TEST",
      botInfo: {
        id: 1,
        is_bot: true,
        first_name: "T",
        username: "t_bot",
        can_join_groups: true,
        can_read_all_group_messages: false,
        supports_inline_queries: false
      }
    });
    await adapter.initialize();
    const calls = [];
    adapter.botInstance.api.setMyCommands = async (payload) => {
      calls.push(payload);
      return true;
    };
    const res = await adapter.syncCommands([
      { name: "Ping", description: "Ping!" },
      { name: "echo", description: "x".repeat(300) }
    ]);
    assert.equal(res.count, 2);
    assert.equal(calls.length, 1);
    assert.equal(calls[0][0].command, "ping");
    assert.equal(calls[0][1].description.length, 256);
    await adapter.destroy();
  });

  it("Discord adapter PUTs global and guild commands via REST", async () => {
    const adapter = new DiscordAdapter("discord:sync", "sync", {
      token: "fake-token",
      mode: "webhook",
      applicationId: "app-123",
      webhook: { publicKey: "00".repeat(32) }
    });
    await adapter.initialize();
    const calls = [];
    adapter.rest = {
      put: async (route, opts) => {
        calls.push([route, opts]);
        return {};
      }
    };
    const res = await adapter.syncCommands([{ name: "Ping", description: "Ping" }]);
    assert.equal(res.count, 1);
    assert.match(String(calls[0][0]), /\/applications\/app-123\/commands$/);
    assert.deepEqual(calls[0][1].body, [{ name: "ping", description: "Ping", type: 1 }]);

    await adapter.syncCommands([{ name: "help", description: "Help" }], { guildIds: ["g1", "g2"] });
    assert.equal(calls.length, 3);
    assert.match(String(calls[1][0]), /\/applications\/app-123\/guilds\/g1\/commands$/);
    assert.match(String(calls[2][0]), /\/applications\/app-123\/guilds\/g2\/commands$/);
    await adapter.destroy();
  });

  it("Discord adapter requires an application id", async () => {
    const adapter = new DiscordAdapter("discord:noid", "noid", {
      token: "fake-token",
      mode: "webhook",
      webhook: { publicKey: "00".repeat(32) }
    });
    await adapter.initialize();
    await assert.rejects(() => adapter.syncCommands([{ name: "ping", description: "p" }]), /applicationId/);
    await adapter.destroy();
  });
});
