import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { SessionManager } from "../dist/cjs/sdk/session-manager.js";
import { MemoryAdapter } from "../dist/cjs/sdk/testing.js";
import { createTestBot } from "../dist/cjs/sdk/testing.js";

const cleanup = [];
afterEach(async () => {
  while (cleanup.length) {
    const fn = cleanup.pop();
    try {
      await fn();
    } catch {}
  }
});

function tmpDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hashan-lifecycle-"));
  cleanup.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function makeManager(dir, opts = {}) {
  const adapters = [];
  const mgr = new SessionManager({
    dir,
    adapterFactory: (platform, sessionId, accountId) => {
      const adapter = new MemoryAdapter(platform, sessionId, accountId);
      adapters.push(adapter);
      return adapter;
    },
    ...opts
  });
  cleanup.push(() => mgr.shutdown());
  return { mgr, adapters };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

describe("cross-process session locking", () => {
  it("prevents a second manager from starting the same locked session", async () => {
    const dir = tmpDir();
    const a = makeManager(dir);
    await a.mgr.add({ platform: "telegram", accountId: "one", token: "t" });
    await a.mgr.start("telegram:one");
    assert.equal(a.mgr.getStatus("telegram:one"), "online");

    const lockFile = path.join(dir, "telegram", "one", ".session.lock");
    assert.ok(fs.existsSync(lockFile));
    const info = JSON.parse(fs.readFileSync(lockFile, "utf8"));
    assert.equal(info.pid, process.pid);
    assert.equal(info.hostname, os.hostname());
    assert.equal(typeof info.token, "string");

    const b = makeManager(dir);
    await b.mgr.add({ platform: "telegram", accountId: "one", token: "t" });
    await assert.rejects(b.mgr.start("telegram:one"), /locked by another process/);
    assert.equal(b.mgr.getStatus("telegram:one"), "failed");

    // recovery also reports the lock conflict instead of taking over
    const c = makeManager(dir);
    const rec = await c.mgr.recover();
    assert.equal(rec.recovered.includes("telegram:one"), false);
    assert.match(rec.failed.find((f) => f.sessionId === "telegram:one")?.error || "", /locked/);

    // stopping the owner releases the lock for the next manager
    await a.mgr.stop("telegram:one");
    assert.equal(fs.existsSync(lockFile), false);
    await b.mgr.start("telegram:one");
    assert.equal(b.mgr.getStatus("telegram:one"), "online");
    await b.mgr.stop("telegram:one");
  });

  it("steals stale locks left by dead processes on the same host", async () => {
    const dir = tmpDir();
    const m = makeManager(dir);
    await m.mgr.add({ platform: "telegram", accountId: "stale", token: "t" });
    const lockFile = path.join(dir, "telegram", "stale", ".session.lock");
    fs.writeFileSync(
      lockFile,
      JSON.stringify({
        pid: 2147483646,
        hostname: os.hostname(),
        token: "old",
        acquiredAt: Date.now() - 1000
      })
    );

    await m.mgr.start("telegram:stale");
    assert.equal(m.mgr.getStatus("telegram:stale"), "online");
    const info = JSON.parse(fs.readFileSync(lockFile, "utf8"));
    assert.equal(info.pid, process.pid);
    assert.notEqual(info.token, "old");
  });

  it("does not race a fresh corrupt lock but steals it once stale", async () => {
    const dir = tmpDir();
    const m = makeManager(dir);
    await m.mgr.add({ platform: "telegram", accountId: "corrupt", token: "t" });
    const lockFile = path.join(dir, "telegram", "corrupt", ".session.lock");
    fs.writeFileSync(lockFile, "{not-json");
    await assert.rejects(m.mgr.start("telegram:corrupt"), /locked by another process/);
    assert.equal(fs.readFileSync(lockFile, "utf8"), "{not-json");

    const old = new Date(Date.now() - 10_000);
    fs.utimesSync(lockFile, old, old);
    await m.mgr.start("telegram:corrupt");
    assert.equal(m.mgr.getStatus("telegram:corrupt"), "online");
    assert.equal(JSON.parse(fs.readFileSync(lockFile, "utf8")).pid, process.pid);
  });

  it("steals a same-host lock whose PID was reused by a different process", async () => {
    if (!fs.existsSync("/proc/self/stat")) return;
    const dir = tmpDir();
    const m = makeManager(dir);
    await m.mgr.add({ platform: "telegram", accountId: "reused", token: "t" });
    const lockFile = path.join(dir, "telegram", "reused", ".session.lock");
    fs.writeFileSync(
      lockFile,
      JSON.stringify({
        pid: process.pid,
        pidStart: "bogus-start-time",
        hostname: os.hostname(),
        token: "reused",
        acquiredAt: Date.now()
      })
    );
    await m.mgr.start("telegram:reused");
    assert.equal(m.mgr.getStatus("telegram:reused"), "online");
    const info = JSON.parse(fs.readFileSync(lockFile, "utf8"));
    assert.equal(info.pid, process.pid);
    assert.notEqual(info.pidStart, "bogus-start-time");
    assert.equal(typeof info.pidStart, "string");
  });

  it("can disable locking and removes locks on destroy", async () => {
    const dir = tmpDir();
    const a = makeManager(dir, { lock: false });
    const b = makeManager(dir, { lock: false });
    await a.mgr.add({ platform: "telegram", accountId: "nolock", token: "t" });
    await b.mgr.add({ platform: "telegram", accountId: "nolock", token: "t" });
    await a.mgr.start("telegram:nolock");
    await b.mgr.start("telegram:nolock");
    assert.equal(a.mgr.getStatus("telegram:nolock"), "online");
    assert.equal(b.mgr.getStatus("telegram:nolock"), "online");
    assert.equal(fs.existsSync(path.join(dir, "telegram", "nolock", ".session.lock")), false);

    const c = makeManager(dir);
    await c.mgr.add({ platform: "telegram", accountId: "gone", token: "t" });
    await c.mgr.start("telegram:gone");
    assert.ok(fs.existsSync(path.join(dir, "telegram", "gone", ".session.lock")));
    await c.mgr.destroy("telegram:gone");
    assert.equal(fs.existsSync(path.join(dir, "telegram", "gone")), false);
  });
});

describe("automatic reconnect policy", () => {
  it("restarts a failed session with backoff and emits lifecycle events", async () => {
    const dir = tmpDir();
    const { mgr, adapters } = makeManager(dir, {
      reconnect: { maxAttempts: 3, baseDelayMs: 15, maxDelayMs: 30, jitter: 0 }
    });
    const events = [];
    mgr.on("reconnect", (e) => events.push(e));

    await mgr.add({ platform: "telegram", accountId: "rc", token: "t" });
    await mgr.start("telegram:rc");
    const adapter = adapters[0];
    let connects = 0;
    const originalConnect = adapter.connect.bind(adapter);
    adapter.connect = async () => {
      connects++;
      return originalConnect();
    };

    adapter.setStatus("failed", "network down");
    assert.equal(mgr.getStatus("telegram:rc"), "failed");

    for (let i = 0; i < 40 && mgr.getStatus("telegram:rc") !== "online"; i++) await sleep(10);
    assert.equal(mgr.getStatus("telegram:rc"), "online");
    assert.equal(connects, 1);
    assert.equal(events[0].state, "scheduled");
    assert.equal(events[0].reason, "failed");
    assert.equal(events[0].attempt, 1);
    assert.ok(events.some((e) => e.state === "attempt"));
    assert.ok(events.some((e) => e.state === "recovered" && e.attempts === 1));
    assert.ok(fs.existsSync(path.join(dir, "telegram", "rc", ".session.lock")));
  });

  it("gives up after maxAttempts and reports exhaustion", async () => {
    const dir = tmpDir();
    const { mgr, adapters } = makeManager(dir, {
      reconnect: { maxAttempts: 2, baseDelayMs: 5, maxDelayMs: 5, jitter: 0 }
    });
    const events = [];
    mgr.on("reconnect", (e) => events.push(e));

    await mgr.add({ platform: "telegram", accountId: "dead", token: "t" });
    await mgr.start("telegram:dead");
    const adapter = adapters[0];
    adapter.connect = async () => {
      adapter.setStatus("failed", "still down");
      throw new Error("still down");
    };
    adapter.setStatus("failed", "boom");

    for (let i = 0; i < 80 && !events.some((e) => e.state === "exhausted"); i++) await sleep(10);
    const exhausted = events.find((e) => e.state === "exhausted");
    assert.ok(exhausted, "expected reconnect exhaustion event");
    assert.equal(exhausted.attempts, 2);
    assert.equal(events.filter((e) => e.state === "attempt").length, 2);
    assert.equal(mgr.getStatus("telegram:dead"), "failed");
  });

  it("honours maxDelayMs: 0 and retries immediately", async () => {
    const dir = tmpDir();
    const { mgr, adapters } = makeManager(dir, {
      reconnect: { maxAttempts: 1, baseDelayMs: 10_000, maxDelayMs: 0, jitter: 0 }
    });
    const events = [];
    mgr.on("reconnect", (e) => events.push(e));
    await mgr.add({ platform: "telegram", accountId: "zero", token: "t" });
    await mgr.start("telegram:zero");
    adapters[0].setStatus("failed", "down");
    for (let i = 0; i < 50 && mgr.getStatus("telegram:zero") !== "online"; i++) await sleep(10);
    assert.equal(mgr.getStatus("telegram:zero"), "online");
    assert.equal(events[0].state, "scheduled");
    assert.equal(events[0].delayMs, 0);
  });

  it("recovers from error-only failures and never auto-starts sessions that were never started", async () => {
    const dir = tmpDir();
    const { mgr } = makeManager(dir, {
      reconnect: { maxAttempts: 2, baseDelayMs: 10, maxDelayMs: 20, jitter: 0 }
    });
    const events = [];
    mgr.on("reconnect", (e) => events.push(e));
    const adapter = await mgr.add({ platform: "telegram", accountId: "err", token: "t" });
    let connects = 0;
    adapter.connect = async () => {
      connects++;
      if (connects === 1) {
        adapter.emit("error", { message: "transient connect" });
        throw new Error("transient connect");
      }
      adapter.setStatus("connecting");
      adapter.setStatus("online");
    };
    await assert.rejects(mgr.start("telegram:err"), /transient connect/);
    for (let i = 0; i < 50 && mgr.getStatus("telegram:err") !== "online"; i++) await sleep(10);
    assert.equal(mgr.getStatus("telegram:err"), "online");
    assert.equal(connects, 2);
    assert.ok(events.some((e) => e.state === "scheduled" && e.reason === "error"));
    assert.ok(events.some((e) => e.state === "recovered"));

    const never = await mgr.add({ platform: "telegram", accountId: "never", token: "t" });
    let neverConnects = 0;
    never.connect = async () => {
      neverConnects++;
      never.setStatus("connecting");
      never.setStatus("online");
    };
    never.setStatus("failed", "pre-start noise");
    await sleep(50);
    assert.equal(neverConnects, 0);
    assert.equal(mgr.getStatus("telegram:never"), "failed");

    // A late failure after an explicit stop must not restart the session.
    const dir2 = tmpDir();
    const late = makeManager(dir2, {
      reconnect: { maxAttempts: 2, baseDelayMs: 5, maxDelayMs: 5, jitter: 0 }
    });
    await late.mgr.add({ platform: "telegram", accountId: "late", token: "t" });
    await late.mgr.start("telegram:late");
    const lateAdapter = late.adapters[0];
    let lateConnects = 0;
    const originalConnect = lateAdapter.connect.bind(lateAdapter);
    lateAdapter.connect = async () => {
      lateConnects++;
      return originalConnect();
    };
    await late.mgr.stop("telegram:late");
    lateAdapter.setStatus("failed", "late failure");
    await sleep(50);
    assert.equal(lateConnects, 0);
    assert.equal(late.mgr.getStatus("telegram:late"), "failed");
  });

  it("retries a plain connect() throw without relying on adapter status events", async () => {
    const dir = tmpDir();
    const { mgr, adapters } = makeManager(dir, {
      reconnect: { maxAttempts: 2, baseDelayMs: 5, maxDelayMs: 10, jitter: 0 }
    });
    const events = [];
    mgr.on("reconnect", (e) => events.push(e));
    await mgr.add({ platform: "telegram", accountId: "plain", token: "t" });
    const adapter = adapters[0];
    let connects = 0;
    adapter.connect = async () => {
      connects++;
      if (connects === 1) throw new Error("plain connect failure");
      adapter.setStatus("connecting");
      adapter.setStatus("online");
    };
    await assert.rejects(mgr.start("telegram:plain"), /plain connect failure/);
    for (let i = 0; i < 50 && mgr.getStatus("telegram:plain") !== "online"; i++) await sleep(10);
    assert.equal(mgr.getStatus("telegram:plain"), "online");
    assert.equal(connects, 2);
    assert.equal(events[0].state, "scheduled");
    assert.equal(events[0].reason, "failed");
  });

  it("does not reconnect when disabled, stopped, or already recovering internally", async () => {
    const dir = tmpDir();
    const disabled = makeManager(dir, { reconnect: false });
    await disabled.mgr.add({ platform: "telegram", accountId: "off", token: "t" });
    await disabled.mgr.start("telegram:off");
    const offEvents = [];
    disabled.mgr.on("reconnect", (e) => offEvents.push(e));
    disabled.adapters[0].setStatus("failed", "down");
    await sleep(40);
    assert.equal(offEvents.length, 0);
    assert.equal(disabled.mgr.getStatus("telegram:off"), "failed");

    const dir2 = tmpDir();
    const manual = makeManager(dir2, {
      reconnect: { maxAttempts: 3, baseDelayMs: 30, maxDelayMs: 30, jitter: 0 }
    });
    await manual.mgr.add({ platform: "telegram", accountId: "stop", token: "t" });
    await manual.mgr.start("telegram:stop");
    manual.adapters[0].setStatus("failed", "down");
    await manual.mgr.stop("telegram:stop");
    await sleep(60);
    assert.equal(manual.mgr.getStatus("telegram:stop"), "stopped");

    const dir3 = tmpDir();
    const internal = makeManager(dir3, {
      reconnect: { maxAttempts: 3, baseDelayMs: 20, maxDelayMs: 20, jitter: 0 }
    });
    const intEvents = [];
    internal.mgr.on("reconnect", (e) => intEvents.push(e));
    await internal.mgr.add({ platform: "telegram", accountId: "self", token: "t" });
    await internal.mgr.start("telegram:self");
    const adapter = internal.adapters[0];
    // offline schedules a retry, but reconnecting/online from the adapter cancels it
    adapter.setStatus("offline");
    adapter.setStatus("reconnecting");
    adapter.setStatus("online");
    await sleep(50);
    assert.equal(intEvents.filter((e) => e.state === "attempt").length, 0);
  });
});

describe("recovery and shutdown race", () => {
  it("aborts an in-flight recover on shutdown and leaves no session or lock", async () => {
    const dir = tmpDir();
    const first = makeManager(dir);
    await first.mgr.add({ platform: "telegram", accountId: "race", token: "t" });
    await first.mgr.shutdown();

    let entered;
    const started = new Promise((r) => (entered = r));
    let release;
    const gate = new Promise((r) => (release = r));
    let destroyed = 0;
    const mgr = new SessionManager({
      dir,
      adapterFactory: (platform, sessionId, accountId) => {
        const adapter = new MemoryAdapter(platform, sessionId, accountId);
        const connect = adapter.connect.bind(adapter);
        adapter.connect = async () => {
          entered();
          await gate;
          await connect();
        };
        const destroy = adapter.destroy.bind(adapter);
        adapter.destroy = async () => {
          destroyed++;
          await destroy();
        };
        return adapter;
      }
    });
    cleanup.push(() => mgr.shutdown());

    let result;
    const recovering = mgr.recover().then((r) => {
      result = r;
    });
    await started;
    const shutting = mgr.shutdown();
    release();
    await shutting;
    await recovering;

    assert.deepEqual(result, { recovered: [], failed: [] });
    assert.equal(mgr.getSession("telegram:race"), null);
    assert.equal(destroyed, 1);
    assert.equal(fs.existsSync(path.join(dir, "telegram", "race", ".session.lock")), false);
  });
});

describe("graceful shutdown drain", () => {
  it("waits for in-flight commands before stopping sessions", async () => {
    const tb = await createTestBot({ prefix: "!" });
    cleanup.push(() => tb.close());
    let finish;
    const gate = new Promise((r) => (finish = r));
    let commandFinished = false;
    tb.bot.commands.register(
      {
        name: "slow",
        execute: async (ctx) => {
          await gate;
          commandFinished = true;
          return ctx.reply("slow done");
        }
      },
      "general"
    );

    const events = [];
    tb.bot.on("shutdown", (e) => events.push(e));
    const pending = tb.send("!slow");
    await sleep(10);
    assert.equal(tb.bot.activeDispatches, 1);

    const shutdown = tb.bot.shutdown(1000);
    await sleep(10);
    finish();
    await pending;
    await shutdown;

    assert.equal(commandFinished, true);
    assert.equal(tb.lastReply()?.text, "slow done");
    assert.equal(events.length, 1);
    assert.equal(events[0].drained, true);
    assert.equal(events[0].activeDispatches, 0);
  });

  it("returns false from drain and reports a timed out shutdown", async () => {
    const tb = await createTestBot({ prefix: "!" });
    cleanup.push(() => tb.close());
    let release;
    const gate = new Promise((r) => (release = r));
    tb.bot.commands.register(
      {
        name: "hang",
        execute: async () => {
          await gate;
        }
      },
      "general"
    );

    const pending = tb.send("!hang");
    await sleep(5);
    assert.equal(await tb.bot.drain(20), false);
    const shutdownEvents = [];
    tb.bot.on("shutdown", (e) => shutdownEvents.push(e));
    await tb.bot.shutdown(20);
    assert.equal(shutdownEvents[0].drained, false);
    assert.equal(shutdownEvents[0].activeDispatches, 1);
    release();
    await pending;
  });
});
