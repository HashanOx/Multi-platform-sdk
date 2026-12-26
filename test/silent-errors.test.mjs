import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { SessionManager } from "../dist/cjs/sdk/session-manager.js";
import { MemoryAdapter } from "../dist/cjs/sdk/testing.js";
import * as scheduler from "../dist/cjs/sdk/scheduler.js";
import { Cooldown } from "../dist/cjs/sdk/common/cooldown.js";
import { encodeSelectCallback, parseSelectCallback } from "../dist/cjs/sdk/content.js";
import { BroadcastEngine } from "../dist/cjs/sdk/broadcast.js";
import { kindOf } from "../dist/cjs/sdk/whatsapp.js";
import { getPermission } from "../dist/cjs/sdk/common/permission.js";

const cleanup = [];
afterEach(async () => {
  try {
    scheduler.stopAll();
    scheduler.setErrorHandler(null);
  } catch {}
  while (cleanup.length) {
    const fn = cleanup.pop();
    try {
      await fn();
    } catch {}
  }
});

function tmpDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hashan-silent-"));
  cleanup.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms));

describe("session error events", () => {
  const factory = (platform, sessionId, accountId) => new MemoryAdapter(platform, sessionId, accountId);

  it("delivers error events to onEvent even without an error listener", async () => {
    const dir = tmpDir();
    const events = [];
    const mgr = new SessionManager({
      dir,
      adapterFactory: factory,
      onEvent: (sessionId, evt, data) => events.push({ sessionId, evt, data })
    });
    cleanup.push(() => mgr.shutdown());
    await mgr.add({ platform: "telegram", accountId: "e1", token: "t" });
    await mgr.start("telegram:e1");

    mgr.getSession("telegram:e1").emit("error", { message: "boom" });
    const found = events.find((e) => e.evt === "error");
    assert.ok(found, "onEvent should receive adapter errors without an error listener");
    assert.equal(found.sessionId, "telegram:e1");
    assert.equal(found.data.message, "boom");

    // With a listener attached, both the event and onEvent fire.
    const emitted = [];
    mgr.on("error", (data) => emitted.push(data));
    events.length = 0;
    mgr.getSession("telegram:e1").emit("error", { message: "boom2" });
    assert.equal(emitted.at(-1)?.message, "boom2");
    assert.ok(events.some((e) => e.evt === "error" && e.data.message === "boom2"));
  });

  it("reports session.json write failures instead of failing silently", async () => {
    const dir = tmpDir();
    // A directory where session.json should be makes the atomic rename fail.
    fs.mkdirSync(path.join(dir, "telegram", "bad", "session.json"), { recursive: true });
    const events = [];
    const mgr = new SessionManager({
      dir,
      adapterFactory: factory,
      onEvent: (sessionId, evt, data) => events.push({ sessionId, evt, data })
    });
    cleanup.push(() => mgr.shutdown());

    await mgr.add({ platform: "telegram", accountId: "bad", token: "t" });
    const err = events.find((e) => e.evt === "storage:error");
    assert.ok(err, "storage:error should be reported when metadata cannot be persisted");
    assert.equal(err.sessionId, "telegram:bad");
    assert.equal(err.data.file, "session.json");
    assert.equal(err.data.action, "write");
    assert.equal(typeof err.data.error, "string");
  });
});

describe("scheduler handler failures", () => {
  it("reports synchronous throws and async rejections via onError", async () => {
    const seen = [];
    const syncJob = scheduler.schedule(
      "sync-boom",
      "0 9 * * *",
      () => {
        throw new Error("sync boom");
      },
      { onError: (error, name) => seen.push([name, error.message]) }
    );
    cleanup.push(() => scheduler.stop("sync-boom", { persist: false }));
    await syncJob.execute();
    await tick();
    assert.deepEqual(seen[0], ["sync-boom", "sync boom"]);

    const asyncJob = scheduler.schedule(
      "async-boom",
      "0 9 * * *",
      async () => {
        throw new Error("async boom");
      },
      { onError: (error, name) => seen.push([name, error.message]) }
    );
    cleanup.push(() => scheduler.stop("async-boom", { persist: false }));
    await asyncJob.execute();
    await tick();
    assert.deepEqual(seen[1], ["async-boom", "async boom"]);
  });

  it("uses the module-wide error handler when no per-job onError is set", async () => {
    const seen = [];
    scheduler.setErrorHandler((error, name) => seen.push([name, error.message]));
    const job = scheduler.schedule("global-boom", "0 9 * * *", () => {
      throw new Error("global hit");
    });
    cleanup.push(() => scheduler.stop("global-boom", { persist: false }));
    await job.execute();
    await tick();
    assert.deepEqual(seen[0], ["global-boom", "global hit"]);
  });
});

describe("cooldown expiry pruning", () => {
  it("drops expired entries on read and prune", async () => {
    const cd = new Cooldown(5);
    cd.set("u1", "cmd");
    assert.equal(cd.has("u1", "cmd"), true);
    assert.equal(cd.size, 1);
    await tick(15);
    assert.equal(cd.get("u1", "cmd"), 0);
    assert.equal(cd.size, 0);

    const cd2 = new Cooldown(5);
    cd2.set("u2", "cmd");
    await tick(15);
    assert.equal(cd2.prune(Date.now() + 20), 1);
    assert.equal(cd2.size, 0);
  });

  it("prunes expired entries periodically as new cooldowns are written", async () => {
    const cd = new Cooldown(20);
    for (let i = 0; i < 255; i++) cd.set("user-" + i, "cmd");
    assert.equal(cd.size, 255);
    await tick(30);
    cd.set("fresh", "cmd"); // 256th write triggers prune
    assert.ok(cd.size <= 2, `expected expired entries to be pruned, size=${cd.size}`);
  });
});

