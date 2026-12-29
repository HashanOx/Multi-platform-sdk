import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough, Readable } from "node:stream";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { resolveEncryptionKey } = require("../dist/cjs/sdk/crypto.js");
const { PersistentStore } = require("../dist/cjs/sdk/store.js");
const { createFolderAuthState } = require("../dist/cjs/lib/auth.js");
const { smsg } = require("../dist/cjs/lib/serialize.js");
const { Queue } = require("../dist/cjs/sdk/common/queue.js");
const { CommandRegistry } = require("../dist/cjs/sdk/commands/registry.js");
const { shouldProxy } = require("../dist/cjs/sdk/common/proxy.js");
const { parseSessionId } = require("../dist/cjs/sdk/session-types.js");
const { readRequestBody, WebhookServer } = require("../dist/cjs/sdk/webhook.js");
const { createModel, ModelValidationError } = require("../dist/cjs/sdk/models.js");
const { isOptOutMessage } = require("../dist/cjs/sdk/broadcast.js");
const { SessionManager } = require("../dist/cjs/sdk/session-manager.js");
const { createTestBot } = require("../dist/cjs/sdk/testing.js");
const { HashanBot, AkanoBot, createBot } = require("../dist/cjs/sdk/bot.js");
const senders = require("../dist/cjs/sdk/senders.js");

