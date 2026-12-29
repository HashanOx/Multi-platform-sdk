import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  normalizeContent,
  normalizeSelects,
  encodeSelectCallback,
  parseSelectCallback,
  buildTelegramContent,
  buildDiscordContent,
  buildWhatsAppContent,
  buildDiscordModal,
  selectFallbackText
} from "../dist/cjs/sdk/content.js";
import { InteractionRouter, createInteractionRouter } from "../dist/cjs/sdk/interactions.js";
import { createTestBot } from "../dist/cjs/sdk/testing.js";
import { TelegramAdapter } from "../dist/cjs/sdk/adapters/telegram.js";
import { DiscordAdapter } from "../dist/cjs/sdk/adapters/discord.js";
import { WhatsAppAdapter } from "../dist/cjs/sdk/adapters/whatsapp.js";
import {
  createDiscordKeyPair,
  signDiscordInteraction,
  createTelegramUpdate
} from "../dist/cjs/sdk/replay.js";

const dirs = [];
const bots = [];
function tmpDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hashan-interaction-"));
  dirs.push(dir);
  return dir;
}
afterEach(async () => {
  while (bots.length) {
    try {
      await bots.pop().close();
    } catch {}
  }
  while (dirs.length) {
    try {
      fs.rmSync(dirs.pop(), { recursive: true, force: true });
    } catch {}
  }
});

describe("select menus and modals", () => {
  it("normalizes selects and encodes callback data", () => {
    const selects = normalizeSelects({
      id: "color",
      placeholder: "Pick a color",
      options: ["Red", { label: "Blue", value: "blue", emoji: "🔵", description: "Cool" }],
      max: 2
    });
    assert.equal(selects.length, 1);
    assert.equal(selects[0].id, "color");
    assert.equal(selects[0].max, 2);
    assert.deepEqual(selects[0].options[0], { label: "Red", value: "Red" });
    assert.equal(selects[0].options[1].emoji, "🔵");

    const encoded = encodeSelectCallback("color", "blue");
    assert.deepEqual(parseSelectCallback(encoded), { selectId: "color", value: "blue" });
    assert.equal(parseSelectCallback("not-a-select"), null);
    assert.match(selectFallbackText(selects), /Pick a color/);
    assert.match(normalizeContent({ text: "Pick", selects }, "telegram").selects[0].id, /color/);
  });

  it("builds platform-specific components and text fallback", () => {
    const content = {
      markdown: "Pick **one**",
      buttons: [[{ text: "Docs", url: "https://x.test" }]],
      selects: {
        id: "color",
        placeholder: "Color",
        options: [
          { label: "Red", value: "red" },
          { label: "Blue", value: "blue", emoji: "🔵" }
        ],
        min: 1,
        max: 2
      }
    };
    const tg = buildTelegramContent("c1", normalizeContent(content, "telegram"));
    assert.equal(tg.extra.reply_markup.inline_keyboard.length, 3);
    assert.deepEqual(tg.extra.reply_markup.inline_keyboard[2], [
      { text: "🔵 Blue", callback_data: encodeSelectCallback("color", "blue") }
    ]);

    const dc = buildDiscordContent(normalizeContent(content, "discord"));
    assert.equal(dc.components.length, 2);
    assert.equal(dc.components[1].components[0].type, 3);
    assert.equal(dc.components[1].components[0].custom_id, "color");
    assert.equal(dc.components[1].components[0].max_values, 2);
    assert.deepEqual(dc.components[1].components[0].options[1], {
      label: "Blue",
      value: "blue",
      emoji: "🔵"
    });

    const wa = buildWhatsAppContent(normalizeContent(content, "whatsapp"));
    assert.equal(wa.list.title, "Color");
    assert.match(wa.list.body, /Pick \*one\*/);
    assert.match(wa.list.body, /Docs: https:\/\/x\.test/);
    assert.equal(wa.list.sections[0].title, "Color");
    assert.deepEqual(wa.list.sections[0].rows[1], {
      id: encodeSelectCallback("color", "blue"),
      title: "🔵 Blue"
    });

    const modal = buildDiscordModal({
      id: "feedback",
      title: "Feedback",
      fields: [
        { id: "name", label: "Name", required: true, maxLength: 80 },
        { id: "note", label: "Note", type: "paragraph", placeholder: "Tell us" }
      ]
    });
    assert.equal(modal.custom_id, "feedback");
    assert.equal(modal.title, "Feedback");
    assert.equal(modal.components.length, 2);
    assert.equal(modal.components[0].components[0].custom_id, "name");
    assert.equal(modal.components[0].components[0].style, 1);
    assert.equal(modal.components[1].components[0].style, 2);
    assert.equal(modal.components[1].components[0].required, true);
  });
});

