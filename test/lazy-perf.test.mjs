import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { encryptString, decryptString } from "../dist/cjs/sdk/crypto.js";
import { createAuthState } from "../dist/cjs/lib/auth.js";

const require = createRequire(import.meta.url);
const tmpDirs = [];
function tmpDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hashan-lazy-"));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tmpDirs.length) {
    try {
      fs.rmSync(tmpDirs.pop(), { recursive: true, force: true });
    } catch {}
  }
});

const CACHE_PROBE = `
const names = ["@whiskeysockets/baileys", "sharp", "discord.js", "grammy", "node-cron"];
const loaded = () => {
  const keys = Object.keys(require.cache);
  const hasDep = (n) => keys.some((k) => k.includes("/node_modules/" + n + "/") || k.endsWith("/node_modules/" + n));
  const out = Object.fromEntries(names.map((n) => [n, hasDep(n)]));
  out["sdk/legacy"] = keys.some((k) => k.includes("/dist/cjs/legacy/"));
  out["sdk/tools"] = keys.some((k) => k.includes("/dist/cjs/tools/"));
  return out;
};
`;

function probe(script) {
  const res = spawnSync(process.execPath, ["-e", CACHE_PROBE + script], {
    encoding: "utf8",
    cwd: process.cwd()
  });
  assert.equal(res.status, 0, res.stderr);
  const line = res.stdout.trim().split("\n").pop();
  return JSON.parse(line);
}

describe("lazy dependency loading", () => {
  it("root entry does not load platform SDKs, legacy or tools", () => {
    const out = probe(`require("./dist/cjs/index.js"); console.log(JSON.stringify(loaded()));`);
    assert.equal(out["@whiskeysockets/baileys"], false);
    assert.equal(out["sharp"], false);
    assert.equal(out["discord.js"], false);
    assert.equal(out["grammy"], false);
    assert.equal(out["node-cron"], false);
    assert.equal(out["sdk/legacy"], false);
    assert.equal(out["sdk/tools"], false);
  });

  it("scheduler facade loads node-cron only on first access", () => {
    const before = probe(`require("./dist/cjs/index.js"); console.log(JSON.stringify(loaded()));`);
    assert.equal(before["node-cron"], false);
    const after = probe(`
      const sdk = require("./dist/cjs/index.js");
      const fn = typeof sdk.scheduler.schedule;
      console.log(JSON.stringify({ ...loaded(), fn }));
    `);
    assert.equal(after.fn, "function");
    assert.equal(after["node-cron"], true);
  });

  it("createBot path does not load any platform SDK or heavy dep", () => {
    const out = probe(`
      const { createBot } = require("./dist/cjs/sdk/bot.js");
      const bot = createBot({ sessions: { dir: "/tmp/hashan-lazy-unused" } });
      void bot.health();
      console.log(JSON.stringify(loaded()));
    `);
    assert.deepEqual(out, {
      "@whiskeysockets/baileys": false,
      sharp: false,
      "discord.js": false,
      grammy: false,
      "node-cron": false,
      "sdk/legacy": false,
      "sdk/tools": false
    });
  });

  it("root feature facades load platform/tool modules only on first access", () => {
    const before = probe(`require("./dist/cjs/index.js"); console.log(JSON.stringify(loaded()));`);
    assert.equal(before["sdk/legacy"], false);
    assert.equal(before["sdk/tools"], false);
    assert.equal(before.grammy, false);

    const telegram = probe(`
      const root = require("./dist/cjs/index.js");
      void root.telegram.Esc;
      console.log(JSON.stringify(loaded()));
    `);
    assert.equal(telegram.grammy, true);
    assert.equal(telegram["sdk/legacy"], false);

    const tools = probe(`
      const root = require("./dist/cjs/index.js");
      void root.cards.welcome;
      console.log(JSON.stringify(loaded()));
    `);
    assert.equal(tools["sdk/tools"], true);
    assert.equal(tools["sdk/legacy"], false);
  });

  it("lazily-loaded senders, cards and converter still work", async () => {
    // Senders and the shared WhatsApp converter live in the legacy compatibility
    // layer; cards are an optional tool.
    const legacy = require("../dist/cjs/legacy/index.js");
    const { cards } = require("../dist/cjs/tools/index.js");
    assert.equal(legacy.default.Config.prefix, legacy.Config.prefix);

    // Baileys-backed sender
    const relayed = [];
    const fakeSock = { relayMessage: async (jid, content) => relayed.push([jid, content]) };
    await legacy.senders.copyNForward(
      fakeSock,
      "123@s.whatsapp.net",
      { key: { id: "ABC" }, message: { conversation: "hello" } },
      false
    );
    assert.equal(relayed.length, 1);
    assert.equal(relayed[0][1].conversation, "hello");

    // sharp-backed cards + converter.resize
    const png = await cards.welcome("Ada", "Devs", 3);
    assert.ok(Buffer.isBuffer(png) && png.length > 500);
    assert.equal(png[0], 0x89);
    assert.equal(png[1], 0x50); // PNG magic
    const resized = await legacy.common.converter.resize(png, 80, 80);
    assert.ok(Buffer.isBuffer(resized) && resized.length > 100);

    // Same modules through the modern root lazy facades.
    const root = require("../dist/cjs/index.js");
    assert.equal(typeof root.senders.copyNForward, "function");
    assert.equal(typeof root.cards.welcome, "function");
    const png2 = await root.cards.welcome("Ada", "Devs", 3);
    assert.ok(Buffer.isBuffer(png2) && png2.length > 500);
  });
});

