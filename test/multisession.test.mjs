import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createBot } from "../dist/cjs/sdk/bot.js";
import { createSessionManager } from "../dist/cjs/sdk/session-manager.js";

const testDir = "./.test-multisession";

afterEach(() => {
  try {
    fs.rmSync(testDir, { recursive: true, force: true });
  } catch {}
});

function normalizedMsg(overrides = {}) {
  const calls = [];
  const m = {
    platform: "telegram",
    sessionId: "telegram:one",
    accountId: "one",
    chat: { id: "chat1", type: "private", name: "Chat" },
    sender: { id: "u1", name: "User" },
    message: { id: "m1", text: "!ping", timestamp: Date.now() },
    reply: async (c) => {
      calls.push(["reply", c]);
      return {};
    },
    send: async (c) => {
      calls.push(["send", c]);
    },
    react: async () => {},
    delete: async () => {},
    raw: {},
    ...overrides
  };
  return { m, calls };
}

async function addSixSessions(bot) {
  const accounts = ["one", "two"];
  const added = [];
  for (const accountId of accounts) {
    added.push(await bot.whatsappAdd({ accountId, pairing: { state: false, number: "" } }));
    added.push(await bot.telegramAdd({ accountId, token: "fake-" + accountId }));
    added.push(await bot.discordAdd({ accountId, token: "fake-" + accountId }));
  }
  return added;
}

function stubLifecycle(bot) {
  for (const info of bot.listSessions()) {
    const adapter = bot.getSession(info.sessionId);
    adapter.initialize = async () => {};
    adapter.connect = async () => {
      adapter.setStatus("connecting");
      adapter.setStatus("online");
    };
    adapter.disconnect = async () => {
      adapter.setStatus("stopping");
      adapter.setStatus("stopped");
    };
    adapter.destroy = async () => {
      adapter.disconnect();
      adapter.removeAllListeners();
    };
  }
}

