import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { SessionManager, PROCESS_LEASE_FILE } from "../dist/cjs/sdk/session-manager.js";
import { FileLeaseStore } from "../dist/cjs/sdk/lease-store.js";
import { MemoryAdapter } from "../dist/cjs/sdk/testing.js";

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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hashan-lease-"));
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
const readLease = (dir) => JSON.parse(fs.readFileSync(path.join(dir, PROCESS_LEASE_FILE), "utf8"));
async function waitFor(predicate, timeoutMs = 1000) {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) return false;
    await sleep(5);
  }
  return true;
}

describe("process lease renewal and expiry", () => {
  it("renews on the configured interval without changing owner or epoch", async () => {
    const dir = tmpDir();
    const { mgr } = makeManager(dir, {
      lock: {
        ttlMs: 400,
        renewMs: 40,
        guardMs: 100,
        gracefulShutdownMs: 20,
        hardCloseMs: 20,
        pollMs: 1000
      }
    });
    await mgr.add({ platform: "telegram", accountId: "renew", token: "t" });
    await mgr.start("telegram:renew");
    const first = readLease(dir);
    const events = [];
    mgr.on("lease", (e) => events.push(e.state));
    await waitFor(() => {
      const current = readLease(dir);
      return current.renewedAt > first.renewedAt;
    });
    const second = readLease(dir);
    assert.equal(second.owner, first.owner);
    assert.equal(second.epoch, first.epoch);
    assert.ok(second.expiresAt > first.expiresAt);
    assert.ok(events.includes("renewed"));
    await mgr.stop("telegram:renew");
  });

  it("bounds a stalled renewal with renewTimeoutMs and retries before the guard fires", async () => {
    const dir = tmpDir();
    const base = new FileLeaseStore(dir);
    let renewCalls = 0;
    const store = {
      kind: "file",
      read: () => base.read(),
      claim: (input) => base.claim(input),
      renew: (...args) => {
        renewCalls++;
        if (renewCalls === 1) return new Promise(() => {});
        return base.renew(...args);
      },
      release: (...args) => base.release(...args),
      readSync: () => base.readSync(),
      close: () => base.close?.()
    };
    const { mgr } = makeManager(dir, {
      lock: {
        leaseStore: store,
        ttlMs: 1000,
        renewMs: 50,
        retryMs: 10,
        guardMs: 600,
        renewTimeoutMs: 20,
        gracefulShutdownMs: 20,
        hardCloseMs: 20,
        pollMs: 1000
      }
    });
    const events = [];
    mgr.on("lease", (e) => events.push(e.state));
    await mgr.add({ platform: "telegram", accountId: "renew-timeout", token: "t" });
    await mgr.start("telegram:renew-timeout");
    const first = readLease(dir);
    assert.ok(await waitFor(() => events.includes("renewed"), 500));
    assert.ok(events.includes("renew:error"));
    assert.equal(events.includes("guard"), false);
    const second = readLease(dir);
    assert.equal(second.owner, first.owner);
    assert.equal(second.epoch, first.epoch);
    assert.ok(second.renewedAt > first.renewedAt);
    assert.equal(renewCalls, 2);
    await mgr.stop("telegram:renew-timeout");
  });

  it("keeps the epoch across graceful release and increments on takeover", async () => {
    const dir = tmpDir();
    const a = makeManager(dir);
    await a.mgr.add({ platform: "telegram", accountId: "epoch", token: "t" });
    await a.mgr.start("telegram:epoch");
    assert.equal(readLease(dir).epoch, 1);
    await a.mgr.stop("telegram:epoch");
    const released = readLease(dir);
    assert.equal(released.owner, null);
    assert.equal(released.epoch, 1);

    const b = makeManager(dir);
    await b.mgr.add({ platform: "telegram", accountId: "epoch", token: "t" });
    await b.mgr.start("telegram:epoch");
    assert.equal(readLease(dir).epoch, 2);
    await b.mgr.stop("telegram:epoch");
  });
});

