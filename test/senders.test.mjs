import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const senders = require("../dist/cjs/sdk/senders.js");
const converter = require("../dist/cjs/sdk/common/converter.js");
const filetype = require("../dist/cjs/sdk/common/filetype.js");
const whatsapp = require("../dist/cjs/sdk/whatsapp.js");
const proxy = require("../dist/cjs/sdk/common/proxy.js");
const loader = require("../dist/cjs/sdk/loader.js");
const originalNeed = loader.need;

const patches = [];
const cleanup = [];
const originalHeader = globalThis.header;
const originalSettings = globalThis.settings;

function patch(obj, key, value) {
  patches.push([obj, key, obj[key]]);
  obj[key] = value;
}

function tmpDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hashan-senders-"));
  cleanup.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

afterEach(() => {
  while (patches.length) {
    const [obj, key, value] = patches.pop();
    try {
      obj[key] = value;
    } catch {}
  }
  while (cleanup.length) {
    try {
      cleanup.pop()();
    } catch {}
  }
  if (originalHeader === undefined) delete globalThis.header;
  else globalThis.header = originalHeader;
  if (originalSettings === undefined) delete globalThis.settings;
  else globalThis.settings = originalSettings;
});

function makeSock(extra = {}) {
  const calls = [];
  const sock = {
    calls,
    sendMessage: async (...args) => {
      calls.push(["sendMessage", ...args]);
      return { key: { id: "m1", remoteJid: args[0] }, message: args[1] };
    },
    relayMessage: async (...args) => {
      calls.push(["relayMessage", ...args]);
      return { key: { id: "r1" } };
    },
    ...extra
  };
  return sock;
}

