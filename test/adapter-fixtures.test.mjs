import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { TelegramAdapter, extractTelegramMedia } from "../dist/cjs/sdk/adapters/telegram.js";
import { DiscordAdapter, extractDiscordMedia } from "../dist/cjs/sdk/adapters/discord.js";
import { WhatsAppAdapter, extractWhatsAppMedia } from "../dist/cjs/sdk/adapters/whatsapp.js";

const cleanup = [];
const realFetch = globalThis.fetch;
afterEach(() => {
  while (cleanup.length) {
    try {
      cleanup.pop()();
    } catch {}
  }
  globalThis.fetch = realFetch;
});

function tmpDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hashan-fixtures-"));
  cleanup.push(() => fs.rmSync(dir, { recursive: true, force: true }));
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

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function makeDiscordKeys() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  const der = publicKey.export({ format: "der", type: "spki" });
  return { publicKeyHex: der.subarray(der.length - 32).toString("hex"), privateKey };
}

function signDiscord(privateKey, body, ts) {
  return crypto.sign(null, Buffer.concat([Buffer.from(ts), Buffer.from(body)]), privateKey).toString("hex");
}

describe("Telegram adapter fixtures", () => {
  it("extracts media metadata from update fixtures", () => {
    assert.equal(extractTelegramMedia(undefined), undefined);
    assert.equal(extractTelegramMedia({ message: {} }), undefined);
    const photo = extractTelegramMedia({
      message: { photo: [{ file_id: "small" }, { file_id: "large", file_size: 55 }] }
    });
    assert.deepEqual(photo, { kind: "image", id: "large", size: 55 });
    const doc = extractTelegramMedia({
      message: { document: { file_id: "d1", mime_type: "application/pdf", file_name: "a.pdf", file_size: 9 } }
    });
    assert.deepEqual(doc, {
      kind: "document",
      id: "d1",
      mime: "application/pdf",
      filename: "a.pdf",
      size: 9
    });
    assert.equal(extractTelegramMedia({ message: { video: { file_id: "v" } } }).kind, "video");
    assert.equal(extractTelegramMedia({ channel_post: { audio: { file_id: "a" } } }).kind, "audio");
    assert.equal(extractTelegramMedia({ message: { voice: { file_id: "vo" } } }).kind, "audio");
    assert.equal(extractTelegramMedia({ message: { sticker: { file_id: "s" } } }).kind, "sticker");
    assert.equal(extractTelegramMedia({ message: { animation: { file_id: "an" } } }).kind, "video");
  });

  it("normalizes webhook updates and exposes message actions", async () => {
    const adapter = new TelegramAdapter("telegram:fix", "fix", {
      token: "123456:TEST",
      mode: "webhook",
      botInfo: BOT_INFO
    });
    await adapter.initialize();
    const api = adapter.api;
    const apiCalls = [];
    api.sendMessage = async (...a) => {
      apiCalls.push(["sendMessage", ...a]);
      return { message_id: 100 };
    };
    api.editMessageText = async (...a) => {
      apiCalls.push(["edit", ...a]);
      return { message_id: 101 };
    };
    api.deleteMessage = async (...a) => apiCalls.push(["delete", ...a]);
    api.setMessageReaction = async (...a) => apiCalls.push(["reaction", ...a]);
    api.sendChatAction = async (...a) => apiCalls.push(["chatAction", ...a]);
    api.forwardMessage = async (...a) => {
      apiCalls.push(["forward", ...a]);
      return { message_id: 102 };
    };
    api.setMyDescription = async (...a) => apiCalls.push(["bio", ...a]);
    api.setMyName = async (...a) => apiCalls.push(["name", ...a]);
    api.setMyShortDescription = async (...a) => apiCalls.push(["short", ...a]);
    api.answerCallbackQuery = async (...a) => apiCalls.push(["answer", ...a]);
    api.sendPoll = async (...a) => apiCalls.push(["poll", ...a]);
    api.setMyCommands = async (...a) => apiCalls.push(["commands", ...a]);
    api.getMe = async () => ({ id: 777 });
    let memberStatus = "administrator";
    api.getChatMember = async (...a) => {
      apiCalls.push(["member", ...a]);
      return { status: memberStatus };
    };
    // grammY creates a per-context Api instance; patch its prototype too.
    const apiProto = Object.getPrototypeOf(api);
    const savedProto = {};
    const protoImpl = {
      sendMessage: async (...a) => {
        apiCalls.push(["sendMessage", ...a]);
        return { message_id: 100 };
      },
      editMessageText: async (...a) => {
        apiCalls.push(["edit", ...a]);
        return { message_id: 101 };
      },
      deleteMessage: async (...a) => {
        apiCalls.push(["delete", ...a]);
        return true;
      },
      sendChatAction: async (...a) => {
        apiCalls.push(["chatAction", ...a]);
        return true;
      },
      forwardMessage: async (...a) => {
        apiCalls.push(["forward", ...a]);
        return { message_id: 102 };
      }
    };
    for (const [name, impl] of Object.entries(protoImpl)) {
      savedProto[name] = apiProto[name];
      apiProto[name] = impl;
    }
    cleanup.push(() => Object.assign(apiProto, savedProto));

    const received = [];
    adapter.on("message", (m) => received.push(m));
    adapter.on("error", (e) => apiCalls.push(["error", e]));

    const invalidJson = await adapter.handleWebhook({ body: "{", headers: {} });
    assert.equal(invalidJson.status, 400);
    assert.match(invalidJson.body.error, /invalid json/);
    const empty = await adapter.handleWebhook({ body: null, headers: {} });
    assert.equal(empty.status, 400);
    const invalidUpdate = await adapter.handleWebhook({ body: JSON.stringify({ nope: true }), headers: {} });
    assert.equal(invalidUpdate.status, 400);
    assert.match(invalidUpdate.body.error, /invalid update/);

    const update = {
      update_id: 1,
      message: {
        message_id: 50,
        date: 1700000000,
        chat: { id: 42, type: "private", first_name: "Alice" },
        from: { id: 7, is_bot: false, first_name: "Alice", username: "alice" },
        caption: "photo caption",
        photo: [{ file_id: "p1" }, { file_id: "p2", file_size: 88 }]
      }
    };
    adapter.downloadFile = async (id) => Buffer.from("dl:" + id);
    const res = await adapter.handleWebhook({ body: update, headers: {} });
    assert.equal(res.status, 200);
    for (let i = 0; i < 30 && !received.length; i++) await wait(5);
    const msg = received[0];
    assert.equal(msg.platform, "telegram");
    assert.equal(msg.chat.id, "42");
    assert.equal(msg.sender.username, "alice");
    assert.equal(msg.message.text, "photo caption");
    assert.equal(msg.media.kind, "image");
    assert.equal(msg.media.id, "p2");

    const grouped = await adapter.handleWebhook({
      body: {
        update_id: 2,
        channel_post: {
          message_id: 51,
          date: 1700000001,
          chat: { id: -100, type: "supergroup", title: "Group" },
          from: { id: 8, is_bot: false, first_name: "Bot" },
          text: "plain"
        }
      },
      headers: {}
    });
    assert.equal(grouped.status, 200);
    for (let i = 0; i < 30 && received.length < 2; i++) await wait(5);
    const groupMsg = received[1];
    assert.equal(groupMsg.chat.type, "group");
    assert.equal(groupMsg.chat.name, "Group");

    await msg.reply("plain reply");
    await msg.reply({ text: "unified reply" });
    await msg.reply({ text: "unified true", replyTo: true });
    await msg.send("direct");
    await msg.edit("edited");
    await msg.edit("edited by id", "77");
    await msg.delete();
    await msg.delete("88");
    assert.equal(await msg.react("🔥"), undefined);
    await msg.typing(0);
    const loop = await msg.typing(40);
    if (loop?.loop) loop.loop.stop();
    assert.equal(await msg.read(), undefined);
    await msg.forward("999");
    const downloaded = await msg.download();
    assert.equal(downloaded.buffer.toString(), "dl:p2");
    assert.equal(downloaded.mime, undefined);
    assert.equal(await groupMsg.download(), null);

    assert.ok(
      apiCalls.some((c) => c[0] === "sendMessage" && String(c[1]) === "42" && c[2] === "plain reply")
    );
    assert.ok(
      apiCalls.some(
        (c) =>
          c[0] === "sendMessage" &&
          String(c[1]) === "42" &&
          c[2] === "unified reply" &&
          c[3]?.reply_parameters?.message_id === 50
      )
    );
    assert.ok(
      apiCalls.some(
        (c) =>
          c[0] === "sendMessage" &&
          String(c[1]) === "42" &&
          c[2] === "unified true" &&
          c[3]?.reply_parameters?.message_id === 50
      )
    );
    assert.ok(apiCalls.some((c) => c[0] === "edit" && c[1] === "42" && c[3] === "edited"));
    assert.ok(apiCalls.some((c) => c[0] === "edit" && c[2] === 77));
    assert.ok(apiCalls.some((c) => c[0] === "delete" && c[2] === 50));
    assert.ok(apiCalls.some((c) => c[0] === "delete" && c[2] === 88));
    assert.ok(apiCalls.some((c) => c[0] === "chatAction" && c[2] === "typing"));
    assert.ok(apiCalls.some((c) => c[0] === "forward" && c[1] === "999"));

    // adapter helper methods
    assert.ok(adapter.getCapabilities().includes("webhook"));
    assert.equal(await adapter.isBotAdmin("42"), true);
    memberStatus = "creator";
    assert.equal(await adapter.isBotAdmin("42"), true);
    memberStatus = "member";
    assert.equal(await adapter.isBotAdmin("42"), false);
    api.getChatMember = async () => {
      throw new Error("fail");
    };
    assert.equal(await adapter.isBotAdmin("42"), false);

    await adapter.sendVote(42, "Question", ["A", "B", "C"], { allows_multiple_answers: true });
    await assert.rejects(adapter.sendVote(42, "", ["A"]), /needs a question/);
    await adapter.answerCallback("cb1", "x".repeat(250));
    await adapter.deleteReaction(42, "9");
    await adapter.setBio("b".repeat(600));
    await adapter.setBio("b", "en");
    await adapter.setName("n".repeat(80));
    await adapter.setName("n", "en");
    await adapter.setShortDescription("d".repeat(200));
    await adapter.setShortDescription("d", "en");
    assert.ok(apiCalls.some((c) => c[0] === "poll" && c[1] === "42" && c[2] === "Question"));
    assert.ok(apiCalls.some((c) => c[0] === "answer" && c[2].text.length === 200));
    assert.ok(apiCalls.some((c) => c[0] === "bio" && c[2]?.language_code === "en"));

    api.sendLivePhoto = null;
    api.raw = {};
    await assert.rejects(
      adapter.sendLivePhoto(42, "https://example.com/a.jpg"),
      /does not support sendLivePhoto/
    );
    const liveCalls = [];
    api.sendLivePhoto = async (...a) => {
      liveCalls.push(a);
      return { ok: true };
    };
    await adapter.sendLivePhoto(42, "https://example.com/a.jpg", "https://example.com/p.jpg", {
      caption: "c",
      photo: "ignored"
    });
    assert.equal(liveCalls.length, 1);
    assert.equal(liveCalls[0][0], "42");
    assert.equal(liveCalls[0][3].photo, undefined);
    api.sendLivePhoto = null;
    const rawCalls = [];
    api.raw = {
      sendLivePhoto: async (...a) => {
        rawCalls.push(a);
        return { raw: true };
      }
    };
    await adapter.sendLivePhoto(42, "https://example.com/a.jpg");
    assert.equal(rawCalls.length, 1);

    const sync = await adapter.syncCommands([{ name: "Ping", description: "P".repeat(400) }]);
    assert.equal(sync.count, 1);
    assert.ok(apiCalls.some((c) => c[0] === "commands" && c[1][0].command === "ping"));
    await adapter.sendMessage("42", "hello api");
    await adapter.sendContent("42", {
      text: "content api",
      buttons: [[{ text: "Go", url: "https://x.test" }]]
    });
    await adapter.sendContent("42", { text: "poll q", poll: { question: "Q", options: ["A", "B"] } });
    assert.ok(apiCalls.some((c) => c[0] === "sendMessage" && c[2] === "hello api"));

    // downloadFile
    delete adapter.downloadFile;
    globalThis.fetch = async (url) => {
      if (url.includes("missing")) return { ok: false, arrayBuffer: async () => Buffer.alloc(0) };
      return { ok: true, arrayBuffer: async () => Buffer.from("file-bytes") };
    };
    api.getFile = async (id) => (id === "none" ? {} : { file_path: "photos/" + id + ".jpg" });
    const fileBuf = await adapter.downloadFile("abc");
    assert.equal(fileBuf.toString(), "file-bytes");
    assert.equal(await adapter.downloadFile("none"), null);
    api.getFile = async (id) => ({ file_path: id === "bad" ? "missing" : "ok.jpg" });
    assert.equal(await adapter.downloadFile("bad"), null);
    api.getFile = async () => {
      throw new Error("no file");
    };
    assert.equal(await adapter.downloadFile("err"), null);

    await adapter.destroy();
  });
});

