import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  createBot,
  createTestBot,
  createCommandRegistry,
  createPluginLoader,
  PluginLoader
} = require("../dist/cjs/sdk/index.js");
const { Connection } = require("../dist/cjs/lib/connection.js");
const { loadPlugins: loadLegacyPlatformPlugins } = require("../dist/cjs/legacy/platform-class.js");

const tempDirs = [];

function tmpDir(prefix = "hashan-plugins-") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function pluginDir() {
  const dir = path.join(tmpDir(), "plugins");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function write(dir, name, source) {
  const file = path.join(dir, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, source);
  return file;
}

function cmd(name, extra = "") {
  return `module.exports = { name: ${JSON.stringify(name)}, description: "Test plugin", execute: async (ctx) => ctx.reply("from-${name}")${extra} };`;
}

async function waitFor(check, timeoutMs = 4000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (check()) return true;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  return false;
}

afterEach(() => {
  try {
    process.chdir(os.homedir());
  } catch {}
  while (tempDirs.length) {
    try {
      fs.rmSync(tempDirs.pop(), { recursive: true, force: true });
    } catch {}
  }
});

describe("Drop-in plugins directory", () => {
  it("auto-loads plugins configured on createBot and dispatches them", async () => {
    const dir = pluginDir();
    write(dir, "hello.js", cmd("hello"));
    write(
      dir,
      "group.js",
      `module.exports = {
        category: "utility",
        commands: [
          { name: "echo", aliases: ["say"], description: "Echo", execute: async (ctx) => ctx.reply("echo:" + ctx.args.join(" ")) },
          { name: "ping2", execute: async (ctx) => ctx.reply("pong2") }
        ]
      };`
    );
    write(dir, "array.js", `module.exports = [{ name: "arr", execute: async (ctx) => ctx.reply("arr") }];`);

    const tb = await createTestBot({
      prefix: "!",
      plugins: { dir, watch: false }
    });
    try {
      assert.equal(tb.bot.plugins.enabled, true);
      assert.equal(tb.bot.plugins.dir, path.resolve(dir));
      assert.equal(tb.bot.plugins.list().length, 3);
      assert.equal(tb.bot.commands.registry.has("hello"), true);
      assert.equal(tb.bot.commands.registry.has("echo"), true);
      assert.equal(tb.bot.commands.registry.resolveAlias("say"), "echo");
      assert.equal(tb.bot.commands.registry.has("arr"), true);

      const pluginsCategory = tb.bot.commands.registry
        .listCategories()
        .find((category) => category.category === "plugins");
      assert.ok(pluginsCategory, "plugins category missing");
      assert.ok(pluginsCategory.commands.some((command) => command.name === "hello"));

      const hello = await tb.send("!hello");
      assert.equal(hello.matched, true);
      assert.equal(hello.error, undefined);
      assert.match(tb.lastReply().text, /from-hello/);

      const echo = await tb.send("!say hi there");
      assert.equal(echo.matched, true);
      assert.match(tb.lastReply().text, /echo:hi there/);
    } finally {
      await tb.close();
    }
  });

  it("auto-detects ./plugins in the working directory and can be disabled", async () => {
    const root = tmpDir();
    const dir = path.join(root, "plugins");
    fs.mkdirSync(dir, { recursive: true });
    write(dir, "auto.js", cmd("auto"));
    const previous = process.cwd();
    process.chdir(root);
    try {
      const bot = createBot({ sessions: { dir: path.join(root, "sessions") }, prefix: "!" });
      try {
        assert.equal(bot.plugins.enabled, true);
        assert.equal(bot.commands.registry.has("auto"), true);
      } finally {
        await bot.shutdown();
      }

      const disabled = createBot({
        sessions: { dir: path.join(root, "sessions-2") },
        plugins: false
      });
      try {
        assert.equal(disabled.plugins.enabled, false);
        assert.equal(disabled.commands.registry.has("auto"), false);
      } finally {
        await disabled.shutdown();
      }
    } finally {
      process.chdir(previous);
    }
  });

  it("supports autoLoad: false and manual load/reload/list", async () => {
    const dir = pluginDir();
    write(dir, "manual.js", cmd("manual"));
    const bot = createBot({
      sessions: { dir: path.join(dir, "..", "sessions") },
      plugins: { dir, watch: false, autoLoad: false }
    });
    try {
      assert.equal(bot.plugins.enabled, true);
      assert.equal(bot.commands.registry.has("manual"), false);
      const loaded = bot.plugins.load();
      assert.deepEqual(loaded, { categories: 1, commands: 1 });
      assert.equal(bot.commands.registry.has("manual"), true);
      assert.equal(bot.plugins.list().length, 1);

      write(dir, "manual.js", cmd("manual2"));
      const reloaded = bot.plugins.reload();
      assert.deepEqual(reloaded, { categories: 1, commands: 1 });
      assert.equal(bot.commands.registry.has("manual"), false);
      assert.equal(bot.commands.registry.has("manual2"), true);
    } finally {
      await bot.shutdown();
    }
  });

  it("isolates invalid files, rejects oversized/symlinked files and rolls back partial aliases", () => {
    const base = tmpDir();
    const dir = path.join(base, "plugins");
    fs.mkdirSync(dir, { recursive: true });
    write(dir, "good.js", cmd("good"));
    write(dir, "syntax.js", "module.exports = { name: 'broken'");
    write(dir, "noexec.js", 'module.exports = { name: "noexec", description: "missing execute" };');
    write(dir, "badname.js", 'module.exports = { name: "bad name", execute: async () => {} };');
    write(
      dir,
      "conflict.js",
      `module.exports = {
        category: "conflict",
        commands: [
          { name: "first", aliases: ["shared"], execute: async () => {} },
          { name: "second", aliases: ["shared"], execute: async () => {} }
        ]
      };`
    );
    write(dir, "big.js", `/* ${"x".repeat(1200)} */\n${cmd("big")}`);
    write(dir, ".hidden.js", cmd("hidden"));
    write(dir, "backup.js~", cmd("backup"));
    write(dir, "notes.txt", cmd("notes"));
    const outside = write(base, "outside.js", cmd("outside"));
    let symlinkMade = false;
    try {
      fs.symlinkSync(outside, path.join(dir, "link.js"));
      symlinkMade = true;
    } catch {}

    const errors = [];
    const loaded = [];
    const registry = createCommandRegistry({ prefix: "!" });
    const loader = createPluginLoader({
      dir,
      registry,
      watch: false,
      maxFileSize: 1000,
      onError: (file, error) => errors.push({ file: path.basename(file), message: error.message }),
      onLoad: (category, count) => loaded.push({ category, count })
    });
    const result = loader.load();
    assert.deepEqual(result, { categories: 1, commands: 1 });
    assert.equal(registry.has("good"), true);
    assert.equal(registry.has("hidden"), false);
    assert.equal(registry.has("backup"), false);
    assert.equal(registry.has("notes"), false);
    assert.equal(registry.has("broken"), false);
    assert.equal(registry.has("noexec"), false);
    assert.equal(registry.has("bad name"), false);
    assert.equal(registry.has("first"), false);
    assert.equal(registry.has("second"), false);
    assert.equal(registry.resolveAlias("shared"), null);
    assert.equal(registry.has("big"), false);

    const failed = new Set(errors.map((entry) => entry.file));
    assert.ok(failed.has("syntax.js"));
    assert.ok(failed.has("noexec.js"));
    assert.ok(failed.has("badname.js"));
    assert.ok(failed.has("conflict.js"));
    assert.ok(failed.has("big.js"));
    if (symlinkMade) assert.ok(failed.has("link.js"));
    assert.ok(errors.find((entry) => entry.file === "big.js").message.match(/too large/i));
    assert.equal(loaded.length, 1);
    assert.deepEqual(
      loader.listLoaded().map((entry) => path.basename(entry.file)),
      ["good.js"]
    );
  });

  it("reloads atomically, keeps the working plugin on errors and prunes deleted files", () => {
    const dir = pluginDir();
    const file = write(dir, "a.js", cmd("alpha"));
    const errors = [];
    const registry = createCommandRegistry({ prefix: "!" });
    const loader = new PluginLoader({
      dir,
      registry,
      watch: false,
      onError: (f, error) => errors.push({ file: path.basename(f), message: error.message })
    });
    assert.deepEqual(loader.load(), { categories: 1, commands: 1 });
    assert.equal(registry.has("alpha"), true);

    // A broken edit must keep the previous working version loaded.
    fs.writeFileSync(file, "module.exports = { name: 'alpha'");
    assert.deepEqual(loader.reload(), { categories: 1, commands: 1 });
    assert.equal(registry.has("alpha"), true);
    assert.equal(errors.length, 1);

    // A valid edit replaces the command.
    fs.writeFileSync(file, cmd("beta"));
    assert.deepEqual(loader.reload(), { categories: 1, commands: 1 });
    assert.equal(registry.has("alpha"), false);
    assert.equal(registry.has("beta"), true);

    // New files are picked up by load(); deleted files are pruned.
    write(dir, "b.js", cmd("gamma"));
    assert.deepEqual(loader.load(), { categories: 1, commands: 2 });
    assert.equal(registry.has("gamma"), true);

    fs.rmSync(path.join(dir, "b.js"));
    assert.deepEqual(loader.load(), { categories: 1, commands: 1 });
    assert.equal(registry.has("gamma"), false);
    assert.equal(registry.has("beta"), true);
  });

  it("hot-adds, hot-reloads and removes plugin files while watching", async () => {
    const dir = pluginDir();
    const registry = createCommandRegistry({ prefix: "!" });
    const loader = createPluginLoader({
      dir,
      registry,
      watch: true,
      watchDebounceMs: 10
    });
    try {
      assert.deepEqual(loader.load(), { categories: 0, commands: 0 });
      const file = write(dir, "hot.js", cmd("hot"));
      assert.equal(await waitFor(() => registry.has("hot")), true, "new plugin file was not hot-added");

      fs.writeFileSync(file, cmd("hot2"));
      assert.equal(await waitFor(() => registry.has("hot2")), true, "edited plugin was not hot-reloaded");
      assert.equal(registry.has("hot"), false);

      fs.rmSync(file);
      assert.equal(await waitFor(() => !registry.has("hot2")), true, "removed plugin was not unloaded");
    } finally {
      loader.stopWatch();
    }
  });

  it("emits plugin events on the bot", async () => {
    const dir = pluginDir();
    write(dir, "ok.js", cmd("ok"));
    write(dir, "bad.js", "throw new Error('boom');");
    const bot = createBot({
      sessions: { dir: path.join(dir, "..", "sessions") },
      plugins: { dir, watch: false, autoLoad: false }
    });
    const loaded = [];
    const errors = [];
    bot.on("plugins:loaded", (payload) => loaded.push(payload));
    bot.on("plugins:error", (payload) => errors.push(payload));
    try {
      bot.plugins.load();
      assert.deepEqual(loaded, [{ category: "plugins", count: 1 }]);
      assert.equal(errors.length, 1);
      assert.match(errors[0].error, /boom/);
    } finally {
      await bot.shutdown();
    }
  });
});

describe("Legacy plugins_dir hardening", () => {
  it("filters invalid legacy Platform plugins without failing the good ones", () => {
    const base = tmpDir();
    const dir = path.join(base, "plugins");
    fs.mkdirSync(dir, { recursive: true });
    write(dir, "good.js", 'module.exports = { name: "leg", command: ["leg"], run: async () => {} };');
    write(dir, "syntax.js", "module.exports = {");
    write(dir, "bad.js", "module.exports = { name: 'nodrun' };");
    write(dir, ".hidden.js", 'module.exports = { name: "h", run: async () => {} };');
    write(dir, "notes.txt", "module.exports = { name: 'n', run: async () => {} };");
    write(dir, "big.js", `/* ${"x".repeat(2 * 1024 * 1024 + 10)} */`);
    const outside = write(base, "outside.js", 'module.exports = { name: "out", run: async () => {} };');
    try {
      fs.symlinkSync(outside, path.join(dir, "link.js"));
    } catch {}
    const plugins = loadLegacyPlatformPlugins(dir);
    assert.equal(plugins.length, 1);
    assert.equal(plugins[0].name, "leg");
  });

  it("hardens the legacy Connection plugin loader and reports bad files", async () => {
    const base = tmpDir();
    const dir = path.join(base, "plugins");
    fs.mkdirSync(dir, { recursive: true });
    write(dir, "good.js", 'module.exports = { name: "leg", command: ["leg"], run: async () => {} };');
    write(dir, "syntax.js", "module.exports = { name: 'broken'");
    write(dir, "bad.js", "module.exports = { name: 'nodrun' };");
    write(dir, "big.js", `/* ${"x".repeat(2 * 1024 * 1024 + 10)} */`);
    const outside = write(base, "outside.js", 'module.exports = { name: "out", run: async () => {} };');
    try {
      fs.symlinkSync(outside, path.join(dir, "link.js"));
    } catch {}

    const conn = new Connection({ plugins_dir: dir });
    const errors = [];
    conn.on("error", (entry) => errors.push(String((entry && entry.message) || entry)));
    try {
      conn.loadPlugins();
      assert.equal(conn.plugins.size, 1);
      const loaded = [...conn.plugins.values()][0];
      assert.equal(loaded.name, "leg");
      assert.ok(errors.some((message) => /Plugin syntax error/.test(message)));
      assert.ok(errors.some((message) => /Plugin invalid/.test(message)));
      assert.ok(errors.some((message) => /Plugin rejected/.test(message)));
    } finally {
      await conn.close();
    }
  });
});
