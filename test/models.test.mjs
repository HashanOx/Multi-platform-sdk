import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PersistentStore } from "../dist/cjs/sdk/store.js";
import { FakeClock } from "../dist/cjs/sdk/clock.js";
import { defineModel, createModel, ModelValidationError } from "../dist/cjs/sdk/models.js";

const dirs = [];
function tmpDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hashan-model-"));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  while (dirs.length) {
    try {
      fs.rmSync(dirs.pop(), { recursive: true, force: true });
    } catch {}
  }
});

describe("TypedModel", () => {
  it("validates fields, applies defaults and returns defensive copies", async () => {
    const dir = tmpDir();
    const store = await PersistentStore.open({ url: path.join(dir, "models.json") });
    const Users = defineModel({
      name: "users",
      store,
      defaults: { active: true },
      schema: {
        name: { type: "string", required: true },
        xp: { type: "number", default: 0, min: 0 },
        role: { type: "string", default: "user", enum: ["user", "admin"] },
        born: { type: "date" }
      }
    });

    const created = Users.set("42", { name: "Ada", born: "2020-01-02" });
    assert.equal(created.name, "Ada");
    assert.equal(created.xp, 0);
    assert.equal(created.role, "user");
    assert.equal(created.active, true);
    assert.ok(created.born instanceof Date);
    assert.equal(Users.get("42").name, "Ada");

    const fetched = Users.get("42");
    fetched.xp = 999;
    assert.equal(Users.get("42").xp, 0, "mutating a returned record must not mutate the store");

    assert.throws(() => Users.set("bad", { xp: 1 }), /name is required/);
    assert.throws(() => Users.set("bad2", { name: "X", xp: -1 }), /xp must be >= 0/);
    assert.throws(() => Users.set("bad3", { name: 7 }), /name must be a string/);
    assert.throws(() => Users.set("bad4", { name: "X", role: "owner" }), /role must be one of/);
    assert.throws(() => Users.set("bad5", { name: "X", born: "nope" }), /born must be a valid date/);
    assert.throws(() => Users.set("bad6", { name: "X", xp: Infinity }), /finite number/);
    assert.throws(
      () => Users.set("bad7", { name: 7 }),
      (error) => error instanceof ModelValidationError
    );

    await store.flush();
    await store.close();
  });

  it("supports patch, update, query helpers, scopes and clear", async () => {
    const dir = tmpDir();
    const store = await PersistentStore.open({ url: path.join(dir, "query.json") });
    const Users = createModel({
      name: "users",
      store,
      schema: {
        name: { type: "string", required: true },
        xp: { type: "number", default: 0 },
        group: { type: "string", default: "none" }
      }
    });

    Users.set("u1", { name: "Ada", xp: 10, group: "a" });
    Users.set("u2", { name: "Bob", xp: 20, group: "b" });
    Users.patch("u1", { xp: 15 });
    Users.update("u2", (current) => ({ ...current, xp: current.xp + 5 }));
    assert.equal(Users.get("u1").xp, 15);
    assert.equal(Users.get("u2").xp, 25);
    assert.equal(Users.has("u1"), true);
    assert.equal(Users.has("missing"), false);
    assert.equal(Users.count(), 2);
    assert.deepEqual(Users.find((u) => u.name === "Bob").xp, 25);
    assert.equal(Users.filter((u) => u.xp >= 20).length, 1);
    assert.deepEqual(
      Users.entries().map(([id, value]) => [id, value.name]),
      [
        ["u1", "Ada"],
        ["u2", "Bob"]
      ]
    );

    const Group = Users.scope("group:a");
    Group.set("u1", { name: "Scoped Ada", xp: 99, group: "a" });
    assert.equal(Group.count(), 1);
    assert.equal(Group.get("u1").name, "Scoped Ada");
    assert.equal(Users.count(), 2, "scoped records must not leak into the parent model");
    assert.equal(Users.get("u1").name, "Ada");

    assert.equal(Users.delete("u1"), true);
    assert.equal(Users.delete("u1"), false);
    assert.equal(Users.clear(), 1);
    assert.equal(Group.count(), 1, "clearing the parent must not clear scoped data");
    assert.equal(Group.clear(), 1);
    assert.equal(Group.count(), 0);
    await store.close();
  });

  it("handles TTL expiry using a clock and prunes expired records", async () => {
    const dir = tmpDir();
    const store = await PersistentStore.open({ url: path.join(dir, "ttl.json") });
    const clock = new FakeClock(1_000_000);
    const Sessions = defineModel({
      name: "sessions",
      store,
      clock,
      ttlMs: 1000
    });
    Sessions.set("a", { ok: true });
    Sessions.set("b", { ok: true }, { ttlMs: 3000 });
    Sessions.set("c", { ok: true }, { ttlMs: 0 });
    assert.equal(Sessions.ttl("a"), 1000);
    assert.equal(Sessions.ttl("b"), 3000);
    assert.equal(Sessions.ttl("c"), undefined);

    clock.tick(1000);
    assert.equal(Sessions.get("a"), undefined);
    assert.equal(Sessions.get("b").ok, true);
    assert.equal(Sessions.get("c").ok, true);
    clock.tick(2000);
    assert.equal(Sessions.get("b"), undefined);
    assert.equal(Sessions.get("c").ok, true);
    assert.equal(Sessions.count(), 1);

    Sessions.set("d", { ok: true }, { ttlMs: 50 });
    clock.tick(50);
    assert.equal(Sessions.prune(), 1);
    assert.equal(Sessions.has("d"), false);
    await store.close();
  });

  it("migrates old versions and persists records across store reopen", async () => {
    const dir = tmpDir();
    const file = path.join(dir, "migrate.json");
    const store = await PersistentStore.open({ url: file });
    const V1 = defineModel({ name: "profiles", store, version: 1 });
    V1.set("p1", { count: 2 });
    await store.flush();
    await store.close();

    const store2 = await PersistentStore.open({ url: file });
    const V2 = store2.model({
      name: "profiles",
      version: 2,
      schema: { count: { type: "number", required: true }, v: { type: "number" } },
      migrate: (value, from, to) => ({ count: value.count * 10, v: to })
    });
    assert.deepEqual(V2.get("p1"), { count: 20, v: 2 });
    await store2.flush();
    const raw = store2.get("model:profiles:p1");
    assert.equal(raw.__sdkModel, 1);
    assert.equal(raw.version, 2);
    assert.deepEqual(raw.value, { count: 20, v: 2 });
    await store2.close();

    const store3 = await PersistentStore.open({ url: file });
    const V2b = defineModel({
      name: "profiles",
      store: store3,
      version: 2,
      schema: { count: { type: "number", required: true }, v: { type: "number" } }
    });
    assert.deepEqual(V2b.get("p1"), { count: 20, v: 2 });
    store3.close();
  });

  it("supports custom validators and rejects non-object values for schema models", async () => {
    const dir = tmpDir();
    const store = await PersistentStore.open({ url: path.join(dir, "custom.json") });
    const Items = defineModel({
      name: "items",
      store,
      schema: { label: { type: "string", required: true } },
      validate: (value) => ({ ...value, label: value.label.trim() })
    });
    assert.equal(Items.set("x", { label: "  hi  " }).label, "hi");
    assert.throws(() => Items.set("y", "not-an-object"), /value must be an object/);

    const Strict = defineModel({
      name: "strict",
      store,
      validate: (value) => {
        if (typeof value !== "number") throw new Error("number expected");
        return value;
      }
    });
    assert.equal(Strict.set("n", 5), 5);
    assert.throws(() => Strict.set("bad", "x"), /number expected/);
    assert.throws(() => Strict.patch("n", { a: 1 }), /patch requires an object/);
    await store.close();
  });
});
