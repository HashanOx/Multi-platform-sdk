import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { SessionManager } from "../dist/cjs/sdk/session-manager.js";
import { MemoryAdapter } from "../dist/cjs/sdk/testing.js";
import { MongoLeaseStore, PROCESS_LEASE_FILE } from "../dist/cjs/index.js";

const require = createRequire(import.meta.url);
const loader = require("../dist/cjs/sdk/loader.js");
const origNeed = loader.need;

const cleanup = [];
afterEach(async () => {
  loader.need = origNeed;
  while (cleanup.length) {
    try {
      await cleanup.pop()();
    } catch {}
  }
});

function tmpDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hashan-mongo-lease-"));
  cleanup.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(predicate, timeoutMs = 1000) {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) return false;
    await sleep(5);
  }
  return true;
}

/**
 * In-memory stand-in for the subset of the MongoDB driver used by the lease
 * store. Each client maps to the same `docs` map so multiple managers observe
 * one shared "cluster".
 */
function makeFakeMongo({ failWrites = false, failUpdateOne = false } = {}) {
  const docs = new Map();
  const log = [];
  const methods = { findOneAndUpdate: 0, updateOne: 0 };
  let closed = 0;

  function matches(doc, filter) {
    if (!doc) return false;
    if (filter._id !== undefined && doc._id !== filter._id) return false;
    if (filter.owner !== undefined && doc.owner !== filter.owner) return false;
    if (filter.epoch !== undefined && doc.epoch !== filter.epoch) return false;
    const or = filter.$or;
    if (Array.isArray(or)) {
      const ok = or.some((cond) => {
        if (Object.prototype.hasOwnProperty.call(cond, "owner")) {
          return (doc.owner ?? null) === cond.owner;
        }
        if (cond.expiresAt && cond.expiresAt.$lte !== undefined) {
          return Number(doc.expiresAt || 0) <= cond.expiresAt.$lte;
        }
        return false;
      });
      if (!ok) return false;
    }
    return true;
  }

  function applyUpdate(doc, update) {
    if (update.$inc) {
      for (const [key, amount] of Object.entries(update.$inc)) {
        doc[key] = Number(doc[key] || 0) + Number(amount);
      }
    }
    if (update.$set) Object.assign(doc, update.$set);
    if (update.$unset) {
      for (const key of Object.keys(update.$unset)) delete doc[key];
    }
    return doc;
  }

  class FakeCollection {
    async findOne(filter) {
      const doc = docs.get(filter._id);
      return doc ? { ...doc } : null;
    }

    async findOneAndUpdate(filter, update, opts = {}) {
      methods.findOneAndUpdate++;
      if (failWrites) throw new Error("mongo write failed");
      const existing = docs.get(filter._id);
      if (!existing) {
        if (!opts.upsert) return null;
        const doc = applyUpdate({ _id: filter._id }, update);
        docs.set(filter._id, doc);
        log.push({ filter, update, opts });
        return { ...doc };
      }
      if (!matches(existing, filter)) {
        if (opts.upsert) {
          const err = new Error("E11000 duplicate key error collection");
          err.code = 11000;
          throw err;
        }
        return null;
      }
      applyUpdate(existing, update);
      docs.set(filter._id, existing);
      log.push({ filter, update, opts });
      return { ...existing };
    }

    async updateOne(filter, update, opts = {}) {
      methods.updateOne++;
      if (failWrites) throw new Error("mongo write failed");
      if (failUpdateOne) throw new Error("unexpected updateOne call");
      const existing = docs.get(filter._id);
      if (!existing) {
        if (!opts.upsert) return { matchedCount: 0, modifiedCount: 0, upsertedCount: 0 };
        const doc = { _id: filter._id };
        if (update.$inc) {
          for (const [key, amount] of Object.entries(update.$inc)) {
            doc[key] = Number(doc[key] || 0) + Number(amount);
          }
        }
        if (update.$set) Object.assign(doc, update.$set);
        if (update.$unset) {
          for (const key of Object.keys(update.$unset)) delete doc[key];
        }
        docs.set(filter._id, doc);
        log.push({ filter, update, opts });
        return { matchedCount: 1, modifiedCount: 1, upsertedCount: 1 };
      }
      const matched = matches(existing, filter);
      if (!matched) {
        if (opts.upsert) {
          const err = new Error("E11000 duplicate key error collection");
          err.code = 11000;
          throw err;
        }
        return { matchedCount: 0, modifiedCount: 0, upsertedCount: 0 };
      }
      if (update.$inc) {
        for (const [key, amount] of Object.entries(update.$inc)) {
          existing[key] = Number(existing[key] || 0) + Number(amount);
        }
      }
      if (update.$set) Object.assign(existing, update.$set);
      if (update.$unset) {
        for (const key of Object.keys(update.$unset)) delete existing[key];
      }
      docs.set(filter._id, existing);
      log.push({ filter, update, opts });
      return {
        matchedCount: 1,
        modifiedCount: 1,
        upsertedCount: 0
      };
    }
  }

  class FakeMongoClient {
    constructor() {
      this.closed = false;
    }
    async connect() {}
    db() {
      return { collection: () => new FakeCollection() };
    }
    async close() {
      if (this.closed) return;
      this.closed = true;
      closed++;
    }
  }

  return {
    docs,
    log,
    methods,
    get closeCount() {
      return closed;
    },
    clientFactory: () => new FakeMongoClient()
  };
}