describe("deadline guard and hard close", () => {
  it("closes sessions gracefully and releases the lease before expiry", async () => {
    const dir = tmpDir();
    const { mgr, adapters } = makeManager(dir, {
      lock: {
        ttlMs: 220,
        renewMs: 200,
        guardMs: 110,
        gracefulShutdownMs: 30,
        hardCloseMs: 30,
        pollMs: 1000
      }
    });
    const events = [];
    mgr.on("lease", (e) => events.push(e.state));
    await mgr.add({ platform: "telegram", accountId: "guard", token: "t" });
    await mgr.start("telegram:guard");
    assert.equal(mgr.getStatus("telegram:guard"), "online");
    await waitFor(() => events.includes("released"), 1000);
    assert.ok(events.includes("guard"));
    assert.ok(events.includes("released"));
    assert.equal(mgr.getStatus("telegram:guard"), "stopped");
    const lease = readLease(dir);
    assert.equal(lease.owner, null);
    assert.equal(lease.epoch, 1);
    assert.equal(adapters[0].status, "stopped");
  });

  it("falls back to hard close when graceful disconnect hangs", async () => {
    const dir = tmpDir();
    const { mgr, adapters } = makeManager(dir, {
      lock: {
        ttlMs: 220,
        renewMs: 200,
        guardMs: 100,
        gracefulShutdownMs: 40,
        hardCloseMs: 40,
        pollMs: 1000
      }
    });
    let destroyed = 0;
    await mgr.add({ platform: "telegram", accountId: "hang", token: "t" });
    const adapter = adapters[0];
    adapter.disconnect = () => new Promise(() => {});
    adapter.destroy = async () => {
      destroyed++;
      adapter.removeAllListeners();
    };
    const events = [];
    mgr.on("lease", (e) => events.push(e.state));
    await mgr.start("telegram:hang");
    await waitFor(() => events.includes("released"), 1000);
    assert.ok(destroyed >= 1, "expected hard close fallback to call destroy()");
    assert.equal(readLease(dir).owner, null);
    assert.equal(mgr.getStatus("telegram:hang"), "stopped");
  });

  it("does not release the lease until in-flight session shutdown completes", async () => {
    const dir = tmpDir();
    const { mgr, adapters } = makeManager(dir, {
      lock: { ttlMs: 5000, renewMs: 1000 }
    });
    await mgr.add({ platform: "telegram", accountId: "order", token: "t" });
    const adapter = adapters[0];
    let ownerDuringDisconnect = null;
    let releaseDisconnect;
    const disconnectGate = new Promise((r) => (releaseDisconnect = r));
    adapter.disconnect = async () => {
      ownerDuringDisconnect = readLease(dir).owner;
      await disconnectGate;
      adapter.setStatus("stopped");
    };
    await mgr.start("telegram:order");
    const stopping = mgr.stop("telegram:order");
    await waitFor(() => ownerDuringDisconnect !== null);
    assert.equal(ownerDuringDisconnect, readLease(dir).owner);
    assert.notEqual(ownerDuringDisconnect, null);
    releaseDisconnect();
    await stopping;
    assert.equal(readLease(dir).owner, null);
  });

  it("keeps the lease until every session in stopAll has closed", async () => {
    const dir = tmpDir();
    const { mgr, adapters } = makeManager(dir, {
      lock: { ttlMs: 5000, renewMs: 1000, gracefulShutdownMs: 500, hardCloseMs: 50 }
    });
    await mgr.add({ platform: "telegram", accountId: "fast", token: "t" });
    await mgr.add({ platform: "telegram", accountId: "slow", token: "t" });
    await mgr.start("telegram:fast");
    await mgr.start("telegram:slow");
    let entered = false;
    let releaseSlow;
    const gate = new Promise((r) => (releaseSlow = r));
    adapters[1].disconnect = async () => {
      entered = true;
      await gate;
      adapters[1].setStatus("stopped");
    };
    const stopping = mgr.stopAll();
    assert.ok(await waitFor(() => entered));
    assert.equal(adapters[0].status, "stopped");
    assert.notEqual(readLease(dir).owner, null, "lease must stay held while slow session closes");
    releaseSlow();
    await stopping;
    assert.equal(readLease(dir).owner, null);
  });
});

