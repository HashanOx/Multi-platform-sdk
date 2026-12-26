import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import os from "node:os";
import fs from "node:fs";
import { createRequire } from "node:module";
import { Database } from "../dist/cjs/lib/database.js";
import { PersistentStore } from "../dist/cjs/sdk/store.js";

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

function patchNeed(map) {
  loader.need = (id) => (Object.prototype.hasOwnProperty.call(map, id) ? map[id] : origNeed(id));
}

function tmpDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hashan-dbinc-"));
  cleanup.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function txOnly(ops) {
  return ops.filter((o) => !["BEGIN", "COMMIT", "ROLLBACK"].includes(o[0]));
}

const tick = () => new Promise((r) => setTimeout(r, 0));

function fakeSqlite(ops) {
  const rowsByFile = new Map();
  return class FakeSqlite {
    constructor(file) {
      if (!rowsByFile.has(file)) rowsByFile.set(file, new Map());
      this.rows = rowsByFile.get(file);
    }
    exec(sql) {
      if (!/CREATE TABLE/i.test(sql)) throw new Error("unexpected exec: " + sql);
    }
    prepare(sql) {
      const rows = this.rows;
      if (/^SELECT key, value FROM kv$/i.test(sql)) {
        return { all: () => [...rows.entries()].map(([key, value]) => ({ key, value })) };
      }
      if (/^INSERT INTO kv/i.test(sql)) {
        return {
          run: (key, value) => {
            ops.push(["upsert", key]);
            rows.set(key, value);
          }
        };
      }
      if (/^DELETE FROM kv WHERE key = \?$/i.test(sql)) {
        return {
          run: (key) => {
            ops.push(["delete", key]);
            rows.delete(key);
          }
        };
      }
      if (/^DELETE FROM kv$/i.test(sql)) {
        return {
          run: () => {
            ops.push(["delete-all"]);
            rows.clear();
          }
        };
      }
      throw new Error("unexpected sql: " + sql);
    }
    transaction(fn) {
      const rows = this.rows;
      return () => {
        const snap = new Map(rows);
        try {
          return fn();
        } catch (e) {
          rows.clear();
          for (const [k, v] of snap) rows.set(k, v);
          throw e;
        }
      };
    }
    close() {}
  };
}

