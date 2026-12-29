import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import {
  isUnifiedContent,
  normalizeContent,
  unifiedText,
  buildTelegramContent,
  buildDiscordContent,
  buildWhatsAppContent
} from "../dist/cjs/sdk/content.js";
import { createMemoryAdapter } from "../dist/cjs/sdk/testing.js";
import { createTestBot } from "../dist/cjs/sdk/testing.js";
import { DiscordAdapter } from "../dist/cjs/sdk/adapters/discord.js";

const bots = [];
afterEach(async () => {
  while (bots.length) {
    try {
      await bots.pop().close();
    } catch {}
  }
});

describe("isUnifiedContent", () => {
  it("accepts unified content objects and rejects legacy/platform payloads", () => {
    assert.equal(isUnifiedContent("plain string"), false);
    assert.equal(isUnifiedContent(Buffer.from("x")), false);
    assert.equal(isUnifiedContent(null), false);
    assert.equal(isUnifiedContent([]), false);
    assert.equal(isUnifiedContent({}), false);
    assert.equal(isUnifiedContent({ foo: 1 }), false);
    assert.equal(isUnifiedContent({ react: { text: "👍" } }), false);
    assert.equal(isUnifiedContent({ text: "hi", parse_mode: "HTML" }), false);
    assert.equal(isUnifiedContent({ text: "hi" }), true);
    assert.equal(isUnifiedContent({ markdown: "**hi**" }), true);
    assert.equal(isUnifiedContent({ image: "https://e.com/a.png", caption: "cap" }), true);
    assert.equal(isUnifiedContent({ poll: { question: "Q?", options: ["A"] } }), true);
    assert.equal(isUnifiedContent({ buttons: [{ text: "Yes" }] }), true);
  });
});

describe("unifiedText", () => {
  it("renders previews per platform", () => {
    assert.equal(unifiedText("hi", "telegram"), "hi");
    assert.equal(unifiedText({ text: "hi" }, "telegram"), "hi");
    assert.equal(unifiedText({ markdown: "**hi**", text: "ignored" }, "telegram"), "*hi*");
    assert.equal(unifiedText({ markdown: "**hi**" }, "discord"), "**hi**");
    assert.equal(unifiedText({ markdown: "**hi**" }, "plain"), "hi");
    assert.equal(unifiedText({ image: "https://e.com/a.png" }, "telegram"), "[image]");
    assert.equal(unifiedText({ poll: { question: "Q?", options: ["A"] } }, "discord"), "Q?");
    assert.equal(unifiedText({ caption: "cap" }, "whatsapp"), "cap");
  });
});

describe("normalizeContent", () => {
  it("formats markdown and picks media/buttons/poll", () => {
    const tg = normalizeContent({ markdown: "Hello **world**!", silent: true, replyTo: "5" }, "telegram");
    assert.equal(tg.text, "Hello *world*\\!");
    assert.equal(tg.parseMode, "MarkdownV2");
    assert.equal(tg.silent, true);
    assert.equal(tg.replyTo, "5");

    const rawTg = normalizeContent({ markdown: "Hello **world**!", parseMode: "none" }, "telegram");
    assert.equal(rawTg.text, "Hello **world**!");
    assert.equal(rawTg.parseMode, undefined);

    const dc = normalizeContent({ markdown: "**hi**" }, "discord");
    assert.equal(dc.text, "**hi**");
    assert.equal(dc.parseMode, undefined);

    const wa = normalizeContent({ markdown: "*hi*" }, "whatsapp");
    assert.equal(wa.text, "_hi_");

    const media = normalizeContent({ image: "https://e.com/a.png", caption: "cap" }, "telegram");
    assert.equal(media.media.kind, "image");
    assert.equal(media.caption, "cap");
    assert.equal(media.text, "");

    const rows = normalizeContent(
      { buttons: [{ text: "One" }, [{ text: "Two" }, { text: "Three" }]] },
      "discord"
    );
    assert.equal(rows.buttons.length, 2);
    assert.equal(rows.buttons[1].length, 2);
  });
});

