// WhatsApp bot using the unified SessionManager/HashanBot API.
// First run prints a QR code (or set PAIRING_NUMBER for a pairing code).
//   PAIRING_NUMBER=6281234567890 node examples/whatsapp-bot.js
const { createBot } = require("@hashanox/sdk");

const bot = createBot({
  sessions: { dir: "./sessions" },
  commands: { dir: "./examples/commands" },
  prefix: "!"
});

bot.commands.load();

bot.on("message", (msg) => {
  console.log(`[whatsapp] ${msg.sender.name}: ${msg.message.text}`);
});
bot.on("command", ({ command, result }) => {
  if (result.error) console.error(`[command:${command}]`, result.error.message);
});

(async () => {
  await bot.whatsappAdd({
    accountId: "main",
    online: true,
    presence: true,
    pairing: process.env.PAIRING_NUMBER
      ? { state: true, number: process.env.PAIRING_NUMBER }
      : { state: false, number: "" }
  });
  await bot.start("whatsapp:main");
  console.log("WhatsApp bot is running. Press Ctrl+C to stop.");
})();

process.once("SIGINT", () => bot.shutdown().finally(() => process.exit(0)));
process.once("SIGTERM", () => bot.shutdown().finally(() => process.exit(0)));
