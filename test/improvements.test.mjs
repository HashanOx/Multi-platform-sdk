import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createSessionManager } = require("../dist/cjs/sdk/session-manager.js");
const { FileLeaseStore } = require("../dist/cjs/sdk/lease-store.js");
const { MemoryAdapter, createTestBot } = require("../dist/cjs/sdk/testing.js");
const { createBot } = require("../dist/cjs/sdk/bot.js");
const { createCommandRegistry } = require("../dist/cjs/sdk/commands/registry.js");
const { createCommandLoader } = require("../dist/cjs/sdk/commands/loader.js");
const loaderModule = require("../dist/cjs/sdk/loader.js");
const scheduler = require("../dist/cjs/sdk/scheduler.js");
const { PersistentStore } = require("../dist/cjs/sdk/store.js");

const originalNeed = loaderModule.need;
const cleanups = [];

function tmpDir(prefix = "hashan-improve-") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  cleanups.push(async () => {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {}
  });
  return dir;
}

function trackBot(tb) {
  cleanups.push(async () => {
    try {
      await tb.close();
    } catch {}
  });
  return tb;
}

function trackManager(mgr) {
  cleanups.push(async () => {
    try {
      await mgr.shutdown();
    } catch {}
  });
  return mgr;
}

function memoryFactory(onCreate) {
  return (platform, sessionId, accountId) => {
    const adapter = new MemoryAdapter(platform, sessionId, accountId);
    if (onCreate) onCreate(adapter);
    return adapter;
  };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

afterEach(async () => {
  loaderModule.need = originalNeed;
  try {
    scheduler.stopAll();
  } catch {}
  scheduler.detachStore();
  // Cleanups run LIFO so bots/managers shut down before temp dirs are removed.
  while (cleanups.length) {
    const fn = cleanups.pop();
    try {
      await fn();
    } catch {}
  }
});

describe("Session lease observability", () => {
  it("reports lease state through leaseInfo() before and after starting a session", async () => {
    const dir = tmpDir();
    const mgr = trackManager(createSessionManager({ dir, adapterFactory: memoryFactory() }));
    const events = [];
    mgr.on("lease", (event) => events.push(event.state));

    const before = mgr.leaseInfo();
    assert.deepEqual(before, {
      enabled: true,
      held: false,
      gateOpen: false,
      transition: "none",
      store: "file"
    });

    await mgr.add({ platform: "telegram", accountId: "lease-info", token: "t" });
    await mgr.start("telegram:lease-info");
    const held = mgr.leaseInfo();
    assert.equal(held.enabled, true);
    assert.equal(held.held, true);
    assert.equal(held.gateOpen, true);
    assert.equal(held.transition, "none");
    assert.equal(held.store, "file");
    assert.equal(typeof held.epoch, "number");
    assert.ok(held.ttlMs > 0);
    assert.ok(held.acquiredAt > 0);
    assert.ok(held.expiresAt > held.acquiredAt);
    assert.ok(held.guardAt <= held.expiresAt);
    assert.ok(events.includes("acquired"));

    await mgr.stop("telegram:lease-info");
    assert.equal(events.includes("released"), true);
    const after = mgr.leaseInfo();
    assert.equal(after.held, false);
    assert.equal(after.gateOpen, false);
    assert.equal(after.epoch, undefined);
  });

  it("reports disabled locks without lease fields", () => {
    const dir = tmpDir();
    const mgr = trackManager(createSessionManager({ dir, lock: false }));
    const info = mgr.leaseInfo();
    assert.equal(info.enabled, false);
    assert.equal(info.held, false);
    assert.equal(info.gateOpen, false);
    assert.equal("epoch" in info, false);
  });

  it("includes lease state in bot.health() and forwards lease events to the bot", async () => {
    const tb = trackBot(await createTestBot({ platforms: ["telegram"], prefix: "!" }));
    const health = tb.bot.health();
    assert.equal(health.lease.enabled, true);
    assert.equal(health.lease.held, true);
    assert.equal(health.lease.gateOpen, true);
    assert.equal(health.lease.store, "file");
    assert.equal(typeof health.lease.epoch, "number");

    const leaseEvents = [];
    tb.bot.on("session:lease", (event) => leaseEvents.push(event));
    await tb.bot.session.stop("telegram:test");
    assert.ok(leaseEvents.some((event) => event.state === "released" && event.reason === "idle"));
    assert.equal(tb.bot.health().lease.held, false);
  });
});

describe("SessionManager shutdown races", () => {
  it("rejects an add() that resolves after shutdown and destroys its adapter", async () => {
    const dir = tmpDir();
    let markStarted;
    const started = new Promise((resolve) => (markStarted = resolve));
    let resolveFactory;
    let created;
    let destroyed = false;
    const mgr = trackManager(
      createSessionManager({
        dir,
        lock: false,
        adapterFactory: (platform, sessionId, accountId) => {
          markStarted();
          return new Promise((resolve) => {
            resolveFactory = () => {
              created = new MemoryAdapter(platform, sessionId, accountId);
              const original = created.destroy.bind(created);
              created.destroy = async () => {
                destroyed = true;
                return original();
              };
              resolve(created);
            };
          });
        }
      })
    );

    const adding = mgr.add({ platform: "telegram", accountId: "late", token: "t" });
    await started;
    const shuttingDown = mgr.shutdown();
    resolveFactory();

    await assert.rejects(adding, /shut down/);
    await shuttingDown;
    assert.equal(destroyed, true);
    assert.equal(mgr.listSessions().length, 0);
    assert.equal(fs.existsSync(path.join(dir, "telegram", "late", "session.json")), false);
  });

  it("rejects start() and restart() after shutdown", async () => {
    const dir = tmpDir();
    const mgr = trackManager(createSessionManager({ dir, lock: false, adapterFactory: memoryFactory() }));
    await mgr.add({ platform: "telegram", accountId: "stopped", token: "t" });
    await mgr.shutdown();

    await assert.rejects(mgr.add({ platform: "telegram", accountId: "new", token: "t" }), /shut down/);
    await assert.rejects(mgr.start("telegram:stopped"), /shut down/);
    await assert.rejects(mgr.restart("telegram:stopped"), /shut down/);
    assert.deepEqual(await mgr.recover(), { recovered: [], failed: [] });
  });

  it("discards a recovery adapter and clears pending work when shutdown interrupts recover()", async () => {
    const dir = tmpDir();
    const seed = createSessionManager({ dir, lock: false, adapterFactory: memoryFactory() });
    await seed.add({ platform: "telegram", accountId: "recover", token: "t" });
    await seed.shutdown();

    let markStarted;
    const started = new Promise((resolve) => (markStarted = resolve));
    let resolveFactory;
    let destroyed = false;
    const mgr = trackManager(
      createSessionManager({
        dir,
        lock: false,
        adapterFactory: (platform, sessionId, accountId) => {
          markStarted();
          return new Promise((resolve) => {
            resolveFactory = () => {
              const adapter = new MemoryAdapter(platform, sessionId, accountId);
              const original = adapter.destroy.bind(adapter);
              adapter.destroy = async () => {
                destroyed = true;
                return original();
              };
              resolve(adapter);
            };
          });
        }
      })
    );

    const recovering = mgr.recover();
    await started;
    const shuttingDown = mgr.shutdown();
    resolveFactory();
    const result = await recovering;
    await shuttingDown;

    assert.deepEqual(result.recovered, []);
    assert.equal(destroyed, true);
    assert.equal(mgr.listSessions().length, 0);
    assert.equal(mgr.pendingRecoveries.size, 0);
    assert.equal(mgr.standbyDesired.size, 0);
    assert.equal(mgr.standbyTimer, null);
  });

  it("does not arm standby work when a lease conflict resolves during shutdown", async () => {
    const dir = tmpDir();
    const seed = createSessionManager({ dir, lock: false, adapterFactory: memoryFactory() });
    await seed.add({ platform: "telegram", accountId: "conflict", token: "t" });
    await seed.shutdown();

    const base = new FileLeaseStore(dir);
    let markStarted;
    const started = new Promise((resolve) => (markStarted = resolve));
    let resolveClaim;
    const store = {
      kind: "file",
      read: () => base.read(),
      claim: () =>
        new Promise((resolve) => {
          markStarted();
          resolveClaim = () =>
            resolve({
              acquired: false,
              current: {
                owner: "other-process",
                epoch: 1,
                pid: 99999,
                hostname: "other-host",
                acquiredAt: Date.now(),
                renewedAt: Date.now(),
                expiresAt: Date.now() + 60_000,
                ttlMs: 90_000
              }
            });
        }),
      renew: (...args) => base.renew(...args),
      release: (...args) => base.release(...args),
      readSync: () => base.readSync(),
      close: () => base.close?.()
    };
    const mgr = trackManager(
      createSessionManager({
        dir,
        adapterFactory: memoryFactory(),
        lock: { leaseStore: store, pollMs: 1000, startupRetryMs: 1000 }
      })
    );

    const recovering = mgr.recover();
    await started;
    const shuttingDown = mgr.shutdown();
    resolveClaim();
    const result = await recovering;
    await shuttingDown;

    assert.equal(result.failed.length, 1);
    assert.match(result.failed[0].error, /locked by another process/);
    assert.equal(mgr.pendingRecoveries.size, 0);
    assert.equal(mgr.standbyDesired.size, 0);
    assert.equal(mgr.standbyTimer, null);
  });
});

describe("CommandRegistry.registerCategory rollback", () => {
  it("rolls back commands added before a conflicting alias throws", () => {
    const reg = createCommandRegistry();
    reg.register({ name: "taken", execute: async () => {} }, "general");

    assert.throws(
      () =>
        reg.registerCategory({
          category: "newcat",
          description: "New category",
          commands: [
            { name: "one", execute: async () => {} },
            { name: "two", aliases: ["taken"], execute: async () => {} }
          ]
        }),
      /Alias already registered/
    );
    assert.equal(reg.has("one"), false);
    assert.equal(reg.has("two"), false);
    assert.equal(
      reg.listCategories().some((cat) => cat.category === "newcat"),
      false
    );
  });

  it("keeps the existing category description when a later registration fails", () => {
    const reg = createCommandRegistry();
    reg.registerCategory({
      category: "tools",
      description: "Original",
      commands: [{ name: "alpha", execute: async () => {} }]
    });

    assert.throws(
      () =>
        reg.registerCategory({
          category: "tools",
          description: "Changed",
          commands: [
            { name: "beta", execute: async () => {} },
            { name: "gamma", aliases: ["alpha"], execute: async () => {} }
          ]
        }),
      /Alias already registered/
    );
    assert.equal(reg.has("beta"), false);
    assert.equal(reg.has("gamma"), false);
    assert.equal(reg.listCategories().find((cat) => cat.category === "tools").description, "Original");
  });
});

describe("CommandLoader watcher errors", () => {
  it("reports watcher initialization failures through onError", () => {
    const dir = tmpDir();
    loaderModule.need = (name) => {
      if (name === "chokidar") throw new Error("chokidar unavailable");
      return originalNeed(name);
    };
    const errors = [];
    const loader = createCommandLoader({
      dir,
      watch: true,
      onError: (file, error) => errors.push({ file, error })
    });

    loader.load();
    assert.equal(errors.length, 1);
    assert.equal(errors[0].file, path.resolve(dir));
    assert.match(errors[0].error.message, /chokidar unavailable/);

    // The failed watcher was not recorded, so a later load retries.
    loader.load();
    assert.equal(errors.length, 2);
  });

  it("swallows asynchronous watcher close rejections", async () => {
    const dir = tmpDir();
    let closed = false;
    const fakeWatcher = {
      on() {
        return this;
      },
      close() {
        closed = true;
        return Promise.reject(new Error("close failed"));
      }
    };
    loaderModule.need = (name) => {
      if (name === "chokidar") return { watch: () => fakeWatcher };
      return originalNeed(name);
    };
    const errors = [];
    const loader = createCommandLoader({
      dir,
      watch: true,
      onError: (file, error) => errors.push({ file, error })
    });

    loader.load();
    loader.stopWatch();
    await sleep(10);
    assert.equal(closed, true);
    assert.equal(errors.length, 0);
  });
});

describe("Scheduler reschedule safety", () => {
  it("keeps the previous live job and persisted metadata when the new schedule is invalid", async () => {
    const dir = tmpDir();
    const store = await PersistentStore.open({ url: path.join(dir, "scheduler.json") });
    scheduler.attachStore(store);
    try {
      const job = scheduler.schedule("keep", "0 9 * * *", () => {}, { timezone: "Asia/Colombo" });
      assert.throws(
        () => scheduler.schedule("keep", "0 10 * * *", () => {}, { timezone: "Not/AZone" }),
        /Invalid time zone/
      );
      assert.notEqual(job.getStatus(), "stopped");
      assert.deepEqual(scheduler.list(), ["keep"]);
      assert.equal(store.get("job:keep").expr, "0 9 * * *");
      assert.equal(store.get("job:keep").timezone, "Asia/Colombo");
    } finally {
      scheduler.stopAll();
      scheduler.detachStore();
      await store.flush();
      await store.close();
    }
  });
});

describe("Bot message middleware", () => {
  it("runs constructor middleware and bot.use() in order before command dispatch", async () => {
    const order = [];
    const first = async (msg, next) => {
      order.push("first:" + msg.message.text);
      return next();
    };
    const second = async (_msg, next) => {
      order.push("second");
      return next();
    };
    const tb = trackBot(await createTestBot({ prefix: "!", platforms: ["telegram"], middleware: [first] }));
    tb.bot.use(second);
    tb.command("echo", {
      execute: async (ctx) => {
        order.push("command");
        await ctx.reply("ok");
        return "done";
      }
    });

    const result = await tb.send("!echo hi");
    assert.equal(result.matched, true);
    assert.equal(result.result, "done");
    assert.deepEqual(order, ["first:!echo hi", "second", "command"]);
    assert.deepEqual(
      tb.replies().map((reply) => reply.text),
      ["ok"]
    );
  });

  it("runs message middleware before global command middleware and the command", async () => {
    const order = [];
    const tb = trackBot(await createTestBot({ prefix: "!", platforms: ["telegram"] }));
    tb.bot.use(async (_msg, next) => {
      order.push("message");
      return next();
    });
    tb.bot.commands.use(async (_ctx, next) => {
      order.push("command-middleware");
      return next();
    });
    tb.command("chain", {
      execute: async () => {
        order.push("execute");
        return "ok";
      }
    });

    const result = await tb.send("!chain");
    assert.equal(result.matched, true);
    assert.equal(result.result, "ok");
    assert.deepEqual(order, ["message", "command-middleware", "execute"]);
  });

  it("short-circuits when middleware skips next() but still counts the message", async () => {
    const tb = trackBot(await createTestBot({ prefix: "!", platforms: ["telegram"] }));
    let executed = 0;
    tb.command("ping", {
      execute: async () => {
        executed++;
        return "pong";
      }
    });
    tb.bot.use(async () => {
      // Drop the message without calling next().
    });

    const result = await tb.send("!ping");
    assert.equal(result.matched, false);
    assert.equal(executed, 0);
    assert.equal(tb.bot.metrics().messagesReceived, 1);
  });

  it("reports middleware failures through bot:error and drops the message", async () => {
    const tb = trackBot(await createTestBot({ prefix: "!", platforms: ["telegram"] }));
    const errors = [];
    tb.bot.on("bot:error", (event) => errors.push(event));
    let executed = 0;
    tb.command("ping", {
      execute: async () => {
        executed++;
        return "pong";
      }
    });
    tb.bot.use(async () => {
      throw new Error("middleware boom");
    });

    const result = await tb.send("!ping");
    assert.equal(result.matched, false);
    assert.equal(executed, 0);
    assert.equal(errors.length, 1);
    assert.match(errors[0].error.message, /middleware boom/);
    assert.equal(tb.bot.metrics().messagesReceived, 1);
    assert.equal(tb.bot.metrics().errors, 1);
  });

  it("executes the command at most once when middleware calls next() twice", async () => {
    const tb = trackBot(await createTestBot({ prefix: "!", platforms: ["telegram"] }));
    let executed = 0;
    tb.command("once", {
      execute: async () => {
        executed++;
        return "ok";
      }
    });
    tb.bot.use(async (_msg, next) => {
      await next();
      await next();
    });

    const result = await tb.send("!once");
    assert.equal(result.matched, true);
    assert.equal(result.result, "ok");
    assert.equal(executed, 1);
  });

  it("runs middleware once for synthetic component-command messages", async () => {
    const seen = [];
    const tb = trackBot(await createTestBot({ prefix: "!", platforms: ["telegram"] }));
    tb.bot.use(async (msg, next) => {
      seen.push({ text: msg.message.text, command: msg.command?.name });
      return next();
    });
    tb.command("echo", {
      options: [{ name: "msg", required: true, type: "string" }],
      execute: async (ctx) => {
        await ctx.reply(`echo:${ctx.named.msg}`);
        return "done";
      }
    });

    const result = await tb.interaction({
      platform: "telegram",
      kind: "button",
      id: "! echo hi",
      chatId: "c1"
    });
    assert.equal(result.matched, true);
    assert.equal(result.result, "done");
    assert.deepEqual(seen, [{ text: "/echo hi", command: "echo" }]);
    assert.deepEqual(
      tb.replies("c1").map((reply) => reply.text),
      ["echo:hi"]
    );
    assert.equal(tb.bot.metrics().messagesReceived, 1);
  });

  it("validates middleware options and functions", async () => {
    assert.throws(
      () => createBot({ sessions: { dir: tmpDir() }, middleware: "not-an-array" }),
      /middleware must be an array/
    );
    const bot = createBot({ sessions: { dir: tmpDir() } });
    cleanups.push(async () => {
      try {
        await bot.shutdown();
      } catch {}
    });
    assert.throws(() => bot.use(null), /message middleware must be a function/);
    assert.throws(() => bot.use("nope"), /message middleware must be a function/);
  });
});