describe("multi-session, multi-platform bot", () => {
  it("registers six sessions (2 per platform, same account ids across platforms)", async () => {
    const bot = createBot({ sessions: { dir: testDir } });
    const adapters = await addSixSessions(bot);
    assert.equal(adapters.length, 6);
    assert.equal(bot.listSessions().length, 6);

    const ids = bot
      .listSessions()
      .map((s) => s.sessionId)
      .sort();
    assert.deepEqual(ids, [
      "discord:one",
      "discord:two",
      "telegram:one",
      "telegram:two",
      "whatsapp:one",
      "whatsapp:two"
    ]);
    assert.equal(bot.whatsapp.list().length, 2);
    assert.equal(bot.telegram.list().length, 2);
    assert.equal(bot.discord.list().length, 2);
    assert.ok(bot.getSession("whatsapp:one") !== bot.getSession("whatsapp:two"));

    // each session has its own directory and metadata
    for (const id of ids) {
      const [platform, accountId] = id.split(":");
      const dir = path.join(testDir, platform, accountId);
      assert.ok(fs.existsSync(dir), "missing session dir for " + id);
      assert.ok(fs.existsSync(path.join(dir, "session.json")), "missing metadata for " + id);
    }
    await bot.destroyAll();
  });

  it("starts and stops every session independently", async () => {
    const bot = createBot({ sessions: { dir: testDir } });
    await addSixSessions(bot);
    stubLifecycle(bot);

    await bot.start();
    assert.equal(
      bot.listSessions().every((s) => s.status === "online"),
      true
    );

    // stopping one session does not affect the others
    assert.equal(await bot.telegram.stop("one"), true);
    assert.equal(bot.getStatus("telegram:one"), "stopped");
    assert.equal(bot.getStatus("telegram:two"), "online");
    assert.equal(bot.getStatus("whatsapp:one"), "online");
    assert.equal(bot.getStatus("discord:two"), "online");

    await bot.start("telegram:one");
    assert.equal(bot.getStatus("telegram:one"), "online");

    await bot.stopAll();
    assert.equal(
      bot.listSessions().every((s) => s.status === "stopped"),
      true
    );

    // destroying one session leaves the other five intact
    assert.equal(await bot.discord.destroy("two"), true);
    assert.equal(bot.listSessions().length, 5);
    assert.equal(fs.existsSync(path.join(testDir, "discord", "two")), false);
    assert.ok(fs.existsSync(path.join(testDir, "discord", "one")));
    await bot.destroyAll();
  });

  it("routes one command across all six sessions with the correct context", async () => {
    const bot = createBot({ sessions: { dir: testDir }, prefix: "!" });
    const seen = [];
    bot.commands.register(
      {
        name: "who",
        aliases: ["w"],
        platform: "all",
        execute: async (ctx) => {
          seen.push({
            platform: ctx.platform,
            sessionId: ctx.sessionId,
            accountId: ctx.accountId,
            args: ctx.args,
            prefix: ctx.prefix,
            chat: ctx.chat.id,
            user: ctx.sender.id
          });
          await ctx.reply(`${ctx.platform}:${ctx.accountId}:${ctx.args.join(",")}`);
        }
      },
      "general"
    );
    await addSixSessions(bot);
    stubLifecycle(bot);
    await bot.start();

    const allCalls = new Map();
    for (const info of bot.listSessions()) {
      const adapter = bot.getSession(info.sessionId);
      const { m, calls } = normalizedMsg({
        platform: info.platform,
        sessionId: info.sessionId,
        accountId: info.accountId,
        chat: { id: `chat-${info.sessionId}`, type: "private" },
        sender: { id: `user-${info.sessionId}`, name: "U" },
        message: {
          id: `m-${info.sessionId}`,
          text: `!who ${info.platform} ${info.accountId}`,
          timestamp: Date.now()
        }
      });
      allCalls.set(info.sessionId, calls);
      adapter.emit("message", m);
    }
    await new Promise((r) => setTimeout(r, 20));

    assert.equal(seen.length, 6);
    for (const info of bot.listSessions()) {
      const hit = seen.find((s) => s.sessionId === info.sessionId);
      assert.ok(hit, "command not run for " + info.sessionId);
      assert.equal(hit.platform, info.platform);
      assert.equal(hit.accountId, info.accountId);
      assert.deepEqual(hit.args, [info.platform, info.accountId]);
      assert.equal(hit.chat, `chat-${info.sessionId}`);
      assert.equal(hit.user, `user-${info.sessionId}`);
      assert.deepEqual(allCalls.get(info.sessionId), [
        ["reply", `${info.platform}:${info.accountId}:${info.platform},${info.accountId}`]
      ]);
    }
    await bot.destroyAll();
  });

  it("isolates cooldowns, prefixes, permissions and platform restrictions per session", async () => {
    const bot = createBot({ sessions: { dir: testDir }, prefix: "!", owners: ["owner1"] });
    const runs = [];
    bot.commands.register(
      {
        name: "cd",
        cooldown: 30,
        platform: "all",
        execute: async (ctx) => {
          runs.push(ctx.sessionId);
        }
      },
      "general"
    );
    bot.commands.register(
      {
        name: "waonly",
        platform: "whatsapp",
        execute: async (ctx) => {
          runs.push("wa:" + ctx.sessionId);
        }
      },
      "general"
    );
    bot.commands.register(
      {
        name: "owneronly",
        ownerOnly: true,
        execute: async (ctx) => {
          runs.push("owner:" + ctx.sessionId);
        }
      },
      "owner"
    );

    await addSixSessions(bot);

    // same sender id on two Telegram sessions: cooldown must not leak
    const same = { sessionId: "telegram:one", accountId: "one", sender: { id: "u9", name: "U" } };
    const r1 = await bot.dispatch(
      normalizedMsg({ ...same, message: { id: "a", text: "!cd", timestamp: 1 } }).m
    );
    assert.equal(r1.error, undefined);
    const r2 = await bot.dispatch(
      normalizedMsg({ ...same, message: { id: "b", text: "!cd", timestamp: 2 } }).m
    );
    assert.match(r2.error.message, /Cooldown/);
    const r3 = await bot.dispatch(
      normalizedMsg({
        sessionId: "telegram:two",
        accountId: "two",
        sender: { id: "u9", name: "U" },
        message: { id: "c", text: "!cd", timestamp: 3 }
      }).m
    );
    assert.equal(r3.error, undefined, "other Telegram session must have its own cooldown");
    const r4 = await bot.dispatch(
      normalizedMsg({
        platform: "whatsapp",
        sessionId: "whatsapp:one",
        accountId: "one",
        sender: { id: "u9", name: "U" },
        message: { id: "d", text: "!cd", timestamp: 4 }
      }).m
    );
    assert.equal(r4.error, undefined, "WhatsApp session must have its own cooldown");

    // platform restriction
    const waOk = await bot.dispatch(
      normalizedMsg({
        platform: "whatsapp",
        sessionId: "whatsapp:one",
        accountId: "one",
        message: { id: "e", text: "!waonly", timestamp: 5 }
      }).m
    );
    assert.equal(waOk.error, undefined);
    const tgDenied = await bot.dispatch(
      normalizedMsg({
        platform: "telegram",
        sessionId: "telegram:one",
        accountId: "one",
        message: { id: "f", text: "!waonly", timestamp: 6 }
      }).m
    );
    assert.match(tgDenied.error.message, /not available on this platform/);

    // owner-only across platforms
    const denied = await bot.dispatch(
      normalizedMsg({
        platform: "discord",
        sessionId: "discord:one",
        accountId: "one",
        sender: { id: "u1", name: "U" },
        message: { id: "g", text: "!owneronly", timestamp: 7 }
      }).m
    );
    assert.equal(denied.error.message, "owner_only");
    const allowed = await bot.dispatch(
      normalizedMsg({
        platform: "discord",
        sessionId: "discord:one",
        accountId: "one",
        sender: { id: "owner1", name: "Owner" },
        message: { id: "h", text: "!owneronly", timestamp: 8 }
      }).m
    );
    assert.equal(allowed.error, undefined);

    assert.ok(runs.includes("owner:discord:one"));
    await bot.destroyAll();
  });

  it("supports per-session prefixes and message events across platforms", async () => {
    const bot = createBot({ sessions: { dir: testDir }, prefix: "!" });
    const got = [];
    bot.commands.register(
      {
        name: "hi",
        platform: "all",
        execute: async (ctx) => {
          got.push(ctx.sessionId);
        }
      },
      "general"
    );
    await bot.whatsappAdd({ accountId: "main", prefix: "#" });
    await bot.telegramAdd({ accountId: "main", token: "t" });
    await bot.discordAdd({ accountId: "main", token: "d", prefix: "~" });

    const messages = [];
    bot.on("message", (m) => messages.push(`${m.platform}:${m.sessionId}:${m.message.text}`));

    await bot.dispatch(
      normalizedMsg({
        platform: "whatsapp",
        sessionId: "whatsapp:main",
        accountId: "main",
        message: { id: "1", text: "#hi", timestamp: 1 }
      }).m
    );
    await bot.dispatch(
      normalizedMsg({
        platform: "telegram",
        sessionId: "telegram:main",
        accountId: "main",
        message: { id: "2", text: "!hi", timestamp: 2 }
      }).m
    );
    await bot.dispatch(
      normalizedMsg({
        platform: "discord",
        sessionId: "discord:main",
        accountId: "main",
        message: { id: "3", text: "~hi", timestamp: 3 }
      }).m
    );
    // wrong prefix for session must not execute
    await bot.dispatch(
      normalizedMsg({
        platform: "whatsapp",
        sessionId: "whatsapp:main",
        accountId: "main",
        message: { id: "4", text: "!hi", timestamp: 4 }
      }).m
    );

    assert.deepEqual(got.sort(), ["discord:main", "telegram:main", "whatsapp:main"]);
    assert.equal(messages.length, 4);
    assert.ok(messages.includes("whatsapp:whatsapp:main:#hi"));
    await bot.destroyAll();
  });

  it("SessionManager forwards events per session independently", async () => {
    const mgr = createSessionManager({ dir: testDir, lock: false });
    const wa = await mgr.add({ platform: "whatsapp", accountId: "a", prefix: "!" });
    const tg = await mgr.add({ platform: "telegram", accountId: "a", token: "t" });
    const dc = await mgr.add({ platform: "discord", accountId: "a", token: "d" });
    const statuses = [];
    const msgs = [];
    mgr.on("status", (s) => statuses.push(`${s.sessionId}:${s.status}`));
    mgr.on("message", (m) => msgs.push(m.sessionId));

    wa.setStatus("starting");
    wa.setStatus("connecting");
    tg.setStatus("starting");
    tg.setStatus("connecting");
    dc.setStatus("starting");
    dc.setStatus("connecting");
    tg.setStatus("online");
    wa.setStatus("online");

    assert.equal(mgr.getStatus("telegram:a"), "online");
    assert.equal(mgr.getStatus("whatsapp:a"), "online");
    assert.equal(mgr.getStatus("discord:a"), "connecting");
    assert.ok(statuses.includes("telegram:a:online"));
    assert.ok(statuses.includes("whatsapp:a:online"));
    assert.ok(!statuses.some((s) => s.startsWith("discord:a:online")));

    wa.emitMessage({
      chat: { id: "c", type: "private" },
      sender: { id: "1", name: "N" },
      message: { id: "m", text: "hi", timestamp: 1 },
      reply: async () => {},
      send: async () => {},
      react: async () => {},
      delete: async () => {},
      raw: {}
    });
    dc.emitMessage({
      chat: { id: "c2", type: "private" },
      sender: { id: "2", name: "N" },
      message: { id: "m2", text: "yo", timestamp: 2 },
      reply: async () => {},
      send: async () => {},
      react: async () => {},
      delete: async () => {},
      raw: {}
    });
    assert.deepEqual(msgs, ["whatsapp:a", "discord:a"]);
    await mgr.destroyAll();
  });
});
