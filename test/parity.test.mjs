import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import {
  defineCommand,
  buildNamedArgs,
  toDiscordCommands,
  toTelegramCommands
} from "../dist/cjs/sdk/commands/index.js";
import { createTestBot, TestBot } from "../dist/cjs/sdk/testing.js";
import {
  isUnifiedContent,
  normalizeContent,
  unifiedText,
  buildDiscordContent,
  buildTelegramContent,
  buildWhatsAppContent
} from "../dist/cjs/sdk/content.js";
import { extractWhatsAppMedia } from "../dist/cjs/sdk/adapters/whatsapp.js";
import { extractTelegramMedia } from "../dist/cjs/sdk/adapters/telegram.js";
import { extractDiscordMedia } from "../dist/cjs/sdk/adapters/discord.js";
import { WhatsAppAdapter } from "../dist/cjs/sdk/adapters/whatsapp.js";
import { TelegramAdapter } from "../dist/cjs/sdk/adapters/telegram.js";
import { DiscordAdapter } from "../dist/cjs/sdk/adapters/discord.js";

const require = createRequire(import.meta.url);
const bots = [];
const tmpDirs = [];
const delay = (ms) => new Promise((r) => setTimeout(r, ms));

function tmpDir(prefix = "hashan-parity-") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (bots.length) {
    try {
      await bots.pop().close();
    } catch {}
  }
  while (tmpDirs.length) {
    try {
      fs.rmSync(tmpDirs.pop(), { recursive: true, force: true });
    } catch {}
  }
  delete globalThis.__plainCall;
  delete globalThis.__definedCall;
});

