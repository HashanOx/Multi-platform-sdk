import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const sdk = require("../dist/cjs/legacy/index.js");
const wa = sdk.sdk.whatsapp;
const tg = sdk.sdk.telegram;
const dc = sdk.sdk.discord;
const { serializeM } = require("../dist/cjs/lib/serialize.js");
const { Connection } = require("../dist/cjs/lib/connection.js");
const { TelegramAdapter } = require("../dist/cjs/sdk/adapters/telegram.js");
const { DiscordAdapter } = require("../dist/cjs/sdk/adapters/discord.js");
const { WhatsAppAdapter } = require("../dist/cjs/sdk/adapters/whatsapp.js");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sdk-reg-"));
afterEach(() => {
  // keep tmp dir for the whole file; individual tests use unique names
});

describe("package root exports", () => {
  it("exposes loadConfig, senders, message helpers and bot APIs", () => {
    assert.equal(typeof sdk.loadConfig, "function");
    assert.equal(typeof sdk.Config, "object");
    assert.equal(typeof sdk.senders, "object");
    assert.equal(typeof sdk.textOf, "function");
    assert.equal(typeof sdk.createBot, "function");
    assert.equal(typeof sdk.createSessionManager, "function");
    assert.equal(typeof sdk.CommandRegistry, "function");
    assert.equal(sdk.loadConfig().prefix, ".");
  });

  it("uses the guarded fetch implementation through legacy Function exports", async () => {
    const original = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = async () => {
      calls += 1;
      return new Response(null, {
        status: 302,
        headers: { location: "http://127.0.0.1/secret" }
      });
    };
    try {
      await assert.rejects(() => sdk.Function.fetchUrl("https://start.example/x"), /redirected to a private/);
      assert.equal(calls, 1);
      assert.match(sdk.Function.makeId(Infinity), /^[A-Za-z0-9]{8}$/);
    } finally {
      globalThis.fetch = original;
    }
  });
});

describe("serialize fixes", () => {
  const sock = { decodeJid: (j) => j, user: { id: "bot@s.whatsapp.net" }, getName: () => "bot" };

  it("keeps text empty for media without caption", async () => {
    const m = await serializeM(
      sock,
      {
        key: { id: "IMG1", remoteJid: "1@s.whatsapp.net", fromMe: false },
        message: { imageMessage: { mimetype: "image/jpeg", url: "https://x" } }
      },
      {}
    );
    assert.equal(typeof m.text, "string");
    assert.equal(m.text, "");
  });

  it("unwraps view-once / ephemeral containers", async () => {
    const m = await serializeM(
      sock,
      {
        key: { id: "VO1", remoteJid: "1@s.whatsapp.net", fromMe: false },
        message: { viewOnceMessage: { message: { imageMessage: { mimetype: "image/jpeg" } } } }
      },
      {}
    );
    assert.equal(m.mtype, "imageMessage");
    assert.equal(m.msg.mimetype, "image/jpeg");
    assert.equal(m.text, "");
  });

  it("m.reply with media sends via sendMessage with caption + quote", async () => {
    const calls = [];
    const socket = {
      ...sock,
      sendMessage: async (jid, content, opts) => {
        calls.push([jid, content, opts]);
        return { key: { id: "X" } };
      },
      reply: async () => {
        throw new Error("should not call reply for media");
      }
    };
    const m = await serializeM(
      socket,
      {
        key: { id: "M1", remoteJid: "1@s.whatsapp.net", fromMe: false },
        message: { conversation: "hi" }
      },
      {}
    );
    await m.reply("my caption", { image: Buffer.from([1, 2, 3]) });
    assert.equal(calls.length, 1);
    assert.equal(calls[0][0], "1@s.whatsapp.net");
    assert.deepEqual([...calls[0][1].image], [1, 2, 3]);
    assert.equal(calls[0][1].caption, "my caption");
    assert.ok(calls[0][2].quoted);
  });
});