describe("Discord adapter fixtures", () => {
  it("extracts media metadata and verifies interaction fixtures", async () => {
    assert.equal(extractDiscordMedia(null), undefined);
    assert.equal(extractDiscordMedia({}), undefined);
    assert.equal(extractDiscordMedia({ attachments: [] }), undefined);
    const img = extractDiscordMedia({
      attachments: [{ url: "https://x/a.png", contentType: "image/png", name: "a.png", size: 10, id: "1" }]
    });
    assert.deepEqual(img, {
      kind: "image",
      mime: "image/png",
      filename: "a.png",
      size: 10,
      id: "1",
      url: "https://x/a.png"
    });
    const mapAtt = {
      attachments: new Map([["a", { content_type: "video/mp4", filename: "v.mp4", url: "https://x/v" }]])
    };
    assert.equal(extractDiscordMedia(mapAtt).kind, "video");
    const mapValues = {
      attachments: { values: () => [{ contentType: "audio/mpeg", url: "https://x/a" }][Symbol.iterator]() }
    };
    assert.equal(extractDiscordMedia(mapValues).kind, "audio");
    const plainObj = { attachments: { x: { contentType: "text/plain", url: "https://x/a" } } };
    assert.equal(extractDiscordMedia(plainObj).kind, "document");

    const { publicKeyHex, privateKey } = makeDiscordKeys();
    const adapter = new DiscordAdapter("discord:fix", "fix", {
      token: "fake-token",
      mode: "webhook",
      webhook: { publicKey: publicKeyHex, applicationId: "app1" }
    });
    await adapter.initialize();
    const messages = [];
    adapter.on("message", (m) => messages.push(m));

    const ts = String(Math.floor(Date.now() / 1000));
    const badBody = "{bad";
    const invalidJson = await adapter.handleWebhook({
      body: badBody,
      headers: {
        "x-signature-ed25519": signDiscord(privateKey, badBody, ts),
        "x-signature-timestamp": ts
      }
    });
    assert.equal(invalidJson.status, 400);
    const signed = (payload) => {
      const body = JSON.stringify(payload);
      return {
        method: "POST",
        url: "/webhooks/discord/fix",
        body,
        headers: {
          "x-signature-ed25519": signDiscord(privateKey, body, ts),
          "x-signature-timestamp": ts
        }
      };
    };
    const ping = await adapter.handleWebhook(signed({ type: 1 }));
    assert.deepEqual(ping, { status: 200, body: { type: 1 } });
    const invalid = await adapter.handleWebhook(signed({ type: 9 }));
    assert.equal(invalid.status, 400);
    const invalidBody = await adapter.handleWebhook(signed(null));
    assert.equal(invalidBody.status, 400);
    const badSig = await adapter.handleWebhook({
      method: "POST",
      url: "/x",
      body: "{}",
      headers: { "x-signature-ed25519": "00", "x-signature-timestamp": ts }
    });
    assert.equal(badSig.status, 401);

    const fetchCalls = [];
    fetchCalls.failCount = 0;
    fetchCalls.failAll = false;
    globalThis.fetch = async (url, opts) => {
      fetchCalls.push({ url, opts });
      if (fetchCalls.failAll) throw new Error("network");
      if (fetchCalls.failCount > 0) {
        fetchCalls.failCount--;
        throw new Error("network");
      }
      return { ok: true, status: 200, json: async () => ({ id: "resp" }) };
    };

    const slash = {
      id: "i1",
      application_id: "app1",
      type: 2,
      token: "tok",
      channel_id: "chan-1",
      guild_id: "guild-1",
      data: {
        name: "hello",
        options: [
          { name: "who", type: 3, value: "there" },
          { name: "group", type: 1, options: [{ name: "n", type: 4, value: 5 }] }
        ]
      },
      member: { user: { id: "u1", global_name: "Zoe", username: "zoe" } }
    };
    const slashRes = await adapter.handleWebhook(signed(slash));
    assert.deepEqual(slashRes, { status: 200, body: { type: 5 } });
    for (let i = 0; i < 30 && !messages.length; i++) await wait(5);
    const slashMsg = messages[0];
    assert.equal(slashMsg.platform, "discord");
    assert.equal(slashMsg.chat.type, "group");
    assert.equal(slashMsg.sender.name, "Zoe");
    assert.deepEqual(slashMsg.command, {
      name: "hello",
      args: ["there", "5"],
      named: { who: "there", n: 5 }
    });

    const restCalls = [];
    adapter.rest = {
      post: async (...a) => {
        restCalls.push(["post", ...a]);
        return { id: "sent" };
      },
      put: async (...a) => {
        restCalls.push(["put", ...a]);
        return {};
      }
    };

    await slashMsg.reply("first");
    await slashMsg.reply("second");
    await slashMsg.send("third");
    await slashMsg.edit("fourth");
    fetchCalls.failCount = 2;
    assert.deepEqual(await slashMsg.reply("retry"), { id: "resp" });
    fetchCalls.failAll = true;
    assert.equal(await slashMsg.reply("fail"), undefined);
    assert.equal(await slashMsg.send("fail"), undefined);
    assert.equal(await slashMsg.edit("fail"), undefined);
    fetchCalls.failAll = false;
    await slashMsg.react("🔥");
    await slashMsg.delete();
    await slashMsg.typing();
    await slashMsg.read();
    await slashMsg.forward("elsewhere");
    await slashMsg.send({ text: "quoted followup", replyTo: "orig-9" });

    const quotedCall = fetchCalls.find(
      (c) => c.opts.method === "POST" && JSON.parse(c.opts.body).content === "quoted followup"
    );
    assert.ok(quotedCall, "followup should be posted");
    assert.deepEqual(JSON.parse(quotedCall.opts.body).message_reference, { message_id: "orig-9" });
    assert.equal(JSON.parse(quotedCall.opts.body).reply, undefined);

    assert.match(fetchCalls[0].url, /\/webhooks\/app1\/tok\/messages\/@original$/);
    assert.equal(fetchCalls[0].opts.method, "PATCH");
    assert.equal(fetchCalls[1].url, "https://discord.com/api/v10/webhooks/app1/tok?wait=true");
    assert.equal(fetchCalls[1].opts.method, "POST");
    assert.equal(fetchCalls[2].url, "https://discord.com/api/v10/webhooks/app1/tok?wait=true");
    assert.equal(fetchCalls[3].opts.method, "PATCH");
    assert.ok(restCalls.some((c) => c[0] === "put" && String(c[1]).includes("/reactions/")));
    assert.ok(restCalls.some((c) => c[0] === "post" && String(c[1]).endsWith("/channels/chan-1/typing")));
    const forwardCall = restCalls.find(
      (c) => c[0] === "post" && String(c[1]).endsWith("/channels/elsewhere/messages")
    );
    assert.deepEqual(forwardCall[2].body.message_reference, {
      type: 1,
      message_id: "resp",
      channel_id: "chan-1",
      guild_id: "guild-1"
    });
    const deleteCall = fetchCalls.find((c) => c.opts.method === "DELETE");
    assert.match(deleteCall.url, /\/webhooks\/app1\/tok\/messages\/resp$/);

    // component interaction
    const comp = {
      id: "i2",
      application_id: "app1",
      type: 3,
      token: "tok2",
      channel_id: "chan-2",
      data: { custom_id: "btn" },
      user: { id: "u2", username: "bob" }
    };
    const compRes = await adapter.handleWebhook(signed(comp));
    assert.equal(compRes.status, 200);
    for (let i = 0; i < 30 && messages.length < 2; i++) await wait(5);
    assert.equal(messages[1].command.name, "btn");
    assert.equal(messages[1].chat.type, "private");
    assert.deepEqual(await messages[1].reply("first comp"), { id: "resp" });
    await messages[1].interaction.delete();
    assert.ok(fetchCalls.some((c) => c.opts.method === "DELETE" && /\/messages\/@original$/.test(c.url)));

    // syncCommands / sendMessage / isBotAdmin in webhook mode
    await adapter.sendMessage("chan", "plain");
    await adapter.sendContent("chan", { text: "rich", buttons: [[{ label: "Go", url: "https://x" }]] });
    const plainCall = restCalls.find((c) => c[0] === "post" && c[2]?.body?.content === "plain");
    assert.ok(plainCall);
    assert.equal(plainCall[0], "post");
    const richCall = restCalls.find((c) => c[0] === "post" && Array.isArray(c[2]?.body?.components));
    assert.ok(richCall);
    assert.equal(richCall[2].body.components.length, 1);
    const syncGlobal = await adapter.syncCommands([{ name: "Ping", description: "P" }], {
      applicationId: "app9"
    });
    assert.equal(syncGlobal.count, 1);
    const syncGuild = await adapter.syncCommands(
      [{ name: "Ping", description: "P", options: [{ name: "x", description: "X", type: 3 }] }],
      {
        applicationId: "app9",
        guildIds: ["g1", "g2"]
      }
    );
    assert.equal(syncGuild.count, 1);
    assert.ok(restCalls.some((c) => c[0] === "put" && String(c[1]).includes("g1")));
    const noApp = new DiscordAdapter("discord:noapp", "noapp", { token: "t", mode: "webhook" });
    await noApp.initialize();
    noApp.rest = adapter.rest;
    await assert.rejects(noApp.syncCommands([{ name: "p", description: "P" }]), /applicationId is required/);
    await noApp.destroy();

    assert.equal(await adapter.isBotAdmin("chan", { app_permissions: String(1n << 3n) }), true);
    assert.equal(await adapter.isBotAdmin("chan", { app_permissions: String(1n << 13n) }), true);
    assert.equal(await adapter.isBotAdmin("chan", { app_permissions: "0" }), false);
    assert.equal(await adapter.isBotAdmin("chan", { app_permissions: "bad" }), false);
    assert.equal(await adapter.isBotAdmin("chan"), false);
    assert.ok(adapter.getCapabilities().includes("interactions"));

    await adapter.destroy();
    assert.equal(adapter.clientInstance, null);
  });

  it("handles gateway events and message actions from fixtures", async () => {
    const adapter = new DiscordAdapter("discord:gw", "gw", { token: "fake" });
    await adapter.initialize();
    const client = adapter.clientInstance;
    assert.ok(client);
    const statuses = [];
    const events = [];
    const messages = [];
    adapter.on("status", (s) => statuses.push(s.status));
    adapter.on("ready", (d) => events.push(["ready", d]));
    adapter.on("message", (m) => messages.push(m));
    adapter.on("message_update", (d) => events.push(["update", d]));
    adapter.on("error", (e) => events.push(["error", e]));
    adapter.on("disconnected", () => events.push(["disconnected"]));
    adapter.on("reconnecting", () => events.push(["reconnecting"]));

    client.login = async () => "ok";
    await adapter.connect();
    client.emit("clientReady");
    assert.equal(adapter.status, "online");
    assert.ok(statuses.includes("online"));

    const msgCalls = [];
    const channel = {
      id: "c1",
      name: "general",
      send: async (payload) => {
        msgCalls.push(["channel.send", payload]);
        return { id: "sent1", edit: async (p) => msgCalls.push(["last.edit", p]) };
      },
      sendTyping: async () => msgCalls.push(["typing"]),
      messages: {
        fetch: async (id) => ({
          edit: async (p) => msgCalls.push(["fetch.edit", id, p]),
          delete: async () => msgCalls.push(["fetch.delete", id])
        })
      }
    };
    client.channels.fetch = async () => ({ ...channel, send: channel.send });
    const raw = {
      id: "m1",
      content: "hello",
      createdTimestamp: 1700000000,
      author: { id: "u1", globalName: "Alice", username: "alice" },
      channel,
      guild: { id: "g1" },
      attachments: new Map([
        ["a1", { url: "https://cdn/x.png", contentType: "image/png", name: "x.png", size: 3 }]
      ]),
      reply: async (p) => {
        msgCalls.push(["reply", p]);
        return { id: "reply1", edit: async (e) => msgCalls.push(["reply.edit", e]) };
      },
      react: async (e) => msgCalls.push(["react", e]),
      delete: async () => msgCalls.push(["msg.delete"]),
      forward: async (target) => {
        msgCalls.push(["forward", target.id]);
        return { id: "fwd" };
      }
    };
    client.emit("messageCreate", raw);
    client.emit("messageCreate", { ...raw, author: { ...raw.author, bot: true } });
    assert.equal(messages.length, 1);
    const msg = messages[0];
    assert.equal(msg.platform, "discord");
    assert.equal(msg.chat.name, "general");
    assert.equal(msg.sender.name, "Alice");
    assert.equal(msg.media.kind, "image");

    globalThis.fetch = async () => ({ ok: true, arrayBuffer: async () => Buffer.from("att-bytes") });
    const dl = await msg.download();
    assert.equal(dl.buffer.toString(), "att-bytes");
    assert.equal(dl.filename, "x.png");

    await msg.reply("plain");
    await msg.reply({ text: "unified" });
    await msg.reply({ text: "unified true", replyTo: true });
    await msg.send("direct");
    await msg.send({ text: "unified send", replyTo: "m0" });
    await msg.send({ text: "unified true send", replyTo: true });
    await msg.edit("last edited");
    await msg.edit("by id", "m1");
    await msg.react("🔥");
    await msg.delete();
    await msg.delete("m1");
    await msg.typing(20);
    assert.equal(await msg.read(), undefined);
    await msg.forward("target-chan");

    assert.ok(msgCalls.some((c) => c[0] === "reply" && c[1].content === "plain"));
    assert.ok(msgCalls.some((c) => c[0] === "reply" && c[1].content === "unified"));
    assert.ok(
      msgCalls.some(
        (c) => c[0] === "reply" && c[1].content === "unified" && c[1].reply?.messageReference === "m1"
      )
    );
    assert.ok(
      msgCalls.some(
        (c) => c[0] === "reply" && c[1].content === "unified true" && c[1].reply?.messageReference === "m1"
      )
    );
    assert.ok(
      msgCalls.some(
        (c) =>
          c[0] === "channel.send" && c[1].content === "unified send" && c[1].reply?.messageReference === "m0"
      )
    );
    assert.ok(
      msgCalls.some(
        (c) =>
          c[0] === "channel.send" &&
          c[1].content === "unified true send" &&
          c[1].reply?.messageReference === "m1"
      )
    );
    assert.ok(
      msgCalls.some(
        (c) => c[0] === "channel.send" && (c[1].content === "direct" || c[1].content === "unified send")
      )
    );
    assert.ok(msgCalls.some((c) => c[0] === "last.edit" && c[1].content === "last edited"));
    assert.ok(msgCalls.some((c) => c[0] === "fetch.edit" && c[1] === "m1"));
    assert.ok(msgCalls.some((c) => c[0] === "react" && c[1] === "🔥"));
    assert.ok(msgCalls.some((c) => c[0] === "msg.delete"));
    assert.ok(msgCalls.some((c) => c[0] === "fetch.delete" && c[1] === "m1"));
    assert.ok(msgCalls.some((c) => c[0] === "typing"));
    assert.ok(msgCalls.some((c) => c[0] === "forward" && c[1] === "c1"));

    // actions on a minimal message (fallback paths)
    client.emit("messageCreate", {
      author: { id: "u2" },
      content: "minimal",
      channel: {},
      reply: async () => {
        throw new Error("reply failed");
      }
    });
    const minMsg = messages.at(-1);
    assert.equal(minMsg.chat.type, "private");
    assert.equal(await minMsg.download(), null);
    assert.equal(await minMsg.edit("x"), undefined);
    assert.equal(await minMsg.delete("x"), undefined);
    assert.equal(await minMsg.delete(), undefined);
    assert.equal(await minMsg.forward("x"), undefined);

    // interactionCreate slash and component
    const gateCalls = [];
    const gateMessage = {
      id: "g-reply",
      react: async (emoji) => gateCalls.push(["msg.react", emoji]),
      delete: async () => gateCalls.push(["msg.delete"]),
      forward: async (target) => {
        gateCalls.push(["msg.forward", target.id]);
        return { id: "gfwd" };
      }
    };
    const makeInteraction = (extra = {}) => {
      const interaction = {
        id: "gi1",
        channelId: "c1",
        guildId: "g1",
        user: { id: "u1", username: "alice" },
        isChatInputCommand: () => true,
        isMessageComponent: () => false,
        commandName: "hello",
        options: { data: [{ name: "who", value: "there", options: [] }] },
        replied: false,
        deferred: false,
        reply: async (p) => {
          gateCalls.push(["reply", p]);
          interaction.replied = true;
          return gateMessage;
        },
        editReply: async (p) => {
          gateCalls.push(["editReply", p]);
          return gateMessage;
        },
        followUp: async (p) => {
          gateCalls.push(["followUp", p]);
          return gateMessage;
        },
        deleteReply: async () => gateCalls.push(["deleteReply"]),
        channel: {
          sendTyping: async () => gateCalls.push(["typing"]),
          messages: { fetch: async () => gateMessage }
        },
        ...extra
      };
      return interaction;
    };
    client.emit("interactionCreate", makeInteraction());
    for (let i = 0; i < 20 && messages.length < 3; i++) await wait(5);
    const gateMsg = messages.at(-1);
    assert.equal(gateMsg.command.name, "hello");
    await gateMsg.reply("r1");
    await gateMsg.reply("r2");
    await gateMsg.send("s1");
    await gateMsg.edit("e1");
    assert.ok(gateCalls.some((c) => c[0] === "reply"));
    assert.ok(gateCalls.some((c) => c[0] === "followUp"));
    assert.ok(gateCalls.some((c) => c[0] === "editReply"));
    await gateMsg.react("x");
    await gateMsg.delete();
    await gateMsg.typing();
    assert.equal(await gateMsg.read(), undefined);
    await gateMsg.forward("y");
    assert.ok(gateCalls.some((c) => c[0] === "msg.react" && c[1] === "x"));
    assert.ok(gateCalls.some((c) => c[0] === "msg.delete"));
    assert.ok(gateCalls.some((c) => c[0] === "typing"));
    assert.ok(gateCalls.some((c) => c[0] === "msg.forward" && c[1] === "c1"));

    client.emit("interactionCreate", makeInteraction({ replied: true, deferred: true }));
    client.emit("interactionCreate", makeInteraction({ user: { id: "b", bot: true } }));
    client.emit(
      "interactionCreate",
      makeInteraction({
        isChatInputCommand: () => false,
        isMessageComponent: () => true,
        commandName: "",
        customId: "comp"
      })
    );
    const compInteractionMsg = messages.at(-1);
    await compInteractionMsg.interaction.delete();
    assert.ok(gateCalls.some((c) => c[0] === "deleteReply"));
    client.emit("interactionCreate", null);
    client.emit("interactionCreate", { isChatInputCommand: () => false, isMessageComponent: () => false });

    client.emit("messageUpdate", { id: "m1" });
    client.emit("shardDisconnect");
    assert.equal(adapter.status, "offline");
    client.emit("shardReconnecting");
    assert.equal(adapter.status, "reconnecting");
    client.emit("error", new Error("boom"));
    assert.ok(events.some((e) => e[0] === "disconnected"));
    assert.ok(events.some((e) => e[0] === "reconnecting"));
    assert.ok(events.some((e) => e[0] === "error"));
    assert.ok(events.some((e) => e[0] === "update"));

    // gateway mode isBotAdmin
    const perms = { has: (p) => p === "Administrator" };
    client.user = { id: "bot1" };
    client.guilds = {
      cache: new Map([["g1", { members: { me: { permissions: perms } } }]]),
      fetch: async () => null
    };
    assert.equal(await adapter.isBotAdmin("g1"), true);
    perms.has = () => false;
    assert.equal(await adapter.isBotAdmin("g1"), false);
    client.guilds.cache.clear();
    assert.equal(await adapter.isBotAdmin("g1"), false);
    client.channels = {
      fetch: async () => ({
        guild: { members: { fetch: async () => ({ permissions: { has: (p) => p === "ManageMessages" } }) } }
      })
    };
    assert.equal(await adapter.isBotAdmin("c9"), true);
    client.guilds.fetch = async () => {
      throw new Error("fail");
    };
    client.channels.fetch = async () => null;
    assert.equal(await adapter.isBotAdmin("g9"), false);

    // gateway channel send error / channel fetch fallback
    client.channels.fetch = async () => null;
    await assert.rejects(adapter.sendMessage("missing", "hi"), /channel not found/);
    await adapter.destroy();
    assert.ok(statuses.includes("stopped"));
  });
});

