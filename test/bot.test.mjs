import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createBot } from "../dist/cjs/sdk/bot.js";

const testDir = "./.test-bot-sessions";

afterEach(() => {
  try {
    fs.rmSync(testDir, { recursive: true, force: true });
  } catch {}
});

describe("HashanBot", () => {
  it("creates bot with sessions and commands", () => {
    const bot = createBot({
      sessions: { dir: testDir },
      commands: { dir: "./commands", prefix: "!" },
      owners: ["owner1"]
    });
    assert.ok(bot.session);
    assert.ok(bot.commands);
    assert.ok(bot.commands.registry);
    assert.ok(bot.commands.loader);
  });

  it("adds whatsapp, telegram, discord sessions", async () => {
    const bot = createBot({ sessions: { dir: testDir } });
    const wa = await bot.whatsappAdd({ accountId: "wa1", token: "x" });
    const tg = await bot.telegramAdd({ accountId: "tg1", token: "x" });
    const dc = await bot.discordAdd({ accountId: "dc1", token: "x" });

    assert.ok(wa);
    assert.ok(tg);
    assert.ok(dc);

    const list = bot.listSessions();
    assert.equal(list.length, 3);
    assert.ok(list.some((s) => s.sessionId === "whatsapp:wa1"));
    assert.ok(list.some((s) => s.sessionId === "telegram:tg1"));
    assert.ok(list.some((s) => s.sessionId === "discord:dc1"));

    await bot.destroyAll();
  });

  it("gets session by id", async () => {
    const bot = createBot({ sessions: { dir: testDir } });
    await bot.whatsappAdd({ accountId: "get1", token: "x" });
    const sess = bot.getSession("whatsapp:get1");
    assert.ok(sess);
    assert.equal(sess.platform, "whatsapp");
    await bot.destroyAll();
  });

  it("shuts down all sessions", async () => {
    const bot = createBot({ sessions: { dir: testDir } });
    await bot.whatsappAdd({ accountId: "sd1", token: "x" });
    await bot.telegramAdd({ accountId: "sd2", token: "x" });
    await bot.shutdown();
    assert.equal(bot.getStatus("whatsapp:sd1"), "stopped");
    assert.equal(bot.getStatus("telegram:sd2"), "stopped");
  });

  it("loads commands from category directory", () => {
    const bot = createBot({ sessions: { dir: testDir }, commands: { dir: "./commands" } });
    const result = bot.commands.load();
    assert.ok(result.categories >= 1);
    assert.ok(result.commands >= 1);
  });

  it("registers and executes a command", async () => {
    const bot = createBot({ sessions: { dir: testDir } });
    let executed = false;
    bot.commands.register(
      {
        name: "testcmd",
        description: "Test",
        platform: "all",
        execute: async (ctx) => {
          executed = true;
          await ctx.reply("ok");
        }
      },
      "test"
    );

    const ctx = {
      platform: "whatsapp",
      sessionId: "whatsapp:acct",
      accountId: "acct",
      sender: { id: "u1", name: "U" },
      chat: { id: "c1", type: "private" },
      message: { id: "m1", text: "!testcmd", timestamp: Date.now(), raw: {} },
      args: [],
      command: { name: "testcmd", aliases: [] },
      prefix: "!",
      reply: async () => {},
      send: async () => {},
      react: async () => {},
      delete: async () => {},
      raw: {}
    };

    const result = await bot.commands.registry.execute(ctx);
    assert.equal(result.matched, true);
    assert.equal(executed, true);

    await bot.destroyAll();
  });
});
