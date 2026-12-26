// __NAME__ — multi-platform bot built with @hashanox/sdk
// Platforms: __PLATFORMS__
const path = require("node:path");
const { createBot } = require("@hashanox/sdk");

// Load .env if present (built into Node 20.12+, ignored on older versions)
try {
  process.loadEnvFile();
} catch {}

const bot = createBot({
  sessions: { dir: path.join(__dirname, "..", "sessions") },
  commands: { dir: path.join(__dirname, "commands") },
  // Drop any .js file into src/plugins/ and it is loaded automatically.
  plugins: { dir: path.join(__dirname, "plugins") },
  prefix: process.env.PREFIX || "__PREFIX__",
  owners: (process.env.OWNERS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
});

const loaded = bot.commands.load();
console.log(`Loaded ${loaded.commands} commands in ${loaded.categories} categories`);

bot.on("message", (msg) => {
  console.log(`[${msg.platform}] ${msg.sender.name}: ${msg.message.text}`);
});
bot.on("command", ({ command, ctx, result }) => {
  if (result.error) console.error(`[${ctx.platform}:${command}]`, result.error.message);
});

(async () => {
  // @if telegram
  if (process.env.TELEGRAM_TOKEN) {
    await bot.telegram.add({ id: "main", token: process.env.TELEGRAM_TOKEN });
  } else {
    console.warn("TELEGRAM_TOKEN is missing — skipping Telegram");
  }
  // @endif

  // @if discord
  if (process.env.DISCORD_TOKEN) {
    await bot.discord.add({ id: "main", token: process.env.DISCORD_TOKEN });
  } else {
    console.warn("DISCORD_TOKEN is missing — skipping Discord");
  }
  // @endif

  // @if whatsapp
  if (process.env.WHATSAPP !== "0") {
    await bot.whatsapp.add({ id: "main" });
  }
  // @endif

  if (bot.listSessions().length === 0) {
    console.warn("No platforms configured — add a token to .env and start again.");
    return;
  }

  await bot.start();
  for (const s of bot.listSessions()) console.log(`Session ${s.sessionId}: ${s.status}`);
  console.log("Bot is running. Press Ctrl+C to stop.");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});

process.once("SIGINT", () => bot.shutdown().finally(() => process.exit(0)));
process.once("SIGTERM", () => bot.shutdown().finally(() => process.exit(0)));
