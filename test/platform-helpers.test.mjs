import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import * as Telegram from "../dist/cjs/sdk/telegram.js";
import * as Discord from "../dist/cjs/sdk/discord.js";
import * as Exif from "../dist/cjs/sdk/exif.js";
import * as Voip from "../dist/cjs/sdk/voip.js";

const require = createRequire(import.meta.url);
const converter = require("../dist/cjs/sdk/common/converter.js");

const cleanup = [];
afterEach(() => {
  while (cleanup.length) {
    try {
      cleanup.pop()();
    } catch {}
  }
});

function tmpDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hashan-helpers-"));
  cleanup.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

describe("telegram helpers", () => {
  it("escapes, chunks, builds keyboards and sends through contexts/APIs", async () => {
    assert.equal(Telegram.Esc("<b>&\"'"), "&lt;b&gt;&amp;&quot;'");
    assert.equal(Telegram.Esc(null), "");
    assert.deepEqual(Telegram.chop("", 10), []);
    assert.deepEqual(Telegram.chop("abcdefg", 3), ["abc", "def", "g"]);
    assert.equal(Telegram.chop("x".repeat(4000)).length, 2);

    const calls = [];
    const ctx = {
      replyWithChatAction: async (a) => calls.push(["action", a]),
      reply: async (t, e) => calls.push(["reply", t, e]),
      replyWithVideo: async (s, e) => calls.push(["video", s, e]),
      replyWithLivePhoto: async (s, p, e) => calls.push(["live", s, p, e]),
      answerCallbackQuery: async (t) => calls.push(["tap", t]),
      react: async (e) => calls.push(["react", e]),
      msg: { message_id: 9, photo: [{ file_id: "small" }, { file_id: "big", file_size: 20 }] },
      chat: { id: 42 },
      from: { id: 7, username: "alice", first_name: "Alice" },
      message: { message_id: 9, caption: "cap", document: { file_id: "doc1", file_name: "a.pdf" } }
    };
    await Telegram.presence(ctx, "upload_photo");
    await Telegram.typing({
      api: { sendChatAction: async (id, a) => calls.push(["api-action", id, a]) },
      chat: { id: 42 }
    });
    await Telegram.typing({});
    await Telegram.reply(ctx, "hello", { parse_mode: "HTML" });
    await Telegram.reply({}, "ignored");
    await Telegram.sendVideo(ctx, "vid", { caption: "c" });
    await Telegram.sendVideo(
      { api: { sendVideo: async (id, v, e) => calls.push(["api-video", id, v, e]) }, chat: { id: 5 } },
      "v2",
      {}
    );
    await Telegram.sendVideo({}, "x");
    await Telegram.answerTap(ctx, "x".repeat(250));
    await Telegram.sendReact(ctx, "🔥");
    await Telegram.sendLivePhoto(ctx, "s", { photo: "p", caption: "c" });
    await Telegram.sendLivePhoto(
      { api: { sendLivePhoto: async (...a) => calls.push(["api-live", ...a]) }, chat: { id: 3 } },
      "s2",
      {}
    );
    await Telegram.sendLivePhoto({}, "x");
    assert.equal(calls.find((c) => c[0] === "action")[1], "upload_photo");
    assert.equal(calls.find((c) => c[0] === "api-action")[1], 42);
    assert.equal(calls.find((c) => c[0] === "reply")[1], "hello");
    assert.equal(calls.find((c) => c[0] === "tap")[1].length, 200);
    assert.equal(calls.find((c) => c[0] === "live")[1], "s");
    assert.ok(calls.some((c) => c[0] === "api-live"));

    const kb = Telegram.keyboard([[["A", "a"], { text: "B", callback_data: "b" }]]);
    assert.deepEqual(kb.reply_markup.inline_keyboard[0][0], { text: "A", callback_data: "a" });
    assert.equal(kb.reply_markup.inline_keyboard[0][1].text, "B");
  });

  it("sets profile fields, votes, reactions and classifies errors", async () => {
    const calls = [];
    const api = {
      setMyDescription: async (...a) => calls.push(["desc", ...a]),
      setMyName: async (...a) => calls.push(["name", ...a]),
      setMyShortDescription: async (...a) => calls.push(["short", ...a]),
      setMessageReaction: async (...a) => calls.push(["reaction", ...a]),
      sendPoll: async (...a) => calls.push(["poll", ...a])
    };
    await Telegram.setBio(api, "x".repeat(600));
    await Telegram.setBio(api, "bio", "en");
    await Telegram.setName(api, "n".repeat(80));
    await Telegram.setName(api, "name", "en");
    await Telegram.setShortDescription(api, "d".repeat(200));
    await Telegram.setShortDescription(api, "desc", "en");
    assert.equal(calls.find((c) => c[0] === "desc")[1].length, 512);
    assert.equal(calls.find((c) => c[0] === "name")[1].length, 64);
    assert.equal(calls.find((c) => c[0] === "short")[1].length, 120);
    assert.ok(calls.some((c) => c[0] === "desc" && c[2]?.language_code === "en"));
    assert.ok(calls.some((c) => c[0] === "name" && c[2]?.language_code === "en"));
    assert.ok(calls.some((c) => c[0] === "short" && c[2]?.language_code === "en"));

    const reactCtx = { react: async () => null };
    await Telegram.sendReact(reactCtx);
    await Telegram.sendReact({ api, chat: { id: 1 }, msg: { message_id: 5 } }, "👍");
    assert.ok(calls.some((c) => c[0] === "reaction" && c[2] === 5 && c[3][0].emoji === "👍"));
    await Telegram.deleteMessageReaction({ api, chat: { id: 1 }, msg: { message_id: 5 } });
    await Telegram.deleteMessageReaction({ api, chat: { id: 1 }, message: { message_id: 6 } }, 6);
    await Telegram.deleteMessageReaction({ api, chat: { id: 1 } });
    assert.equal(calls.filter((c) => c[0] === "reaction" && c[3].length === 0).length, 2);

    await assert.rejects(Telegram.sendVote(api, 1, "", ["a", "b"]), /needs a question/);
    await assert.rejects(Telegram.sendVote(api, 1, "Q", ["a"]), /at least 2/);
    await Telegram.sendVote(api, 1, "Q", ["a", "b", ""], { anonymous: false });
    assert.ok(calls.some((c) => c[0] === "poll" && c[3].length === 2));

    const g = Object.assign(Object.create(Telegram.GrammyError.prototype), {
      description: "Bad Request",
      error_code: 409,
      message: "conflict"
    });
    const h = Object.assign(Object.create(Telegram.HttpError.prototype), { message: "http boom" });
    assert.equal(Telegram.isConflict(g), true);
    assert.equal(Telegram.isConflict({ message: "409 Conflict" }), true);
    assert.equal(Telegram.isConflict(new Error("nope")), false);
    assert.equal(Telegram.classifyError(g).kind, "grammy");
    assert.equal(Telegram.classifyError(h).kind, "http");
    const plain = Telegram.classifyError({ message: "boom", ctx: { updateType: "message" } });
    assert.equal(plain.kind, "unknown");
    assert.equal(plain.updateType, "message");
    assert.ok(Telegram.cls("Bot"));
    assert.equal(Telegram.cls("DefinitelyMissing"), null);
    assert.ok(Telegram.engine().Bot);
    assert.ok(typeof Telegram.hydrateFiles() === "function" || Telegram.hydrateFiles() === null);
    assert.ok(Telegram.mediaFile(Buffer.from("x"), "a.png"));
  });

  it("retries transient send errors and fetches/downloads files", async () => {
    assert.equal(await Telegram.sendRetry(async () => "ok", 2), "ok");
    let attempts = 0;
    const realSetTimeout = globalThis.setTimeout;
    globalThis.setTimeout = (fn, ms, ...args) => realSetTimeout(fn, ms > 50 ? 1 : ms, ...args);
    try {
      await assert.rejects(
        Telegram.sendRetry(async () => {
          attempts++;
          throw new Error(attempts === 1 ? "429 retry after 1" : "timeout");
        }, 2),
        /timeout/
      );
    } finally {
      globalThis.setTimeout = realSetTimeout;
    }
    assert.equal(attempts, 2);
    await assert.rejects(
      Telegram.sendRetry(async () => {
        throw new Error("fatal");
      }, 2),
      /fatal/
    );

    const dir = tmpDir();
    const file = path.join(dir, "dl.bin");
    fs.writeFileSync(file, Buffer.from("downloaded"));
    const buf = await Telegram.fetchFile(
      { api: { getFile: async () => ({ download: async () => file }) } },
      "f1"
    );
    assert.equal(buf.toString(), "downloaded");
    assert.equal(fs.existsSync(file), false);

    const realFetch = globalThis.fetch;
    globalThis.fetch = async (url) => ({
      ok: true,
      arrayBuffer: async () => Buffer.from("via-" + url)
    });
    try {
      const viaUrl = await Telegram.fetchFile(
        { api: { getFile: async () => ({ getUrl: () => "https://x.test/f" }) } },
        "f2"
      );
      assert.match(viaUrl.toString(), /via-https:\/\/x\.test\/f/);
      const viaPath = await Telegram.fetchFile(
        { api: { token: "123:ABC", getFile: async () => ({ file_path: "photos/p.jpg" }) } },
        "f3"
      );
      assert.equal(viaPath.toString(), "via-https://api.telegram.org/file/bot123:ABC/photos/p.jpg");
      const msg = Telegram.readMsg({
        chat: { id: 10 },
        from: { id: 20, first_name: "A", last_name: "B" },
        message: {
          message_id: 30,
          text: "hi",
          photo: [{ file_id: "p" }],
          document: { file_id: "d", file_size: 3 }
        },
        api: { getFile: async () => ({ getUrl: () => "https://x.test/f" }) }
      });
      assert.equal(msg.platform, "telegram");
      assert.equal(msg.chatId, "10");
      assert.equal(msg.username, "A B");
      assert.equal(msg.files.length, 2);
      assert.match((await msg.download()).toString(), /via-/);
      const empty = Telegram.readMsg({
        message: {
          message_id: 1,
          video: { file_id: "v" },
          audio: { file_id: "a" },
          voice: { file_id: "vo" },
          sticker: { file_id: "s" },
          animation: { file_id: "an" }
        }
      });
      assert.equal(empty.files.length, 5);
    } finally {
      globalThis.fetch = realFetch;
    }
    await assert.rejects(Telegram.fetchFile({ api: { getFile: async () => null } }, "x"), /not found/);
    await assert.rejects(
      Telegram.fetchFile({ api: { getFile: async () => ({}) } }, "x"),
      /Download unavailable/
    );
  });

  it("sets command menus and rejects unsupported rich message calls", async () => {
    assert.equal(await Telegram.setMyCommands("t", []), false);
    const realFetch = globalThis.fetch;
    const calls = [];
    let reply = { ok: true };
    globalThis.fetch = async (url, opts) => {
      calls.push({ url, opts });
      return { json: async () => reply };
    };
    try {
      assert.equal(await Telegram.setMyCommands("tok", [{ command: "PING", description: "Ping" }]), true);
      assert.match(calls[0].url, /\/bottok\/setMyCommands$/);
      assert.equal(JSON.parse(calls[0].opts.body).commands[0].command, "ping");
      reply = { ok: false, description: "denied" };
      await assert.rejects(
        Telegram.setMyCommands("tok", [{ command: "ping", description: "P" }]),
        /setMyCommands failed/
      );
    } finally {
      globalThis.fetch = realFetch;
    }
    await assert.rejects(Telegram.sendRichMessageDraft("t", 1, 2, {}), /no method sendRichMessageDraft/);
    await assert.rejects(Telegram.sendRichMessage("t", 1, {}), /no method sendRichMessage/);
  });
});