describe("incremental database saves", () => {
  it("sqlite writes only changed/removed keys after a baseline and deletes stale rows", async () => {
    const ops = [];
    patchNeed({ "better-sqlite3": fakeSqlite(ops) });
    const file = path.join(tmpDir(), "inc.db");
    const { database } = Database.create("sqlite://" + file, "inc");
    cleanup.push(() => Database.close({ database, session: null }));

    assert.deepEqual(await database.fetch(), {});
    ops.length = 0;
    await database.save({ a: 1, b: 2 });
    // No baseline before fetch? fetch() gave an empty baseline, so this is incremental (not DELETE FROM kv).
    assert.deepEqual(txOnly(ops), [
      ["upsert", "a"],
      ["upsert", "b"]
    ]);

    ops.length = 0;
    await database.save({ a: 1, b: 2, c: 3 });
    assert.deepEqual(txOnly(ops), [["upsert", "c"]]);

    ops.length = 0;
    await database.save({ a: 1 });
    assert.deepEqual(txOnly(ops).sort(), [
      ["delete", "b"],
      ["delete", "c"]
    ]);

    ops.length = 0;
    await database.save({ a: 1 });
    assert.deepEqual(txOnly(ops), [], "unchanged snapshot should not touch the table");
    assert.deepEqual(await database.fetch(), { a: 1 });
  });

  it("sqlite falls back to a full replace when saving before fetch()", async () => {
    const ops = [];
    patchNeed({ "better-sqlite3": fakeSqlite(ops) });
    const file = path.join(tmpDir(), "fresh.db");
    const { database } = Database.create("sqlite://" + file, "fresh");
    cleanup.push(() => Database.close({ database, session: null }));

    await database.save({ x: 1, y: 2 });
    assert.deepEqual(txOnly(ops), [["delete-all"], ["upsert", "x"], ["upsert", "y"]]);
    ops.length = 0;
    await database.save({ x: 1 });
    assert.deepEqual(txOnly(ops), [["delete", "y"]]);
  });

  it("sqlite removes corrupt rows on the next save", async () => {
    const ops = [];
    const cls = fakeSqlite(ops);
    const file = path.join(tmpDir(), "corrupt.db");
    // Pre-seed a corrupt value for key "bad".
    const instance = new cls(file);
    instance.rows.set("bad", "{not json");
    instance.rows.set("ok", "1");
    instance.close();

    patchNeed({ "better-sqlite3": cls });
    const { database } = Database.create("sqlite://" + file, "corrupt");
    cleanup.push(() => Database.close({ database, session: null }));
    assert.deepEqual(await database.fetch(), { ok: 1 });
    ops.length = 0;
    await database.save({ ok: 1 });
    assert.deepEqual(txOnly(ops), [["delete", "bad"]]);
  });

  it("redis uses hset/hdel on changed fields instead of deleting the whole hash", async () => {
    const hashes = new Map();
    const ops = [];
    class FakeRedis {
      on() {}
      async hgetall(key) {
        return Object.fromEntries(hashes.get(key) || new Map());
      }
      multi() {
        const queued = [];
        const api = {
          del(key) {
            queued.push(() => {
              ops.push(["del", key]);
              hashes.delete(key);
            });
            return api;
          },
          hset(key, obj) {
            queued.push(() => {
              ops.push(["hset", Object.keys(obj).sort()]);
              const h = hashes.get(key) || new Map();
              hashes.set(key, h);
              for (const [f, v] of Object.entries(obj)) h.set(f, v);
            });
            return api;
          },
          hdel(key, ...fields) {
            queued.push(() => {
              ops.push(["hdel", fields.slice().sort()]);
              const h = hashes.get(key);
              if (h) for (const f of fields) h.delete(f);
            });
            return api;
          },
          async exec() {
            for (const fn of queued) fn();
            return [];
          }
        };
        return api;
      }
      async quit() {}
    }
    patchNeed({ ioredis: FakeRedis });
    const url = "redis://incremental-test-" + Math.random() + "/0";
    hashes.set("sdk:inc", new Map([["a", "1"]]));
    const { database } = Database.create(url, "inc");
    cleanup.push(() => Database.close({ database, session: null }));

    assert.deepEqual(await database.fetch(), { a: 1 });
    ops.length = 0;
    await database.save({ a: 1, b: 2 });
    assert.deepEqual(ops, [["hset", ["b"]]]);
    ops.length = 0;
    await database.save({ b: 2 });
    assert.deepEqual(ops, [["hdel", ["a"]]]);
    ops.length = 0;
    await database.save({ b: 2 });
    assert.deepEqual(ops, []);
    assert.deepEqual(await database.fetch(), { b: 2 });
  });

  it("postgres upserts and deletes only changed rows", async () => {
    const ops = [];
    const rows = new Map();
    const exec = async (sql, params = []) => {
      const s = String(sql);
      if (/^CREATE TABLE IF NOT EXISTS/i.test(s)) return { rows: [] };
      if (/^SELECT key, value FROM/i.test(s)) {
        return { rows: [...rows.entries()].map(([key, value]) => ({ key, value })) };
      }
      if (/^(BEGIN|COMMIT|ROLLBACK)$/i.test(s)) {
        ops.push([s.toUpperCase()]);
        return { rows: [] };
      }
      if (/^DELETE FROM \S+$/i.test(s)) {
        ops.push(["delete-all"]);
        rows.clear();
        return { rows: [] };
      }
      if (/^DELETE FROM \S+ WHERE key = \$1$/i.test(s)) {
        ops.push(["delete", params[0]]);
        rows.delete(params[0]);
        return { rows: [] };
      }
      if (/^INSERT INTO .* ON CONFLICT \(key\) DO UPDATE SET value = EXCLUDED\.value$/i.test(s)) {
        ops.push(["upsert", params[0], params[1]]);
        rows.set(params[0], params[1]);
        return { rows: [] };
      }
      throw new Error("unexpected pg sql: " + s);
    };
    class Pool {
      async query(sql, params) {
        return exec(sql, params);
      }
      async connect() {
        return { query: exec, release() {} };
      }
      async end() {}
    }
    patchNeed({ pg: { Pool } });
    const url = "postgres://user:pass@localhost/incremental_" + Math.random();
    rows.set("a", "1");
    rows.set("b", "2");
    const { database } = Database.create(url, "inc");
    cleanup.push(() => Database.close({ database, session: null }));

    assert.deepEqual(await database.fetch(), { a: 1, b: 2 });
    ops.length = 0;
    await database.save({ a: 1, b: 3, c: 4 });
    assert.deepEqual(txOnly(ops), [
      ["upsert", "b", "3"],
      ["upsert", "c", "4"]
    ]);
    ops.length = 0;
    await database.save({ b: 3 });
    assert.deepEqual(txOnly(ops), [
      ["delete", "a"],
      ["delete", "c"]
    ]);
    assert.deepEqual(await database.fetch(), { b: 3 });
  });

  it("mysql upserts and deletes only changed rows", async () => {
    const ops = [];
    const rows = new Map();
    const exec = async (sql, params = []) => {
      const s = String(sql);
      if (/^CREATE TABLE IF NOT EXISTS/i.test(s)) return [{}];
      if (/^SELECT .* FROM/i.test(s)) {
        return [[...rows.entries()].map(([key, value]) => ({ key, value }))];
      }
      if (/^DELETE FROM `\w+`$/i.test(s)) {
        ops.push(["delete-all"]);
        rows.clear();
        return [{}];
      }
      if (/^DELETE FROM `\w+` WHERE `key` = \?$/i.test(s)) {
        ops.push(["delete", params[0]]);
        rows.delete(params[0]);
        return [{}];
      }
      if (/^INSERT INTO `\w+` .* ON DUPLICATE KEY UPDATE/i.test(s)) {
        ops.push(["upsert", params[0], params[1]]);
        rows.set(params[0], params[1]);
        return [{}];
      }
      throw new Error("unexpected mysql sql: " + s);
    };
    const pool = {
      query: exec,
      async getConnection() {
        return {
          async beginTransaction() {
            ops.push(["BEGIN"]);
          },
          query: exec,
          async commit() {
            ops.push(["COMMIT"]);
          },
          async rollback() {},
          release() {}
        };
      },
      async end() {}
    };
    patchNeed({
      "mysql2/promise": {
        async createPool() {
          return pool;
        }
      }
    });
    const url = "mysql://user:pass@localhost/" + Math.random();
    rows.set("a", "1");
    const { database } = Database.create(url, "inc");
    cleanup.push(() => Database.close({ database, session: null }));

    assert.deepEqual(await database.fetch(), { a: 1 });
    ops.length = 0;
    await database.save({ a: 1, b: 2 });
    assert.deepEqual(txOnly(ops), [["upsert", "b", "2"]]);
    ops.length = 0;
    await database.save({ b: 2 });
    assert.deepEqual(txOnly(ops), [["delete", "a"]]);
    assert.deepEqual(await database.fetch(), { b: 2 });
  });

  it("mongodb deletes removed keys and bulk-writes only changed docs", async () => {
    const ops = [];
    const docs = new Map();
    const coll = {
      find: () => ({
        toArray: async () => [...docs.entries()].map(([key, value]) => ({ key, value }))
      }),
      async deleteMany(filter) {
        const f = (filter && filter.key) || {};
        if (Array.isArray(f.$nin)) {
          const keep = new Set(f.$nin);
          for (const k of [...docs.keys()]) if (!keep.has(k)) docs.delete(k);
          ops.push(["delete-nin", f.$nin.slice().sort()]);
        } else if (Array.isArray(f.$in)) {
          for (const k of f.$in) docs.delete(k);
          ops.push(["delete-in", f.$in.slice().sort()]);
        }
        return {};
      },
      async bulkWrite(list) {
        for (const op of list) {
          const k = op.updateOne.filter.key;
          docs.set(k, op.updateOne.update.$set.value);
          ops.push(["upsert", k]);
        }
        return {};
      }
    };
    class MongoClient {
      async connect() {}
      db() {
        return { collection: () => coll };
      }
      async close() {}
    }
    patchNeed({ mongodb: { MongoClient } });
    const url = "mongodb://localhost/incremental_" + Math.random();
    docs.set("a", "1");
    docs.set("b", "2");
    const { database } = Database.create(url, "inc");
    cleanup.push(() => Database.close({ database, session: null }));

    assert.deepEqual(await database.fetch(), { a: 1, b: 2 });
    ops.length = 0;
    await database.save({ a: 1, b: 3, c: 4 });
    assert.deepEqual(ops, [
      ["upsert", "b"],
      ["upsert", "c"]
    ]);
    ops.length = 0;
    await database.save({ c: 4 });
    assert.deepEqual(ops, [["delete-in", ["a", "b"]]]);
    assert.deepEqual(await database.fetch(), { c: 4 });
  });
});

