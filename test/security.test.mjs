import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  isEncrypted,
  encryptString,
  decryptString,
  encryptJSON,
  decryptJSON,
  resolveEncryptionKey
} from "../dist/cjs/sdk/crypto.js";
import { PersistentStore, openStore } from "../dist/cjs/sdk/store.js";
import { SessionManager } from "../dist/cjs/sdk/session-manager.js";
import { createAuthState } from "../dist/cjs/lib/auth.js";

const tmpDirs = [];
function tmpDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hashan-security-"));
  tmpDirs.push(dir);
  return dir;
}

const BOT_INFO = {
  id: 1,
  is_bot: true,
  first_name: "Test",
  username: "test_bot",
  can_join_groups: true,
  can_read_all_group_messages: false,
  supports_inline_queries: false
};

const origEnv = process.env.SDK_SESSION_KEY;

afterEach(() => {
  while (tmpDirs.length) {
    try {
      fs.rmSync(tmpDirs.pop(), { recursive: true, force: true });
    } catch {}
  }
  if (origEnv === undefined) delete process.env.SDK_SESSION_KEY;
  else process.env.SDK_SESSION_KEY = origEnv;
});

describe("crypto", () => {
  it("round-trips strings and JSON and detects tampering", () => {
    const enc = encryptString("hello secret", "passphrase");
    assert.equal(isEncrypted(enc), true);
    assert.ok(!enc.includes("hello secret"));
    assert.equal(decryptString(enc, "passphrase"), "hello secret");
    assert.equal(decryptString("plain", "passphrase"), "plain");
    assert.equal(isEncrypted("plain"), false);

    // Random IV: same input → different ciphertext
    assert.notEqual(encryptString("same", "k"), encryptString("same", "k"));

    // Tampered ciphertext fails auth
    const tampered = enc.slice(0, -2) + (enc.endsWith("AA") ? "BB" : "AA");
    assert.throws(() => decryptString(tampered, "passphrase"), /decrypt/i);

    // Wrong key fails
    assert.throws(() => decryptString(enc, "wrong"), /decrypt|key/i);
    // Missing key fails with a clear message
    assert.throws(() => decryptString(enc, null), /encrypted/i);

    // JSON helpers
    const j = encryptJSON({ a: 1, b: [2, 3] }, "k");
    assert.deepEqual(decryptJSON(j, "k"), { a: 1, b: [2, 3] });
  });

  it("resolveEncryptionKey honours explicit setting and env", () => {
    delete process.env.SDK_SESSION_KEY;
    assert.equal(resolveEncryptionKey(undefined), null);
    assert.equal(resolveEncryptionKey("explicit"), "explicit");
    assert.equal(resolveEncryptionKey({ key: "objkey" }), "objkey");
    assert.equal(resolveEncryptionKey(false), null);
    process.env.SDK_SESSION_KEY = "from-env";
    assert.equal(resolveEncryptionKey(undefined), "from-env");
    assert.equal(resolveEncryptionKey(true), "from-env");
    assert.equal(resolveEncryptionKey({ key: "objkey" }), "objkey");
    assert.equal(resolveEncryptionKey(false), null);
  });
});

describe("PersistentStore", () => {
  it("persists values across instances and supports namespacing", async () => {
    const dir = tmpDir();
    const file = path.join(dir, "store.json");
    const store = await PersistentStore.open({ url: file });
    store.set("a", { x: 1 });
    store.set("b", 2);
    store.set("job:one", { expr: "* * * * *" });
    await store.flush();

    const reopened = await PersistentStore.open({ url: file });
    assert.deepEqual(reopened.get("a"), { x: 1 });
    assert.equal(reopened.get("b"), 2);
    assert.deepEqual(reopened.keys(), ["a", "b", "job:one"]);
    assert.deepEqual(reopened.keys("job:"), ["job:one"]);
    assert.deepEqual(reopened.entries("job:"), [["job:one", { expr: "* * * * *" }]]);
    assert.deepEqual(reopened.snapshot(), { a: { x: 1 }, b: 2, "job:one": { expr: "* * * * *" } });

    assert.equal(reopened.delete("a"), true);
    assert.equal(reopened.delete("a"), false);
    await reopened.flush();

    const third = await PersistentStore.open({ url: file });
    assert.equal(third.has("a"), false);
    assert.equal(third.get("b"), 2);
    await third.close();

    const viaHelper = await openStore(third);
    assert.equal(viaHelper, third);
  });

  it("surfaces background write failures via onError and flush/close", async () => {
    let fail = true;
    let closed = false;
    const errors = [];
    const driver = {
      fetch: async () => ({}),
      save: async () => {
        if (fail) throw new Error("disk full");
      },
      close: async () => {
        closed = true;
      }
    };
    const store = await PersistentStore.open({ driver, onError: (error) => errors.push(error) });
    store.set("a", 1);
    await assert.rejects(() => store.flush(), /disk full/);
    assert.equal(errors.length, 1);
    assert.match(String(errors[0].message), /disk full/);

    // A later successful write clears the error.
    fail = false;
    store.set("a", 2);
    await store.flush();
    assert.equal(errors.length, 1);

    fail = true;
    store.set("a", 3);
    await assert.rejects(() => store.close(), /disk full/);
    assert.equal(closed, true);
  });
});

