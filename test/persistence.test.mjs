import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PersistentStore } from "../dist/cjs/sdk/store.js";
import { Wizard, WizardRunner } from "../dist/cjs/sdk/wizard.js";
import * as scheduler from "../dist/cjs/sdk/scheduler.js";

const tmpDirs = [];
function tmpDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hashan-persist-"));
  tmpDirs.push(dir);
  return dir;
}

afterEach(async () => {
  try {
    scheduler.stopAll();
    scheduler.detachStore();
  } catch {}
  while (tmpDirs.length) {
    try {
      fs.rmSync(tmpDirs.pop(), { recursive: true, force: true });
    } catch {}
  }
});

const STEPS = [
  { prompt: "Name?", key: "name" },
  {
    prompt: "Age?",
    key: "age",
    parse: (t) => (/^\d+$/.test(t) ? { ok: true, value: Number(t) } : { ok: false, error: "Number please" })
  }
];

describe("Wizard snapshot/restore", () => {
  it("serializes and restores progress", () => {
    const w = new Wizard(STEPS);
    assert.equal(w.start().text, "Name?");
    assert.equal(w.next("Ada").text, "Age?");
    const snap = w.snapshot();
    assert.deepEqual(snap, { index: 1, data: { name: "Ada" } });

    const w2 = new Wizard(STEPS);
    w2.restore(snap);
    const done = w2.next("42");
    assert.equal(done.done, true);
    assert.deepEqual(done.data, { name: "Ada", age: 42 });

    // Invalid parse keeps the wizard on the same step
    const w3 = new Wizard(STEPS);
    w3.restore(snap);
    const bad = w3.next("not-a-number");
    assert.equal(bad.done, false);
    assert.equal(bad.text, "Number please");
    assert.equal(w3.snapshot().index, 1);
  });
});

describe("WizardRunner with a persistent store", () => {
  it("resumes an in-progress wizard after a simulated restart", async () => {
    const dir = tmpDir();
    const store = await PersistentStore.open({ url: path.join(dir, "wizard.json") });
    const sent = [];
    const done = [];
    const opts = (s) => ({
      send: async (key, text) => {
        sent.push([key, text]);
      },
      onDone: async (key, data) => {
        done.push([key, data]);
      },
      store: s
    });

    const r1 = new WizardRunner(() => new Wizard(STEPS), opts(store));
    await r1.start("chat-1");
    assert.equal(sent.at(-1)[1], "Name?");
    assert.equal(r1.active("chat-1"), true);
    await r1.handle("chat-1", "Ada");
    assert.equal(sent.at(-1)[1], "Age?");
    await store.flush();

    // "Restart": brand-new runner instance, same store.
    const r2 = new WizardRunner(() => new Wizard(STEPS), opts(store));
    assert.equal(r2.active("chat-1"), true, "persisted wizard is active after restart");
    assert.equal(await r2.handle("chat-1", "nope"), true);
    assert.equal(sent.at(-1)[1], "Number please");
    assert.equal(await r2.handle("chat-1", "42"), true);
    assert.deepEqual(done.at(-1), ["chat-1", { name: "Ada", age: 42 }]);
    assert.equal(r2.active("chat-1"), false);
    await store.flush();
    assert.equal(store.has("wizard:chat-1"), false);
  });

  it("expires stale wizards and cancel() removes stored state", async () => {
    const dir = tmpDir();
    const store = await PersistentStore.open({ url: path.join(dir, "wizard.json") });
    const runner = new WizardRunner(() => new Wizard(STEPS), {
      send: async () => {},
      store,
      maxAgeMs: 60_000
    });
    await runner.start("old-chat");
    await store.flush();
    store.set("wizard:old-chat", { ...store.get("wizard:old-chat"), updatedAt: Date.now() - 120_000 });
    // A fresh runner (no in-memory state) simulates a restart: stale entries are ignored.
    const fresh = new WizardRunner(() => new Wizard(STEPS), {
      send: async () => {},
      store,
      maxAgeMs: 60_000
    });
    assert.equal(fresh.active("old-chat"), false);
    assert.equal(store.has("wizard:old-chat"), false, "expired entry is dropped");

    await runner.start("cancel-me");
    assert.equal(store.has("wizard:cancel-me"), true);
    assert.equal(runner.cancel("cancel-me"), true);
    assert.equal(store.has("wizard:cancel-me"), false);
    assert.equal(await runner.handle("cancel-me", "x"), false);
  });
});

describe("Scheduler persistence", () => {
  it("persists job metadata and restores jobs after a restart", async () => {
    const dir = tmpDir();
    const file = path.join(dir, "scheduler.json");
    const store = await PersistentStore.open({ url: file });
    scheduler.attachStore(store);

    scheduler.registerHandler("daily", () => {});
    const job = scheduler.schedule("daily", "0 9 * * *", undefined, { timezone: "Asia/Colombo" });
    assert.ok(job);
    assert.deepEqual(scheduler.list(), ["daily"]);
    assert.deepEqual(scheduler.persisted(), ["daily"]);
    assert.equal(store.get("job:daily").timezone, "Asia/Colombo");

    // A persisted job with no registered handler is reported as missing.
    store.set("job:orphan", { expr: "0 10 * * *", createdAt: Date.now() });
    await store.flush();

    // Simulate restart: stop in-memory jobs but keep persisted metadata.
    scheduler.stopAll({ persist: false });
    assert.deepEqual(scheduler.list(), []);
    assert.deepEqual(scheduler.persisted(), ["daily", "orphan"]);

    const store2 = await PersistentStore.open({ url: file });
    scheduler.attachStore(store2);
    const result = await scheduler.restore();
    assert.deepEqual(result.restored, ["daily"]);
    assert.deepEqual(result.missing, ["orphan"]);
    assert.deepEqual(scheduler.list(), ["daily"]);

    // stop() removes persisted metadata
    assert.equal(scheduler.stop("daily"), true);
    assert.deepEqual(scheduler.persisted(), ["orphan"]);
    assert.equal(scheduler.stop("daily"), false);
  });

  it("validates cron expressions and handlers", () => {
    scheduler.registerHandler("h", () => {});
    assert.throws(() => scheduler.schedule("h", "not a cron"), /Invalid cron/);
    assert.throws(() => scheduler.schedule("nobody", "* * * * *"), /No handler/);
  });

  it("clears stale persisted metadata when a live job is rescheduled without persistence", async () => {
    const dir = tmpDir();
    const store = await PersistentStore.open({ url: path.join(dir, "scheduler.json") });
    scheduler.attachStore(store);
    scheduler.registerHandler("tmpjob", () => {});
    scheduler.schedule("tmpjob", "0 9 * * *", undefined, { persist: true });
    assert.deepEqual(scheduler.persisted(), ["tmpjob"]);
    scheduler.schedule("tmpjob", "0 10 * * *", undefined, { persist: false });
    assert.deepEqual(scheduler.persisted(), []);
  });

  it("createScheduler attaches a store and auto-restores", async () => {
    const dir = tmpDir();
    const file = path.join(dir, "scheduler.json");
    const first = await PersistentStore.open({ url: file });
    scheduler.attachStore(first);
    scheduler.registerHandler("report", () => {});
    scheduler.schedule("report", "*/5 * * * *", undefined, { timezone: "UTC" });
    await first.flush();
    scheduler.stopAll({ persist: false });

    const sched = await scheduler.createScheduler({ store: { url: file } });
    assert.deepEqual(sched.restored, ["report"]);
    assert.deepEqual(sched.list(), ["report"]);
    assert.ok(sched.persisted().includes("report"));
  });
});
