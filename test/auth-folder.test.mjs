import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const loader = require("../dist/cjs/sdk/loader.js");
const { createFolderAuthState, AuthFileCorruptError } = require("../dist/cjs/lib/auth.js");
const origNeed = loader.need;
const cleanup = [];

afterEach(() => {
  loader.need = origNeed;
  while (cleanup.length) {
    try {
      cleanup.pop()();
    } catch {}
  }
});

function stubBaileys(overrides = {}) {
  const fake = {
    initAuthCreds: () => ({ registered: false, me: null }),
    BufferJSON: { replacer: (_k, v) => v, reviver: (_k, v) => v },
    proto: { Message: { AppStateSyncKeyData: { fromObject: (v) => ({ converted: true, ...v }) } } },
    ...overrides
  };
  loader.need = (id) => (id === "baileys" || id === "@whiskeysockets/baileys" ? fake : origNeed(id));
  return fake;
}

function tmpFolder() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hashan-auth-folder-"));
  cleanup.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

describe("folder auth state", () => {
  it("persists creds and keys in the Baileys multi-file layout", async () => {
    stubBaileys();
    const folder = tmpFolder();
    const auth = await createFolderAuthState(folder);
    assert.deepEqual(auth.state.creds, { registered: false, me: null });
    assert.equal(fs.existsSync(path.join(folder, "creds.json")), false);

    auth.state.creds.registered = true;
    auth.state.creds.me = { id: "me@s.whatsapp.net" };
    await auth.saveCreds();
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(folder, "creds.json"), "utf8")), {
      registered: true,
      me: { id: "me@s.whatsapp.net" }
    });

    await auth.state.keys.set({
      session: { "a/b:c": { x: 1 }, other: { y: 2 } },
      "app-state-sync-key": { k1: { keyData: 1 } }
    });
    assert.ok(fs.existsSync(path.join(folder, "session-a__b-c.json")));
    assert.deepEqual(await auth.state.keys.get("session", ["a/b:c", "missing"]), { "a/b:c": { x: 1 } });
    assert.deepEqual(await auth.state.keys.get("app-state-sync-key", ["k1"]), {
      k1: { converted: true, keyData: 1 }
    });

    await auth.state.keys.set({ session: { "a/b:c": null } });
    assert.equal(fs.existsSync(path.join(folder, "session-a__b-c.json")), false);

    await auth.clear();
    assert.deepEqual(auth.state.creds, { registered: false, me: null });
    assert.equal(fs.existsSync(path.join(folder, "creds.json")), true);
    assert.equal(fs.existsSync(path.join(folder, "app-state-sync-key-k1.json")), false);
  });

  it("loads existing session folders and recovers from .bak files", async () => {
    const folder = tmpFolder();
    fs.writeFileSync(
      path.join(folder, "creds.json"),
      JSON.stringify({ registered: true, me: { id: "old@s.whatsapp.net" } })
    );
    fs.writeFileSync(path.join(folder, "pre-key-1.json"), JSON.stringify({ key: "abc" }));
    stubBaileys();

    const auth = await createFolderAuthState(folder);
    assert.equal(auth.state.creds.registered, true);
    assert.deepEqual(await auth.state.keys.get("pre-key", ["1"]), { 1: { key: "abc" } });

    // Saving rotates the previous creds file to creds.json.bak.
    await auth.saveCreds();
    assert.equal(fs.existsSync(path.join(folder, "creds.json.bak")), true);
    fs.writeFileSync(path.join(folder, "creds.json"), "{corrupt");

    const recovered = await createFolderAuthState(folder);
    assert.deepEqual(recovered.state.creds.me, { id: "old@s.whatsapp.net" });

    fs.writeFileSync(path.join(folder, "creds.json.bak"), "{also bad");
    await assert.rejects(
      () => createFolderAuthState(folder),
      (err) =>
        err instanceof AuthFileCorruptError &&
        /corrupt or unreadable/.test(err.message) &&
        err.path.endsWith("creds.json") &&
        err.cause instanceof SyntaxError
    );
  });

  it("rejects non-directory paths and missing Baileys auth helpers", async () => {
    const base = tmpFolder();
    const file = path.join(base, "not-a-dir");
    fs.writeFileSync(file, "x");
    stubBaileys();
    await assert.rejects(() => createFolderAuthState(file), /not a directory/);

    stubBaileys({ initAuthCreds: undefined });
    await assert.rejects(() => createFolderAuthState(path.join(base, "x")), /auth helpers are not available/);
  });
});
