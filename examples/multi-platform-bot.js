// One bot on WhatsApp, Telegram and Discord with a shared command registry.
//   TELEGRAM_TOKEN=... DISCORD_TOKEN=... PAIRING_NUMBER=6281234567890 \
//   OWNER_IDS=6281234567890,123456789012345678 \
//   node examples/multi-platform-bot.js
const { createBot } = require("@hashanox/sdk");

const owners = (process.env.OWNER_IDS || "").split(",").map((s) => s.trim()).filter(Boolean);

const bot = createBot({
  sessions: { dir: "./sessions" },
  commands: { dir: "./examples/commands" },
  prefix: "!",
  owners
});

// Load the category commands (examples/commands/general.js).
console.log("Loaded commands:", bot.commands.load());

// A command that works on every platform.
bot.commands.register(
  {
    name: "whoami",
    description: "Show your platform, chat and user id",
    platform: "all",
    async execute(ctx) {
      await ctx.reply(
        `platform: ${ctx.platform}\nchat: ${ctx.chat.id} (${ctx.chat.type})\nuser: ${ctx.sender.id}`
      );
    }
  },
  "general"
);

// An owner-only command.
bot.commands.register(
  {
    name: "sessions",
    description: "List active sessions",
    platform: "all",
    ownerOnly: true,
    async execute(ctx) {
      const lines = bot.listSessions().map((s) => `${s.sessionId} — ${s.status}`);
      await ctx.reply(lines.join("\n") || "No sessions");
    }
  },
  "owner"
);

bot.on("message", (msg) => {
  console.log(`[${msg.platform}] ${msg.sender.name}: ${msg.message.text}`);
});
bot.on("command", ({ command, ctx, result }) => {
  if (result.error) console.error(`[${ctx.platform}:${command}]`, result.error.message);
});

(async () => {
  if (process.env.PAIRING_NUMBER) {
    await bot.whatsappAdd({
      accountId: "main",
      pairing: { state: true, number: process.env.PAIRING_NUMBER }
    });
    await bot.start("whatsapp:main");
  }
  if (process.env.TELEGRAM_TOKEN) {
    await bot.telegram.add({ id: "main", token: process.env.TELEGRAM_TOKEN });
    await bot.start("telegram:main");
  }
  if (process.env.DISCORD_TOKEN) {
    await bot.discord.add({ id: "main", token: process.env.DISCORD_TOKEN });
    await bot.start("discord:main");
  }
  for (const s of bot.listSessions()) console.log(`Session ${s.sessionId}: ${s.status}`);
  console.log("Running. Press Ctrl+C to stop.");
})();

process.once("SIGINT", () => bot.shutdown().finally(() => process.exit(0)));
process.once("SIGTERM", () => bot.shutdown().finally(() => process.exit(0)));