describe("ownership loss, suspend/resume and fencing", () => {
  it("hard-closes and never releases another owner's lease when ownership is lost", async () => {
    const dir = tmpDir();
    const { mgr, adapters } = makeManager(dir, {
      lock: {
        ttlMs: 300,
        renewMs: 250,
        guardMs: 120,
        gracefulShutdownMs: 30,
        hardCloseMs: 30,
        pollMs: 1000
      }
    });
    const events = [];
    mgr.on("lease", (e) => events.push(e.state));
    await mgr.add({ platform: "telegram", accountId: "lost", token: "t" });
    const adapter = adapters[0];
    let destroyed = 0;
    adapter.destroy = async () => {
      destroyed++;
      adapter.removeAllListeners();
    };
    await mgr.start("telegram:lost");

    // Simulate another process taking ownership with a higher epoch.
    const current = readLease(dir);
    const other = { ...current, epoch: current.epoch + 1, owner: "new-owner" };
    fs.writeFileSync(path.join(dir, PROCESS_LEASE_FILE), JSON.stringify(other));

    // Force synchronous file check through a credential-write style guard call.
    await assert.rejects(adapter.sendMessage("c", "blocked"), /ownership lost/i);
    assert.ok(await waitFor(() => mgr.getStatus("telegram:lost") === "stopped", 1000));
    assert.ok(events.includes("lost"));
    assert.ok(destroyed >= 1, "expected immediate hard close");
    const after = readLease(dir);
    assert.equal(after.owner, "new-owner");
    assert.equal(after.epoch, other.epoch);
  });

  it("detects wall-clock jumps on resume and validates before reopening the gate", async () => {
    const dir = tmpDir();
    const { mgr, adapters } = makeManager(dir, {
      lock: {
        ttlMs: 10_000,
        renewMs: 5_000,
        guardMs: 5_000,
        resumeSkewMs: 25,
        gracefulShutdownMs: 50,
        hardCloseMs: 50,
        pollMs: 1000
      }
    });
    const events = [];
    mgr.on("lease", (e) => events.push(e.state));
    await mgr.add({ platform: "telegram", accountId: "resume", token: "t" });
    await mgr.start("telegram:resume");
    const adapter = adapters[0];

    const realNow = Date.now;
    let offset = 0;
    Date.now = () => realNow() + offset;
    try {
      offset = 500; // wall clock jumps while monotonic clock does not
      await assert.rejects(adapter.sendMessage("c", "during suspend"), /ownership lost/i);
      assert.ok(await waitFor(() => events.includes("validated"), 500));
      // Gate reopened after validation: the next send succeeds.
      await adapter.sendMessage("c", "after resume");
      assert.equal(adapter.outbox.filter((r) => r.kind === "send").length, 1);
      assert.equal(adapter.outbox[0].text, "after resume");
    } finally {
      Date.now = realNow;
    }
    await mgr.stop("telegram:resume");
  });

  it("fences credential writes when ownership has been released", async () => {
    const dir = tmpDir();
    const { mgr, adapters } = makeManager(dir);
    await mgr.add({ platform: "telegram", accountId: "creds", token: "t" });
    const adapter = adapters[0];
    await mgr.start("telegram:creds");
    adapter.assertWriteAllowed();
    await mgr.stop("telegram:creds");
    assert.throws(() => adapter.assertWriteAllowed(), /ownership lost/i);
  });

  it("drops inbound messages and in-flight actions while the gate is closed", async () => {
    const dir = tmpDir();
    const { mgr, adapters } = makeManager(dir);
    await mgr.add({ platform: "telegram", accountId: "gate", token: "t" });
    const adapter = adapters[0];
    await mgr.start("telegram:gate");
    const received = [];
    mgr.on("message", (m) => received.push(m));

    // Capture a message action closure while ownership is valid.
    let capturedReply = null;
    const original = mgr.listeners("message");
    mgr.removeAllListeners("message");
    mgr.on("message", (m) => {
      capturedReply = m.reply;
      received.push(m);
    });
    adapter.inject({ text: "hello" });
    assert.equal(received.length, 1);
    assert.equal(typeof capturedReply, "function");

    await mgr.stop("telegram:gate");
    adapter.inject({ text: "after stop" });
    assert.equal(received.length, 1, "inbound messages must be dropped while closed");
    assert.throws(() => capturedReply("late reply"), /ownership lost/i);
    // Keep the original listener reference count neutral.
    void original;
  });
});