describe("WhatsApp adapter fixtures", () => {
  it("extracts media metadata", () => {
    assert.equal(extractWhatsAppMedia({}), undefined);
    assert.equal(
      extractWhatsAppMedia({
        mtype: "imageMessage",
        msg: { mimetype: "image/jpeg", fileName: "a.jpg", fileLength: 12 },
        key: { id: "k1" }
      }).kind,
      "image"
    );
    assert.deepEqual(
      extractWhatsAppMedia({
        mtype: "documentMessage",
        msg: { mimetype: "application/pdf", fileName: "a.pdf", fileLength: { low: 7 } },
        key: { id: "k2" }
      }),
      { kind: "document", mime: "application/pdf", filename: "a.pdf", size: 7, id: "k2" }
    );
    assert.equal(extractWhatsAppMedia({ mtype: "videoMessage", msg: {} }).kind, "video");
    assert.equal(extractWhatsAppMedia({ mtype: "ptvMessage", msg: {} }).kind, "video");
    assert.equal(extractWhatsAppMedia({ mtype: "audioMessage", msg: {} }).kind, "audio");
    assert.equal(extractWhatsAppMedia({ mtype: "stickerMessage", msg: {} }).kind, "sticker");
  });

  it("normalizes imported messages and delegates actions through the connection", async () => {
    const dir = tmpDir();
    const adapter = new WhatsAppAdapter("whatsapp:fix", "fix", {
      session_dir: path.join(dir, "wa")
    });
    await adapter.initialize();
    const messages = [];
    adapter.on("message", (m) => messages.push(m));

    const connCalls = [];
    adapter._conn.sendMessage = async (chatId, payload, opts) => {
      connCalls.push(["send", chatId, payload, opts]);
      return { key: { id: "sentkey", remoteJid: chatId }, message: payload };
    };
    adapter._conn.downloadMediaMessage = async (m, kind) => Buffer.from("conn-dl:" + kind);

    const payload = {
      m: {
        chat: "123@s.whatsapp.net",
        sender: "123@s.whatsapp.net",
        name: "Alice",
        id: "M1",
        text: "hello",
        key: { id: "M1", remoteJid: "123@s.whatsapp.net" },
        messageTimestamp: { toNumber: () => 1700000000 },
        mtype: "imageMessage",
        msg: { mimetype: "image/png", fileName: "x.png", fileLength: 4 }
      }
    };
    adapter._conn.emit("import", payload);
    assert.equal(messages.length, 1);
    const msg = messages[0];
    assert.equal(msg.platform, "whatsapp");
    assert.equal(msg.chat.type, "private");
    assert.equal(msg.message.text, "hello");
    assert.equal(msg.message.timestamp, 1700000000 * 1000);
    assert.equal(msg.media.kind, "image");

    await msg.reply("plain reply");
    await msg.reply({ text: "unified reply" });
    await msg.reply({ text: "unified true", replyTo: true });
    await msg.send("direct");
    await msg.send({ text: "unified send", replyTo: "q" });
    await msg.send({ text: "unified true send", replyTo: true });
    await msg.edit("edited");
    await msg.edit("edited by id", "M2");
    await msg.edit("edited obj", { messageId: "M3" });
    await msg.react("🔥");
    await msg.delete();
    await msg.delete("M4");
    assert.equal(await msg.read(), undefined);
    await msg.forward("999@s.whatsapp.net");
    const downloaded = await msg.download();
    assert.equal(downloaded.buffer.toString(), "conn-dl:image");
    assert.equal(downloaded.filename, "x.png");

    assert.ok(connCalls.some((c) => c[0] === "send" && c[2] === "plain reply"));
    assert.ok(
      connCalls.some(
        (c) => c[0] === "send" && c[2].text === "unified reply" && c[3]?.quoted?.key?.id === "M1"
      )
    );
    assert.ok(
      connCalls.some((c) => c[0] === "send" && c[2].text === "unified true" && c[3]?.quoted?.key?.id === "M1")
    );
    assert.ok(
      connCalls.some((c) => c[0] === "send" && c[2].text === "unified send" && c[3]?.quoted?.key?.id === "q")
    );
    assert.ok(
      connCalls.some(
        (c) => c[0] === "send" && c[2].text === "unified true send" && c[3]?.quoted?.key?.id === "M1"
      )
    );
    assert.ok(connCalls.some((c) => c[0] === "send" && c[2].text === "edited"));
    assert.ok(connCalls.some((c) => c[0] === "send" && c[2].edit?.id === "M2"));
    assert.ok(connCalls.some((c) => c[0] === "send" && c[2].edit?.id === "M3"));
    assert.ok(connCalls.some((c) => c[0] === "send" && c[2].react?.text === "🔥"));
    assert.ok(connCalls.some((c) => c[0] === "send" && c[2].delete?.id === "M1"));
    assert.ok(connCalls.some((c) => c[0] === "send" && c[2].delete?.id === "M4"));
    assert.ok(connCalls.some((c) => c[0] === "send" && c[1] === "999@s.whatsapp.net" && c[2].forward));

    // group message with native m.reply/react/download and sock actions
    const sockCalls = [];
    adapter._conn.sock = {
      user: { id: "123:4@s.whatsapp.net" },
      sendPresenceUpdate: async (...a) => sockCalls.push(["presence", ...a]),
      readMessages: async (keys) => sockCalls.push(["read", keys]),
      groupMetadata: async (chatId) => {
        sockCalls.push(["metadata", chatId]);
        return { participants: [{ id: "123@s.whatsapp.net", admin: "admin" }] };
      }
    };
    adapter._conn.emit("import", {
      m: {
        chat: "group@g.us",
        isGroup: true,
        sender: "999@s.whatsapp.net",
        name: "Bob",
        id: "G1",
        text: "group hi",
        key: { id: "G1", remoteJid: "group@g.us", participant: "999@s.whatsapp.net" },
        messageTimestamp: 1700000001,
        mtype: "documentMessage",
        msg: { mimetype: "application/pdf", fileLength: 3 },
        reply: async (content) => {
          sockCalls.push(["native-reply", content]);
          return { key: { id: "nr" } };
        },
        react: async (emoji) => {
          sockCalls.push(["native-react", emoji]);
          return { ok: true };
        },
        download: async () => Buffer.from("native-dl")
      }
    });
    const groupMsg = messages.at(-1);
    assert.equal(groupMsg.chat.type, "group");
    assert.deepEqual(groupMsg.media, { kind: "document", mime: "application/pdf", size: 3, id: "G1" });
    await groupMsg.reply("native");
    await groupMsg.react("👍");
    await groupMsg.typing(20);
    await groupMsg.read();
    const nativeDl = await groupMsg.download();
    assert.equal(nativeDl.buffer.toString(), "native-dl");
    assert.equal(await adapter.isBotAdmin("group@g.us"), true);
    assert.equal(await adapter.isBotAdmin("123@s.whatsapp.net"), false);

    // broadcast channel with missing sender falls back to chat id; no timestamp; no media download
    adapter._conn.emit("import", {
      m: {
        chat: "newsletter@newsletter",
        sender: "",
        id: "N1",
        text: "news",
        key: { id: "N1" },
        messageTimestamp: 0
      }
    });
    const channelMsg = messages.at(-1);
    assert.equal(channelMsg.chat.type, "channel");
    assert.equal(channelMsg.sender.id, "newsletter");
    assert.equal(await channelMsg.download(), null);
    assert.equal((await channelMsg.edit("x")).key.id, "sentkey");
    await adapter.destroy();
    assert.equal(await channelMsg.edit("x"), undefined);

    // methods requiring a connection fail cleanly after disconnect
    const idle = new WhatsAppAdapter("whatsapp:idle", "idle", {});
    assert.equal(await idle.isBotAdmin("group@g.us"), false);
    await assert.rejects(idle.sendMessage("x", "y"), /not connected/);
    await assert.rejects(idle.sendContent("x", { text: "y" }), /not connected/);
    assert.equal(idle.getCachedMessage({}), undefined);
    await assert.rejects(idle.groupRequestParticipants("g"), /not connected/);
  });
});