describe("modern command parity", () => {
  it("defineCommand maps v1 define/defineBot fields to a CommandDefinition", () => {
    const cmd = defineCommand({
      command: ["hello", "hi"],
      help: "Say hi",
      owner: true,
      group: true,
      cooldown: 3,
      options: [
        { name: "name", type: 3, required: true },
        { name: "count", type: 4, desc: "How many" }
      ],
      run: async () => {}
    });
    assert.equal(cmd.name, "hello");
    assert.deepEqual(cmd.aliases, ["hi"]);
    assert.equal(cmd.description, "Say hi");
    assert.equal(cmd.ownerOnly, true);
    assert.ok(cmd.permissions.includes("owner"));
    assert.equal(cmd.groupOnly, true);
    assert.equal(cmd.cooldown, 3);
    assert.equal(cmd.options[0].name, "name");
    assert.equal(cmd.options[0].type, "string");
    assert.equal(cmd.options[0].required, true);
    assert.equal(cmd.options[1].type, "integer");
    assert.equal(cmd.options[1].description, "How many");
    assert.equal(cmd.usage, "hello <name> [count]");
  });

  it("buildNamedArgs coerces option types and choices", () => {
    const options = [
      { name: "name", type: "string" },
      { name: "count", type: "integer" },
      { name: "loud", type: "boolean" },
      { name: "mode", type: "string", choices: [{ name: "Fast", value: "fast" }] }
    ];
    assert.deepEqual(buildNamedArgs(options, ["Bob", "3", "yes", "Fast"]), {
      name: "Bob",
      count: 3,
      loud: true,
      mode: "fast"
    });
    assert.deepEqual(buildNamedArgs(options, []), {});
    assert.deepEqual(buildNamedArgs(undefined, ["x"]), {});
  });

  it("passes ctx.named and enforces required options", async () => {
    const tb = await createTestBot({ prefix: "!" });
    bots.push(tb);
    let seen = null;
    tb.command("greet", {
      description: "Greet",
      options: [
        { name: "name", type: "string", required: true },
        { name: "count", type: "integer" }
      ],
      execute: async (ctx) => {
        seen = ctx.named;
        await ctx.reply(`hi ${ctx.named.name} x${ctx.named.count}`);
      }
    });

    const ok = await tb.send("!greet Bob 3");
    assert.equal(ok.error, undefined);
    assert.deepEqual(seen, { name: "Bob", count: 3 });
    assert.equal(tb.lastReply().text, "hi Bob x3");

    const missing = await tb.send("!greet");
    assert.match(missing.error.message, /missing_required: name/);
  });

  it("enforces groupOnly, privateOnly, botAdminOnly and registeredOnly gates", async () => {
    const tb = await createTestBot({
      prefix: "!",
      commands: { isRegistered: (ctx) => ctx.sender.id === "42" }
    });
    bots.push(tb);
    const ran = [];
    tb.command("groupcmd", { groupOnly: true, execute: () => ran.push("group") }, "gates");
    tb.command("privatecmd", { privateOnly: true, execute: () => ran.push("private") }, "gates");
    tb.command("admincmd", { botAdminOnly: true, execute: () => ran.push("admin") }, "gates");
    tb.command("regcmd", { registeredOnly: true, execute: () => ran.push("reg") }, "gates");

    assert.match((await tb.send("!groupcmd", { chatType: "private" })).error.message, /group_only/);
    assert.equal((await tb.send("!groupcmd", { chatType: "group" })).error, undefined);

    assert.match((await tb.send("!privatecmd", { chatType: "group" })).error.message, /private_only/);
    assert.equal((await tb.send("!privatecmd", { chatType: "private" })).error, undefined);

    assert.match((await tb.send("!admincmd", { chatType: "group" })).error.message, /bot_admin_required/);
    tb.setBotAdmin("telegram", true);
    assert.equal((await tb.send("!admincmd", { chatType: "group" })).error, undefined);

    assert.match((await tb.send("!regcmd", { userId: "7" })).error.message, /not_registered/);
    assert.equal((await tb.send("!regcmd", { userId: "42" })).error, undefined);
    assert.deepEqual(ran, ["group", "private", "admin", "reg"]);
  });

  it("CommandLoader loads modern, v1 plain and define()-style plugin files", async () => {
    const dir = tmpDir();
    fs.writeFileSync(
      path.join(dir, "modern.js"),
      `module.exports = {
        name: "modern",
        description: "Modern single command",
        execute: async (ctx) => { await ctx.reply("modern:" + ctx.args.join("-")); }
      };`
    );
    fs.writeFileSync(
      path.join(dir, "plain.js"),
      `module.exports = {
        name: "plain",
        command: ["plain", "pl"],
        description: "Legacy plain plugin",
        run: async (m, extra) => {
          globalThis.__plainCall = {
            raw: m,
            args: extra.args,
            command: extra.command,
            hasReply: typeof extra.reply === "function"
          };
          await extra.reply("plain-ok");
        }
      };`
    );
    fs.writeFileSync(
      path.join(dir, "defined.js"),
      `module.exports = {
        name: "defined",
        command: ["defined"],
        description: "Define-style plugin",
        whatsapp: { run() {} },
        telegram: { run() {} },
        discord: { run() {} },
        run: async (ctx) => {
          globalThis.__definedCall = {
            platform: ctx.platform,
            args: ctx.args,
            named: ctx.named,
            text: ctx.text
          };
          await ctx.reply("defined-ok");
        }
      };`
    );

    const tb = await createTestBot({ prefix: "!" });
    bots.push(tb);
    tb.bot.commands.loader.setDir(dir);
    const loaded = tb.bot.commands.loader.load();
    assert.equal(loaded.commands, 3);
    assert.ok(tb.bot.commands.get("modern"));
    assert.ok(tb.bot.commands.get("plain"));
    assert.equal(tb.bot.commands.registry.resolveCommand("pl").name, "plain");
    assert.ok(tb.bot.commands.get("defined"));

    await tb.send("!modern a b");
    assert.equal(tb.lastReply().text, "modern:a-b");

    await tb.send("!plain hello there", { platform: "whatsapp" });
    assert.equal(globalThis.__plainCall.args.join(" "), "hello there");
    assert.equal(globalThis.__plainCall.command, "plain");
    assert.equal(globalThis.__plainCall.hasReply, true);
    assert.equal(globalThis.__plainCall.raw.platform, "whatsapp");
    assert.equal(tb.lastReply().text, "plain-ok");

    await tb.send("!defined x y", { platform: "telegram" });
    assert.equal(globalThis.__definedCall.platform, "telegram");
    assert.deepEqual(globalThis.__definedCall.args, ["x", "y"]);
    assert.equal(globalThis.__definedCall.text, "x y");
    assert.equal(tb.lastReply().text, "defined-ok");
  });

  it("syncCommands includes Discord slash option schemas and named interaction args dispatch", async () => {
    const commands = [
      {
        name: "echo",
        description: "Echo text",
        options: [
          { name: "text", description: "Message", type: "string", required: true },
          { name: "times", description: "Repeat", type: "integer" },
          { name: "mode", type: "string", choices: ["plain", { name: "Loud", value: "loud" }] }
        ]
      }
    ];
    const dc = toDiscordCommands(commands);
    assert.equal(dc[0].options.length, 3);
    assert.deepEqual(dc[0].options[0], {
      name: "text",
      description: "Message",
      type: 3,
      required: true
    });
    assert.equal(dc[0].options[1].type, 4);
    assert.deepEqual(dc[0].options[2].choices, [
      { name: "plain", value: "plain" },
      { name: "Loud", value: "loud" }
    ]);
    const tg = toTelegramCommands(commands);
    assert.equal("options" in tg[0], false);

    const tb = await createTestBot({ prefix: "!" });
    bots.push(tb);
    tb.command(
      "echo",
      { ...commands[0], execute: async (ctx) => ctx.reply(JSON.stringify(ctx.named)) },
      "general"
    );
    await tb.bot.syncCommands();
    assert.deepEqual(tb.adapters.discord.syncedCommands.find((c) => c.name === "echo").options[0].type, 3);

    const incoming = tb.adapters.discord.buildIncoming({
      command: { name: "echo", args: ["hi", "2"], named: { text: "hi", times: 2 } }
    });
    const res = await tb.bot.dispatch(incoming);
    assert.equal(res.error, undefined);
    assert.equal(tb.lastReply().text, JSON.stringify({ text: "hi", times: 2 }));
  });
});