describe("startup claim retries", () => {
  it("retries a transient claim error once per retry rather than once per session", async () => {
    const dir = tmpDir();
    const seed = makeManager(dir);
    await seed.mgr.add({ platform: "telegram", accountId: "first", token: "t" });
    await seed.mgr.add({ platform: "telegram", accountId: "second", token: "t" });

    const base = new FileLeaseStore(dir);
    let claims = 0;
    const store = {
      kind: "file",
      read: () => base.read(),
      claim: async (input) => {
        claims++;
        if (claims === 1) throw new Error("MongoDB unreachable");
        return base.claim(input);
      },
      renew: (...args) => base.renew(...args),
      release: (...args) => base.release(...args),
      readSync: () => base.readSync(),
      close: () => base.close?.()
    };
    const { mgr } = makeManager(dir, {
      lock: { leaseStore: store, startupRetryMs: 20, pollMs: 1000 }
    });
    const rec = await mgr.recover();
    assert.deepEqual(rec.recovered, []);
    assert.equal(rec.failed.length, 2);
    assert.match(rec.failed[0].error, /MongoDB unreachable/);
    assert.equal(claims, 1);

    assert.ok(await waitFor(() => mgr.getStatus("telegram:first") === "online", 1000));
    assert.ok(await waitFor(() => mgr.getStatus("telegram:second") === "online", 1000));
    assert.equal(claims, 2);
  });
});

describe("standby takeover", () => {
  it("automatically takes over a pending start after the owner stops", async () => {
    const dir = tmpDir();
    const opts = {
      lock: {
        ttlMs: 5000,
        renewMs: 1000,
        pollMs: 25,
        gracefulShutdownMs: 50,
        hardCloseMs: 50
      }
    };
    const a = makeManager(dir, opts);
    await a.mgr.add({ platform: "telegram", accountId: "standby", token: "t" });
    await a.mgr.start("telegram:standby");

    const b = makeManager(dir, opts);
    await b.mgr.add({ platform: "telegram", accountId: "standby", token: "t" });
    await assert.rejects(b.mgr.start("telegram:standby"), /locked by another process/);

    await a.mgr.stop("telegram:standby");
    assert.ok(await waitFor(() => b.mgr.getStatus("telegram:standby") === "online", 1000));
    const lease = readLease(dir);
    assert.equal(lease.epoch, 2);
    assert.equal(lease.pid, process.pid);
    await b.mgr.stop("telegram:standby");
  });

  it("recovers as standby when recover() sees a busy lease", async () => {
    const dir = tmpDir();
    const opts = {
      lock: {
        ttlMs: 5000,
        renewMs: 1000,
        pollMs: 25,
        gracefulShutdownMs: 50,
        hardCloseMs: 50
      }
    };
    const a = makeManager(dir, opts);
    await a.mgr.add({ platform: "telegram", accountId: "recover-standby", token: "t" });
    await a.mgr.start("telegram:recover-standby");

    const b = makeManager(dir, opts);
    const rec = await b.mgr.recover();
    assert.deepEqual(rec.recovered, []);
    assert.match(rec.failed[0]?.error || "", /locked/);

    await a.mgr.shutdown();
    assert.ok(await waitFor(() => b.mgr.getStatus("telegram:recover-standby") === "online", 1000));
    assert.equal(readLease(dir).epoch, 2);
    await b.mgr.shutdown();
  });
});
