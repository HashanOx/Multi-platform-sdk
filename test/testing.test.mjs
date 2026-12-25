import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { TestBot, createTestBot, MemoryAdapter, createMemoryAdapter } from "../dist/cjs/sdk/testing.js";

const tmpDirs = [];
function tmpDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hashan-testcmd-"));
  tmpDirs.push(dir);
  return dir;
}

const bots = [];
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

describe("MemoryAdapter", () => {
  it("connects in memory and emits normalized messages via inject()", async () => {
    const adapter = createMemoryAdapter("discord");
    assert.ok(adapter instanceof MemoryAdapter);
    assert.equal(adapter.platform, "discord");
    assert.equal(adapter.sessionId, "discord:test");
    await adapter.initialize();
    await adapter.connect();
    assert.equal(adapter.status, "online");
    assert.ok(adapter.getCapabilities().includes("memory"));

    const events = [];
    adapter.on("message", (m) => events.push(m));
    const msg = adapter.inject({
      text: "hello",
      chatId: "c7",
      userId: "u7",
      userName: "Ada",
      chatType: "group"
    });
    assert.equal(events.length, 1);
    assert.equal(events[0].platform, "discord");
    assert.equal(events[0].sessionId, "discord:test");
    assert.equal(events[0].chat.id, "c7");
    assert.equal(events[0].chat.type, "group");
    assert.equal(events[0].sender.id, "u7");
    assert.equal(events[0].sender.name, "Ada");
    assert.equal(msg.message.text, "hello");

    await adapter.disconnect();
    assert.equal(adapter.status, "stopped");
    await adapter.destroy();
  });
});