const cleanup = [];
const savedEnv = {
  SDK_SESSION_KEY: process.env.SDK_SESSION_KEY,
  NO_PROXY: process.env.NO_PROXY
};
afterEach(async () => {
  while (cleanup.length) {
    try {
      await cleanup.pop()();
    } catch {}
  }
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

function tmpDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hashan-bulletproof-"));
  cleanup.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

describe("encryption configuration", () => {
  it("fails closed when encryption is requested without a key", () => {
    delete process.env.SDK_SESSION_KEY;
    assert.throws(() => resolveEncryptionKey(true), /no encryption key is configured/);
    assert.throws(() => resolveEncryptionKey({ key: true }), /no encryption key is configured/);
    assert.equal(resolveEncryptionKey(false), null);
    assert.equal(resolveEncryptionKey({ key: "" }), null);
    process.env.SDK_SESSION_KEY = "secret-key";
    assert.equal(resolveEncryptionKey(true), "secret-key");
    assert.equal(resolveEncryptionKey({ key: true }), "secret-key");
  });
});

describe("proxy NO_PROXY matching", () => {
  it("escapes regex metacharacters in wildcard entries", () => {
    process.env.NO_PROXY = "a*+b";
    assert.equal(shouldProxy("https://aab/"), true);
    assert.equal(shouldProxy("https://aa+b/"), false);
    process.env.NO_PROXY = "foo(*";
    assert.equal(shouldProxy("https://foo.example/x"), true);
  });
});

describe("PersistentStore safety", () => {
  it("handles prototype-like keys and rejects writes after close", async () => {
    const initial = JSON.parse('{"__proto__":{"polluted":true},"ok":1}');
    const store = new PersistentStore(undefined, initial);
    assert.equal(store.get("__proto__").polluted, true);
    assert.equal(store.get("ok"), 1);
    assert.equal(Object.prototype.polluted, undefined);
    store.set("__proto__", { safe: true });
    assert.equal(store.get("__proto__").safe, true);
    assert.equal(Object.prototype.safe, undefined);
    const snap = store.snapshot();
    assert.equal(Object.prototype.hasOwnProperty.call(snap, "__proto__"), true);
    assert.deepEqual(snap.__proto__, { safe: true });

    await store.close();
    await store.close();
    assert.throws(() => store.set("x", 1), /PersistentStore is closed/);
    assert.throws(() => store.delete("x"), /PersistentStore is closed/);
  });
});

describe("folder auth state", () => {
  it("does not overwrite a valid backup when saving over corrupt creds", async () => {
    const folder = tmpDir();
    const state = {
      creds: { registered: true, me: { id: "1@s.whatsapp.net" } },
      keys: { get: async () => ({}), set: async () => {} }
    };
    const fakeBaileys = {
      initAuthCreds: () => ({ registered: false }),
      BufferJSON: { replacer: (k, v) => v, reviver: (k, v) => v }
    };
    const auth = await createFolderAuthState(folder, fakeBaileys);
    auth.state.creds = state.creds;
    await auth.saveCreds();
    await auth.saveCreds();
    assert.equal(fs.existsSync(path.join(folder, "creds.json.bak")), true);
    const goodBak = fs.readFileSync(path.join(folder, "creds.json.bak"), "utf8");
    fs.writeFileSync(path.join(folder, "creds.json"), "{corrupt");
    auth.state.creds = { registered: true, me: { id: "2@s.whatsapp.net" } };
    await auth.saveCreds();
    assert.equal(fs.readFileSync(path.join(folder, "creds.json.bak"), "utf8"), goodBak);
    assert.equal(
      JSON.parse(fs.readFileSync(path.join(folder, "creds.json"), "utf8")).me.id,
      "2@s.whatsapp.net"
    );
  });
});

describe("serializer malformed quotes", () => {
  it("ignores null quoted payloads without throwing", async () => {
    const sock = {
      user: { id: "111@s.whatsapp.net" },
      decodeJid: (x) => x,
      getName: () => "n",
      sendMessage: async () => ({}),
      reply: async () => ({}),
      downloadM: async () => ({})
    };
    const raw = {
      key: { id: "ABC", remoteJid: "2@s.whatsapp.net", fromMe: false },
      message: {
        extendedTextMessage: {
          text: "hi",
          contextInfo: {
            quotedMessage: { imageMessage: null },
            stanzaId: "Q1",
            remoteJid: "2@s.whatsapp.net"
          }
        }
      }
    };
    const m = await smsg(sock, raw, {});
    assert.equal(m.quoted, null);
    assert.equal(m.text, "hi");
  });
});

describe("Queue", () => {
  it("rejects timed-out non-string waiters and cleans them up", async () => {
    const q = new Queue();
    q.add("first");
    const item = { id: 2 };
    q.add(item);
    await assert.rejects(() => q.waitQueue(item, 20), /queue timeout/);
    assert.equal(q.has(item), false);
    assert.equal(q.has("first"), true);
    assert.doesNotThrow(() => q.unqueue(item));
  });
});

describe("CommandRegistry listener isolation", () => {
  it("keeps registration working when an event listener throws", () => {
    const registry = new CommandRegistry();
    registry.on("register", () => {
      throw new Error("listener boom");
    });
    assert.doesNotThrow(() => registry.register({ name: "ping", execute: () => "pong" }, "general"));
    assert.equal(registry.get("ping").name, "ping");
  });
});

describe("webhook helpers", () => {
  it("tags oversized request bodies with a distinct error code", async () => {
    const req = new PassThrough();
    const pending = readRequestBody(req, 4);
    req.write("123456");
    await assert.rejects(
      () => pending,
      (err) => err.code === "BODY_TOO_LARGE" && /too large/.test(err.message)
    );
  });

  it("does not fail the response when onRequest throws", async () => {
    const bot = {
      getSession: () => null,
      listSessions: () => [],
      getStatus: () => null
    };
    const server = new WebhookServer(bot, {
      onRequest: () => {
        throw new Error("hook boom");
      }
    });
    const req = Readable.from([]);
    req.method = "GET";
    req.url = "/health";
    req.headers = {};
    let status = 0;
    let ended = false;
    const res = {
      writeHead(code) {
        status = code;
      },
      end() {
        ended = true;
      }
    };
    await server.handle(req, res);
    assert.equal(status, 200);
    assert.equal(ended, true);
  });
});

describe("typed models", () => {
  it("rejects undefined values instead of storing them", () => {
    const store = new PersistentStore();
    const model = createModel({ name: "m", store, validate: () => undefined });
    assert.throws(
      () => model.set("id", {}),
      (err) => err instanceof ModelValidationError && /cannot be undefined/.test(err.message)
    );
  });
});

describe("broadcast opt-out matching", () => {
  it("resets global regex state between calls", () => {
    const patterns = [/\/stop/g];
    assert.equal(isOptOutMessage("/stop", patterns), true);
    assert.equal(isOptOutMessage("/stop", patterns), true);
    assert.equal(patterns[0].lastIndex, 0);
  });
});

describe("session IDs and lifecycle", () => {
  it("rejects traversal account ids in parseSessionId", () => {
    assert.equal(parseSessionId("whatsapp:../escape"), null);
    assert.deepEqual(parseSessionId("whatsapp:ok_name"), { platform: "whatsapp", accountId: "ok_name" });
    assert.deepEqual(parseSessionId("telegram:acct-1"), { platform: "telegram", accountId: "acct-1" });
  });

  it("does not persist metadata when adapter creation fails", async () => {
    const dir = tmpDir();
    const mgr = new SessionManager({
      dir,
      adapterFactory: () => {
        throw new Error("factory failed");
      },
      lock: false,
      reconnect: false
    });
    cleanup.push(() => mgr.shutdown());
    await assert.rejects(() => mgr.add({ platform: "whatsapp", accountId: "broken" }), /factory failed/);
    assert.equal(fs.existsSync(path.join(dir, "whatsapp", "broken", "session.json")), false);
  });

  it("returns the same promise for repeated shutdown calls", async () => {
    const dir = tmpDir();
    const mgr = new SessionManager({ dir, lock: false, reconnect: false });
    const first = mgr.shutdown();
    const second = mgr.shutdown();
    assert.equal(first, second);
    await first;
    await assert.rejects(() => mgr.add({ platform: "telegram", accountId: "after" }), /shut down/);
    await assert.rejects(() => mgr.start("telegram:after"), /shut down/);
    await assert.rejects(() => mgr.restart("telegram:after"), /shut down/);
  });
});

describe("bot lifecycle", () => {
  it("isolates shutdown listeners and keeps shutdown idempotent", async () => {
    const tb = await createTestBot({ prefix: "!" });
    cleanup.push(() => tb.close());
    tb.bot.on("shutdown", () => {
      throw new Error("shutdown listener boom");
    });
    const first = tb.bot.shutdown(100);
    assert.equal(tb.bot.shutdown(100), first);
    await first;
  });

  it("counts in-flight interactions in drain accounting", async () => {
    const tb = await createTestBot({ prefix: "!" });
    cleanup.push(() => tb.close());
    let release;
    const gate = new Promise((resolve) => (release = resolve));
    tb.bot.interactions.onButton("hold", async () => {
      await gate;
    });
    const pending = tb.interaction({ kind: "button", id: "hold" });
    await sleep(10);
    assert.equal(tb.bot.activeDispatches, 1);
    const shutdown = tb.bot.shutdown(1000);
    release();
    await pending;
    await shutdown;
  });
});

describe("HashanBot naming", () => {
  it("exports HashanBot as the class and keeps AkanoBot as a compatible alias", async () => {
    assert.equal(typeof HashanBot, "function");
    assert.equal(AkanoBot, HashanBot);
    const bot = createBot({ commands: false, plugins: false });
    try {
      assert.ok(bot instanceof HashanBot);
      assert.ok(bot instanceof AkanoBot);
    } finally {
      await bot.shutdown();
    }
  });
});

describe("outgoing sender defaults", () => {
  it("does not inject SDK publisher details into messages or contact cards", async () => {
    const calls = [];
    const sock = {
      sendMessage: async (...args) => {
        calls.push(args);
        return {};
      }
    };
    await senders.sendMessageVerify(sock, "jid", "hi", undefined, {});
    const fakeName = calls[0][2].quoted.message.locationMessage.name;
    assert.equal(fakeName, "");
    assert.doesNotMatch(fakeName, /Hashan|Akano/i);

    const modifyCalls = [];
    const modifySock = {
      sendMessage: async (...args) => {
        modifyCalls.push(args);
        return {};
      }
    };
    await senders.sendMessageModify(modifySock, "jid", "hi", {}, {});
    assert.equal(modifyCalls[0][1].contextInfo.externalAdReply.title, "");

    const contactCalls = [];
    const contactSock = {
      sendMessage: async (...args) => {
        contactCalls.push(args);
        return {};
      },
      getBusinessProfile: async () => null,
      profilePictureUrl: async () => null
    };
    await senders.sendContact(contactSock, "jid", [{ name: "Alice", number: "15550001111" }], {});
    const vcard = contactCalls[0][1].contacts.contacts[0].vcard;
    assert.doesNotMatch(vcard, /ORG:|URL;type=Website:|EMAIL:|Hashan|Akano/i);

    await senders.sendContact(
      contactSock,
      "jid",
      [{ name: "Alice", number: "15550001111" }],
      {},
      { org: "Acme", website: "https://acme.test", email: "alice@example.com" }
    );
    const explicitVcard = contactCalls[1][1].contacts.contacts[0].vcard;
    assert.match(explicitVcard, /ORG:Acme/);
    assert.match(explicitVcard, /URL;type=Website:https:\/\/acme\.test/);
    assert.match(explicitVcard, /EMAIL;type=Email:alice@example\.com/);
    assert.equal(contactCalls[1][1].org, undefined);
    assert.equal(contactCalls[1][1].website, undefined);
    assert.equal(contactCalls[1][1].email, undefined);
  });
});