describe("InteractionRouter", () => {
  it("routes button, select and submit interactions with wildcard/regex support", async () => {
    const router = createInteractionRouter();
    const seen = [];
    router
      .onButton("yes", (i) => {
        seen.push(["button", i.id]);
        return "confirmed";
      })
      .onSelect(/^color/, (i) => {
        seen.push(["select", i.id, i.values.join(",")]);
        return "picked";
      })
      .onSubmit("feedback", (i) => {
        seen.push(["submit", i.id, i.fields.name]);
        return "thanks";
      })
      .onButton("*", (i) => {
        seen.push(["wildcard", i.id]);
        return "fallback";
      });
    const base = { platform: "telegram", sessionId: "telegram:t", accountId: "t" };
    assert.equal((await router.handle({ ...base, kind: "button", id: "yes" })).result, "confirmed");
    assert.equal(
      (await router.handle({ ...base, kind: "select", id: "color", values: ["blue"] })).result,
      "picked"
    );
    assert.equal(
      (await router.handle({ ...base, kind: "submit", id: "feedback", fields: { name: "Ada" } })).result,
      "thanks"
    );
    assert.equal((await router.handle({ ...base, kind: "button", id: "other" })).result, "fallback");
    assert.deepEqual(seen, [
      ["button", "yes"],
      ["select", "color", "blue"],
      ["submit", "feedback", "Ada"],
      ["wildcard", "other"]
    ]);
    assert.equal((await router.handle({ ...base, kind: "select", id: "nobody" })).matched, false);

    router.off("button", "*");
    assert.equal((await router.handle({ ...base, kind: "button", id: "other" })).matched, false);
    assert.ok(router instanceof InteractionRouter);
  });

  it("captures errors and supports waitFor collectors", async () => {
    const router = createInteractionRouter();
    router.onButton("fail", () => {
      throw new Error("boom");
    });
    const failed = await router.handle({
      platform: "discord",
      sessionId: "discord:t",
      accountId: "t",
      kind: "button",
      id: "fail"
    });
    assert.equal(failed.matched, true);
    assert.match(failed.error.message, /boom/);

    let routed = false;
    router.onSelect("menu", () => {
      routed = true;
    });
    const waiting = router.waitFor("select", "menu", { timeoutMs: 0 });
    const incoming = {
      platform: "discord",
      sessionId: "discord:t",
      accountId: "t",
      kind: "select",
      id: "menu",
      values: ["a"]
    };
    assert.equal((await router.handle(incoming)).matched, true);
    assert.equal((await waiting).id, "menu");
    assert.equal(routed, false, "waiters consume the interaction before route handlers");
  });

  it("rejects pending waitFor collectors when cleared", async () => {
    const router = createInteractionRouter();
    const waiting = router.waitFor("button", "confirm", { timeoutMs: 0 });
    router.clear();
    await assert.rejects(waiting, /cleared/i);
    assert.equal(router.size, 0);
  });
});