describe("TestBot / createTestBot", () => {
  it("dispatches commands and captures replies with no network", async () => {
    const tb = await createTestBot({ prefix: "!" });
    bots.push(tb);
    assert.ok(tb instanceof TestBot);

    tb.command("ping", {
      description: "Ping",
      execute: async (ctx) => {
        await ctx.reply("Pong!");
        return "done";
      }
    });

    const messages = [];
    tb.bot.on("message", (m) => messages.push(m));

    const res = await tb.send("!ping hello", { chatId: "c1", userId: "u1", userName: "Ada" });
    assert.equal(res.matched, true);
    assert.equal(res.result, "done");
    assert.equal(res.error, undefined);
    assert.equal(res.message.chat.id, "c1");
    assert.equal(res.message.sender.name, "Ada");
    assert.equal(res.message.platform, "telegram");
    assert.equal(messages.length, 1);

    const reply = tb.lastReply();
    assert.equal(reply.kind, "reply");
    assert.equal(reply.text, "Pong!");
    assert.equal(reply.chatId, "c1");
    assert.equal(reply.platform, "telegram");
    assert.equal(tb.replies().length, 1);

    const unknown = await tb.send("!nope");
    assert.equal(unknown.matched, false);
  });

  it("exposes the full unified action surface on the command context", async () => {
    const tb = await createTestBot({ prefix: "!" });
    bots.push(tb);
    let observed = null;
    tb.command("flow", {
      execute: async (ctx) => {
        observed = ctx;
        await ctx.typing();
        await ctx.reply("step 1");
        await ctx.edit("step 2");
        await ctx.react("🔥");
        await ctx.read();
        await ctx.forward("other-chat");
        await ctx.delete();
      }
    });
    const res = await tb.send("!flow", { chatId: "c1", messageId: "in-1" });
    assert.equal(res.matched, true);
    for (const fn of ["reply", "send", "edit", "react", "delete", "typing", "read", "forward"]) {
      assert.equal(typeof observed[fn], "function");
    }

    const kinds = tb.outboxFor({ chatId: "c1" }).map((r) => r.kind);
    assert.deepEqual(kinds, ["typing", "reply", "edit", "react", "read", "forward", "delete"]);

    const reply = tb.outboxFor({ chatId: "c1", kind: "reply" })[0];
    assert.equal(reply.text, "step 2", "edit updates the original reply");
    const edit = tb.outboxFor({ kind: "edit" })[0];
    assert.equal(edit.targetId, reply.id);
    assert.equal(tb.outboxFor({ kind: "react" })[0].emoji, "🔥");
    assert.equal(tb.outboxFor({ kind: "forward" })[0].to, "other-chat");
    assert.equal(tb.outboxFor({ kind: "delete" })[0].targetId, "in-1");
  });

  it("tracks platform and chat overrides across adapters", async () => {
    const tb = await createTestBot({ prefix: "!" });
    bots.push(tb);
    tb.command("where", {
      execute: async (ctx) => {
        await ctx.reply(`${ctx.platform}:${ctx.chat.id}`);
      }
    });
    await tb.send("!where", { platform: "discord", chatId: "d1" });
    await tb.send("!where", { platform: "whatsapp", chatId: "w1" });
    await tb.send("!where"); // default telegram / chat-1

    assert.equal(tb.outboxFor({ platform: "discord" })[0].text, "discord:d1");
    assert.equal(tb.outboxFor({ platform: "whatsapp" })[0].text, "whatsapp:w1");
    assert.equal(tb.outboxFor({ platform: "telegram" })[0].text, "telegram:chat-1");
    assert.deepEqual(Object.keys(tb.adapters).sort(), ["discord", "telegram", "whatsapp"]);
  });

  it("respects options: platforms subset, owners/permissions, slash pre-parsed commands", async () => {
    const tb = await createTestBot({ prefix: "!", platforms: ["telegram"], owners: ["owner-1"] });
    bots.push(tb);
    assert.deepEqual(Object.keys(tb.adapters), ["telegram"]);
    await assert.rejects(() => tb.send("hi", { platform: "discord" }), /not enabled/);

    tb.command("secret", {
      ownerOnly: true,
      execute: async (ctx) => {
        await ctx.reply("top secret");
      }
    });
    const denied = await tb.send("!secret", { userId: "random-user" });
    assert.ok(denied.error);
    assert.equal(tb.replies().length, 0);

    const allowed = await tb.send("!secret", { userId: "owner-1" });
    assert.equal(allowed.error, undefined);
    assert.equal(tb.lastReply().text, "top secret");

    // Slash command: pre-parsed command bypasses the prefix parser
    let slashCtx = null;
    tb.command("echo", {
      execute: async (ctx) => {
        slashCtx = ctx;
        await ctx.reply(ctx.args.join("|"));
      }
    });
    const slash = await tb.send({ text: "/echo a b", command: { name: "echo", args: ["a", "b"] } });
    assert.equal(slash.matched, true);
    assert.equal(slashCtx.prefix, "/");
    assert.deepEqual(slashCtx.args, ["a", "b"]);
    assert.equal(tb.lastReply().text, "a|b");
  });

  it("loads category command files and produces help output", async () => {
    const dir = tmpDir();
    fs.writeFileSync(
      path.join(dir, "general.js"),
      `module.exports = {
        category: "general",
        description: "General",
        commands: [
          { name: "echo", description: "Echo args", execute: async (ctx) => ctx.reply(ctx.args.join(" ")) }
        ]
      };\n`
    );
    const tb = await createTestBot({ prefix: "!", commands: { dir } });
    bots.push(tb);
    const loaded = tb.bot.commands.load();
    assert.equal(loaded.categories, 1);
    assert.equal(loaded.commands, 1);

    await tb.send("!echo hello world", { chatId: "c2" });
    assert.equal(tb.lastReply("c2").text, "hello world");
    assert.match(tb.bot.commands.help(), /echo/);
  });

  it("close() shuts down and removes the temporary directory", async () => {
    const tb = await createTestBot({ platforms: ["telegram"] });
    const dir = tb.tempDir;
    assert.ok(fs.existsSync(dir));
    await tb.close();
    assert.equal(fs.existsSync(dir), false);
  });
});