describe("PersistentStore write coalescing", () => {
  it("collapses sets made during an in-flight save into one follow-up write", async () => {
    const pending = [];
    const driver = {
      fetch: async () => ({}),
      save: (data) => new Promise((resolve, reject) => pending.push({ data: { ...data }, resolve, reject }))
    };
    const store = await PersistentStore.open({ driver });
    cleanup.push(() => store.close());

    store.set("a", 1);
    await tick();
    assert.equal(pending.length, 1);
    assert.deepEqual(pending[0].data, { a: 1 });

    // Writes during the in-flight save coalesce into a single follow-up snapshot.
    store.set("b", 2);
    store.set("c", 3);
    store.set("d", 4);
    assert.equal(pending.length, 1);
    pending[0].resolve();
    await tick();
    assert.equal(pending.length, 2);
    assert.deepEqual(pending[1].data, { a: 1, b: 2, c: 3, d: 4 });
    pending[1].resolve();
    await tick();

    // flush() waits for an in-flight save and clears cleanly afterwards.
    store.set("e", 5);
    await tick();
    assert.equal(pending.length, 3);
    let flushed = false;
    const p = store.flush().then(() => {
      flushed = true;
    });
    await tick();
    assert.equal(flushed, false);
    pending[2].resolve();
    await p;
    assert.equal(flushed, true);
  });
});
