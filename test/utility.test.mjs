import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const root = require("../dist/cjs/index.js");

const tmpDirs = [];
function tmpDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hashan-util-"));
  tmpDirs.push(dir);
  return dir;
}
afterEach(() => {
  while (tmpDirs.length) {
    try {
      fs.rmSync(tmpDirs.pop(), { recursive: true, force: true });
    } catch {}
  }
});

describe("core utility parity", () => {
  it("formats status, time, numbers, sizes and roles", () => {
    assert.equal(root.emoji("owner"), "👑");
    assert.equal(typeof root.status("ok"), "string");
    assert.equal(typeof root.sec("Title"), "string");
    assert.match(root.panel("Title", ["line"]), /line/);
    assert.equal(typeof root.texted("bold", "hi"), "string");
    assert.equal(typeof root.jsonFmt({ a: 1 }), "string");
    assert.equal(typeof root.toTime(1000), "string");
    assert.match(root.list(["a", "b"]), /a/);
    assert.match(root.list([], "none"), /none/);
    assert.equal(root.matcher("ping", ["ping", "pong"])[0].string, "ping");
    assert.equal(root.pad(7), "07");
    assert.equal(root.cap("hello"), "Hello");
    assert.equal(root.ucword("hello world"), "Hello World");
    assert.equal(root.greeting(8, "en"), "Good Morning");
    assert.equal(root.greeting(8), "Selamat pagi");
    assert.equal(root.similarity("abc", "abc"), 1);
    assert.ok(root.similarity("abcd", "abce") > 0);
    assert.equal(root.toBytes("1kb"), 1024);
    assert.equal(root.toBytes("nope"), 0);
    assert.equal(root.role(100).name, "Cleric V");
    assert.equal(root.xpForLevel(2), 300);
    assert.equal(root.levelStats(150).level, 1);
    assert.equal(root.levelStats(Infinity).level, 0);
    assert.equal(root.levelStats(Number.MAX_VALUE).level > 0, true);
    assert.ok(Number.isFinite(root.levelStats(Number.MAX_VALUE).level));
    assert.equal(typeof root.example(".", "ping", "bot"), "string");
    assert.equal(typeof root.toDate(1000), "string");
    assert.equal(typeof root.timeReverse(1000), "string");
    assert.equal(typeof root.formatNumber(1234.5), "string");
    assert.equal(root.isUrl("https://example.com"), true);
    assert.equal(root.isUrl("nope"), false);
    assert.match(root.jsonFormat(new Error("boom")), /boom/);
    assert.equal(typeof root.styled("whatsapp", "bold", "x"), "string");
    for (const style of ["bold", "italic", "mono", "strike", "underline", "quote", "code"]) {
      assert.equal(typeof root[style]("x"), "string");
    }
    assert.equal(typeof root.spaced("Title"), "string");
    assert.equal(typeof root.esc("a_b*c"), "string");
    assert.match(root.userCard("whatsapp", { name: "Ada", level: 5 }), /Ada/);
    assert.equal(typeof root.toTimeShort(1000), "string");
    assert.equal(root.formatSize(2048), "2.0KB");
    assert.equal(root.isNumber("3"), true);
    assert.equal(root.isNumber("x"), false);
    assert.ok([1, 2].includes(root.getRandom([1, 2])));
    assert.equal(root.generateLink("see https://example.com/x").length, 1);
    assert.equal(root.socmed("https://instagram.com/x"), true);
    assert.deepEqual(root.parseMention("@123456"), ["123456@s.whatsapp.net"]);
    assert.equal(root.sizeLimit("1MB", 1).oversize, false);
    assert.equal(root.TG_TEXT_MAX, 4096);

    const log = path.join(tmpDir(), "err.log");
    assert.equal(root.logFile("test message", log), true);
    assert.match(fs.readFileSync(log, "utf8"), /test message/);
  });

  it("covers text formatting and sanitization helpers", () => {
    assert.equal(root.text.pick("wa"), "whatsapp");
    assert.equal(root.text.pick("tg"), "telegram");
    assert.equal(root.text.pick("dc"), "discord");
    assert.equal(root.text.B("hi", "telegram"), "<b>hi</b>");
    assert.equal(root.text.B("hi", "whatsapp"), "*hi*");
    assert.equal(root.text.I("hi", "discord"), "*hi*");
    assert.equal(root.text.Code("x", "telegram"), "<code>x</code>");
    assert.equal(root.text.Strike("hi", "whatsapp"), "~hi~");
    assert.match(root.text.Link("https://x", "x", "telegram"), /<a href/);
    assert.equal(root.text.Esc('a"b'), "a&quot;b");
    assert.equal(root.text.sanitize("[label]()"), "label");
    assert.equal(root.text.stripMd("**bold**"), "bold");
    const split = root.text.splitSmart("line\n".repeat(50), 40);
    assert.ok(split.length > 1);
    assert.deepEqual(root.text.splitSmart("abc", -1), ["abc"]);
    assert.deepEqual(root.telegram.chop("abc", -1), ["abc"]);
    assert.deepEqual(root.discord.chop("abc", -1), ["abc"]);
  });

  it("covers menu collection, rendering and pagination", () => {
    const plugins = [
      { name: "ping", tags: "general", use: "text", description: "Ping" },
      { name: "help", category: "general" },
      { name: "admin", tags: ["owner"] },
      { name: "hidden", tags: "secret" }
    ];
    const collected = root.menu.collect(plugins, { hidden: ["secret"] });
    assert.deepEqual(collected.tags, ["general", "owner"]);
    assert.equal(collected.category.general.length, 2);
    assert.match(root.menu.box(collected.category.general, "."), /ping/);
    assert.match(root.menu.box([], "."), /^$/);
    assert.match(root.menu.renderText(collected, { header: "Menu" }), /G E N E R A L/);
    assert.ok(root.menu.renderSections(collected).length > 0);
    assert.equal(root.menu.fillTemplate("hi +name", { name: "Ada" }), "hi Ada");
    const page = root.menu.paginate([1, 2, 3, 4], 2, 2);
    assert.deepEqual(page.items, [3, 4]);
    assert.equal(page.totalPages, 2);
    const id = root.menu.pageId("general", 2, ".");
    assert.deepEqual(root.menu.parsePageId(id), { tag: "general", page: 2 });
    assert.equal(root.menu.parsePageId("nope"), null);
    const rendered = root.menu.renderPage(
      {
        tags: ["general"],
        category: {
          general: [
            { command: "a", use: "" },
            { command: "b", use: "" }
          ]
        }
      },
      { perPage: 1, page: 1, prefix: "." }
    );
    assert.equal(rendered.totalPages, 2);
    assert.ok(rendered.buttons.length >= 1);
    const kb = root.menu.pageKeyboard(rendered);
    assert.equal(kb.inline_keyboard.length, rendered.buttons.length);
  });

  it("covers i18n, anti-link, queue and spam helpers", () => {
    root.i18n.addStrings("zz", { hi: "Hello {name}" });
    assert.equal(root.i18n.t("zz", "hi", { name: "Ada" }), "Hello Ada");
    assert.equal(root.i18n.t("zz", "missing"), "missing");

    assert.equal(root.anti.isLink("join https://chat.whatsapp.com/abc"), true);
    assert.equal(root.anti.isVirtex("x".repeat(6000)), true);
    assert.equal(root.anti.isVirtex("short"), false);
    assert.ok(root.anti.extractLinks("https://t.me/abc").length >= 1);
    const ad = new root.AntiDelete();
    ad.store("k", { text: "hi" });
    assert.deepEqual(ad.get("k"), { text: "hi" });
    ad.delete("k");
    assert.equal(ad.get("k"), undefined);

    const q = new root.Queue();
    assert.equal(q.isEmpty(), true);
    q.add("a");
    q.add("b");
    assert.equal(q.isEmpty(), false);
    assert.equal(q.first(), "a");
    assert.equal(q.isFirst("a"), true);
    let emitted = false;
    q.on("a", () => {
      emitted = true;
    });
    q.unqueue();
    assert.equal(emitted, true);
    assert.equal(q.has("a"), false);
    assert.equal(q.delete("b"), true);
    assert.equal(q.isEmpty(), true);

    const spam = new root.Spam({ mode: "command", messageLimit: 1, commandCooldownSeconds: 0 });
    assert.equal(spam.check("u", "cmd").ok, true);
    const blocked = spam.check("u", "cmd");
    assert.equal(blocked.ok, false);
    assert.equal(blocked.banned, true);
  });

  it("covers modern utils: delay, ids, fsExists, guarded fetch and getFile", async () => {
    const dir = tmpDir();
    const file = path.join(dir, "a.txt");
    fs.writeFileSync(file, "hello");
    assert.equal(root.fsExists(file), true);
    assert.equal(root.fsExists(path.join(dir, "missing")), false);
    let delayed = false;
    await root.delay(5).then(() => {
      delayed = true;
    });
    assert.equal(delayed, true);
    assert.match(root.uuid(), /^[0-9a-f-]{36}$/);
    assert.match(root.makeId(12), /^[A-Za-z0-9]{12}$/);
    assert.match(root.makeId(Infinity), /^[A-Za-z0-9]{8}$/);

    await assert.rejects(root.fetchUrl("ftp://example.com/x"), /Fetch blocked/);
    await assert.rejects(root.fetchUrl("http://127.0.0.1/x"), /Fetch blocked/);
    await assert.rejects(root.fetchUrl("not a url"), /Fetch blocked/);

    const info = await root.getFile(Buffer.from("hello"));
    assert.equal(info.data.toString(), "hello");
    assert.equal(typeof info.mime, "string");
    const fromPath = await root.getFile(file);
    assert.equal(fromPath.data.toString(), "hello");
    await assert.rejects(root.getFile(123), /unsupported source/);
  });

  it("validates each fetchUrl redirect hop before following it", async () => {
    const originalFetch = globalThis.fetch;
    try {
      let calls = [];
      globalThis.fetch = async (url, opts = {}) => {
        calls.push({ url: String(url), redirect: opts.redirect });
        if (String(url).startsWith("https://start.example/")) {
          return new Response(null, {
            status: 302,
            headers: { location: "http://127.0.0.1/secret" }
          });
        }
        return new Response("secret", { status: 200 });
      };
      await assert.rejects(root.fetchUrl("https://start.example/x"), /redirected to a private/);
      assert.equal(calls.length, 1);
      assert.equal(calls[0].redirect, "manual");

      calls = [];
      globalThis.fetch = async (url, opts = {}) => {
        calls.push({ url: String(url), redirect: opts.redirect });
        if (String(url).startsWith("https://start.example/")) {
          return new Response(null, {
            status: 302,
            headers: { location: "https://final.example/data" }
          });
        }
        return new Response("ok", { status: 200 });
      };
      const res = await root.fetchUrl("https://start.example/x");
      assert.equal(await res.text(), "ok");
      assert.deepEqual(
        calls.map((c) => c.url),
        ["https://start.example/x", "https://final.example/data"]
      );
      assert.ok(calls.every((c) => c.redirect === "manual"));
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("strips credentials from fetchUrl on cross-origin redirects", async () => {
    const originalFetch = globalThis.fetch;
    const seen = [];
    try {
      let hop = 0;
      globalThis.fetch = async (url, opts = {}) => {
        const headers = new Headers(opts.headers);
        seen.push({
          url: String(url),
          authorization: headers.get("authorization"),
          cookie: headers.get("cookie"),
          keep: headers.get("x-keep")
        });
        hop++;
        if (hop === 1) {
          return new Response(null, {
            status: 302,
            headers: { location: "https://other.example/final" }
          });
        }
        return new Response("ok", { status: 200 });
      };
      const res = await root.fetchUrl("https://start.example/x", {
        headers: {
          Authorization: "Bearer secret",
          Cookie: "session=abc",
          "X-Keep": "yes"
        }
      });
      assert.equal(await res.text(), "ok");
      assert.equal(seen.length, 2);
      assert.equal(seen[0].authorization, "Bearer secret");
      assert.equal(seen[0].cookie, "session=abc");
      assert.equal(seen[1].authorization, null);
      assert.equal(seen[1].cookie, null);
      assert.equal(seen[1].keep, "yes");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("matches NO_PROXY entries by host boundary, not substrings", () => {
    const original = process.env.NO_PROXY;
    try {
      process.env.NO_PROXY = "example.com";
      assert.equal(root.proxy.shouldProxy("https://api.example.com/x"), false);
      assert.equal(root.proxy.shouldProxy("https://example.com/x"), false);
      assert.equal(root.proxy.shouldProxy("https://notexample.com/x"), true);
    } finally {
      if (original === undefined) delete process.env.NO_PROXY;
      else process.env.NO_PROXY = original;
    }
  });
});
