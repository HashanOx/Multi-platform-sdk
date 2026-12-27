// Telegram bot using the unified SessionManager/HashanBot API.
//   TELEGRAM_TOKEN=123456:ABCDEF node examples/telegram-bot.js
const { createBot } = require("@hashanox/sdk");

const bot = createBot({
  sessions: { dir: "./sessions" },
  commands: { dir: "./examples/commands" },
  prefix: "!"
});

bot.commands.load();

bot.on("message", (msg) => {
  console.log(`[telegram] ${msg.sender.name}: ${msg.message.text}`);
});
bot.on("command", ({ command, result }) => {
  if (result.error) console.error(`[command:${command}]`, result.error.message);
});

(async () => {
  await bot.telegramAdd({ accountId: "main", token: process.env.TELEGRAM_TOKEN });
  await bot.start("telegram:main");
  console.log("Telegram bot is running. Press Ctrl+C to stop.");
})();

process.once("SIGINT", () => bot.shutdown().finally(() => process.exit(0)));
process.once("SIGTERM", () => bot.shutdown().finally(() => process.exit(0)));
