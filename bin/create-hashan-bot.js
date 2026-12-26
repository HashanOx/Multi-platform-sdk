#!/usr/bin/env node
"use strict";

/**
 * create-hashan-bot — scaffold a new multi-platform bot project for @hashanox/sdk.
 *
 * Usage:
 *   npx @hashanox/sdk create-hashan-bot my-bot --platforms telegram,discord
 *   node bin/create-hashan-bot.js my-bot --prefix "!" --yes --no-install --no-git
 */

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const readline = require("node:readline/promises");

const ALL_PLATFORMS = ["telegram", "discord", "whatsapp"];
const TEMPLATE_DIR = path.join(__dirname, "..", "templates");
const PKG = require(path.join(__dirname, "..", "package.json"));

const HELP = `
create-hashan-bot v${PKG.version}

Usage:
  create-hashan-bot [project-name] [options]

Options:
  --platforms <list>   Comma-separated: telegram,discord,whatsapp (default: all)
  --prefix <prefix>    Command prefix (default: "!")
  --yes, -y            Accept defaults, do not prompt
  --no-install         Skip npm install
  --no-git             Skip git init
  --force              Allow writing into a non-empty directory
  --help, -h           Show this help
  --version, -v        Print version

Examples:
  create-hashan-bot my-bot
  create-hashan-bot my-bot --platforms telegram,discord --prefix "!"
  create-hashan-bot my-bot --yes --no-install --no-git
`.trim();

function fail(msg) {
  console.error("Error: " + msg);
  process.exit(1);
}

function parseArgs(argv) {
  const opts = {
    name: "",
    platforms: "",
    prefix: "",
    yes: false,
    install: true,
    git: true,
    force: false,
    help: false,
    version: false
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") opts.help = true;
    else if (arg === "--version" || arg === "-v") opts.version = true;
    else if (arg === "--yes" || arg === "-y") opts.yes = true;
    else if (arg === "--no-install") opts.install = false;
    else if (arg === "--no-git") opts.git = false;
    else if (arg === "--force") opts.force = true;
    else if (arg === "--platforms" || arg === "-p") {
      opts.platforms = argv[++i] || "";
      if (!opts.platforms) fail("--platforms needs a value, e.g. --platforms telegram,discord");
    } else if (arg.startsWith("--platforms=")) {
      opts.platforms = arg.slice("--platforms=".length);
    } else if (arg === "--prefix") {
      opts.prefix = argv[++i] || "";
      if (!opts.prefix) fail("--prefix needs a value, e.g. --prefix !");
    } else if (arg.startsWith("--prefix=")) {
      opts.prefix = arg.slice("--prefix=".length);
    } else if (arg.startsWith("-")) {
      fail(`unknown option: ${arg}\nRun create-hashan-bot --help for usage.`);
    } else if (!opts.name) {
      opts.name = arg;
    } else {
      fail(`unexpected argument: ${arg}`);
    }
  }
  return opts;
}

function normaliseName(raw) {
  const name = String(raw || "")
    .trim()
    .toLowerCase();
  if (!name) fail("project name is required");
  if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(name)) {
    fail(
      `invalid project name "${raw}" — use lowercase letters, digits, dots, dashes or underscores (max 64 chars)`
    );
  }
  return name;
}

function parsePlatforms(raw) {
  const value = String(raw || "")
    .trim()
    .toLowerCase();
  if (!value || value === "all") return [...ALL_PLATFORMS];
  const parts = [...new Set(value.split(/[\s,]+/).filter(Boolean))];
  const invalid = parts.filter((p) => !ALL_PLATFORMS.includes(p));
  if (invalid.length) {
    fail(`unknown platform(s): ${invalid.join(", ")} — choose from ${ALL_PLATFORMS.join(", ")}`);
  }
  if (!parts.length) return [...ALL_PLATFORMS];
  // Keep a stable order regardless of how the user listed them.
  return ALL_PLATFORMS.filter((p) => parts.includes(p));
}

async function promptMissing(opts) {
  if (opts.yes || !process.stdin.isTTY) {
    return;
  }
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    if (!opts.name) {
      const answer = (await rl.question("Project name (my-bot): ")).trim();
      opts.name = answer || "my-bot";
    }
    if (!opts.platforms) {
      const answer = (await rl.question(`Platforms [${ALL_PLATFORMS.join(",")}]: `)).trim();
      opts.platforms = answer || "all";
    }
    if (!opts.prefix) {
      const answer = (await rl.question("Command prefix (!): ")).trim();
      opts.prefix = answer || "!";
    }
  } finally {
    rl.close();
  }
}

