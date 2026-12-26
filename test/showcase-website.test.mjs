import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { createTestBot } = require("../dist/cjs/index.js");
const { ShowcaseManager, HttpError } = require("../examples/showcase-bot/website/dashboard.js");
const { createDashboardServer } = require("../examples/showcase-bot/website/server.js");

describe("showcase website dashboard", () => {
  let tb;
  let manager;
  let dashboard;
  let tmpDir;
  let base;
  let cookie = "";

  async function request(pathname, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (options.cookie && cookie) headers.cookie = cookie;
    if (options.body !== undefined) headers["Content-Type"] = "application/json";
    const response = await fetch(base + pathname, {
      method: options.method || "GET",
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined
    });
    const text = await response.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {}
    return { status: response.status, headers: response.headers, json, text };
  }

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "showcase-website-"));
    const commandsDir = path.join(root, "examples", "showcase-bot", "commands");
    tb = await createTestBot({ prefix: "!", commands: { dir: commandsDir } });
    manager = new ShowcaseManager({
      bot: tb.bot,
      commandsDir,
      dataDir: tmpDir,
      validators: {
        telegram: async (token) => {
          if (token === "bad-token") {
            throw new HttpError(400, "Telegram rejected the bot token: Unauthorized");
          }
          return { id: "12345", username: "showcase_tg_bot", name: "Showcase TG" };
        },
        discord: async () => ({ id: "67890", username: "showcase_dc", name: "Showcase DC" })
      },
      renderQr: async (text) => `data:image/png;base64,${Buffer.from(String(text)).toString("base64")}`
    });
    await manager.init();
    dashboard = createDashboardServer(manager, {
      password: "test-password",
      sessionSecret: "test-secret",
      publicDir: path.join(root, "examples", "showcase-bot", "website", "public")
    });
    const address = await dashboard.listen(0, "127.0.0.1");
    base = `http://127.0.0.1:${address.port}`;
  });

  after(async () => {
    if (dashboard) await dashboard.close();
    if (tb) await tb.close();
    if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("serves the dashboard page, health and auth endpoints", async () => {
    const page = await request("/");
    assert.equal(page.status, 200);
    assert.match(page.text, /Showcase Bot/);
    const health = await request("/api/health");
    assert.equal(health.status, 200);
    assert.equal(health.json.ok, true);
    const unauth = await request("/api/state");
    assert.equal(unauth.status, 401);
    const auth = await request("/api/auth");
    assert.equal(auth.status, 200);
    assert.equal(auth.json.authenticated, false);
  });

  it("logs in with the dashboard password and accepts bearer auth", async () => {
    const bad = await request("/api/login", { method: "POST", body: { password: "wrong" } });
    assert.equal(bad.status, 401);
    const good = await request("/api/login", { method: "POST", body: { password: "test-password" } });
    assert.equal(good.status, 200);
    const setCookie = good.headers.get("set-cookie") || "";
    assert.match(setCookie, /^showcase_session=/);
    cookie = setCookie.split(";")[0];
    const state = await request("/api/state", { cookie: true });
    assert.equal(state.status, 200);
    const pkg = require("../package.json");
    assert.equal(state.json.version, pkg.version);
    assert.ok(state.json.commands.length >= 9);
    const names = state.json.commands.map((command) => command.name);
    for (const name of ["help", "ping", "echo", "embed", "poll", "whoami", "download", "card", "legacy"]) {
      assert.ok(names.includes(name), `missing command ${name}`);
    }
    assert.equal(state.json.sessions.length, 3);
    const bearer = await request("/api/state", {
      headers: { authorization: "Bearer test-password" }
    });
    assert.equal(bearer.status, 200);
  });

  it("adds multiple sessions per platform (multi-session, multi-platform)", async () => {
    const telegram = await request("/api/sessions", {
      method: "POST",
      cookie: true,
      body: { platform: "telegram", accountId: "alerts", token: "tg-good-token" }
    });
    assert.equal(telegram.status, 201, telegram.text);
    assert.equal(telegram.json.session.sessionId, "telegram:alerts");
    assert.equal(telegram.json.session.status, "online");
    assert.equal(telegram.json.session.identity.username, "showcase_tg_bot");

    const discord = await request("/api/sessions", {
      method: "POST",
      cookie: true,
      body: { platform: "discord", accountId: "community", token: "dc-good-token" }
    });
    assert.equal(discord.status, 201, discord.text);
    assert.equal(discord.json.session.status, "online");

    const whatsappPair = await request("/api/sessions", {
      method: "POST",
      cookie: true,
      body: { platform: "whatsapp", accountId: "support", number: "+94 77 123 4567" }
    });
    assert.equal(whatsappPair.status, 201, whatsappPair.text);
    assert.equal(whatsappPair.json.session.mode, "pairing");
    assert.equal(whatsappPair.json.session.phone, "+94 •••• 4567");

    const whatsappQr = await request("/api/sessions", {
      method: "POST",
      cookie: true,
      body: { platform: "whatsapp", accountId: "sales" }
    });
    assert.equal(whatsappQr.status, 201, whatsappQr.text);
    assert.equal(whatsappQr.json.session.mode, "qr");

    const state = await request("/api/state", { cookie: true });
    assert.equal(state.status, 200);
    const ids = state.json.sessions.map((session) => session.sessionId);
    for (const id of [
      "telegram:test",
      "telegram:alerts",
      "discord:test",
      "discord:community",
      "whatsapp:test",
      "whatsapp:support",
      "whatsapp:sales"
    ]) {
      assert.ok(ids.includes(id), `missing session ${id}`);
    }
    assert.equal(state.json.platforms.telegram.total, 2);
    assert.equal(state.json.platforms.discord.total, 2);
    assert.equal(state.json.platforms.whatsapp.total, 3);
    assert.ok(!state.text.includes("tg-good-token"), "token leaked into state response");
    assert.ok(!state.text.includes("dc-good-token"), "token leaked into state response");
  });

  it("validates tokens, duplicates and account IDs", async () => {
    const badToken = await request("/api/sessions", {
      method: "POST",
      cookie: true,
      body: { platform: "telegram", accountId: "broken", token: "bad-token" }
    });
    assert.equal(badToken.status, 400);
    assert.match(badToken.json.error, /rejected/);

    const duplicate = await request("/api/sessions", {
      method: "POST",
      cookie: true,
      body: { platform: "telegram", accountId: "alerts", token: "tg-good-token" }
    });
    assert.equal(duplicate.status, 409);

    const invalidId = await request("/api/sessions", {
      method: "POST",
      cookie: true,
      body: { platform: "discord", accountId: "bad id!", token: "dc-good-token" }
    });
    assert.equal(invalidId.status, 400);

    const missingToken = await request("/api/sessions", {
      method: "POST",
      cookie: true,
      body: { platform: "telegram", accountId: "notoken" }
    });
    assert.equal(missingToken.status, 400);
  });

  it("surfaces WhatsApp pairing codes and QR codes from prepare events", async () => {
    const pairingAdapter = tb.bot.getSession("whatsapp:support");
    assert.ok(pairingAdapter);
    pairingAdapter.emit("prepare", {
      display: "pairing",
      message: "Pairing code: ABCD-EFGH",
      code: "ABCDEFGH",
      formatted: "ABCD-EFGH"
    });
    let state = await request("/api/state", { cookie: true });
    const support = state.json.sessions.find((session) => session.sessionId === "whatsapp:support");
    assert.equal(support.pairing.type, "pairing");
    assert.equal(support.pairing.code, "ABCDEFGH");
    assert.equal(support.pairing.formatted, "ABCD-EFGH");

    const qrAdapter = tb.bot.getSession("whatsapp:sales");
    assert.ok(qrAdapter);
    qrAdapter.emit("prepare", {
      display: "qr",
      message: "Scan the QR code above.",
      qr: "2@RAW-QR-DATA"
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    state = await request("/api/state", { cookie: true });
    const sales = state.json.sessions.find((session) => session.sessionId === "whatsapp:sales");
    assert.equal(sales.pairing.type, "qr");
    assert.match(sales.pairing.qrDataUrl, /^data:image\/png;base64,/);
  });

  it("starts, stops, restarts, syncs and removes sessions", async () => {
    const stop = await request("/api/sessions/telegram%3Aalerts/stop", {
      method: "POST",
      cookie: true,
      body: {}
    });
    assert.equal(stop.status, 200, stop.text);
    assert.equal(stop.json.session.status, "stopped");

    const start = await request("/api/sessions/telegram%3Aalerts/start", {
      method: "POST",
      cookie: true,
      body: {}
    });
    assert.equal(start.status, 200, start.text);
    assert.equal(start.json.session.status, "online");

    const restart = await request("/api/sessions/discord%3Acommunity/restart", {
      method: "POST",
      cookie: true,
      body: {}
    });
    assert.equal(restart.status, 200, restart.text);
    assert.equal(restart.json.session.status, "online");

    const sync = await request("/api/sync", { method: "POST", cookie: true, body: {} });
    assert.equal(sync.status, 200);
    const ok = sync.json.results.filter((result) => result.ok);
    assert.ok(ok.some((result) => result.sessionId === "telegram:alerts"));
    assert.ok(ok.some((result) => result.sessionId === "discord:community"));

    const remove = await request("/api/sessions/discord%3Acommunity", {
      method: "DELETE",
      cookie: true
    });
    assert.equal(remove.status, 200);
    assert.equal(remove.json.removed, true);

    const missing = await request("/api/sessions/discord%3Acommunity/start", {
      method: "POST",
      cookie: true,
      body: {}
    });
    assert.equal(missing.status, 404);

    const state = await request("/api/state", { cookie: true });
    assert.ok(!state.json.sessions.some((session) => session.sessionId === "discord:community"));
    const meta = JSON.parse(fs.readFileSync(path.join(tmpDir, "meta.json"), "utf8"));
    assert.equal(meta.sessions["discord:community"], undefined);
    assert.equal(meta.sessions["telegram:alerts"].identity.username, "showcase_tg_bot");
  });

  it("clears the auth cookie on logout", async () => {
    const logout = await request("/api/logout", { method: "POST", cookie: true, body: {} });
    assert.equal(logout.status, 200);
    assert.match(logout.headers.get("set-cookie") || "", /Max-Age=0/);
  });
});
