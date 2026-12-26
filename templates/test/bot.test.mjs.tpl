import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createTestBot } from "@hashanox/sdk";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

test("ping replies with pong (no tokens needed)", async () => {
  const tb = await createTestBot({
    prefix: "__PREFIX__",
    commands: { dir: path.join(__dirname, "..", "src", "commands") }
  });
  try {
    tb.bot.commands.load();
    const res = await tb.send("__PREFIX__ping");
    assert.equal(res.matched, true);
    assert.equal(tb.lastReply().text, "Pong!");
  } finally {
    await tb.close();
  }
});

test("slow command edits its reply", async () => {
  const tb = await createTestBot({
    prefix: "__PREFIX__",
    commands: { dir: path.join(__dirname, "..", "src", "commands") }
  });
  try {
    tb.bot.commands.load();
    await tb.send("__PREFIX__slow");
    const reply = tb.lastReply();
    assert.equal(reply.text, "Done ✅");
  } finally {
    await tb.close();
  }
});