describe("senders: rich text helpers", () => {
  it("sends modified and verified messages with thumbnails and ad replies", async () => {
    globalThis.header = "Header";
    globalThis.settings = { media: { sticker: { packname: "PN", author: "AU" } } };
    const sock = makeSock({
      parseMention: (text) => [`mention:${text.length}`],
      resize: async (b) => Buffer.concat([Buffer.from("r:"), b])
    });

    await senders.sendMessageModify(
      sock,
      "jid1",
      "hello",
      { key: "q" },
      {
        isForwarded: true,
        url: "https://example.com",
        title: "Title",
        body: "Body",
        ads: true,
        thumbnail: "https://thumb",
        largeThumb: true
      }
    );
    let sent = sock.calls[0];
    assert.equal(sent[1], "jid1");
    assert.equal(sent[2].text, "hello");
    assert.equal(sent[2].contextInfo.isForwarded, true);
    assert.equal(sent[2].contextInfo.externalAdReply.title, "Title");
    assert.equal(sent[2].contextInfo.externalAdReply.thumbnailUrl, "https://example.com");
    assert.equal(sent[2].contextInfo.externalAdReply.renderLargerThumbnail, true);
    assert.deepEqual(sent[3], { quoted: { key: "q" } });

    await senders.sendMessageModify(
      sock,
      "jid1",
      "preview",
      {},
      {
        type: "preview-link",
        url: "",
        thumbnail: "data:image/png;base64,QQ==",
        title: "",
        body: "",
        isForwarded: false
      }
    );
    sent = sock.calls.at(-1);
    assert.equal(sent[2].contextInfo.externalAdReply.thumbnail, "data:image/png;base64,QQ==");
    assert.equal(sent[2].contextInfo.externalAdReply.title, "Header");

    await senders.sendMessageModify(
      sock,
      "jid1",
      "preview2",
      {},
      {
        type: "preview-link",
        url: "https://u.test",
        thumbnail: "https://t.test",
        ads: true,
        largeThumb: true
      }
    );
    sent = sock.calls.at(-1);
    assert.equal(sent[2].matchedText, "https://u.test");
    assert.equal(sent[2].contextInfo.externalAdReply.thumbnailUrl, "https://u.test");

    const fallbackSock = makeSock({
      sendMessage: async (jid, content, opts) => {
        fallbackSock.calls.push([jid, content, opts]);
        return { key: { id: "x" } };
      }
    });
    await senders.sendMessageModify(
      fallbackSock,
      "jid2",
      "hi @12345678",
      { key: "q" },
      {
        thumbnail: "https://thumb.test",
        url: ""
      }
    );
    assert.deepEqual(fallbackSock.calls[0][1].contextInfo.mentionedJid, ["12345678@s.whatsapp.net"]);

    await senders.sendMessageVerify(sock, "jid1", "verify", "Name", { thumbnail: Buffer.from("t") });
    sent = sock.calls.at(-1);
    assert.equal(sent[2].text, "verify");
    assert.equal(sent[3].quoted.message.locationMessage.name, "Name");
    assert.ok(sent[3].quoted.message.locationMessage.jpegThumbnail);

    patch(converter, "resize", async (buf) => Buffer.concat([Buffer.from("c:"), buf]));
    const noResize = makeSock();
    await senders.sendMessageVerify(noResize, "jid1", "verify2", null, {
      thumbnail: Buffer.from("t"),
      title: "Fallback"
    });
    assert.equal(noResize.calls[0][3].quoted.message.locationMessage.name, "Fallback");
    assert.ok(noResize.calls[0][3].quoted.message.locationMessage.jpegThumbnail);

    await senders.sendMessageVerify(sock, "jid1", "ad", { key: { id: "ad" } }, {}, true, { foo: "bar" });
    sent = sock.calls.at(-1);
    assert.equal(sent[2].contextInfo.externalAdReply.title, "Header");
    assert.equal(sent[2].foo, "bar");
    assert.deepEqual(sent[3].quoted, { key: { id: "ad" } });

    await senders.sendMessageModifyV2(sock, "jid1", "modv2", "Fake", { largeThumb: true }, { extra: 1 });
    sent = sock.calls.at(-1);
    assert.equal(sent[2].contextInfo.externalAdReply.title, "Fake");
    assert.equal(sent[2].extra, 1);

    await senders.sendMessageVerifyV2(sock, "jid1", "verv2", "Fake2");
    sent = sock.calls.at(-1);
    assert.equal(sent[3].quoted.message.locationMessage.name, "Fake2");
  });

  it("sends progress updates with edit and relay fallbacks", async () => {
    patch(whatsapp, "delay", async () => {});
    const sock = makeSock();
    let step = 0;
    sock.sendMessage = async (jid, content, opts) => {
      sock.calls.push(["sendMessage", jid, content, opts]);
      if (content.text && content.text.startsWith("⬡⬡")) return { key: { id: "prog" } };
      step++;
      if (step === 1) throw new Error("edit failed");
      return { key: { id: "step" + step } };
    };
    const result = await senders.sendProgress(sock, "jid", "done", { key: "q" });
    assert.equal(result.key.id, "prog");
    assert.ok(sock.calls.some((c) => c[0] === "relayMessage"));
    assert.equal(sock.calls.at(-1)[2].text, "done");

    const noKey = makeSock({
      sendMessage: async () => ({})
    });
    assert.deepEqual(await senders.sendProgress(noKey, "jid", "x", {}), {});

    const outer = makeSock();
    let first = true;
    outer.sendMessage = async (jid, content) => {
      outer.calls.push(["sendMessage", jid, content]);
      if (first) {
        first = false;
        throw new Error("cannot start progress");
      }
      return { fallback: true };
    };
    assert.deepEqual(await senders.sendProgress(outer, "jid", "fallback", {}), { fallback: true });
    assert.equal(outer.calls.at(-1)[2].text, "fallback");
  });

  it("sends albums with validation, captions and failures", async () => {
    assert.equal(senders.sendAlbumMessage, senders.sndAlb);
    await assert.rejects(senders.sndAlb(makeSock(), 123, []), /jid must be string/);
    await assert.rejects(senders.sndAlb(makeSock(), "jid", []), /Minimum 2 media/);
    await assert.rejects(
      senders.sndAlb(makeSock(), "jid", [
        { type: "audio", data: { url: "https://x" } },
        { type: "image", data: { url: "https://y" } }
      ]),
      /must be 'image' or 'video'/
    );
    await assert.rejects(
      senders.sndAlb(makeSock(), "jid", [
        { type: "image", data: {} },
        { type: "image", data: {} }
      ]),
      /must be object with url or buffer/
    );
    await assert.rejects(senders.sndAlb(makeSock(), "jid", [Buffer.from("a"), { type: "image" }]), /must be/);

    patch(whatsapp, "delay", async () => {});
    const fake = {};
    patch(loader, "need", (id) => (id === "@whiskeysockets/baileys" ? fake : originalNeed(id)));
    fake.generateWAMessageFromContent = async (jid, content) => ({
      key: { id: "album", remoteJid: jid },
      message: content
    });
    let count = 0;
    fake.generateWAMessage = async (jid, content, opts) => {
      count++;
      if (count === 5) throw new Error("skip one");
      return { key: { id: "img" + count, remoteJid: jid }, message: content, upload: opts.upload };
    };
    const sock = makeSock({ upload: async () => "up" });
    const album = await senders.sndAlb(
      sock,
      "jid",
      [
        Buffer.from("img"),
        { image: "https://example.com/a.jpg", caption: "url cap" },
        { video: Buffer.from("vid") },
        { type: "image", data: Buffer.from("b"), caption: "cap" },
        { data: { url: "https://example.com/c.mp4" }, caption: "mp4" }
      ],
      {
        text: "Album caption",
        delay: 0,
        quoted: { key: { remoteJid: "r", fromMe: true, id: "q" }, message: { conversation: "q" } }
      }
    );
    assert.equal(album.key.id, "album");
    assert.ok(sock.calls[0][2].albumMessage);
    assert.ok(sock.calls[0][2].albumMessage.expectedImageCount >= 2);
    const imgCall = sock.calls.find(
      (c) => c[0] === "relayMessage" && c[1] === "jid" && c[2].image && c[2].caption === "Album caption"
    );
    assert.ok(imgCall);
    assert.ok(sock.calls.some((c) => c[0] === "relayMessage" && c[2].image && c[2].caption === "url cap"));
  });

  it("converts media to stickers and sends PTV/contact data", async () => {
    globalThis.settings = { media: { sticker: { packname: "PN", author: "AU" } } };
    const sock = makeSock();
    await assert.rejects(senders.sendVideoAsSticker(sock, "jid", "missing-file", {}), /Invalid media/);
    await assert.rejects(senders.sendVideoAsSticker(sock, "jid", Buffer.alloc(0), {}), /Invalid media/);

    let stickerOpts = null;
    patch(converter, "sticker", async (buffer, opts) => {
      stickerOpts = opts;
      return Buffer.concat([Buffer.from("stk:"), buffer]);
    });
    const out = await senders.sendVideoAsSticker(
      sock,
      "jid",
      Buffer.from("media"),
      { key: "q" },
      { packname: "P", author: "A", categories: ["C"], extra: 1 },
      { ephemeral: 2 }
    );
    assert.equal(out.toString(), "stk:media");
    assert.deepEqual(stickerOpts, { packname: "P", author: "A", categories: ["C"] });
    const stickerSent = sock.calls.at(-1);
    assert.equal(stickerSent[2].sticker.toString(), "stk:media");
    assert.equal(stickerSent[2].extra, 1);
    assert.deepEqual(stickerSent[3], { quoted: { key: "q" }, ephemeral: 2 });

    await senders.sendVideoAsSticker(makeSock(), "jid", Buffer.from("m"), {}, {});
    assert.deepEqual(stickerOpts, { packname: "PN", author: "AU", categories: [""] });

    await senders.sendPtv(sock, "jid", Buffer.from("vid"), { key: "q" }, { caption: "ptv" });
    const call = sock.calls.at(-1);
    assert.equal(call[2].video.toString(), "vid");
    assert.equal(call[2].ptv, true);
    assert.equal(call[2].caption, "ptv");

    await senders.sendPtv(sock, "jid", "data:image/png;base64,QQ==", {});
    assert.equal(sock.calls.at(-1)[2].video.toString(), "A");

    const dir = tmpDir();
    const mediaFile = path.join(dir, "pic.png");
    fs.writeFileSync(mediaFile, Buffer.from("file-media"));
    await senders.sendPtv(sock, "jid", mediaFile, {});
    assert.equal(sock.calls.at(-1)[2].video.toString(), "file-media");
    await senders.sendPtv(sock, "jid", path.join(dir, "missing.png"), {});
    assert.equal(sock.calls.at(-1)[2].video.length, 0);

    async function contactTest(data, extra = {}) {
      const s = makeSock({
        getBusinessProfile: async () => ({ description: "Biz desc" }),
        profilePictureUrl: async () => null,
        ...extra
      });
      const res = await senders.sendContact(
        s,
        "jid",
        data,
        { key: "q" },
        { org: "Org", website: "https://w", email: "e@x" },
        { eph: 1 }
      );
      return { s, res };
    }
    const one = await contactTest([{ number: "+1 555 000 1111", name: "Alice", about: "Hi" }]);
    assert.equal(one.s.calls[0][2].contacts.displayName, "Alice");
    assert.match(one.s.calls[0][2].contacts.contacts[0].vcard, /X-WA-BIZ-DESCRIPTION:Biz desc/);
    assert.match(one.s.calls[0][2].contacts.contacts[0].vcard, /ORG:Org/);
    assert.match(one.s.calls[0][2].contacts.contacts[0].vcard, /URL;type=Website:https:\/\/w/);
    assert.match(one.s.calls[0][2].contacts.contacts[0].vcard, /EMAIL;type=Email:e@x/);
    assert.doesNotMatch(one.s.calls[0][2].contacts.contacts[0].vcard, /Hashan|Akano/i);
    assert.deepEqual(one.s.calls[0][3], { quoted: { key: "q" }, eph: 1 });
    assert.equal(one.s.calls[0][2].contacts.contacts[0].displayName, "Alice");

    const single = await contactTest({ number: "+1 555 000 1111", name: "Solo", about: "Single" });
    assert.equal(single.s.calls[0][2].contacts.displayName, "Solo");
    assert.equal(single.s.calls[0][2].contacts.contacts.length, 1);

    const two = await contactTest([
      ["15550002222", "Bob", "Yo"],
      { phone: "15550003333", name: "Carol" },
      { number: "", name: "Invalid" }
    ]);
    assert.equal(two.s.calls[0][2].contacts.contacts.length, 2);
    assert.equal(two.s.calls[0][2].contacts.displayName, "2 contacts");
    assert.equal(two.s.calls[0][2].contacts.contacts[1].displayName, "Carol");

    const proxyCalls = [];
    patch(proxy, "proxyFetch", async (...args) => {
      proxyCalls.push(args);
      return { ok: true, arrayBuffer: async () => Buffer.from("pic") };
    });
    const withPic = makeSock({
      getBusinessProfile: async () => {
        throw new Error("no biz");
      },
      profilePictureUrl: async () => "https://pic.test/a.png",
      proxy: "http://127.0.0.1:8080"
    });
    await senders.sendContact(withPic, "jid", [{ number: "15550004444", name: "Dan" }], {});
    assert.match(withPic.calls[0][2].contacts.contacts[0].vcard, /PHOTO;BASE64:/);
    assert.deepEqual(proxyCalls.at(-1)[1], { proxy: "http://127.0.0.1:8080" });
    await assert.rejects(
      senders.sendContact(makeSock(), "jid", [{ name: "No Number" }], {}),
      /No valid contacts/
    );
  });

  it("reports polls, forwards, downloads and group statuses", async () => {
    const fake = {};
    patch(loader, "need", (id) => (id === "@whiskeysockets/baileys" ? fake : originalNeed(id)));
    fake.generateWAMessage = async (jid, content) => ({ key: { id: "poll" + jid }, message: content });
    const sock = makeSock();
    const pollMsg = await senders.pollResult(
      sock,
      "jid",
      {
        name: "Fav",
        votes: [
          { optionName: "A", count: "2" },
          { name: "B", voteCount: 1 }
        ],
        pollType: 1
      },
      { key: "q" },
      { opt: 1 }
    );
    assert.equal(pollMsg.key.id, "polljid");
    assert.equal(sock.calls.at(-1)[0], "relayMessage");
    const fallbackSock = makeSock({
      sendMessage: async (...args) => {
        fallbackSock.calls.push(["sendMessage", ...args]);
        return { fallback: true };
      }
    });
    fake.generateWAMessage = async () => {
      throw new Error("gen fail");
    };
    const fb = await senders.pollResult(
      fallbackSock,
      "jid",
      { title: "Fallback", options: [{ text: "X", votes: 3 }] },
      { key: "q" }
    );
    assert.deepEqual(fb, { fallback: true });
    assert.match(fallbackSock.calls.at(-1)[2].text, /1\. X: 3 votes/);

    // copyNForward with and without view-once unwrapping
    fake.proto = {
      Message: { fromObject: (m) => JSON.parse(JSON.stringify(m)) }
    };
    const fwdSock = makeSock();
    const fwdMsg = { message: { imageMessage: { caption: "hi" } }, key: { id: "f1" } };
    const returned = await senders.copyNForward(fwdSock, "jid", fwdMsg, true, { extra: 1 });
    assert.equal(returned, fwdMsg);
    assert.equal(fwdSock.calls[0][2].imageMessage.contextInfo.isForwarded, true);
    assert.equal(fwdSock.calls[0][2].imageMessage.contextInfo.forwardingScore, 1);
    assert.equal(fwdSock.calls[0][3].messageId, "f1");

    const voMsg = {
      message: { viewOnceMessage: { message: { imageMessage: { caption: "secret" } } } },
      key: { id: "v1" }
    };
    await senders.copyNForward(fwdSock, "jid", voMsg, false, { readViewOnce: true });
    assert.ok(voMsg.message.imageMessage);
    assert.equal(fwdSock.calls.at(-1)[2].imageMessage.caption, "secret");

    // downloadAndSaveMediaMessage
    const dir = tmpDir();
    patch(filetype, "fileTypeFromBuffer", async (b) => (b.toString() === "ab" ? { ext: "png" } : null));
    fake.downloadContentFromMessage = async () => ({
      async *[Symbol.asyncIterator]() {
        yield Buffer.from("a");
        yield Buffer.from("b");
      }
    });
    const saved = await senders.downloadAndSaveMediaMessage(
      {},
      { msg: { mimetype: "image/png" }, mtype: "imageMessage" },
      path.join(dir, "out"),
      true
    );
    assert.equal(saved, path.join(dir, "out.png"));
    assert.equal(fs.readFileSync(saved, "utf8"), "ab");
    const savedNoExt = await senders.downloadAndSaveMediaMessage(
      {},
      { mimetype: "text/plain" },
      path.join(dir, "raw"),
      false
    );
    assert.equal(savedNoExt, path.join(dir, "raw"));

    // groupStatus across input shapes and branches
    let generated = [];
    let generateImpl = async (jid, content, opts) => {
      generated.push({ jid, content, opts });
      return { key: { id: "g" + generated.length }, message: { ...content, messageContextInfo: null } };
    };
    fake.generateWAMessage = async (...args) => generateImpl(...args);
    const gs = makeSock();
    const g1 = await senders.groupStatus(gs, "group1", {
      text: "hello",
      background: "#ffffff",
      color: "#000000",
      font: 3
    });
    assert.equal(g1.key.id, "g1");
    assert.equal(generated.at(-1).content.text, "hello");
    assert.equal(typeof generated.at(-1).content.backgroundColor, "number");
    assert.equal(generated.at(-1).content.font, 3);

    await senders.groupStatus(gs, "group1", "plain");
    assert.equal(generated.at(-1).content.text, "plain");
    assert.equal(generated.at(-1).content.groupStatus, "group1");

    await senders.groupStatus(gs, "group1", "string-bg", { background: "#000" });
    assert.equal(typeof generated.at(-1).content.backgroundColor, "number");

    await senders.groupStatus(gs, "group1", { background: "#123456" });
    assert.equal(generated.at(-1).content.text, "Hi!");

    await senders.groupStatus(gs, "group1", null);
    assert.equal(generated.at(-1).content.text, "Hi!");
    await senders.groupStatus(gs, "group1", {});
    assert.equal(generated.at(-1).content.text, "[object Object]");

    await senders.groupStatus(gs, "group1", {
      message: { imageMessage: { caption: "old" } },
      caption: "cap"
    });
    assert.equal(generated.at(-1).content.imageMessage.caption, "cap");
    assert.equal(generated.at(-1).content.groupStatus, "group1");

    await senders.groupStatus(gs, "group1", { message: { text: "inside" }, caption: "z" });
    assert.equal(generated.at(-1).content.text, "inside");
    assert.equal(generated.at(-1).content.groupStatus, "group1");

    const mimeSequence = ["image/png", "video/mp4", "audio/mpeg", "application/octet-stream"];
    let mimeIndex = 0;
    patch(filetype, "fileTypeFromBuffer", async () => ({ mime: mimeSequence[mimeIndex++] || "" }));
    await senders.groupStatus(gs, "group1", {
      media: Buffer.from("media"),
      caption: "c",
      background: "#abc"
    });
    await senders.groupStatus(gs, "group1", { media: Buffer.from("media"), caption: "c" });
    await senders.groupStatus(gs, "group1", {
      media: Buffer.from("media"),
      caption: "c",
      background: "#abc"
    });
    await senders.groupStatus(gs, "group1", { media: Buffer.from("media"), caption: "c" });
    assert.equal(generated.at(-4).content.image.toString(), "media");
    assert.equal(generated.at(-3).content.video.toString(), "media");
    assert.equal(generated.at(-2).content.mimetype, "audio/mpeg");
    assert.equal(generated.at(-2).content.ptt, false);
    assert.equal(generated.at(-1).content.image.toString(), "media");

    const mediaPath = path.join(dir, "g.jpg");
    fs.writeFileSync(mediaPath, Buffer.from("jpg"));
    patch(filetype, "fileTypeFromBuffer", async () => ({ mime: "image/jpeg" }));
    await senders.groupStatus(gs, "group1", { media: mediaPath, caption: "file" });
    assert.equal(generated.at(-1).content.image.toString(), "jpg");
    await senders.groupStatus(gs, "group1", { media: path.join(dir, "nope.jpg") });
    assert.equal(generated.at(-1).content.image.length, 0);

    // key+message success and fallback path
    const keyRelay = makeSock();
    generateImpl = async (jid, content) => ({ key: { id: "kmsg" }, message: content });
    await senders.groupStatus(keyRelay, "group1", {
      key: { id: "orig" },
      message: { imageMessage: { caption: "x" } }
    });
    assert.equal(keyRelay.calls.at(-1)[2].image.caption, "x");
    generateImpl = async () => {
      throw new Error("gen failed");
    };
    const keyFallback = await senders.groupStatus(keyRelay, "group1", {
      key: { id: "orig2" },
      message: { imageMessage: { caption: "direct" } }
    });
    assert.equal(keyFallback.key.id, "orig2");
    assert.equal(keyRelay.calls.at(-1)[3].messageId, "orig2");

    // private status branch (success + fallback)
    generated = [];
    generateImpl = async (jid, content) => {
      generated.push({ jid, content });
      return { key: { id: "att" }, message: { ...content, messageContextInfo: null } };
    };
    const privSock = makeSock();
    await senders.groupStatus(privSock, "group1", { text: "status" }, { private: {} });
    assert.equal(generated.at(-1).jid, "status@broadcast");
    const privRelay = privSock.calls.at(-1);
    assert.equal(privRelay[1], "status@broadcast");
    assert.equal(privRelay[2].messageContextInfo.statusAttribution.type, 1);
    assert.equal(privRelay[2].messageContextInfo.statusAttribution.groupStatus.attributionTag, "🔥");
    assert.equal(privRelay[3].messageId, "att");
    assert.deepEqual(privRelay[3].statusJidList, ["group1"]);

    let privThrown = false;
    generateImpl = async (jid, content) => {
      if (!privThrown) {
        privThrown = true;
        throw new Error("status send failed");
      }
      generated.push({ jid, content });
      return { key: { id: "privfallback" }, message: { ...content, messageContextInfo: null } };
    };
    const privFallback = await senders.groupStatus(
      privSock,
      "group1",
      { media: Buffer.from("x") },
      { private: { emoji: "⭐" } }
    );
    assert.equal(privFallback.key.id, "privfallback");
    assert.equal(generated.at(-1).jid, "group1");

    // normal generate fails, status fallback succeeds
    let normalCalls = 0;
    generateImpl = async (jid, content) => {
      if (!jid.startsWith("status@")) {
        normalCalls++;
        throw new Error("normal failed");
      }
      return { key: { id: "statusok" }, message: { ...content, messageContextInfo: null } };
    };
    const fallbackMsg = await senders.groupStatus(gs, "group1", "fallback");
    assert.equal(fallbackMsg.key.id, "statusok");
    assert.equal(normalCalls, 1);

    // both fail -> rejects
    generateImpl = async () => {
      throw new Error("all failed");
    };
    await assert.rejects(senders.groupStatus(gs, "group1", "nope"), /all failed/);
  });
});