describe("discord helpers", () => {
  it("builds embeds, buttons, rows, reads messages and formats helpers", async () => {
    const dir = tmpDir();
    fs.mkdirSync(path.join(dir, "icons"), { recursive: true });
    fs.writeFileSync(path.join(dir, "icons", "star.png"), Buffer.from([137, 80, 78, 71]));
    assert.equal(Discord.icons(path.join(dir, "icons")), path.join(dir, "icons"));
    assert.equal(Discord.icons(), path.join(dir, "icons"));
    assert.equal(Discord.icons(null), null);

    const embed = Discord.card();
    assert.equal(typeof embed.setTitle, "function");
    const btn = Discord.button("go", "Go");
    assert.equal(typeof btn.setCustomId, "function");
    assert.ok(Discord.actionRow([btn]));

    assert.equal(Discord.meter(50, 100, 10), "[#####-----] 50/100");
    assert.equal(Discord.clock(500), "1s");
    assert.equal(Discord.clock(65_000), "1m 5s");
    assert.equal(Discord.clock(3_665_000), "1h 1m");
    assert.equal(Discord.chop("abcdef", 3).join("|"), "abc|def");
    assert.equal(Discord.chop("abc").length, 1);

    const md = Discord.md("**unclosed and ```code`` and [link]() and \\[x\\] and $$y$$");
    assert.ok(!md.includes("[link]()"));
    assert.ok(!md.includes("**unclosed"));
    assert.ok(md.includes("```"));
    assert.match(md, /```\nx\n```/);
    assert.match(Discord.md("\\(a\\)"), /`a`/);
    assert.match(Discord.md("$$z$$"), /```/);

    const iconsDir = path.join(dir, "icons");
    Discord.icons(iconsDir);
    const att = Discord.attach("star", iconsDir);
    assert.equal(att.length, 1);
    assert.equal(att[0].name, "star.png");
    assert.deepEqual(Discord.attach("missing", iconsDir), []);
    assert.deepEqual(Discord.attach("star", path.join(dir, "nope")), []);
    const embed2 = {
      setThumbnail(v) {
        this.thumb = v;
      }
    };
    assert.equal(Discord.thumb("star", embed2, iconsDir).length, 1);
    assert.equal(embed2.thumb, "attachment://star.png");
    assert.deepEqual(Discord.thumb("missing", embed2, iconsDir), []);
    Discord.icons(null);

    const target = {
      sent: [],
      sendTyping: async () => target.sent.push("typing")
    };
    await Discord.typing({ channel: target });
    await Discord.typing(target);
    await Discord.typing({});
    assert.equal(target.sent.length, 2);

    const interaction = {
      edits: [],
      deferReply: async (o) => interaction.edits.push(o),
      editReply: async (c) => ({ edited: c }),
      followUp: async (c) => ({ followed: c })
    };
    await Discord.thinking(interaction, false);
    await Discord.thinking(interaction, true);
    await Discord.thinking(interaction);
    assert.deepEqual(interaction.edits[0], {});
    assert.equal(interaction.edits[1].flags, 64);
    assert.equal("ephemeral" in interaction.edits[1], false);
    assert.deepEqual(interaction.edits[2], {});
    assert.deepEqual(await Discord.editReply(interaction, "x"), { edited: "x" });
    assert.deepEqual(await Discord.followUp(interaction, "y"), { followed: "y" });

    const p1 = Discord.poll("Question?", ["A", "B"], { multiselect: true, duration: 60 });
    assert.equal(p1.question.text, "Question?");
    assert.equal(p1.answers.length, 2);
    assert.deepEqual(p1.answers[0], { text: "A" });
    assert.equal(p1.allowMultiselect, true);
    assert.equal(p1.allow_multiselect, undefined);
    assert.equal(p1.duration, 60);
    const p2 = Discord.poll({ text: "Q" }, [{ emoji: "👍", poll_media: { text: "T" } }], { layoutType: 2 });
    assert.deepEqual(p2.answers[0], { text: "T", emoji: "👍" });
    assert.equal(p2.layoutType, 2);
    assert.equal(p2.layout_type, undefined);
    assert.throws(() => Discord.poll("", ["A"]), /question is required/);
    assert.throws(() => Discord.poll("Q", []), /at least one answer/);

    const msgObj = {
      id: "d1",
      content: "hello",
      channel: { id: "c1", send: async (c) => ({ sent: c }) },
      guild: { id: "g1" },
      author: { id: "u1", username: "bob" },
      attachments: new Map([
        ["a", { url: "https://cdn/x.png", contentType: "image/png", name: "x.png", size: 12 }]
      ]),
      reference: { messageId: "r1" },
      reply: async (c) => ({ replied: c }),
      react: async (e) => ({ reacted: e }),
      edit: async (c) => ({ edited: c }),
      startThread: async (o) => ({ thread: o })
    };
    const dm = Discord.readMsg(msgObj);
    assert.equal(dm.platform, "discord");
    assert.equal(dm.chatId, "c1");
    assert.equal(dm.guildId, "g1");
    assert.equal(dm.userId, "u1");
    assert.equal(dm.attachments.length, 1);
    assert.equal(dm.referenceId, "r1");
    assert.deepEqual(await dm.reply("hey"), { replied: "hey" });
    assert.deepEqual(await dm.react("👍"), { reacted: "👍" });
    assert.deepEqual(await dm.editReply("e"), { edited: "e" });
    assert.deepEqual(await dm.followUp("f"), { sent: "f" });
    assert.equal((await dm.thread("T", 60)).thread.name, "T");
    const empty = Discord.readMsg({});
    assert.equal(empty.chatId, "");
    assert.equal(empty.text, "");
    assert.equal(empty.attachments.length, 0);
    assert.throws(() => empty.reply("x"));
    assert.equal(await empty.thread("T"), null);

    const collector = new EventEmitter();
    const collected = [];
    const watchMsg = {
      createMessageComponentCollector(cfg) {
        collected.push(cfg);
        return collector;
      }
    };
    let ended = false;
    let got = null;
    const watcher = await Discord.watch(
      watchMsg,
      () => true,
      1000,
      (m) => (ended = !!m),
      (i) => (got = i)
    );
    collector.emit("collect", { id: 1 });
    collector.emit("end");
    assert.ok(watcher);
    assert.equal(got.id, 1);
    assert.equal(ended, true);
    assert.equal(collected[0].time, 1000);
    let optsEnded = false;
    const w2 = await Discord.watch(watchMsg, () => true, 500, {
      componentType: 3,
      max: 2,
      idle: 10,
      onCollect: () => {},
      onEnd: () => (optsEnded = true)
    });
    collector.emit("end");
    assert.ok(w2);
    assert.equal(optsEnded, true);
    assert.equal(await Discord.watch({}, () => true, 10), null);

    let editedClear = null;
    Discord.clear({ edit: async (x) => (editedClear = x) });
    await new Promise((r) => setTimeout(r, 5));
    assert.deepEqual(editedClear, { components: [] });

    const ui = Discord.ui();
    assert.ok(ui.embed());
    assert.ok(ui.btn("id", "Label"));
    assert.ok(ui.row([ui.btn("id2", "Label")]));
    assert.equal(ui.bar(1, 2, 4), "[##--] 1/2");
    assert.equal(ui.fmtTime(1000), "1s");
    assert.equal(ui.chunk("abcdef", 2).length, 3);
    assert.match(ui.rich("**x**"), /\*\*x\*\*/);
    ui.strip({ edit: async () => {} });
    await ui.collect(watchMsg, () => true, 100);
    assert.deepEqual(ui.file("missing"), []);
    assert.deepEqual(ui.art("missing", embed2), []);
  });
});

describe("exif helpers", () => {
  it("delegates conversion/EXIF work to the converter", async () => {
    const original = {
      sticker: converter.sticker,
      addExif: converter.addExif,
      ffmpeg: converter.ffmpeg
    };
    const calls = [];
    converter.sticker = async (buffer, opts) => {
      calls.push(["sticker", buffer.toString(), opts]);
      return Buffer.from("sticker-out");
    };
    converter.addExif = async (buffer, packname, author) => {
      calls.push(["exif", buffer.toString(), packname, author]);
      return Buffer.from("exif-out");
    };
    converter.ffmpeg = async (buffer, args, from, to) => {
      calls.push(["ffmpeg", buffer.toString(), from, to, args.length]);
      return calls.length % 2 ? { toBuffer: async () => Buffer.from("ff1") } : { data: Buffer.from("ff2") };
    };
    try {
      assert.equal(
        (await Exif.writeExifImg(Buffer.from("img"), { packname: "P", author: "A" })).toString(),
        "sticker-out"
      );
      assert.equal((await Exif.writeExifVid(Buffer.from("vid"))).toString(), "sticker-out");
      assert.equal((await Exif.writeExifWebp(Buffer.from("webp"))).toString(), "exif-out");
      assert.equal(
        (await Exif.writeExifWebp(Buffer.from("webp"), { packname: "X", author: "Y" })).toString(),
        "exif-out"
      );
      assert.equal((await Exif.imageToWebp(Buffer.from("png"))).toString(), "ff1");
      assert.equal((await Exif.videoToWebp(Buffer.from("mp4"))).toString(), "ff2");
      assert.deepEqual(calls[0], ["sticker", "img", { packname: "P", author: "A" }]);
      assert.deepEqual(calls[1], ["sticker", "vid", { packname: undefined, author: undefined }]);
      assert.deepEqual(calls[2], ["exif", "webp", "Sticker", "Bot"]);
      assert.deepEqual(calls[3], ["exif", "webp", "X", "Y"]);
      assert.equal(calls[4][2], "png");
      assert.equal(calls[4][3], "webp");
      assert.equal(calls[5][2], "mp4");
      assert.equal(calls[5][3], "webp");
    } finally {
      Object.assign(converter, original);
    }
  });
});

describe("voip helpers", () => {
  it("validates calls, loads an engine and manages its lifecycle", async () => {
    assert.deepEqual(Voip.RESOLUTIONS, ["240p", "360p", "480p", "720p", "1080p"]);
    assert.equal(Voip.DEFAULT_ENGINE, null);

    const noEngine = new Voip.VoiceCall({});
    await assert.rejects(noEngine.call("+15551234567"), /engine is not configured/);
    await assert.rejects(noEngine.call(""), /Invalid phone number/);
    await noEngine.end();

    const dir = tmpDir();
    const engineFile = path.join(dir, "engine.mjs");
    fs.writeFileSync(
      engineFile,
      `import { EventEmitter } from "node:events";
       export default class FakeVoip {
         static instances = [];
         static failCall = false;
         constructor(conn, opts) { this.conn = conn; this.opts = opts; this.calls = []; this.ended = []; FakeVoip.instances.push(this); }
         async call(target, media, resolution, options) {
           this.calls.push({ target, media, resolution, options });
           if (FakeVoip.failCall) throw new Error("engine call failed");
           const e = new EventEmitter();
           e.target = target;
           return e;
         }
         async end(force) { this.ended.push(force); }
       }`
    );
    const mod = await import(pathToFileURL(engineFile).href);
    const FakeVoip = mod.default;
    const conn = {};
    const call = Voip.callFor(conn, { engineFile, tmpDir: dir, voipLogLevel: "debug", ffprobePath: "fp" });
    assert.equal(Voip.callFor(conn, { engineFile }), call);
    assert.notEqual(Voip.callFor({}, { engineFile }), call);
    assert.equal(call.active, null);

    const first = await call.call("+1 (555) 123-4567", Buffer.from("a"), "720P", { x: 1 });
    assert.equal(first.target, "15551234567");
    assert.equal(call.active, first);
    const inst = FakeVoip.instances[0];
    assert.equal(inst.conn, conn);
    assert.equal(inst.opts.tmpDir, dir);
    assert.equal(inst.opts.voipLogLevel, "debug");
    assert.equal(inst.opts.ffprobePath, "fp");
    assert.equal(inst.calls[0].resolution, "720p");
    assert.equal(inst.calls[0].media.toString(), "a");
    await assert.rejects(call.call("123"), /already in progress/);

    first.emit("ended");
    assert.equal(call.active, null);
    const second = await call.call("123456", undefined, { width: 640, height: 360 }, {});
    assert.equal(inst.calls[1].media, "silence");
    assert.deepEqual(inst.calls[1].resolution, { width: 640, height: 360 });
    second.emit("error");
    assert.equal(call.active, null);
    const third = await call.call("999", "silence", "weird");
    assert.equal(inst.calls[2].resolution, "weird");
    third.emit("ended");

    FakeVoip.failCall = true;
    await assert.rejects(call.call("888"), /engine call failed/);
    assert.equal(call.active, null);
    FakeVoip.failCall = false;

    await call.end(true);
    assert.equal(call.active, null);
    assert.equal(inst.ended.at(-1), true);
    await call.end(false);
    assert.equal(inst.ended.at(-1), false);

    const missing = new Voip.VoiceCall({}, { engineFile: path.join(dir, "missing.mjs") });
    await assert.rejects(missing.call("123"), /Cannot find module|ERR_MODULE_NOT_FOUND/);
    await assert.rejects(missing.call("123"), /Cannot find module|ERR_MODULE_NOT_FOUND/);
  });
});
