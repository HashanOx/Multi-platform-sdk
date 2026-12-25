import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  formatMarkdown,
  markdown,
  formatFor,
  normalizeMarkdownFormat,
  escapeTelegramMarkdownV2
} from "../dist/cjs/sdk/format.js";
import { scheduleTyping } from "../dist/cjs/sdk/actions.js";
import { createMemoryAdapter } from "../dist/cjs/sdk/testing.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

describe("formatMarkdown", () => {
  it("converts bold / italic / code per platform", () => {
    const src = "Hello **world** and *italics* and `code`";
    assert.equal(formatMarkdown(src, "whatsapp"), "Hello *world* and _italics_ and `code`");
    assert.equal(formatMarkdown(src, "discord"), "Hello **world** and _italics_ and `code`");
    assert.equal(formatMarkdown(src, "telegram"), "Hello *world* and _italics_ and `code`");
    assert.equal(formatMarkdown(src, "plain"), "Hello world and italics and code");
  });

  it("supports __bold__ and ~~strike~~", () => {
    assert.equal(formatMarkdown("__b__ ~~s~~", "discord"), "**b** ~~s~~");
    assert.equal(formatMarkdown("__b__ ~~s~~", "whatsapp"), "*b* ~s~");
    assert.equal(formatMarkdown("__b__ ~~s~~", "plain"), "b s");
  });

  it("renders links in each dialect", () => {
    const src = "[docs](https://example.com/a)";
    assert.equal(formatMarkdown(src, "telegram"), "[docs](https://example.com/a)");
    assert.equal(formatMarkdown(src, "whatsapp"), "docs (https://example.com/a)");
    assert.equal(formatMarkdown(src, "discord"), "docs (https://example.com/a)");
    assert.equal(formatMarkdown(src, "plain"), "docs (https://example.com/a)");
    assert.equal(formatMarkdown("[https://x.io](https://x.io)", "discord"), "https://x.io");
  });

  it("escapes Telegram MarkdownV2 reserved characters", () => {
    assert.equal(formatMarkdown("Hello! Version 2.0", "telegram"), "Hello\\! Version 2\\.0");
    assert.equal(formatMarkdown("1+1=2", "telegram"), "1\\+1\\=2");
    assert.equal(escapeTelegramMarkdownV2("a_b*c[d]"), "a\\_b\\*c\\[d\\]");
    // inside code only backtick and backslash are escaped
    assert.equal(formatMarkdown("`a_b`", "telegram"), "`a_b`");
  });

  it("renders fenced code blocks per platform", () => {
    const src = "```js\nconst x = 1;\n```";
    assert.equal(formatMarkdown(src, "discord"), "```js\nconst x = 1;\n```");
    assert.equal(formatMarkdown(src, "telegram"), "```js\nconst x = 1;\n```");
    assert.equal(formatMarkdown(src, "whatsapp"), "```const x = 1;```");
    assert.equal(formatMarkdown(src, "plain"), "const x = 1;");
  });

  it("converts headings to bold and leaves snake_case alone", () => {
    assert.equal(formatMarkdown("# Title\nbody", "discord"), "**Title**\nbody");
    assert.equal(formatMarkdown("my_var_name", "plain"), "my_var_name");
    assert.equal(formatMarkdown("my_var_name and _em_", "plain"), "my_var_name and em");
  });

  it("normalizes aliases and provides bound formatters", () => {
    assert.equal(normalizeMarkdownFormat("tg"), "telegram");
    assert.equal(normalizeMarkdownFormat("wa"), "whatsapp");
    assert.equal(normalizeMarkdownFormat("dc"), "discord");
    assert.equal(normalizeMarkdownFormat(undefined), "plain");
    const wa = formatFor("whatsapp");
    assert.equal(wa("**x**"), "*x*");
    assert.equal(markdown("**x**", "discord"), "**x**");
    assert.equal(formatMarkdown("plain **text**", "unknown-platform"), "plain text");
  });
});

describe("scheduleTyping", () => {
  it("fires repeatedly until duration and stops cleanly", async () => {
    let count = 0;
    const loop = scheduleTyping(
      () => {
        count++;
      },
      160,
      50
    );
    assert.ok(loop);
    await sleep(260);
    assert.ok(count >= 2, `expected at least 2 ticks, got ${count}`);
    loop.stop();
    const atStop = count;
    await sleep(120);
    assert.equal(count, atStop);
  });

  it("returns null without a positive duration", () => {
    assert.equal(
      scheduleTyping(() => {}, 0),
      null
    );
    assert.equal(
      scheduleTyping(() => {}, -5),
      null
    );
  });
});

describe("unified actions on MemoryAdapter", () => {
  it("records reply, edit, typing, react, read, forward and delete", async () => {
    const outbox = [];
    const adapter = createMemoryAdapter("telegram", { outbox });
    await adapter.initialize();
    await adapter.connect();
    assert.equal(adapter.status, "online");

    const msg = adapter.buildIncoming({
      text: "hi",
      chatId: "c9",
      userId: "u9",
      userName: "Ada",
      messageId: "m5"
    });
    assert.equal(msg.platform, "telegram");
    assert.equal(msg.chat.id, "c9");
    assert.equal(msg.sender.name, "Ada");

    await msg.reply("first");
    await msg.edit("second"); // edits the last sent message
    await msg.typing();
    await msg.react("👍");
    await msg.read();
    await msg.forward("other-chat");
    await msg.delete("m5");

    const kinds = outbox.map((r) => r.kind);
    assert.deepEqual(kinds, ["reply", "edit", "typing", "react", "read", "forward", "delete"]);

    const reply = outbox[0];
    assert.equal(reply.text, "second", "editing updates the original reply text");
    assert.equal(outbox[1].targetId, reply.id);
    assert.equal(outbox[3].emoji, "👍");
    assert.equal(outbox[5].to, "other-chat");
    assert.equal(outbox[6].targetId, "m5");

    await adapter.disconnect();
    assert.equal(adapter.status, "stopped");
  });

  it("typing(durationMs) returns a stoppable loop", async () => {
    const outbox = [];
    const adapter = createMemoryAdapter("discord", { outbox });
    const msg = adapter.buildIncoming({ text: "x" });
    const res = await msg.typing(180);
    assert.equal(res.sent, true);
    await sleep(240);
    assert.ok(adapter.outbox.filter((r) => r.kind === "typing").length >= 2);
    res.loop.stop();
  });

  it("edit respects an explicit message id and forward/send record to the target", async () => {
    const outbox = [];
    const adapter = createMemoryAdapter("whatsapp", { outbox });
    const msg = adapter.buildIncoming({ text: "x", chatId: "c1" });
    await msg.reply("a");
    await msg.edit("b", { messageId: "fixed-id" });
    assert.equal(outbox[1].targetId, "fixed-id");
    await adapter.sendMessage("c2", { text: "obj-send" });
    assert.equal(outbox[2].chatId, "c2");
    assert.equal(outbox[2].kind, "send");
    assert.equal(outbox[2].text, "obj-send");
  });
});
