import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const example = path.join("examples", "showcase-bot", "index.js");

function run(args, env = {}) {
  return spawnSync(process.execPath, [example, ...args], {
    cwd: root,
    encoding: "utf8",
    timeout: 30000,
    env: { ...process.env, ...env }
  });
}

describe("showcase bot example", () => {
  it("runs its offline demo end to end", () => {
    const result = run(["--demo"]);
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.match(result.stdout, /> !help/);
    assert.match(result.stdout, /Pong!/);
    assert.match(result.stdout, /\*You said:\* hello from @hashanox\/sdk/);
    assert.match(result.stdout, /platform: discord/);
    assert.match(result.stdout, /Legacy plugin replied/);
    assert.match(result.stdout, /Downloaded 10 bytes/);
    assert.match(result.stdout, /Health: status=running/);
  });

  it("prints setup guidance when no platform token is configured", () => {
    const sessionsDir = fs.mkdtempSync(path.join(os.tmpdir(), "showcase-bot-"));
    try {
      const result = run([], {
        TELEGRAM_TOKEN: "",
        DISCORD_TOKEN: "",
        PAIRING_NUMBER: "",
        WHATSAPP_ENABLED: "",
        SESSIONS_DIR: sessionsDir
      });
      assert.equal(result.status, 0, result.stderr || result.stdout);
      assert.match(result.stdout, /Loaded \d+ commands/);
      assert.match(result.stdout, /No platform configured/);
      assert.match(result.stdout, /--demo/);
    } finally {
      fs.rmSync(sessionsDir, { recursive: true, force: true });
    }
  });
});

describe("production bot example", () => {
  it("prints setup guidance when no platform token is configured", () => {
    const sessionsDir = fs.mkdtempSync(path.join(os.tmpdir(), "production-bot-"));
    try {
      const result = spawnSync(process.execPath, [path.join("examples", "production-bot.js")], {
        cwd: root,
        encoding: "utf8",
        timeout: 30000,
        env: {
          ...process.env,
          TELEGRAM_TOKEN: "",
          DISCORD_TOKEN: "",
          WHATSAPP_ENABLED: "",
          SESSIONS_DIR: sessionsDir,
          COMMANDS_DIR: ""
        }
      });
      assert.equal(result.status, 0, result.stderr || result.stdout);
      assert.match(result.stdout, /No sessions configured/);
      assert.match(result.stdout, /TELEGRAM_TOKEN/);
    } finally {
      fs.rmSync(sessionsDir, { recursive: true, force: true });
    }
  });
});
