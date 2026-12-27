import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

describe("root / legacy / tools boundaries", () => {
  it("modern root exposes the modern API only", () => {
    const root = require("../dist/cjs/index.js");
    for (const name of [
      "createBot",
      "HashanBot",
      "AkanoBot",
      "SessionManager",
      "createSessionManager",
      "CommandRegistry",
      "CommandLoader",
      "createTestBot",
      "formatMarkdown",
      "WebhookServer",
      "BroadcastEngine",
      "PersistentStore",
      "createLogger",
      "wizard",
      "scheduler",
      "SDK_VERSION"
    ]) {
      assert.notEqual(root[name], undefined, `missing ${name}`);
    }
    assert.equal(typeof root.createBot, "function");
    const pkg = require("../package.json");
    assert.equal(root.SDK_VERSION, pkg.version);
    assert.equal(typeof root.default.createBot, "function");
    for (const name of [
      "Platform",
      "define",
      "defineBot",
      "runtime",
      "sessions",
      "session",
      "Config",
      "Function"
    ]) {
      assert.equal(root[name], undefined, `legacy export leaked into root: ${name}`);
    }
    // Modern equivalents (utilities + lazy feature facades) are present.
    for (const name of [
      "defineCommand",
      "buildNamedArgs",
      "whatsapp",
      "senders",
      "telegram",
      "discord",
      "converter",
      "cards",
      "verify",
      "airich",
      "antidelete",
      "buttons",
      "menu",
      "i18n",
      "core",
      "text",
      "utils",
      "Database",
      "auth",
      "loadConfig"
    ]) {
      assert.notEqual(root[name], undefined, `missing modern equivalent: ${name}`);
    }
    assert.equal(typeof root.defineCommand, "function");
    assert.equal(typeof root.whatsapp.buttons, "function");
    assert.equal(typeof root.cards.welcome, "function");
    assert.equal(typeof root.telegram.Esc, "function");
  });

  it("legacy subpath is a superset of the v1 root surface", () => {
    const legacy = require("../dist/cjs/legacy/index.js");
    for (const name of [
      "Platform",
      "define",
      "defineBot",
      "runtime",
      "sessions",
      "session",
      "senders",
      "Database",
      "Function",
      "Exif",
      "Spam",
      "DiscordVoice",
      "callFor",
      "VoiceCall",
      "createPlatform",
      "verify",
      "menu",
      "i18n",
      "airich",
      "antidelete",
      "buttons",
      "cards",
      "common",
      "core",
      "text",
      "telegram",
      "discord",
      "whatsapp",
      "auth",
      "Config",
      "loadConfig",
      "sdk"
    ]) {
      assert.notEqual(legacy[name], undefined, `missing legacy export: ${name}`);
    }
    // Modern APIs are re-exported for drop-in migration.
    assert.equal(typeof legacy.createBot, "function");
    assert.equal(typeof legacy.SessionManager, "function");
    assert.equal(typeof legacy.wizard.Wizard, "function");
    assert.equal(typeof legacy.scheduler.schedule, "function");
    // Old `sdk` namespace shape (`sdk.sdk.whatsapp`, `sdk.sdk.common`, ...).
    assert.equal(typeof legacy.sdk.whatsapp.send, "function");
    assert.equal(typeof legacy.sdk.telegram.Esc, "function");
    assert.equal(typeof legacy.sdk.discord.card, "function");
    assert.equal(typeof legacy.sdk.common.permission.getPermission, "function");
    assert.equal(typeof legacy.sdk.verify.createVerifier, "function");
    assert.equal(typeof legacy.default.Platform, "function");
  });

  it("tools subpath exposes optional tools", () => {
    const tools = require("../dist/cjs/tools/index.js");
    for (const name of [
      "cards",
      "verify",
      "i18n",
      "voice",
      "discordVoice",
      "airich",
      "antidelete",
      "buttons",
      "menu",
      "common"
    ]) {
      assert.equal(typeof tools[name], "object", `missing tool namespace: ${name}`);
    }
    assert.equal(typeof tools.AIRichBuilder, "function");
    assert.equal(typeof tools.Queue, "function");
    assert.equal(typeof tools.AntiDelete, "function");
    assert.equal(typeof tools.cards.welcome, "function");
    assert.equal(typeof tools.i18n.t, "function");
    assert.equal(typeof tools.default.cards, "object");
  });

  it("legacy and modern default session directories do not collide", () => {
    const cwd = process.cwd();
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hashan-sessions-"));
    try {
      process.chdir(tmp);
      const { Platform } = require("../dist/cjs/legacy/platform-class.js");
      const { Sessions } = require("../dist/cjs/legacy/sessions.js");
      const { SessionManager } = require("../dist/cjs/sdk/session-manager.js");

      const platform = new Platform();
      const legacySessions = new Sessions();
      const modern = new SessionManager();

      assert.equal(platform.opts.session_dir, "./session-legacy");
      assert.equal(legacySessions.dir, "./sessions-legacy");
      assert.equal(modern.dir, "./sessions");
      assert.notEqual(legacySessions.dir, modern.dir);
      assert.notEqual(platform.opts.session_dir, modern.dir);
      assert.notEqual(path.resolve(legacySessions.dir), path.resolve("./sessions/whatsapp/default"));
    } finally {
      process.chdir(cwd);
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