describe("telegram helper fixes", () => {
  it("passes strings (not payload objects) to profile methods", async () => {
    const calls = [];
    const api = {
      setMyDescription: async (...a) => {
        calls.push(["desc", ...a]);
      },
      setMyName: async (...a) => {
        calls.push(["name", ...a]);
      },
      setMyShortDescription: async (...a) => {
        calls.push(["short", ...a]);
      },
      setMessageReaction: async (...a) => {
        calls.push(["react", ...a]);
      }
    };
    await tg.setBio(api, "hello", "en");
    await tg.setName(api, "Bot", "en");
    await tg.setShortDescription(api, "short", "en");
    assert.deepEqual(calls[0], ["desc", "hello", { language_code: "en" }]);
    assert.deepEqual(calls[1], ["name", "Bot", { language_code: "en" }]);
    assert.deepEqual(calls[2], ["short", "short", { language_code: "en" }]);
    await tg.deleteMessageReaction({ api, chat: { id: 5 }, message: { message_id: 9 } });
    assert.deepEqual(calls[3], ["react", 5, 9, []]);
  });

  it("sendLivePhoto passes two positional files and options last", async () => {
    const calls = [];
    const ctx = {
      replyWithLivePhoto: async (...a) => {
        calls.push(a);
      },
      api: {
        sendLivePhoto: async (...a) => {
          calls.push(a);
        }
      },
      chat: { id: 1 }
    };
    await tg.sendLivePhoto(ctx, "live-id", { photo: "photo-id", caption: "c" });
    assert.equal(calls[0][0], "live-id");
    assert.equal(calls[0][1], "photo-id");
    assert.equal(calls[0][2].caption, "c");
  });
});

describe("whatsapp helper fixes", () => {
  it("groupInvite tolerates a synchronous getName", async () => {
    const sock = {
      getName: () => "My Group",
      relayMessage: async () => ({ key: { id: "G1" } })
    };
    const res = await wa.groupInvite(sock, "1@s.whatsapp.net", "2@g.us", "CODE");
    assert.ok(res);
  });

  it("forwardInfo reads outer flags before inner message", () => {
    assert.deepEqual(wa.forwardInfo({ isForwarded: true, forwardScore: 4, message: { conversation: "x" } }), {
      forwarded: true,
      score: 4
    });
  });

  it("watchPoll registers only one socket listener", () => {
    let count = 0;
    const sock = {
      ev: {
        on: (_ev, _fn) => {
          count += 1;
        }
      }
    };
    wa.watchPoll(
      sock,
      async () => null,
      () => {}
    );
    wa.watchPoll(
      sock,
      async () => null,
      () => {}
    );
    assert.equal(count, 1);
  });
});

describe("discord poll helper", () => {
  it("returns poll data object compatible with discord.js", () => {
    const p = dc.poll("Best?", ["A", "B"], { duration: 12, multiselect: true });
    assert.equal(p.question.text, "Best?");
    assert.equal(p.answers.length, 2);
    assert.equal(p.answers[0].poll_media.text, "A");
    assert.equal(p.duration, 12);
    assert.equal(p.allow_multiselect, true);
  });
});

describe("define fixes", () => {
  it("whatsapp ctx excludes the command/prefix when args provided", async () => {
    let got = null;
    const p = sdk.define({
      name: "ping",
      run: async (ctx) => {
        got = ctx;
      }
    });
    await p.whatsapp.run(
      { text: ".ping foo bar", sender: "1@s.whatsapp.net", reply: async () => {} },
      { args: ["foo", "bar"], command: "ping" }
    );
    assert.equal(got.text, "foo bar");
    assert.deepEqual(got.args, ["foo", "bar"]);
  });

  it("defineBot exposes telegram/discord/whatsapp handlers", async () => {
    const phase = sdk.defineBot({
      name: "hello",
      desc: "hi",
      run: async (ctx) => {
        ctx.__called = true;
        return "ok";
      }
    });
    assert.ok(phase.telegram && typeof phase.telegram.run === "function");
    assert.ok(phase.discord && typeof phase.discord.run === "function");
    assert.ok(phase.whatsapp && typeof phase.whatsapp.run === "function");
    const phase2 = sdk.defineBot({
      name: "echo",
      options: [{ name: "text", desc: "text", required: true }],
      run: async (ctx) => {
        ctx.__args = ctx.args;
        return "done";
      }
    });
    const ctx = { message: { text: "/echo hello world" }, reply: async () => {}, api: {} };
    await phase2.telegram.run(ctx);
    // run through execute requires interaction; just ensure handler exists and resolves
    assert.ok(phase2.telegram);
  });
});

