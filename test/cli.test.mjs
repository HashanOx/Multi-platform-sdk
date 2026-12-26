import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawnSync } from "node:child_process";

const CLI = path.resolve("bin/create-hashan-bot.js");
const tmpDirs = [];

function tmpDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hashan-cli-"));
  tmpDirs.push(dir);
  return dir;
}

function runCli(args, cwd) {
  return spawnSync(process.execPath, [CLI, ...args], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, NO_COLOR: "1" }
  });
}

afterEach(() => {
  while (tmpDirs.length) {
    try {
      fs.rmSync(tmpDirs.pop(), { recursive: true, force: true });
    } catch {}
  }
});

describe("create-hashan-bot CLI", () => {
  it("prints help and version", () => {
    const help = runCli(["--help"], process.cwd());
    assert.equal(help.status, 0);
    assert.match(help.stdout, /create-hashan-bot/);
    assert.match(help.stdout, /--platforms/);
    assert.match(help.stdout, /--no-install/);

    const version = runCli(["--version"], process.cwd());
    assert.equal(version.status, 0);
    assert.match(version.stdout.trim(), /^\d+\.\d+\.\d+/);
  });

  it("scaffolds a project with the selected platforms and options", () => {
    const cwd = tmpDir();
    const res = runCli(
      ["cool-bot", "--platforms", "telegram,discord", "--prefix", "?", "--yes", "--no-install", "--no-git"],
      cwd
    );
    assert.equal(res.status, 0, res.stderr);
    const dir = path.join(cwd, "cool-bot");

    for (const file of [
      "package.json",
      ".gitignore",
      ".env.example",
      "README.md",
      "src/index.js",
      "src/commands/general.js",
      "src/commands/owner.js",
      "src/plugins/hello.js",
      "test/bot.test.mjs"
    ]) {
      assert.ok(fs.existsSync(path.join(dir, file)), `missing ${file}`);
    }

    const pkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
    assert.equal(pkg.name, "cool-bot");
    assert.ok(pkg.dependencies["@hashanox/sdk"]);
    assert.equal(pkg.scripts.start, "node src/index.js");
    assert.match(pkg.scripts.test, /node --test/);

    const index = fs.readFileSync(path.join(dir, "src/index.js"), "utf8");
    assert.match(index, /TELEGRAM_TOKEN/);
    assert.match(index, /DISCORD_TOKEN/);
    assert.doesNotMatch(index, /WHATSAPP/);
    assert.match(index, /prefix: process\.env\.PREFIX \|\| "\?"/);

    const env = fs.readFileSync(path.join(dir, ".env.example"), "utf8");
    assert.match(env, /PREFIX=\?/);
    assert.match(env, /TELEGRAM_TOKEN=/);
    assert.match(env, /DISCORD_TOKEN=/);
    assert.doesNotMatch(env, /WHATSAPP/);

    const readme = fs.readFileSync(path.join(dir, "README.md"), "utf8");
    assert.match(readme, /# cool-bot/);
    assert.match(readme, /telegram, discord/);
    assert.doesNotMatch(readme, /### WhatsApp/);

    const testFile = fs.readFileSync(path.join(dir, "test/bot.test.mjs"), "utf8");
    assert.match(testFile, /createTestBot/);
    assert.match(testFile, /\?ping/);

    // Generated JS/MJS must be syntactically valid.
    const templateIndex = index;
    assert.match(templateIndex, /plugins: \{ dir: path\.join\(__dirname, "plugins"\) \}/);

    for (const rel of [
      "src/index.js",
      "src/commands/general.js",
      "src/commands/owner.js",
      "src/plugins/hello.js"
    ]) {
      const check = spawnSync(process.execPath, ["--check", path.join(dir, rel)], { encoding: "utf8" });
      assert.equal(check.status, 0, `syntax error in ${rel}: ${check.stderr}`);
    }
    const checkTest = spawnSync(process.execPath, ["--check", path.join(dir, "test/bot.test.mjs")], {
      encoding: "utf8"
    });
    assert.equal(checkTest.status, 0, checkTest.stderr);
  });

  it("defaults to all platforms and the ! prefix", () => {
    const cwd = tmpDir();
    const res = runCli(["all-bot", "--yes", "--no-install", "--no-git"], cwd);
    assert.equal(res.status, 0, res.stderr);
    const dir = path.join(cwd, "all-bot");
    const index = fs.readFileSync(path.join(dir, "src/index.js"), "utf8");
    assert.match(index, /TELEGRAM_TOKEN/);
    assert.match(index, /DISCORD_TOKEN/);
    assert.match(index, /WHATSAPP/);
    assert.match(index, /prefix: process\.env\.PREFIX \|\| "!"/);
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
    assert.equal(pkg.version, "1.0.0");
  });

  it("supports whatsapp-only scaffolding", () => {
    const cwd = tmpDir();
    const res = runCli(["wa-bot", "--platforms=whatsapp", "--yes", "--no-install", "--no-git"], cwd);
    assert.equal(res.status, 0, res.stderr);
    const index = fs.readFileSync(path.join(tmpDirRead(cwd, "wa-bot"), "src/index.js"), "utf8");
    assert.match(index, /WHATSAPP/);
    assert.doesNotMatch(index, /TELEGRAM_TOKEN/);
    assert.doesNotMatch(index, /DISCORD_TOKEN/);
  });

  it("rejects invalid names, unknown platforms and non-empty directories", () => {
    const cwd = tmpDir();
    const badName = runCli(["../evil", "--yes", "--no-install", "--no-git"], cwd);
    assert.notEqual(badName.status, 0);
    assert.match(badName.stderr, /invalid project name/);

    const badPlatform = runCli(["ok-bot", "--platforms", "slack", "--yes", "--no-install", "--no-git"], cwd);
    assert.notEqual(badPlatform.status, 0);
    assert.match(badPlatform.stderr, /unknown platform/);

    const unknownFlag = runCli(["ok-bot", "--bogus"], cwd);
    assert.notEqual(unknownFlag.status, 0);

    // First scaffold succeeds; second into the same folder fails without --force.
    const first = runCli(["dupe-bot", "--yes", "--no-install", "--no-git"], cwd);
    assert.equal(first.status, 0, first.stderr);
    const second = runCli(["dupe-bot", "--yes", "--no-install", "--no-git"], cwd);
    assert.notEqual(second.status, 0);
    assert.match(second.stderr, /already exists/);

    const forced = runCli(["dupe-bot", "--yes", "--no-install", "--no-git", "--force"], cwd);
    assert.equal(forced.status, 0, forced.stderr);
  });
});

function tmpDirRead(cwd, name) {
  return path.join(cwd, name);
}