describe("Telegram content builder", () => {
  it("builds text, keyboard, media and poll payloads", () => {
    const msg = buildTelegramContent(
      "c1",
      normalizeContent(
        {
          markdown: "Hello **world**!",
          buttons: [
            [
              { text: "Yes", id: "y" },
              { text: "Docs", url: "https://x.io" }
            ]
          ],
          silent: true,
          replyTo: "42"
        },
        "telegram"
      )
    );
    assert.equal(msg.method, "sendMessage");
    assert.equal(msg.text, "Hello *world*\\!");
    assert.equal(msg.extra.parse_mode, "MarkdownV2");
    assert.equal(msg.extra.disable_notification, true);
    assert.deepEqual(msg.extra.reply_parameters, { message_id: 42 });
    assert.deepEqual(msg.extra.reply_markup, {
      inline_keyboard: [
        [
          { text: "Yes", callback_data: "y" },
          { text: "Docs", url: "https://x.io" }
        ]
      ]
    });

    const photo = buildTelegramContent(
      "c1",
      normalizeContent({ image: "https://e.com/a.png", caption: "cap" }, "telegram")
    );
    assert.equal(photo.method, "sendPhoto");
    assert.equal(photo.media, "https://e.com/a.png");
    assert.equal(photo.caption, "cap");

    const photoEmbed = buildTelegramContent(
      "c1",
      normalizeContent(
        {
          text: "look",
          image: "https://e.com/a.png",
          embed: { title: "T", fields: [{ name: "k", value: "v" }] }
        },
        "telegram"
      )
    );
    assert.equal(photoEmbed.caption, "look\n\nT\nk: v");
    const onlyEmbed = buildTelegramContent(
      "c1",
      normalizeContent({ image: "https://e.com/a.png", embed: { description: "D" } }, "telegram")
    );
    assert.equal(onlyEmbed.caption, "D");

    const poll = buildTelegramContent(
      "c1",
      normalizeContent({ poll: { question: "Q?", options: ["A", "B"], multiple: true } }, "telegram")
    );
    assert.equal(poll.method, "sendPoll");
    assert.equal(poll.question, "Q?");
    assert.deepEqual(poll.options, ["A", "B"]);
    assert.equal(poll.extra.allows_multiple_answers, true);
    assert.equal(poll.extra.is_anonymous, true);

    const formattedPoll = buildTelegramContent(
      "c1",
      normalizeContent({ markdown: "**Poll**", poll: { question: "Q?", options: ["A", "B"] } }, "telegram")
    );
    assert.equal(formattedPoll.method, "sendPoll");
    assert.equal(formattedPoll.extra.parse_mode, undefined);
  });
});