describe("crypto key cache correctness", () => {
  it("handles more distinct keys than the cache holds (LRU eviction)", () => {
    const payloads = [];
    for (let i = 0; i < 12; i++) {
      const enc = encryptString("payload-" + i, "key-" + i);
      assert.equal(decryptString(enc, "key-" + i), "payload-" + i);
      payloads.push(enc);
    }
    // key-0 was evicted from the cache — must still derive and decrypt correctly
    assert.equal(decryptString(payloads[0], "key-0"), "payload-0");
    // wrong key still fails after cache hit/miss cycles
    assert.throws(() => decryptString(payloads[0], "key-1"), /decrypt/i);
  });
});

describe("coalesced auth persistence", () => {
  it("persists all concurrent key updates (plain and encrypted)", async () => {
    const dir = tmpDir();

    // Plain
    const plainFile = path.join(dir, "auth.json");
    const a = await createAuthState(plainFile, "auth");
    const ids = Array.from({ length: 25 }, (_, i) => "k" + i);
    await Promise.all(ids.map((id, i) => a.state.keys.set({ "pre-key": { [id]: { priv: "p" + i } } })));
    const b = await createAuthState(plainFile, "auth");
    const plainKeys = await b.state.keys.get("pre-key", ids);
    for (let i = 0; i < ids.length; i++) {
      assert.equal(plainKeys[ids[i]].priv, "p" + i, "missing plain key " + ids[i]);
    }

    // Encrypted
    const encFile = path.join(dir, "auth.enc.json");
    const c = await createAuthState(encFile, "auth", { key: "secret" });
    await Promise.all(ids.map((id, i) => c.state.keys.set({ "pre-key": { [id]: { priv: "q" + i } } })));
    const raw = fs.readFileSync(encFile, "utf8");
    assert.match(raw, /encrypted/);
    assert.ok(!raw.includes('"q24"'));
    const d = await createAuthState(encFile, "auth", { key: "secret" });
    const encKeys = await d.state.keys.get("pre-key", ids);
    assert.equal(encKeys.k0.priv, "q0");
    assert.equal(encKeys.k24.priv, "q24");
  });

  it("awaited single updates land on disk immediately", async () => {
    const dir = tmpDir();
    const file = path.join(dir, "auth.json");
    const a = await createAuthState(file, "auth", { key: "k" });
    await a.state.keys.set({ session: { s1: { token: "xyz" } } });
    const b = await createAuthState(file, "auth", { key: "k" });
    const got = await b.state.keys.get("session", ["s1"]);
    assert.equal(got.s1.token, "xyz");
  });
});