describe("MongoLeaseStore", () => {
  it("claims, renews, releases and persists epoch across takeovers", async () => {
    const mongo = makeFakeMongo();
    const store = new MongoLeaseStore({
      uri: "mongodb+srv://user:pass@cluster.example.test",
      dbName: "sdk",
      collection: "sdk_process_leases",
      key: "deployment",
      clientFactory: mongo.clientFactory
    });
    const now = Date.now();
    const first = await store.claim({
      pid: process.pid,
      pidStart: "start-marker",
      hostname: "host-a",
      now,
      ttlMs: 90_000
    });
    assert.equal(first.acquired, true);
    assert.equal(first.record.epoch, 1);
    assert.equal(first.record.owner !== null, true);
    assert.equal(mongo.docs.get("deployment").epoch, 1);
    assert.equal(mongo.methods.findOneAndUpdate, 1);
    assert.equal(mongo.methods.updateOne, 0);

    const conflict = await store.claim({
      pid: process.pid,
      pidStart: "start-marker",
      hostname: "host-b",
      now: now + 1_000,
      ttlMs: 90_000
    });
    assert.equal(conflict.acquired, false);
    assert.equal(conflict.current.owner, first.record.owner);

    const renewed = await store.renew(first.record.owner, first.record.epoch, now + 1_000, 90_000);
    assert.ok(renewed);
    assert.equal(renewed.renewedAt, now + 1_000);
    assert.equal(renewed.expiresAt, now + 91_000);

    // Renewal with a stale epoch must not modify the lease.
    assert.equal(await store.renew(first.record.owner, first.record.epoch + 1, now, 90_000), null);

    assert.equal(await store.release(first.record.owner, first.record.epoch, now + 2_000), true);
    assert.equal(await store.release(first.record.owner, first.record.epoch, now + 2_000), false);
    const afterRelease = await store.read();
    assert.equal(afterRelease.owner, null);
    assert.equal(afterRelease.epoch, 1);
    assert.ok(afterRelease.releasedAt >= now + 2_000);

    // A new claim after release increments the persistent epoch.
    const takeover = await store.claim({
      pid: process.pid,
      pidStart: "start-marker",
      hostname: "host-b",
      now: now + 3_000,
      ttlMs: 90_000
    });
    assert.equal(takeover.acquired, true);
    assert.equal(takeover.record.epoch, 2);
  });

  it("allows takeover once the stored lease expires", async () => {
    const mongo = makeFakeMongo();
    const store = new MongoLeaseStore({
      uri: "mongodb://localhost",
      dbName: "sdk",
      collection: "sdk_process_leases",
      clientFactory: mongo.clientFactory
    });
    const now = Date.now();
    const first = await store.claim({
      pid: process.pid,
      pidStart: null,
      hostname: "host-a",
      now,
      ttlMs: 20
    });
    assert.equal(first.acquired, true);
    const expiredConflict = await store.claim({
      pid: process.pid,
      pidStart: null,
      hostname: "host-b",
      now: now + 5,
      ttlMs: 20
    });
    assert.equal(expiredConflict.acquired, false);
    assert.equal(expiredConflict.current.owner, first.record.owner);

    const takeover = await store.claim({
      pid: process.pid,
      pidStart: null,
      hostname: "host-b",
      now: now + 21,
      ttlMs: 20
    });
    assert.equal(takeover.acquired, true);
    assert.equal(takeover.record.epoch, 2);
  });

  it("surfaces MongoDB failures instead of inventing ownership", async () => {
    const mongo = makeFakeMongo({ failWrites: true });
    const store = new MongoLeaseStore({
      uri: "mongodb://localhost",
      clientFactory: mongo.clientFactory
    });
    await assert.rejects(
      store.claim({
        pid: process.pid,
        pidStart: null,
        hostname: "host-a",
        now: Date.now(),
        ttlMs: 90_000
      }),
      /mongo write failed/
    );
  });

  it("closes the Mongo client on close()", async () => {
    const mongo = makeFakeMongo();
    const store = new MongoLeaseStore({
      uri: "mongodb://localhost",
      clientFactory: mongo.clientFactory
    });
    await store.read();
    assert.equal(mongo.closeCount, 0);
    await store.close();
    assert.equal(mongo.closeCount, 1);
  });
});