describe("adapter interactions", () => {
  it("routes simulated interactions through TestBot and the bot interaction router", async () => {
    const tb = await createTestBot({ platforms: ["telegram"], prefix: "!" });
    bots.push(tb);
    const events = [];
    tb.bot.on("interaction", (i) => events.push(i));
    tb.bot.interactions
      .onButton("yes", (i) => i.reply(`confirmed:${i.value}`))
      .onSelect("color", (i) => i.reply({ text: `picked:${i.values.join(",")}` }))
      .onSubmit("feedback", (i) => i.reply({ markdown: `**Thanks** ${i.fields.name}` }));

    const button = await tb.interaction({ kind: "button", id: "yes", value: "yes" });
    assert.equal(button.matched, true);
    assert.equal(tb.lastReply().text, "confirmed:yes");

    const selected = await tb.interaction({ kind: "select", id: "color", values: ["red", "blue"] });
    assert.equal(selected.matched, true);
    assert.equal(tb.lastReply().text, "picked:red,blue");

    const submitted = await tb.interaction({ kind: "submit", id: "feedback", fields: { name: "Ada" } });
    assert.equal(submitted.matched, true);
    assert.match(tb.lastReply().text, /Thanks/);
    assert.equal(events.length, 3);
    assert.equal(events[0].platform, "telegram");
  });

  it("runs a command from a prefixed component or button id", async () => {
    const tb = await createTestBot({ platforms: ["discord", "telegram"], prefix: "!" });
    bots.push(tb);
    tb.command("ping", {
      execute: async (ctx) => ctx.reply("Pong!")
    });

    // Discord components arrive as a pre-parsed command using the raw custom_id.
    for (const id of ["!ping", "/ping"]) {
      const sent = await tb.send({
        platform: "discord",
        chatId: "c-cmd-dc",
        command: { name: id, args: [] }
      });
      assert.equal(sent.matched, true, `${id} should resolve`);
      assert.equal(tb.lastReply("c-cmd-dc").text, "Pong!");
    }

    // Telegram callbacks only emit an interaction; a button id naming a command runs it.
    const tapped = await tb.interaction({
      platform: "telegram",
      kind: "button",
      id: "!ping",
      chatId: "c-cmd-tg",
      userId: "u1",
      userName: "Ada"
    });
    assert.equal(tapped.matched, true);
    assert.equal(tb.lastReply("c-cmd-tg").text, "Pong!");

    // WhatsApp taps arrive as both a message and an interaction event; the tap
    // runs once (through the interaction command fallback), not twice.
    const wa = await createTestBot({ platforms: ["whatsapp"], prefix: "!" });
    bots.push(wa);
    let waRuns = 0;
    wa.command("ping", {
      execute: async (ctx) => {
        waRuns++;
        return ctx.reply("Pong!");
      }
    });
    const waAdapter = wa.adapters.whatsapp;
    waAdapter.emitMessage(
      waAdapter.buildIncoming({
        text: "!ping",
        interaction: { kind: "button", id: "!ping" }
      })
    );
    await wa.bot.drain(1000);
    assert.equal(waRuns, 1, "WhatsApp quick-reply tap runs its command exactly once");
    assert.equal(wa.outboxFor({ kind: "reply" }).length, 1);

    // Route handlers still win over command fallback.
    tb.bot.interactions.onButton("yes", (i) => i.reply("routed"));
    const routed = await tb.interaction({
      platform: "telegram",
      kind: "button",
      id: "yes",
      chatId: "c-route"
    });
    assert.equal(routed.matched, true);
    assert.equal(tb.lastReply("c-route").text, "routed");
  });

  it("emits Telegram callback-query interactions and supports reply/edit/delete", async () => {
    const adapter = new TelegramAdapter("telegram:cb", "cb", {
      token: "123456:TEST",
      mode: "webhook",
      botInfo: {
        id: 1,
        is_bot: true,
        first_name: "Test",
        username: "test_bot",
        can_join_groups: true,
        can_read_all_group_messages: false,
        supports_inline_queries: false
      }
    });
    await adapter.initialize();
    const apiCalls = [];
    adapter.bot.api.answerCallbackQuery = async (...a) => {
      apiCalls.push(["answer", ...a]);
    };
    adapter.bot.api.sendMessage = async (...a) => {
      apiCalls.push(["send", ...a]);
      return { message_id: 10 };
    };
    adapter.bot.api.editMessageText = async (...a) => {
      apiCalls.push(["edit", ...a]);
      return { message_id: 10 };
    };
    adapter.bot.api.deleteMessage = async (...a) => apiCalls.push(["delete", ...a]);
    const interactions = [];
    adapter.on("interaction", (i) => interactions.push(i));

    await adapter.bot.handleUpdate(
      createTelegramUpdate({
        callbackData: encodeSelectCallback("color", "blue"),
        chatId: 42,
        userId: 7,
        userName: "Ada",
        messageId: 55
      })
    );
    assert.equal(interactions.length, 1);
    const selected = interactions[0];
    assert.equal(selected.kind, "select");
    assert.equal(selected.id, "color");
    assert.equal(selected.value, "blue");
    assert.deepEqual(selected.values, ["blue"]);
    assert.equal(selected.chat.id, "42");
    assert.equal(selected.messageId, "55");
    await selected.reply({ markdown: "**Picked**" });
    await selected.edit({ markdown: "**Updated**" });
    await selected.delete();
    await new Promise((resolve) => setImmediate(resolve));
    assert.ok(apiCalls.some((c) => c[0] === "answer"));
    assert.ok(apiCalls.some((c) => c[0] === "send" && c[1] === "42" && /Picked/.test(c[2])));
    assert.ok(apiCalls.some((c) => c[0] === "edit" && c[1] === "42" && c[2] === 55 && /Updated/.test(c[3])));
    assert.ok(apiCalls.some((c) => c[0] === "delete" && c[1] === "42" && c[2] === 55));

    await adapter.bot.handleUpdate(
      createTelegramUpdate({ callbackData: "yes", chatId: 42, userId: 7, userName: "Ada" })
    );
    assert.equal(interactions[1].kind, "button");
    assert.equal(interactions[1].id, "yes");
    await adapter.destroy();
  });

  it("emits Discord webhook select/button/modal interactions", async () => {
    const keys = createDiscordKeyPair();
    const adapter = new DiscordAdapter("discord:ix", "ix", {
      token: "fake-token",
      mode: "webhook",
      webhook: { publicKey: keys.publicKeyHex }
    });
    await adapter.initialize();
    const interactions = [];
    const messages = [];
    adapter.on("interaction", (i) => interactions.push(i));
    adapter.on("message", (m) => messages.push(m));

    const componentBody = {
      id: "i1",
      application_id: "app",
      type: 3,
      token: "tok",
      channel_id: "chan",
      guild_id: "guild",
      data: { custom_id: "color", values: ["blue"], component_type: 3 },
      user: { id: "u1", username: "ada" }
    };
    const res = await adapter.handleWebhook(signDiscordInteraction(keys.privateKey, componentBody));
    assert.equal(res.status, 200);
    assert.equal(interactions.length, 1);
    assert.equal(interactions[0].kind, "select");
    assert.equal(interactions[0].id, "color");
    assert.deepEqual(interactions[0].values, ["blue"]);
    assert.equal(interactions[0].chat.type, "group");
    assert.equal(messages.length, 1);
    assert.equal(messages[0].interaction.kind, "select");

    const buttonBody = { ...componentBody, id: "i2", data: { custom_id: "yes" } };
    await adapter.handleWebhook(signDiscordInteraction(keys.privateKey, buttonBody));
    assert.equal(interactions[1].kind, "button");
    assert.equal(interactions[1].id, "yes");

    const modalBody = {
      id: "i3",
      application_id: "app",
      type: 5,
      token: "tok3",
      channel_id: "chan",
      user: { id: "u1", username: "ada" },
      data: {
        custom_id: "feedback",
        components: [
          {
            type: 1,
            components: [
              { type: 4, custom_id: "name", value: "Ada" },
              { type: 4, custom_id: "note", value: "Hello" }
            ]
          }
        ]
      }
    };
    const modalRes = await adapter.handleWebhook(signDiscordInteraction(keys.privateKey, modalBody));
    assert.equal(modalRes.status, 200);
    assert.equal(interactions.length, 3);
    assert.equal(interactions[2].kind, "submit");
    assert.equal(interactions[2].id, "feedback");
    assert.deepEqual(interactions[2].fields, { name: "Ada", note: "Hello" });
    assert.equal(messages.length, 2, "modal submits emit interactions without command dispatch");
    await adapter.destroy();
  });

  it("emits WhatsApp tap interactions and sends selects as a native list", async () => {
    const adapter = new WhatsAppAdapter("whatsapp:ix", "ix", { session_dir: path.join(tmpDir(), "wa") });
    await adapter.initialize();
    const interactions = [];
    adapter.on("interaction", (i) => interactions.push(i));
    const encoded = encodeSelectCallback("color", "blue");
    adapter._conn.emit("import", {
      m: {
        chat: "123@s.whatsapp.net",
        sender: "123@s.whatsapp.net",
        name: "Alice",
        id: "M1",
        text: encoded,
        tapId: encoded,
        key: { id: "M1", remoteJid: "123@s.whatsapp.net" },
        messageTimestamp: 1700000000
      }
    });
    assert.equal(interactions.length, 1);
    assert.equal(interactions[0].kind, "select");
    assert.equal(interactions[0].id, "color");
    assert.equal(interactions[0].value, "blue");
    assert.equal(interactions[0].messageId, "M1");

    const calls = [];
    adapter._conn.sendMessage = async (...args) => {
      calls.push(args);
      return { key: { id: "sent" } };
    };
    const result = await adapter.sendContent("123@s.whatsapp.net", {
      text: "Pick a color",
      selects: {
        id: "color",
        placeholder: "Color",
        options: [{ label: "Red", value: "red", description: "Warm" }]
      }
    });
    assert.equal(result.key.id, "sent");
    assert.equal(calls.length, 1);
    assert.equal(calls[0][0], "123@s.whatsapp.net");
    const list = calls[0][1].list;
    assert.equal(list.title, "Color");
    assert.equal(list.body, "Pick a color");
    assert.equal(list.buttonText, "Choose an option");
    assert.equal(list.sections[0].title, "Color");
    assert.deepEqual(list.sections[0].rows[0], {
      id: encodeSelectCallback("color", "red"),
      title: "Red",
      description: "Warm"
    });
    await adapter.destroy();
  });

  it("sends WhatsApp buttons as native interactive content", async () => {
    const adapter = new WhatsAppAdapter("whatsapp:btn", "btn", {
      session_dir: path.join(tmpDir(), "wa-btn")
    });
    await adapter.initialize();
    const sent = [];
    adapter._conn.sendMessage = async (chat, payload, opts) => {
      sent.push([chat, payload, opts]);
      return { key: { id: "b1" } };
    };
    const res = await adapter.sendContent("123@s.whatsapp.net", {
      text: "Unified buttons",
      buttons: [[{ text: "Site", url: "https://example.com" }], [{ text: "Run ping", id: "!ping" }]]
    });
    assert.equal(res.key.id, "b1");
    assert.equal(sent.length, 1);
    assert.equal(sent[0][1].interactive.body, "Unified buttons\nSite: https://example.com");
    assert.deepEqual(sent[0][1].interactive.nativeFlow.buttons, [
      { type: "quick_reply", id: "!ping", text: "Run ping" }
    ]);
    assert.equal(sent[0][1].buttons, undefined);
    await adapter.destroy();
  });
});
