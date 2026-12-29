import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createBot } from "../dist/cjs/sdk/bot.js";
import { createCommandRegistry } from "../dist/cjs/sdk/commands/registry.js";
import { createCommandLoader } from "../dist/cjs/sdk/commands/loader.js";
import { textOf, chatTypeOf } from "../dist/cjs/sdk/message.js";

const testDir = "./.test-dispatch";

afterEach(() => {
  try {
    fs.rmSync(testDir, { recursive: true, force: true });
  } catch {}
});

function makeMsg(overrides = {}) {
  const calls = [];
  const m = {
    platform: "telegram",
    sessionId: "telegram:main",
    accountId: "main",
    chat: { id: "c1", type: "private", name: "Chat" },
    sender: { id: "u1", name: "User", username: "user" },
    message: { id: "m1", text: "!ping hello world", timestamp: Date.now() },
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

describe("CommandRegistry.parse", () => {
  it("parses prefix, command and args", () => {
    const reg = createCommandRegistry({ prefix: "!" });
    const p = reg.parse("!ping hello world");
    assert.deepEqual(p.args, ["hello", "world"]);
    assert.equal(p.command, "ping");
    assert.equal(p.prefix, "!");
  });

  it("supports explicit prefix and returns null for non-commands", () => {
    const reg = createCommandRegistry({ prefix: "!" });
    assert.equal(reg.parse("hello"), null);
    assert.equal(reg.parse("!"), null);
    assert.equal(reg.parse("!   "), null);
    assert.equal(reg.parse("?ping", "?").command, "ping");
    const multi = reg.parse("  !PING   a   b ");
    assert.equal(multi.command, "ping");
    assert.deepEqual(multi.args, ["a", "b"]);
  });
});

describe("CommandRegistry fixes", () => {
  it("uses seconds for cooldowns", async () => {
    const reg = createCommandRegistry();
    reg.register({ name: "slow", cooldown: 30, execute: async () => {} }, "general");
    const ctx = {
      platform: "telegram",
      sessionId: "telegram:a",
      accountId: "a",
      sender: { id: "u1", name: "U" },
      chat: { id: "c", type: "private" },
      message: { id: "m", text: "!slow", timestamp: Date.now(), raw: {} },
      args: [],
      command: { name: "slow", aliases: [] },
      prefix: "!",
      reply: async () => {},
      send: async () => {},
      react: async () => {},
      delete: async () => {},
      raw: {}
    };
    assert.equal((await reg.execute(ctx)).error, undefined);
    const second = await reg.execute(ctx);
    assert.match(second.error.message, /wait 30s/);
  });

  it("normalizes JIDs for owner checks", async () => {
    const reg = createCommandRegistry({ owners: ["12345"] });
    reg.register({ name: "adm", ownerOnly: true, execute: async () => {} }, "owner");
    const base = {
      platform: "whatsapp",
      sessionId: "whatsapp:a",
      accountId: "a",
      chat: { id: "c", type: "private" },
      message: { id: "m", text: "!adm", timestamp: Date.now(), raw: {} },
      args: [],
      command: { name: "adm", aliases: [] },
      prefix: "!",
      reply: async () => {},
      send: async () => {},
      react: async () => {},
      delete: async () => {},
      raw: {}
    };
    assert.equal(
      (await reg.execute({ ...base, sender: { id: "12345@s.whatsapp.net", name: "Owner" } })).error,
      undefined
    );
    assert.equal(
      (await reg.execute({ ...base, sender: { id: "999", name: "Other" } })).error.message,
      "owner_only"
    );
  });

  it("unregisters a whole category and allows re-registering", async () => {
    const reg = createCommandRegistry();
    const cat = { category: "general", commands: [{ name: "ping", execute: async () => {} }] };
    reg.registerCategory(cat);
    assert.equal(reg.has("ping"), true);
    assert.equal(reg.unregisterCategory("general"), 1);
    assert.equal(reg.has("ping"), false);
    assert.equal(reg.listCategories().length, 0);
    reg.registerCategory(cat);
    assert.equal(reg.has("ping"), true);
  });

  it("keeps category descriptions and honors a shared cooldown map", async () => {
    const store = new Map();
    const reg = createCommandRegistry({ cooldowns: store });
    reg.registerCategory({
      category: "tools",
      description: "Helpful tools",
      commands: [{ name: "tool-a", execute: async () => {} }]
    });
    assert.equal(reg.listCategories().find((c) => c.category === "tools").description, "Helpful tools");
    // Re-registering without a description must not wipe the existing one.
    reg.registerCategory({ category: "tools", commands: [{ name: "tool-b", execute: async () => {} }] });
    assert.equal(reg.listCategories().find((c) => c.category === "tools").description, "Helpful tools");

    reg.register({ name: "slow", cooldown: 30, execute: async () => {} }, "general");
    const ctx = {
      platform: "telegram",
      sessionId: "telegram:a",
      accountId: "a",
      sender: { id: "u1", name: "U" },
      chat: { id: "c", type: "private" },
      message: { id: "m", text: "!slow", timestamp: Date.now(), raw: {} },
      args: [],
      command: { name: "slow", aliases: [] },
      prefix: "!",
      reply: async () => {},
      send: async () => {},
      react: async () => {},
      delete: async () => {},
      raw: {}
    };
    assert.equal((await reg.execute(ctx)).error, undefined);
    assert.ok(store.has("telegram:a:u1:slow"), "cooldown should be written to the shared map");
    const second = await reg.execute(ctx);
    assert.match(second.error.message, /wait 30s/);
  });

  it("runs per-command middleware", async () => {
    const reg = createCommandRegistry();
    const order = [];
    reg.register(
      {
        name: "mw",
        middleware: [
          async (ctx, next) => {
            order.push("cmd-mw");
            return next();
          }
        ],
        execute: async () => {
          order.push("run");
        }
      },
      "general"
    );
    const ctx = {
      platform: "telegram",
      sessionId: "telegram:a",
      accountId: "a",
      sender: { id: "u1", name: "U" },
      chat: { id: "c", type: "private" },
      message: { id: "m", text: "!mw", timestamp: Date.now(), raw: {} },
      args: [],
      command: { name: "mw", aliases: [] },
      prefix: "!",
      reply: async () => {},
      send: async () => {},
      react: async () => {},
      delete: async () => {},
      raw: {}
    };
    const r = await reg.execute(ctx);
    assert.equal(r.error, undefined);
    assert.deepEqual(order, ["cmd-mw", "run"]);
  });

  it("generates help text", () => {
    const reg = createCommandRegistry({ prefix: "!" });
    reg.register({ name: "ping", description: "Ping", execute: async () => {} }, "general");
    reg.register({ name: "hidden", description: "Secret", hidden: true, execute: async () => {} }, "general");
    const help = reg.getHelp();
    assert.match(help, /!ping — Ping/);
    assert.ok(!help.includes("hidden"));
    assert.match(reg.getHelp({ includeHidden: true }), /!hidden/);
  });
});

describe("HashanBot documented API", () => {
  it("accepts commands.prefix and sessions.directory", async () => {
    const bot = createBot({
      sessions: { directory: testDir },
      commands: { prefix: "!" },
      owners: ["o1"]
    });
    assert.equal(bot.commands.getPrefix(), "!");
    assert.equal(bot.session.dir, testDir);
    await bot.destroyAll();
  });

  it("supports bot.<platform>.add with id and auth aliases", async () => {
    const bot = createBot({ sessions: { directory: testDir } });
    const adapter = await bot.telegram.add({ id: "main", token: "tok" });
    assert.equal(adapter.sessionId, "telegram:main");
    assert.equal(bot.telegram.list().length, 1);
    assert.equal(bot.telegram.status("main"), "stopped");
    assert.ok(bot.getSession("telegram:main"));

    // session metadata persisted for recovery
    const metaFile = path.join(testDir, "telegram", "main", "session.json");
    assert.ok(fs.existsSync(metaFile));
    const meta = JSON.parse(fs.readFileSync(metaFile, "utf8"));
    assert.equal(meta.platform, "telegram");
    assert.equal(meta.accountId, "main");
    assert.equal(meta.token, "tok");

    // single-session shorthand resolves without an id
    assert.equal(await bot.telegram.stop(), true);
    assert.equal(await bot.telegram.destroy(), true);
    assert.equal(bot.getSession("telegram:main"), null);
    assert.equal(fs.existsSync(path.join(testDir, "telegram", "main")), false);
  });

  it("dispatches incoming adapter messages to commands", async () => {
    const bot = createBot({
      sessions: { directory: testDir, lock: false },
      commands: { prefix: "!" }
    });
    let seen = null;
    bot.commands.register(
      {
        name: "echo",
        aliases: ["e"],
        platform: "all",
        execute: async (ctx) => {
          seen = ctx;
          await ctx.reply(ctx.args.join(" "));
        }
      },
      "general"
    );
    const events = [];
    bot.on("message", (m) => events.push(["message", m.message.text]));
    bot.on("command", (e) => events.push(["command", e.command, e.resolved]));
    bot.on("command:executed", (e) => events.push(["executed", e.command]));

    const adapter = await bot.telegramAdd({ accountId: "main", token: "x" });
    const { m, calls } = makeMsg({ message: { id: "m1", text: "!echo hi there", timestamp: 1 } });
    adapter.emit("message", m);
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setTimeout(r, 5));

    assert.ok(seen);
    assert.deepEqual(seen.args, ["hi", "there"]);
    assert.equal(seen.platform, "telegram");
    assert.equal(seen.sessionId, "telegram:main");
    assert.deepEqual(calls, [["reply", "hi there"]]);
    assert.deepEqual(events[0], ["message", "!echo hi there"]);
    assert.deepEqual(events[1], ["command", "echo", "echo"]);
    assert.deepEqual(events[2], ["executed", "echo"]);

    // alias resolves to the canonical command name
    adapter.emit("message", makeMsg({ message: { id: "m2", text: "!e via-alias", timestamp: 2 } }).m);
    await new Promise((r) => setTimeout(r, 5));
    assert.deepEqual(seen.args, ["via-alias"]);

    await bot.destroyAll();
  });

  it("emits message events for non-commands and unknown commands", async () => {
    const bot = createBot({ sessions: { directory: testDir }, commands: { prefix: "!" } });
    await bot.telegramAdd({ accountId: "main", token: "x" });
    const msgs = [];
    const unknowns = [];
    bot.on("message", (m) => msgs.push(m));
    bot.on("unknown", (e) => unknowns.push(e.command));

    const r1 = await bot.dispatch(makeMsg({ message: { id: "m1", text: "just chatting", timestamp: 1 } }).m);
    assert.equal(r1, null);
    assert.equal(msgs.length, 1);

    const r2 = await bot.dispatch(makeMsg({ message: { id: "m2", text: "!nope", timestamp: 2 } }).m);
    assert.equal(r2.matched, false);
    assert.deepEqual(unknowns, ["nope"]);
    assert.equal(msgs.length, 2);
    await bot.destroyAll();
  });

  it("respects per-session prefix and command restrictions", async () => {
    const bot = createBot({
      sessions: { directory: testDir },
      commands: { prefix: "!" },
      owners: ["owner1"]
    });
    bot.commands.register({ name: "secret", ownerOnly: true, execute: async () => "ok" }, "owner");
    bot.commands.register({ name: "dconly", platform: "discord", execute: async () => "ok" }, "general");

    await bot.telegramAdd({ accountId: "custom", token: "x", prefix: "?" });

    const { m } = makeMsg({
      sessionId: "telegram:custom",
      accountId: "custom",
      message: { id: "m1", text: "?secret", timestamp: 1 }
    });
    const denied = await bot.dispatch(m);
    assert.equal(denied.error.message, "owner_only");

    const ownerMsg = makeMsg({
      sessionId: "telegram:custom",
      accountId: "custom",
      sender: { id: "owner1", name: "Owner" },
      message: { id: "m2", text: "?secret", timestamp: 2 }
    });
    const allowed = await bot.dispatch(ownerMsg.m);
    assert.equal(allowed.error, undefined);
    assert.equal(allowed.result, "ok");

    const wrongPlatform = await bot.dispatch(
      makeMsg({ message: { id: "m3", text: "!dconly", timestamp: 3 } }).m
    );
    assert.match(wrongPlatform.error.message, /not available on this platform/);
    await bot.destroyAll();
  });

  it("starts all stopped sessions when start() has no argument", async () => {
    const bot = createBot({ sessions: { directory: testDir } });
    const started = [];
    const orig = bot.session.start.bind(bot.session);
    bot.session.start = async (id) => {
      started.push(id);
    };
    await bot.whatsappAdd({ accountId: "wa" });
    await bot.telegramAdd({ accountId: "tg" });
    await bot.start();
    assert.deepEqual(started.sort(), ["telegram:tg", "whatsapp:wa"]);
    bot.session.start = orig;
    await bot.destroyAll();
  });
});

describe("CommandLoader reload behaviour", () => {
  it("is idempotent and reloads changed files", () => {
    const dir = path.join(testDir, "commands");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, "a.js"),
      `module.exports = { category: "a", commands: [{ name: "one", execute: async () => 1 }] };`
    );
    const reg = createCommandRegistry();
    const loader = createCommandLoader({ dir, registry: reg });
    assert.deepEqual(loader.load(), { categories: 1, commands: 1 });
    assert.deepEqual(loader.load(), { categories: 1, commands: 1 });
    assert.equal(reg.has("one"), true);

    fs.writeFileSync(
      path.join(dir, "a.js"),
      `module.exports = { category: "a", commands: [{ name: "two", execute: async () => 2 }] };`
    );
    assert.deepEqual(loader.reload(), { categories: 1, commands: 1 });
    assert.equal(reg.has("one"), false);
    assert.equal(reg.has("two"), true);

    const dir2 = path.join(testDir, "commands2");
    fs.mkdirSync(dir2, { recursive: true });
    fs.writeFileSync(
      path.join(dir2, "b.js"),
      `module.exports = { category: "b", commands: [{ name: "three", execute: async () => 3 }] };`
    );
    loader.setDir(dir2);
    loader.reload();
    assert.equal(reg.has("three"), true);
    loader.stopWatch();
  });
});

describe("message helpers", () => {
  it("extracts text and normalizes chat types", () => {
    assert.equal(textOf("hi"), "hi");
    assert.equal(textOf({ text: "a" }), "a");
    assert.equal(textOf({ caption: "b" }), "b");
    assert.equal(textOf(null), "");
    assert.equal(chatTypeOf("private"), "private");
    assert.equal(chatTypeOf("supergroup"), "group");
    assert.equal(chatTypeOf("channel"), "channel");
    assert.equal(chatTypeOf("newsletter"), "channel");
  });
});