describe("spam and detection fixes", () => {
  it("escalates ban count across expired bans", async () => {
    const spam = new sdk.Spam({
      mode: "command",
      messageLimit: 1,
      timeWindowSeconds: 60,
      commandCooldownSeconds: 0,
      banCooldownSeconds: 0.05,
      maxBanTimes: 2,
      banDecayTime: 5
    });
    spam.check("u", "ping");
    const b1 = spam.check("u", "ping");
    assert.equal(b1.banned, true);
    assert.equal(b1.count, 1);
    await new Promise((r) => setTimeout(r, 80));
    spam.check("u", "ping");
    const b2 = spam.check("u", "ping");
    assert.equal(b2.banned, true);
    assert.equal(b2.count, 2);
    assert.ok(b2.retryAfterMs >= 4000, "second ban uses banDecayTime");
  });

  it("SpamDetection keeps BANNED state through the RESET_TIMER window", async () => {
    const spam = new sdk.common.cooldown.SpamDetection({
      RESET_TIMER: 20,
      HOLD_TIMER: 5000,
      NOT_T: 2,
      HOLD_THRESHOLD: 99,
      PERM_T: 99,
      BAN_T: 3
    });
    spam.detection("u");
    spam.detection("u");
    assert.equal(spam.detection("u").state, "BANNED");
    assert.equal(spam.isBanned("u"), true);
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(spam.detection("u").state, "BANNED");
    assert.equal(spam.isBanned("u"), true);
  });

  it("permission strips device suffix from JIDs", () => {
    assert.equal(
      sdk.common.permission.getPermission("12345:12@s.whatsapp.net", { owners: ["12345"] }),
      "owner"
    );
  });
});

describe("database fixes", () => {
  it("honours custom JSON paths and snapshot deletes", async () => {
    const file = path.join(tmp, "db-1.json");
    const { database } = sdk.Database.create(file, "unused");
    await database.save({ a: 1, b: 2 });
    assert.deepEqual(await database.fetch(), { a: 1, b: 2 });
    await database.save({ a: 1 });
    assert.deepEqual(await database.fetch(), { a: 1 });
    await sdk.Database.close({ database, session: null });
  });

  it("throws on corrupt JSON instead of returning empty", async () => {
    const file = path.join(tmp, "corrupt.json");
    fs.writeFileSync(file, "{bad json");
    const { database } = sdk.Database.create(file, "unused");
    await assert.rejects(() => database.fetch(), /Corrupt database/);
  });

  it("parses json:// and sqlite:// paths", () => {
    const db = sdk.Database.create("json://" + path.join(tmp, "via-scheme.json"), "x");
    assert.equal(typeof db.database.fetch, "function");
    assert.equal(typeof db.database.save, "function");
  });
});

describe("session defaults are deep-cloned", () => {
  it("does not share nested arrays between users", async () => {
    const sess = sdk.session.createSession({ defaults: { inventory: [], wallet: { coins: 0 } } });
    const a = await sess.get("a");
    a.inventory.push("sword");
    a.wallet.coins = 50;
    const b = await sess.get("b");
    assert.deepEqual(b.inventory, []);
    assert.equal(b.wallet.coins, 0);
  });
});