/** Strip `@if <platform>` / `@if-not <platform>` blocks in //, # or HTML comments. */
function applyConditions(content, selected) {
  const out = [];
  const stack = [];
  const active = () => stack.every(Boolean);
  const IF_RE = /^\s*(?:\/\/|#|<!--)\s*@(if|if-not)\s+([A-Za-z0-9_, -]+?)(?:\s*-->)?\s*$/;
  const END_RE = /^\s*(?:\/\/|#|<!--)\s*@endif(?:\s*-->)?\s*$/;
  for (const line of content.split("\n")) {
    const end = END_RE.exec(line);
    if (end) {
      stack.pop();
      continue;
    }
    const m = IF_RE.exec(line);
    if (m) {
      const names = m[2].split(/[\s,]+/).filter(Boolean);
      const matched = names.some((n) => selected.has(n));
      stack.push(m[1] === "if" ? matched : !matched);
      continue;
    }
    if (active()) out.push(line);
  }
  return out.join("\n");
}

function renderTemplate(content, vars, selected) {
  let out = applyConditions(content, selected);
  for (const [key, value] of Object.entries(vars)) {
    out = out.split(key).join(String(value));
  }
  return out;
}

function walk(dir, base = "") {
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = base ? path.join(base, entry.name) : entry.name;
    if (entry.isDirectory()) files.push(...walk(path.join(dir, entry.name), rel));
    else files.push(rel);
  }
  return files;
}

function writeProject(targetDir, opts) {
  if (!fs.existsSync(TEMPLATE_DIR)) fail(`template directory missing: ${TEMPLATE_DIR}`);
  if (fs.existsSync(targetDir)) {
    const entries = fs.readdirSync(targetDir);
    if (entries.length > 0 && !opts.force) {
      fail(
        `directory "${path.basename(targetDir)}" already exists and is not empty (use --force to overwrite)`
      );
    }
  }
  fs.mkdirSync(targetDir, { recursive: true });

  const selected = new Set(opts.platforms);
  const vars = {
    __NAME__: opts.name,
    __PREFIX__: opts.prefix,
    __PLATFORMS__: opts.platforms.join(", "),
    __SDK_VERSION__: PKG.version
  };

  const created = [];
  for (const rel of walk(TEMPLATE_DIR)) {
    const src = path.join(TEMPLATE_DIR, rel);
    const isTemplate = rel.endsWith(".tpl");
    const destRel = isTemplate ? rel.slice(0, -".tpl".length) : rel;
    const dest = path.join(targetDir, destRel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    let content = fs.readFileSync(src);
    if (isTemplate) {
      content = Buffer.from(renderTemplate(content.toString("utf8"), vars, selected), "utf8");
    }
    fs.writeFileSync(dest, content);
    created.push(destRel);
  }
  return created;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(HELP);
    return;
  }
  if (opts.version) {
    console.log(PKG.version);
    return;
  }
  await promptMissing(opts);
  opts.name = normaliseName(opts.name || "my-bot");
  opts.platforms = parsePlatforms(opts.platforms);
  opts.prefix = opts.prefix || "!";

  const targetDir = path.resolve(process.cwd(), opts.name);
  const created = writeProject(targetDir, opts);

  console.log(`\nCreated ${opts.name} in ${targetDir}`);
  console.log(`Platforms: ${opts.platforms.join(", ")} — prefix: ${opts.prefix}`);
  console.log("Files:");
  for (const f of created) console.log("  " + f);

  if (opts.git) {
    const git = spawnSync("git", ["init"], { cwd: targetDir, stdio: "ignore" });
    if (git.status === 0) console.log("\nInitialized git repository.");
    else console.log("\nSkipped git init (git not available).");
  }

  if (opts.install) {
    console.log("\nInstalling dependencies with npm...");
    const npm = spawnSync("npm", ["install"], { cwd: targetDir, stdio: "inherit" });
    if (npm.status !== 0) {
      console.warn("\nnpm install failed — run it manually inside the project folder.");
    }
  }

  console.log(`
Next steps:
  cd ${opts.name}
  cp .env.example .env    # add your tokens
  npm install             # if you skipped the install step
  npm start
  npm test                # uses the built-in in-memory test harness
`);
}

main().catch((err) => fail(String((err && err.stack) || err)));