describe("Discord content builder", () => {
  it("builds embeds, attachments, components, poll text and flags", () => {
    const text = buildDiscordContent(
      normalizeContent(
        {
          markdown: "**hi**",
          buttons: [
            { text: "Go", id: "go" },
            { text: "Site", url: "https://x.io", style: "secondary" }
          ],
          silent: true
        },
        "discord"
      )
    );
    assert.equal(text.content, "**hi**");
    assert.equal(text.flags, 1 << 12);
    assert.equal(text.components.length, 2); // flat buttons → one per row
    assert.deepEqual(text.components[0], {
      type: 1,
      components: [{ type: 2, style: 1, label: "Go", custom_id: "go" }]
    });
    assert.deepEqual(text.components[1].components[0], {
      type: 2,
      style: 5,
      label: "Site",
      url: "https://x.io"
    });

    const image = buildDiscordContent(
      normalizeContent({ image: "https://e.com/a.png", caption: "cap" }, "discord")
    );
    assert.equal(image.content, "cap");
    assert.deepEqual(image.embeds, [{ image: { url: "https://e.com/a.png" } }]);

    const buffer = buildDiscordContent(
      normalizeContent(
        { image: { buffer: Buffer.from("pngbytes"), filename: "pic.png" }, caption: "cap" },
        "discord"
      )
    );
    assert.equal(buffer.files.length, 1);
    assert.equal(buffer.files[0].name, "pic.png");
    assert.ok(Buffer.isBuffer(buffer.files[0].attachment));
    assert.deepEqual(buffer.embeds, [{ image: { url: "attachment://pic.png" } }]);

    const png = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.from("qr-data")
    ]);
    const rawBuffer = buildDiscordContent(normalizeContent({ image: png, caption: "QR code" }, "discord"));
    assert.equal(rawBuffer.files.length, 1);
    assert.equal(rawBuffer.files[0].name, "image.png");
    assert.deepEqual(rawBuffer.embeds, [{ image: { url: "attachment://image.png" } }]);

    const jpegBuffer = buildDiscordContent(
      normalizeContent(
        { image: { buffer: Buffer.from([0xff, 0xd8, 0xff, 0xe0]), filename: "my photo" }, caption: "photo" },
        "discord"
      )
    );
    assert.equal(jpegBuffer.files[0].name, "my_photo.jpg");
    assert.deepEqual(jpegBuffer.embeds, [{ image: { url: "attachment://my_photo.jpg" } }]);

    const video = buildDiscordContent(
      normalizeContent({ video: "https://e.com/v.mp4", caption: "watch" }, "discord")
    );
    assert.match(video.content, /watch/);
    assert.match(video.content, /https:\/\/e\.com\/v\.mp4/);

    const poll = buildDiscordContent(
      normalizeContent({ poll: { question: "Q?", options: ["A", "B"] } }, "discord")
    );
    assert.equal(poll.content, undefined);
    assert.deepEqual(poll.poll, {
      question: { text: "Q?" },
      answers: [{ text: "A" }, { text: "B" }],
      duration: 24,
      allowMultiselect: false,
      layoutType: 1
    });
    const titledPoll = buildDiscordContent(
      normalizeContent(
        { text: "Vote now", poll: { question: "Q?", options: ["A", "B"], multiple: true, duration: 48 } },
        "discord"
      )
    );
    assert.equal(titledPoll.content, "Vote now");
    assert.equal(titledPoll.poll.duration, 48);
    assert.equal(titledPoll.poll.allowMultiselect, true);
    const sameTextPoll = buildDiscordContent(
      normalizeContent(
        { text: "What should we eat?", poll: { question: "What should we eat?", options: ["A", "B"] } },
        "discord"
      )
    );
    assert.equal(sameTextPoll.content, undefined);
    assert.equal(sameTextPoll.poll.question.text, "What should we eat?");
    const fallbackPoll = buildDiscordContent(
      normalizeContent({ poll: { question: "Q?", options: [] } }, "discord")
    );
    assert.equal(fallbackPoll.poll, undefined);
    assert.match(fallbackPoll.content, /Q\?/);
  });

  it("converts Discord polls to the raw REST shape for webhook sends", async () => {
    const adapter = new DiscordAdapter("discord:poll-rest", "poll-rest", {
      token: "fake-token",
      mode: "webhook",
      applicationId: "app-123",
      webhook: { publicKey: "00".repeat(32) }
    });
    await adapter.initialize();
    const calls = [];
    adapter.rest = {
      post: async (route, opts) => {
        calls.push([route, opts]);
        return { id: "m1" };
      }
    };
    await adapter.sendContent("chan-1", {
      text: "What should we eat?",
      poll: { question: "What should we eat?", options: ["Pizza", "Sushi", "Salad"] }
    });
    assert.equal(calls.length, 1);
    assert.match(String(calls[0][0]), /\/channels\/chan-1\/messages$/);
    assert.equal(calls[0][1].body.content, undefined);
    assert.deepEqual(calls[0][1].body.poll, {
      question: { text: "What should we eat?" },
      answers: [
        { poll_media: { text: "Pizza" } },
        { poll_media: { text: "Sushi" } },
        { poll_media: { text: "Salad" } }
      ],
      duration: 24,
      allow_multiselect: false,
      layout_type: 1
    });
    await adapter.destroy();
  });
});