describe("modern lifecycle helpers", () => {
  it("installShutdownHandlers registers and unregisters signal handlers", () => {
    const bot = require("../dist/cjs/sdk/bot.js").createBot();
    const before = process.listenerCount("SIGINT");
    const uninstall = bot.installShutdownHandlers(["SIGINT"]);
    assert.equal(process.listenerCount("SIGINT"), before + 1);
    uninstall();
    assert.equal(process.listenerCount("SIGINT"), before);
  });

  it("watchMemory reports when RSS crosses the limit and stops cleanly", async () => {
    const { createBot } = require("../dist/cjs/sdk/bot.js");
    const bot = createBot();
    const hits = [];
    const stop = bot.watchMemory({
      limitMb: 0.001,
      intervalMs: 10,
      onLimit: (rssMb, limitMb) => hits.push([rssMb, limitMb])
    });
    await delay(45);
    assert.ok(hits.length >= 1);
    assert.ok(hits[0][0] > 0);
    assert.equal(hits[0][1], 0.001);
    stop();
    const count = hits.length;
    await delay(35);
    assert.equal(hits.length, count);
  });

  it("syncCommandsOnStart pushes commands after start()", async () => {
    const tb = new TestBot({ prefix: "!", syncCommandsOnStart: true });
    bots.push(tb);
    tb.bot.commands.register({ name: "ping", description: "Ping", execute: async () => {} }, "general");
    await tb.start();
    assert.ok(tb.adapters.telegram.syncedCommands.some((c) => c.name === "ping"));
    assert.ok(tb.adapters.discord.syncedCommands.some((c) => c.name === "ping"));
  });
});