describe("session metadata encryption", () => {
  it("encrypts session.json and recovers sessions with the right key", async () => {
    const dir = tmpDir();
    const m1 = new SessionManager({ dir, encryption: { key: "k1" } });
    await m1.add({
      platform: "telegram",
      accountId: "main",
      token: "super-secret-token",
      mode: "webhook",
      botInfo: BOT_INFO
    });

    const metaFile = path.join(dir, "telegram", "main", "session.json");
    const raw = fs.readFileSync(metaFile, "utf8");
    assert.equal(isEncrypted(raw), true);
    assert.ok(!raw.includes("super-secret-token"));
    assert.ok(!raw.includes("super-secret"));
    assert.equal(fs.statSync(metaFile).mode & 0o777, 0o600);

    // Same key → recover restores the session (webhook mode + botInfo means no network)
    const m2 = new SessionManager({ dir, encryption: { key: "k1" } });
    const rec = await m2.recover();
    assert.deepEqual(rec.recovered, ["telegram:main"]);
    assert.equal(m2.getStatus("telegram:main"), "online");
    await m2.shutdown();

    // Wrong key → session cannot be read (no crash, no recovery)
    const m3 = new SessionManager({ dir, encryption: { key: "wrong-key" } });
    const rec3 = await m3.recover();
    assert.deepEqual(rec3.recovered, []);

    // No key → session cannot be read
    delete process.env.SDK_SESSION_KEY;
    const m4 = new SessionManager({ dir, encryption: false });
    const rec4 = await m4.recover();
    assert.deepEqual(rec4.recovered, []);
  });

  it("uses SDK_SESSION_KEY from the environment by default", async () => {
    const dir = tmpDir();
    process.env.SDK_SESSION_KEY = "env-pass";
    const m1 = new SessionManager({ dir });
    await m1.add({
      platform: "telegram",
      accountId: "env",
      token: "env-token",
      mode: "webhook",
      botInfo: BOT_INFO
    });
    const raw = fs.readFileSync(path.join(dir, "telegram", "env", "session.json"), "utf8");
    assert.equal(isEncrypted(raw), true);

    const m2 = new SessionManager({ dir });
    const rec = await m2.recover();
    assert.deepEqual(rec.recovered, ["telegram:env"]);
    await m2.shutdown();
  });
});

describe("WhatsApp auth state encryption", () => {
  it("encrypts auth.enc.json and restores creds + keys", async () => {
    const dir = tmpDir();
    const file = path.join(dir, "auth.enc.json");
    const a1 = await createAuthState(file, "auth", { key: "auth-key" });
    const registrationId = a1.creds.registrationId;
    await a1.state.keys.set({ "pre-key": { 1: { private: "secret-private-key" } } });

    const text = fs.readFileSync(file, "utf8");
    assert.match(text, /encrypted/);
    assert.ok(!text.includes("secret-private-key"));

    const a2 = await createAuthState(file, "auth", { key: "auth-key" });
    assert.equal(a2.creds.registrationId, registrationId);
    const keys = await a2.state.keys.get("pre-key", ["1"]);
    assert.equal(keys["1"].private, "secret-private-key");

    await assert.rejects(() => createAuthState(file, "auth", { key: "wrong-key" }), /decrypt/i);
    delete process.env.SDK_SESSION_KEY;
    await assert.rejects(() => createAuthState(file, "auth", { key: false }), /encrypted/i);
  });

  it("refuses to overwrite corrupt auth data", async () => {
    const dir = tmpDir();
    const file = path.join(dir, "corrupt.json");
    fs.writeFileSync(file, "{bad json");
    await assert.rejects(() => createAuthState(file, "auth"), /Corrupt database/);
    assert.equal(fs.readFileSync(file, "utf8"), "{bad json");
  });
});
