// Discord bot using the unified SessionManager/HashanBot API.
//   DISCORD_TOKEN=... node examples/discord-bot.js
const { createBot } = require("@hashanox/sdk");

const bot = createBot({
  sessions: { dir: "./sessions" },
  commands: { dir: "./examples/commands" },
  prefix: "!"
});

bot.commands.load();

bot.commands.register(
  {
    name: "serverinfo",
    description: "Show basic server info",
    platform: "discord",
    async execute(ctx) {
      if (ctx.chat.type === "private") return ctx.reply("Use this command in a server.");
      await ctx.reply(`Server chat: ${ctx.chat.name || ctx.chat.id}`);
    }
  },
  "discord"
);

bot.on("command", ({ command, result }) => {
  if (result.error) console.error(`[command:${command}]`, result.error.message);
});

(async () => {
  await bot.discordAdd({ accountId: "main", token: process.env.DISCORD_TOKEN });
  await bot.start("discord:main");
  console.log("Discord bot is running. Press Ctrl+C to stop.");
})();

process.once("SIGINT", () => bot.shutdown().finally(() => process.exit(0)));
process.once("SIGTERM", () => bot.shutdown().finally(() => process.exit(0)));