describe("SessionManager with MongoDB lease store", () => {
  function makeManager(dir, mongo) {
    const adapters = [];
    const mgr = new SessionManager({
      dir,
      lock: {
        store: "mongo",
        mongo: {
          uri: "mongodb://localhost:27017/leases",
          dbName: "sdk",
          collection: "sdk_process_leases",
          key: "manager",
          clientFactory: mongo.clientFactory
        },
        pollMs: 20
      },
      adapterFactory: (platform, sessionId, accountId) => {
        const adapter = new MemoryAdapter(platform, sessionId, accountId);
        adapters.push(adapter);
        return adapter;
      }
    });
    cleanup.push(() => mgr.shutdown());
    return { mgr, adapters };
  }

  it("coordinates ownership through the Mongo collection, not a local file", async () => {
    const mongo = makeFakeMongo();
    const dir = tmpDir();
    const a = makeManager(dir, mongo);
    await a.mgr.add({ platform: "telegram", accountId: "mongo", token: "t" });
    await a.mgr.start("telegram:mongo");
    assert.equal(a.mgr.getStatus("telegram:mongo"), "online");
    assert.equal(fs.existsSync(path.join(dir, PROCESS_LEASE_FILE)), false);

    // Another manager sees the same Mongo record and cannot take ownership.
    const b = makeManager(dir, mongo);
    await b.mgr.add({ platform: "telegram", accountId: "mongo", token: "t" });
    await assert.rejects(b.mgr.start("telegram:mongo"), /locked by another process/);
    assert.equal(b.mgr.getStatus("telegram:mongo"), "failed");

    // Stopping the owner releases the Mongo record; the standby takes over.
    const firstOwner = mongo.docs.get("manager").owner;
    assert.equal(mongo.docs.get("manager").epoch, 1);
    await a.mgr.stop("telegram:mongo");
    assert.equal(mongo.docs.get("manager").owner, null);
    assert.ok(await waitFor(() => b.mgr.getStatus("telegram:mongo") === "online", 1000));
    assert.equal(mongo.docs.get("manager").epoch, 2);
    assert.notEqual(mongo.docs.get("manager").owner, firstOwner);
    await b.mgr.stop("telegram:mongo");
  });
});