describe("unified embeds and media parity", () => {
  it("renders embeds natively on Discord and as text fallback elsewhere", () => {
    const content = {
      text: "Intro",
      embed: {
        title: "Status",
        description: "All systems go",
        color: "#ff0000",
        fields: [{ name: "Uptime", value: "99%", inline: true }],
        footer: "bot",
        timestamp: "2026-01-01T00:00:00.000Z"
      }
    };
    assert.equal(isUnifiedContent(content), true);
    assert.equal(unifiedText(content), "Intro");
    const embedOnly = unifiedText({ embed: content.embed });
    assert.match(embedOnly, /Status/);
    assert.match(embedOnly, /Uptime: 99%/);

    const normalized = normalizeContent(content, "discord");
    const dc = buildDiscordContent(normalized);
    assert.equal(dc.content, "Intro");
    assert.equal(dc.embeds.length, 1);
    assert.equal(dc.embeds[0].title, "Status");
    assert.equal(dc.embeds[0].color, 0xff0000);
    assert.deepEqual(dc.embeds[0].fields, [{ name: "Uptime", value: "99%", inline: true }]);
    assert.equal(dc.embeds[0].footer.text, "bot");
    assert.equal(dc.embeds[0].timestamp, "2026-01-01T00:00:00.000Z");

    const tg = buildTelegramContent("c1", normalizeContent(content, "telegram"));
    assert.equal(tg.method, "sendMessage");
    assert.match(tg.text, /Intro/);
    assert.match(tg.text, /Status/);

    const wa = buildWhatsAppContent(normalizeContent(content, "whatsapp"));
    assert.match(wa.text, /Intro/);
    assert.match(wa.text, /All systems go/);
  });

  it("extracts incoming media metadata per platform", () => {
    const wa = extractWhatsAppMedia({
      mtype: "imageMessage",
      key: { id: "w1" },
      msg: { mimetype: "image/jpeg", fileName: "pic.jpg", fileLength: 123 }
    });
    assert.deepEqual(wa, { kind: "image", mime: "image/jpeg", filename: "pic.jpg", size: 123, id: "w1" });

    const tgPhoto = extractTelegramMedia({
      message: {
        photo: [
          { file_id: "small", file_size: 1 },
          { file_id: "big", file_size: 9 }
        ]
      }
    });
    assert.deepEqual(tgPhoto, { kind: "image", id: "big", size: 9 });
    const tgDoc = extractTelegramMedia({
      message: {
        document: { file_id: "d1", mime_type: "application/pdf", file_name: "a.pdf", file_size: 50 }
      }
    });
    assert.deepEqual(tgDoc, {
      kind: "document",
      id: "d1",
      mime: "application/pdf",
      filename: "a.pdf",
      size: 50
    });

    const dc = extractDiscordMedia({
      attachments: [{ id: "a1", name: "x.png", contentType: "image/png", size: 5, url: "https://cdn/x.png" }]
    });
    assert.equal(dc.kind, "image");
    assert.equal(dc.filename, "x.png");
    assert.equal(dc.url, "https://cdn/x.png");
  });

  it("exposes ctx.media and ctx.download to commands", async () => {
    const tb = await createTestBot({ prefix: "!" });
    bots.push(tb);
    let received = null;
    tb.command("media", {
      execute: async (ctx) => {
        const downloaded = await ctx.download();
        received = { media: ctx.media, text: downloaded.buffer.toString() };
        await ctx.reply("got:" + downloaded.buffer.toString());
      }
    });
    const res = await tb.send({
      text: "!media",
      media: { kind: "image", filename: "x.jpg" },
      download: async () => ({ buffer: Buffer.from("hello"), filename: "x.jpg" })
    });
    assert.equal(res.error, undefined);
    assert.deepEqual(received, { media: { kind: "image", filename: "x.jpg" }, text: "hello" });
    assert.equal(tb.lastReply().text, "got:hello");
  });

  it("WhatsApp adapter exposes groups/calls/polls/rich sends and bot-admin detection", async () => {
    const adapter = new WhatsAppAdapter("whatsapp:wa-modern", "wa-modern", {
      session_dir: tmpDir()
    });
    const calls = [];
    const fakeSock = {
      user: { id: "999:1@s.whatsapp.net" },
      groupMetadata: async (chat) => ({
        id: chat,
        participants: [{ id: "999:1@s.whatsapp.net", admin: "admin" }]
      })
    };
    const fakeConn = {
      conn: fakeSock,
      groupAdmin: async (chat, action, users) => {
        calls.push(["groupAdmin", chat, action, users]);
        return "ok";
      },
      groupApprove: async (chat, users, approve) => {
        calls.push(["groupApprove", chat, users, approve]);
        return "ok";
      },
      rejectCall: async (id, from) => {
        calls.push(["rejectCall", id, from]);
        return "ok";
      },
      watchCalls: (fn) => {
        fn({ status: "offer" });
        return "watching";
      },
      watchPoll: (fn) => calls.push(["watchPoll", typeof fn]),
      getCachedMessage: (key) => ({ key }),
      sendButtons: async (chat, text, list, footer) => {
        calls.push(["sendButtons", chat, text, list.length, footer]);
        return { key: { id: "b1" } };
      },
      sendAlbumMessage: async (chat, items) => items,
      deleteMessage: async () => "deleted",
      sendProgress: async (chat, text, steps) => {
        calls.push(["sendProgress", chat, text, steps.length]);
        return { key: { id: "p1" } };
      }
    };
    adapter._conn = fakeConn;

    assert.equal(await adapter.isBotAdmin("123@g.us"), true);
    assert.equal(await adapter.isBotAdmin("not-a-group"), false);
    assert.equal(await adapter.promote("123@g.us", "u@s.whatsapp.net"), "ok");
    assert.equal(calls[0][2], "promote");
    await adapter.groupApprove("123@g.us", ["u@s.whatsapp.net"], true);
    await adapter.rejectCall("call1", "u@s.whatsapp.net");
    assert.equal(
      adapter.watchCalls(() => {}),
      "watching"
    );
    adapter.watchPoll(() => {});
    assert.deepEqual(adapter.getCachedMessage("k1"), { key: "k1" });
    await adapter.sendButtons("123@g.us", "Pick", [{ id: "a", text: "A" }], { footer: "f" });
    assert.ok(calls.some((c) => c[0] === "sendButtons" && c[2] === "Pick" && c[3] === 1));
    assert.deepEqual(await adapter.sendAlbum("123@g.us", ["a", "b"]), ["a", "b"]);
    assert.equal(await adapter.deleteMessage("123@g.us", "k1"), "deleted");
    assert.ok(adapter.getCapabilities().includes("download"));
    assert.ok(adapter.getCapabilities().includes("groups"));
  });

  it("Telegram adapter exposes polls, callbacks, profile setters, admin check and file download", async () => {
    const adapter = new TelegramAdapter("telegram:tg-modern", "tg-modern", { token: "123:abc" });
    const calls = [];
    adapter.bot = {
      api: {
        sendPoll: async (chat, question, options, extra) => {
          calls.push(["sendPoll", chat, question, options, extra]);
          return { message_id: 7 };
        },
        answerCallbackQuery: async (id, extra) => {
          calls.push(["answerCallbackQuery", id, extra]);
          return true;
        },
        setMessageReaction: async (chat, id, reaction) => {
          calls.push(["setMessageReaction", chat, id, reaction]);
          return true;
        },
        setMyDescription: async (text) => {
          calls.push(["setMyDescription", text]);
          return true;
        },
        setMyName: async (text) => {
          calls.push(["setMyName", text]);
          return true;
        },
        setMyShortDescription: async (text) => {
          calls.push(["setMyShortDescription", text]);
          return true;
        },
        getMe: async () => ({ id: 77 }),
        getChatMember: async (chat, id) => {
          calls.push(["getChatMember", chat, id]);
          return { status: "administrator" };
        },
        getFile: async (id) => {
          calls.push(["getFile", id]);
          return { file_path: "photos/a.jpg" };
        }
      }
    };

    await adapter.sendVote("100", "Pick one", ["a", "b"], { allows_multiple_answers: true });
    assert.equal(calls.find((c) => c[0] === "sendPoll")[4].is_anonymous, false);
    await adapter.answerCallback("cb1", "done");
    assert.deepEqual(
      calls.find((c) => c[0] === "answerCallbackQuery"),
      ["answerCallbackQuery", "cb1", { text: "done" }]
    );
    await adapter.deleteReaction("100", 5);
    assert.deepEqual(
      calls.find((c) => c[0] === "setMessageReaction"),
      ["setMessageReaction", "100", 5, []]
    );
    await adapter.setBio("hi");
    await adapter.setName("Bot");
    await adapter.setShortDescription("desc");
    assert.equal(calls.find((c) => c[0] === "setMyDescription")[1], "hi");
    assert.equal(calls.find((c) => c[0] === "setMyName")[1], "Bot");
    assert.equal(calls.find((c) => c[0] === "setMyShortDescription")[1], "desc");
    assert.equal(await adapter.isBotAdmin("-100"), true);
    assert.deepEqual(
      calls.find((c) => c[0] === "getChatMember"),
      ["getChatMember", "-100", "77"]
    );

    const origFetch = globalThis.fetch;
    let fetchedUrl = "";
    globalThis.fetch = async (url) => {
      fetchedUrl = String(url);
      return { ok: true, arrayBuffer: async () => Buffer.from("image-bytes") };
    };
    try {
      const buf = await adapter.downloadFile("f1");
      assert.equal(buf.toString(), "image-bytes");
      assert.match(fetchedUrl, /file\/bot123:abc\/photos\/a\.jpg/);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it("Discord adapter detects bot admin via gateway permissions or webhook app_permissions", async () => {
    const adapter = new DiscordAdapter("discord:dc-modern", "dc-modern", { token: "fake" });
    assert.equal(await adapter.isBotAdmin("g1", { app_permissions: String(1n << 3n) }), true);
    assert.equal(await adapter.isBotAdmin("g1", { app_permissions: "0" }), false);

    adapter.client = {
      guilds: {
        cache: { get: () => null },
        fetch: async () => ({
          members: {
            me: { permissions: { has: (name) => name === "ManageMessages" } }
          }
        })
      },
      channels: { fetch: async () => null }
    };
    assert.equal(await adapter.isBotAdmin("g1"), true);
  });
});

describe("modern utility and tool facades", () => {
  it("root exposes flat utilities, namespaces and lazy feature facades", async () => {
    const root = require("../dist/cjs/index.js");

    // flat utilities (former core/text/function helpers)
    assert.equal(typeof root.bold("hi"), "string");
    assert.equal(root.sanitize("plain"), "plain");
    assert.equal(root.sanitize("[label]()"), "label");
    assert.deepEqual(root.splitSmart("a b c", 20), ["a b c"]);
    assert.equal(root.formatSize(1024), "1.0KB");
    assert.equal(root.isUrl("https://example.com"), true);
    assert.deepEqual(root.parseMention("@12345678"), ["12345678@s.whatsapp.net"]);
    assert.equal(root.xpForLevel(1), 100);
    assert.match(root.makeId(10), /^[A-Za-z0-9]{10}$/);
    assert.match(root.uuid(), /^[0-9a-f-]{36}$/);
    assert.equal(typeof root.delay, "function");

    // namespaces
    const page = root.menu.paginate([1, 2, 3, 4, 5], 2, 2);
    assert.deepEqual(page.items, [3, 4]);
    assert.equal(root.i18n.t("en", "cooldown", { s: 5 }), "Slow down, wait 5s.");
    assert.equal(root.anti.isLink("join https://chat.whatsapp.com/abc"), true);
    assert.equal(root.anti.isLink("hello"), false);
    assert.ok(new root.Queue() instanceof root.Queue);
    assert.ok(new root.Cooldown(1000) instanceof root.Cooldown);
    assert.ok(new root.Spam() instanceof root.Spam);
    assert.equal(typeof root.getPermission, "function");
    assert.equal(root.getPermission("1@s.whatsapp.net", { owners: ["1"] }), "owner");
    assert.equal(typeof root.loadConfig, "function");
    assert.equal(typeof root.Database.create, "function");
    assert.equal(typeof root.auth.createAuthState, "function");
    assert.equal(typeof root.defineCommand, "function");

    // lazy feature facades
    assert.equal(typeof root.whatsapp.buttons, "function");
    assert.equal(typeof root.senders.copyNForward, "function");
    assert.equal(root.telegram.Esc("<b>"), "&lt;b&gt;");
    assert.equal(typeof root.discord.actionRow, "function");
    assert.equal(typeof root.converter.sticker, "function");
    assert.equal(typeof root.exif.writeExifImg, "function");
    assert.equal(typeof root.voip.VoiceCall, "function");
    assert.equal(typeof root.cards.welcome, "function");
    assert.equal(typeof root.verify.generateCaptcha, "function");
    assert.equal(typeof root.airich.AIRichBuilder, "function");
    assert.equal(typeof root.antidelete.watchAntiDelete, "function");
    assert.equal(typeof root.buttons.Buttons, "function");
    assert.equal(typeof root.voice.encodePcm, "function");
    assert.equal(typeof root.discordVoice.DiscordVoice, "function");
    assert.equal(root.tools.cards, root.cards);

    // guarded fetch blocks private hosts without network access
    await assert.rejects(root.fetchUrl("http://127.0.0.1/secret"), /Fetch blocked/);
  });
});