describe("adapter message normalization", () => {
  it("TelegramAdapter normalizes channel posts", async () => {
    const adapter = new TelegramAdapter("telegram:ch", "ch", { token: "fake" });
    await adapter.initialize();
    const msgs = [];
    adapter.on("message", (m) => msgs.push(m));
    adapter.handleUpdate({
      channel_post: {
        message_id: 7,
        text: "hello channel",
        date: 1700000000,
        chat: { id: -100, type: "channel", title: "Chan" }
      },
      chat: { id: -100, type: "channel", title: "Chan" },
      api: { deleteMessage: async () => true }
    });
    assert.equal(msgs.length, 1);
    assert.equal(msgs[0].platform, "telegram");
    assert.equal(msgs[0].chat.type, "channel");
    assert.equal(msgs[0].chat.name, "Chan");
    assert.equal(msgs[0].sender.id, "-100");
    assert.equal(msgs[0].message.text, "hello channel");
    await adapter.destroy();
  });

  it("DiscordAdapter normalizes messages and skips bots", async () => {
    const adapter = new DiscordAdapter("discord:d1", "d1", { token: "fake" });
    await adapter.initialize();
    const msgs = [];
    adapter.on("message", (m) => msgs.push(m));
    adapter.handleMessage({ author: { bot: true, id: "b" }, content: "bot msg" });
    assert.equal(msgs.length, 0);
    adapter.handleMessage({
      id: "msg1",
      content: "!ping",
      author: { id: "u1", username: "user", globalName: "User Name", bot: false },
      channelId: "chan1",
      guild: { id: "g1" },
      channel: { id: "chan1", name: "general", send: async () => ({}) },
      createdTimestamp: 1700000000000,
      reply: async () => ({})
    });
    assert.equal(msgs.length, 1);
    assert.equal(msgs[0].platform, "discord");
    assert.equal(msgs[0].chat.type, "group");
    assert.equal(msgs[0].chat.name, "general");
    assert.equal(msgs[0].sender.name, "User Name");
    assert.equal(msgs[0].message.text, "!ping");
    await adapter.destroy();
  });

  it("wraps plain-string WhatsApp payloads and rejects sends while disconnected", async () => {
    const conn = new Connection({ plugins_dir: "./nope" });
    const calls = [];
    conn.sock = {
      sendMessage: async (...args) => {
        calls.push(args);
        return { key: { id: "ok" } };
      }
    };
    await conn.sendMessage("1@s.whatsapp.net", "hello");
    await conn.sendMessage("1@s.whatsapp.net", { text: "object" });
    assert.deepEqual(calls[0][1], { text: "hello" });
    assert.deepEqual(calls[1][1], { text: "object" });

    const helperCalls = [];
    await wa.send(
      {
        sendMessage: async (...args) => {
          helperCalls.push(args);
          return { ok: true };
        }
      },
      "2@s.whatsapp.net",
      "helper text"
    );
    assert.deepEqual(helperCalls[0][1], { text: "helper text" });

    const idle = new Connection({ plugins_dir: "./nope" });
    await assert.rejects(() => idle.sendMessage("1@s.whatsapp.net", "hello"), /not connected/);
  });

  it("WhatsAppAdapter normalizes serialized imports", async () => {
    const adapter = new WhatsAppAdapter("whatsapp:w1", "w1", { session_dir: path.join(tmp, "wa") });
    await adapter.initialize();
    const msgs = [];
    adapter.on("message", (m) => msgs.push(m));
    const replies = [];
    adapter.conn.emit("import", {
      m: {
        id: "W1",
        chat: "123@g.us",
        isGroup: true,
        sender: "456@s.whatsapp.net",
        name: "Alice",
        text: "hi group",
        messageTimestamp: 1700000000,
        reply: async (content) => {
          replies.push(content);
        }
      }
    });
    assert.equal(msgs.length, 1);
    assert.equal(msgs[0].platform, "whatsapp");
    assert.equal(msgs[0].chat.type, "group");
    assert.equal(msgs[0].sender.id, "456");
    assert.equal(msgs[0].sender.name, "Alice");
    assert.equal(msgs[0].message.timestamp, 1700000000000);
    await msgs[0].reply("pong");
    assert.deepEqual(replies, ["pong"]);
    await adapter.destroy();
  });
});