describe("select callback encoding", () => {
  it("round-trips normal ids and values", () => {
    const encoded = encodeSelectCallback("color", "blue");
    assert.equal(encoded, "__s:color:blue");
    assert.deepEqual(parseSelectCallback(encoded), { selectId: "color", value: "blue" });
  });

  it("truncates long values without corrupting the encoding", () => {
    const value = "x".repeat(200);
    const encoded = encodeSelectCallback("color", value);
    assert.ok(encoded.length <= 64, `encoded length ${encoded.length}`);
    const parsed = parseSelectCallback(encoded);
    assert.ok(parsed, "encoded callback must still decode");
    assert.equal(parsed.selectId, "color");
    assert.ok(parsed.value.length > 0);
    assert.ok(value.startsWith(parsed.value));
  });

  it("never splits multi-byte characters or percent escapes", () => {
    const value = "😀".repeat(40);
    const encoded = encodeSelectCallback("menu", value);
    assert.ok(encoded.length <= 64, `encoded length ${encoded.length}`);
    const parsed = parseSelectCallback(encoded);
    assert.ok(parsed, "encoded emoji callback must decode");
    assert.equal(parsed.selectId, "menu");
    assert.match(parsed.value, /^😀+$/u);

    const longId = "id-" + "a".repeat(80);
    const both = encodeSelectCallback(longId, "value-" + "b".repeat(80));
    assert.ok(both.length <= 64);
    const decoded = parseSelectCallback(both);
    assert.ok(decoded);
    assert.ok(decoded.selectId.startsWith("id-"));
    assert.ok(decoded.value.length > 0);
  });
});

describe("broadcast storage errors", () => {
  function stubBot() {
    return {
      getSession: () => ({
        platform: "telegram",
        sendMessage: async () => ({ message_id: "m1" })
      }),
      listSessions: () => [{ sessionId: "telegram:main", platform: "telegram", status: "online" }]
    };
  }

  it("reports corrupt and unwritable opt-out files", () => {
    const dir = tmpDir();
    const corrupt = path.join(dir, "optout.json");
    fs.writeFileSync(corrupt, "not json");
    const seen = [];
    new BroadcastEngine(stubBot(), {
      ratePerSecond: 0,
      optOutFile: corrupt,
      onStorageError: (error, info) =>
        seen.push([info.kind, info.action, info.file, String(error?.message || error)])
    });
    assert.equal(seen.length, 1);
    assert.equal(seen[0][0], "optout");
    assert.equal(seen[0][1], "load");

    // Writing into a path whose parent is a regular file fails and is reported.
    const blocker = path.join(dir, "blocker");
    fs.writeFileSync(blocker, "x");
    const events = [];
    const badWrite = new BroadcastEngine(stubBot(), {
      ratePerSecond: 0,
      optOutFile: path.join(blocker, "nested", "optout.json"),
      onStorageError: (_error, info) => seen.push([info.kind, info.action, info.file])
    });
    badWrite.on("storage:error", (info) => events.push(info));
    assert.equal(badWrite.optOut("telegram", "1"), "telegram:1");
    assert.ok(seen.some((s) => s[0] === "optout" && s[1] === "save"));
    assert.ok(events.some((e) => e.kind === "optout" && e.action === "save"));
  });

  it("reports corrupt and unwritable checkpoints while still completing the job", async () => {
    const dir = tmpDir();
    const badState = path.join(dir, "bad-state.json");
    fs.writeFileSync(badState, JSON.stringify({ jobId: "bad", completed: null }));
    const seen = [];
    const engine = new BroadcastEngine(stubBot(), {
      ratePerSecond: 0,
      onStorageError: (_error, info) => seen.push([info.kind, info.action])
    });
    assert.equal(
      (
        await engine.broadcast([{ platform: "telegram", chatId: "1" }], "hi", {
          stateFile: badState,
          resume: true,
          jobId: "fresh"
        })
      ).sent,
      1
    );
    assert.ok(seen.some((s) => s[0] === "checkpoint" && s[1] === "load"));

    const blocker = path.join(dir, "blocker");
    fs.writeFileSync(blocker, "x");
    const events = [];
    const engine2 = new BroadcastEngine(stubBot(), { ratePerSecond: 0 });
    engine2.on("storage:error", (info) => events.push(info));
    const result = await engine2.broadcast([{ platform: "telegram", chatId: "2" }], "hi", {
      stateFile: path.join(blocker, "nested", "state.json")
    });
    assert.equal(result.sent, 1);
    assert.ok(events.some((e) => e.kind === "checkpoint" && e.action === "save"));
  });
});

describe("smaller correctness fixes", () => {
  it("kindOf ignores dots in URL hosts and queries", () => {
    assert.equal(kindOf("https://cdn.example.com/pic.jpg?token=a.b"), "image");
    assert.equal(kindOf("https://example.com/video.mp4?x=1"), "video");
    assert.equal(kindOf("https://example.com/track.ogg"), "audio");
    assert.equal(kindOf("https://example.com/download?id=1"), "document");
    assert.equal(kindOf("photo.png"), "image");
    assert.equal(kindOf("archive.zip"), "document");
  });

  it("getPermission finds db users stored by bare id", () => {
    const db = { users: { 12345: { premium: true } } };
    assert.equal(getPermission("12345@s.whatsapp.net", { db }), "premium");
    const adminDb = { users: { 999: { admin: true } } };
    assert.equal(getPermission("999@s.whatsapp.net", { db: adminDb }), "admin");
  });
});
