import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createCommandRegistry } from "../dist/cjs/sdk/commands/registry.js";
import { createCommandLoader } from "../dist/cjs/sdk/commands/loader.js";

const makeCtx = (overrides = {}) => ({
  platform: "whatsapp",
  sessionId: "whatsapp:acct1",
  accountId: "acct1",
  sender: { id: "user1", name: "User", username: "user1" },
  chat: { id: "chat1", type: "private", name: "Chat" },
  message: { id: "msg1", text: "!ping", timestamp: Date.now(), raw: {} },
  args: [],
  command: { name: "ping", aliases: [] },
  prefix: ".",
  reply: async () => {},
  send: async () => {},
  react: async () => {},
  delete: async () => {},
  raw: {},
  ...overrides
});

describe("CommandRegistry", () => {
  it("registers and lists commands", () => {
    const reg = createCommandRegistry();
    reg.register(
      {
        name: "ping",
        aliases: ["p"],
        description: "Ping",
        platform: "all",
        execute: async () => {}
      },
      "general"
    );
    assert.equal(reg.has("ping"), true);
    assert.equal(reg.has("PING"), true);
    assert.equal(reg.get("ping")?.name, "ping");
    assert.equal(reg.listCommands().length, 1);
    assert.equal(reg.listCategories().length, 1);
    assert.equal(reg.listCategories()[0].category, "general");
  });

  it("resolves aliases", () => {
    const reg = createCommandRegistry();
    reg.register(
      { name: "ping", aliases: ["p"], description: "Ping", platform: "all", execute: async () => {} },
      "general"
    );
    assert.equal(reg.resolveAlias("p"), "ping");
    assert.equal(reg.resolveAlias("ping"), null);
    assert.equal(reg.resolveAlias("nonexistent"), null);
  });

  it("rejects duplicate commands", () => {
    const reg = createCommandRegistry();
    reg.register({ name: "dup", description: "x", platform: "all", execute: async () => {} }, "general");
    assert.throws(
      () =>
        reg.register({ name: "dup", description: "x", platform: "all", execute: async () => {} }, "general"),
      /already registered/
    );
  });

  it("rejects duplicate aliases", () => {
    const reg = createCommandRegistry();
    reg.register(
      { name: "a1", aliases: ["shared"], description: "x", platform: "all", execute: async () => {} },
      "general"
    );
    assert.throws(
      () =>
        reg.register(
          { name: "a2", aliases: ["shared"], description: "x", platform: "all", execute: async () => {} },
          "general"
        ),
      /already registered/
    );
  });

  it("unregisters commands", () => {
    const reg = createCommandRegistry();
    reg.register(
      { name: "removable", description: "x", platform: "all", execute: async () => {} },
      "general"
    );
    assert.equal(reg.unregister("removable"), true);
    assert.equal(reg.has("removable"), false);
    assert.equal(reg.unregister("removable"), false);
  });

  it("executes commands", async () => {
    const reg = createCommandRegistry();
    let executed = false;
    reg.register(
      {
        name: "ping",
        description: "Ping",
        platform: "all",
        execute: async (ctx) => {
          executed = true;
          await ctx.reply("pong");
        }
      },
      "general"
    );

    const ctx = makeCtx({ command: { name: "ping", aliases: [] } });
    const result = await reg.execute(ctx);
    assert.equal(result.matched, true);
    assert.equal(executed, true);
  });

  it("returns unknown for unmatched commands", async () => {
    const reg = createCommandRegistry();
    const ctx = makeCtx({ command: { name: "nope", aliases: [] } });
    const result = await reg.execute(ctx);
    assert.equal(result.matched, false);
  });

  it("enforces owner-only commands", async () => {
    const reg = createCommandRegistry({ owners: ["owner1"] });
    reg.register(
      {
        name: "admincmd",
        description: "Admin",
        platform: "all",
        ownerOnly: true,
        execute: async () => {}
      },
      "owner"
    );

    const ctx = makeCtx({ command: { name: "admincmd", aliases: [] }, sender: { id: "user1" } });
    const result = await reg.execute(ctx);
    assert.equal(result.matched, true);
    assert.ok(result.error);
    assert.equal(result.error.message, "owner_only");

    const ctx2 = makeCtx({ command: { name: "admincmd", aliases: [] }, sender: { id: "owner1" } });
    const result2 = await reg.execute(ctx2);
    assert.equal(result2.matched, true);
    assert.equal(result2.error, undefined);
  });

  it("enforces cooldowns", async () => {
    const reg = createCommandRegistry();
    reg.register(
      {
        name: "cd",
        description: "Cooldown",
        platform: "all",
        cooldown: 60,
        execute: async () => {}
      },
      "general"
    );

    const ctx = makeCtx({ command: { name: "cd", aliases: [] }, sender: { id: "u1" } });
    const r1 = await reg.execute(ctx);
    assert.equal(r1.matched, true);
    assert.equal(r1.error, undefined);

    const r2 = await reg.execute(ctx);
    assert.equal(r2.matched, true);
    assert.ok(r2.error);
    assert.ok(r2.error.message.includes("Cooldown"));
  });

  it("restricts by platform", async () => {
    const reg = createCommandRegistry();
    reg.register(
      {
        name: "waonly",
        description: "WA only",
        platform: "whatsapp",
        execute: async () => {}
      },
      "general"
    );

    const ctx = makeCtx({ command: { name: "waonly", aliases: [] }, platform: "telegram" });
    const result = await reg.execute(ctx);
    assert.equal(result.matched, true);
    assert.ok(result.error);

    const ctx2 = makeCtx({ command: { name: "waonly", aliases: [] }, platform: "whatsapp" });
    const result2 = await reg.execute(ctx2);
    assert.equal(result2.matched, true);
    assert.equal(result2.error, undefined);
  });

  it("supports middleware", async () => {
    const reg = createCommandRegistry();
    let mwRan = false;
    reg.use(async (ctx, next) => {
      mwRan = true;
      return next();
    });
    reg.register({ name: "mw", description: "x", platform: "all", execute: async () => "done" }, "general");

    const ctx = makeCtx({ command: { name: "mw", aliases: [] } });
    const result = await reg.execute(ctx);
    assert.equal(result.matched, true);
    assert.equal(result.result, "done");
    assert.equal(mwRan, true);
  });
});

describe("CommandLoader", () => {
  it("loads category files", () => {
    const reg = createCommandRegistry();
    const loader = createCommandLoader({ dir: "./commands", registry: reg });
    const result = loader.load();
    assert.ok(result.categories >= 1);
    assert.ok(result.commands >= 1);
  });

  it("exposes registry", () => {
    const reg = createCommandRegistry();
    const loader = createCommandLoader({ registry: reg });
    assert.equal(loader.getRegistry(), reg);
  });

  it("does not count duplicate command definitions from multiple files twice", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hashan-loader-"));
    try {
      fs.writeFileSync(
        path.join(dir, "a.js"),
        'module.exports = { name: "ping", description: "first", execute: async () => "a" };'
      );
      fs.writeFileSync(
        path.join(dir, "b.js"),
        'module.exports = { name: "ping", description: "second", execute: async () => "b" };'
      );
      const reg = createCommandRegistry();
      const loader = createCommandLoader({ dir, registry: reg });
      const result = loader.load();
      assert.equal(result.commands, 1);
      assert.equal(reg.get("ping").description, "first");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