describe("WhatsApp content builder", () => {
  it("builds media, poll and button payloads", () => {
    assert.deepEqual(
      buildWhatsAppContent(normalizeContent({ image: "https://e.com/a.png", caption: "cap" }, "whatsapp")),
      { image: { url: "https://e.com/a.png" }, caption: "cap" }
    );

    const buffer = buildWhatsAppContent(
      normalizeContent({ image: Buffer.from("img"), caption: "buf" }, "whatsapp")
    );
    assert.ok(Buffer.isBuffer(buffer.image));
    assert.equal(buffer.image.toString(), "img");
    assert.equal(buffer.caption, "buf");

    const doc = buildWhatsAppContent(
      normalizeContent(
        { document: { url: "https://e.com/d.pdf", filename: "d.pdf" }, caption: "read" },
        "whatsapp"
      )
    );
    assert.deepEqual(doc.document, { url: "https://e.com/d.pdf" });
    assert.equal(doc.fileName, "d.pdf");
    assert.equal(doc.caption, "read");

    const poll = buildWhatsAppContent(
      normalizeContent({ poll: { question: "Q?", options: ["A", "B"], multiple: true } }, "whatsapp")
    );
    assert.deepEqual(poll, { poll: { name: "Q?", values: ["A", "B"], selectableCount: 2 } });

    const buttons = buildWhatsAppContent(
      normalizeContent({ text: "Pick?", buttons: [{ text: "Yes", id: "yes" }] }, "whatsapp")
    );
    assert.deepEqual(buttons, {
      interactive: {
        body: "Pick?",
        nativeFlow: { buttons: [{ type: "quick_reply", id: "yes", text: "Yes" }] }
      }
    });

    const urlButtons = buildWhatsAppContent(
      normalizeContent(
        {
          text: "Links",
          buttons: [
            [
              { text: "Site", url: "https://e.com" },
              { text: "Docs", url: "https://e.com/docs" }
            ]
          ]
        },
        "whatsapp"
      )
    );
    assert.deepEqual(urlButtons, {
      interactive: {
        body: "Links",
        nativeFlow: {
          buttons: [
            { type: "cta_url", text: "Site", url: "https://e.com" },
            { type: "cta_url", text: "Docs", url: "https://e.com/docs" }
          ]
        }
      }
    });

    const mixed = buildWhatsAppContent(
      normalizeContent(
        {
          text: "Unified buttons",
          buttons: [[{ text: "Site", url: "https://e.com" }], [{ text: "Run ping", id: "!ping" }]]
        },
        "whatsapp"
      )
    );
    assert.deepEqual(mixed, {
      interactive: {
        body: "Unified buttons\nSite: https://e.com",
        nativeFlow: { buttons: [{ type: "quick_reply", id: "!ping", text: "Run ping" }] }
      }
    });

    const mediaButtons = buildWhatsAppContent(
      normalizeContent(
        { image: "https://e.com/a.png", caption: "cap", buttons: [{ text: "Open" }] },
        "whatsapp"
      )
    );
    assert.deepEqual(mediaButtons, {
      interactive: {
        body: "cap",
        header: { image: { url: "https://e.com/a.png" } },
        nativeFlow: { buttons: [{ type: "quick_reply", id: "Open", text: "Open" }] }
      }
    });
  });
});

describe("unified content through adapters and commands", () => {
  it("records rich content in the memory adapter outbox", async () => {
    const adapter = createMemoryAdapter("telegram");
    await adapter.sendMessage("c1", {
      markdown: "**hi** **there**",
      buttons: [[{ text: "OK", id: "ok" }]],
      silent: true
    });
    const rec = adapter.outbox.at(-1);
    assert.equal(rec.kind, "send");
    assert.equal(rec.text, "*hi* *there*");
    assert.equal(rec.content.silent, true);
    assert.equal(rec.content.buttons[0][0].id, "ok");

    await adapter.sendMessage("c1", { image: "https://e.com/a.png", caption: "pic" });
    assert.equal(adapter.outbox.at(-1).text, "pic");
    assert.equal(adapter.outbox.at(-1).content.image, "https://e.com/a.png");
  });

  it("supports unified content from ctx.reply in commands", async () => {
    const tb = await createTestBot({ prefix: "!" });
    bots.push(tb);
    tb.command("card", {
      execute: async (ctx) => {
        await ctx.reply({
          markdown: "**done**",
          buttons: [[{ text: "Again", id: "again" }]]
        });
      }
    });
    const res = await tb.send("!card", { platform: "discord", chatId: "d1" });
    assert.equal(res.matched, true);
    const reply = tb.lastReply("d1");
    assert.equal(reply.text, "**done**");
    assert.equal(reply.content.buttons[0][0].text, "Again");
  });
});
