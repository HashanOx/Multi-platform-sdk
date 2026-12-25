// WhatsApp bot with plugins in ./examples/plugins.
// First run prints a QR code (or set PAIRING_NUMBER for a pairing code).
//   PAIRING_NUMBER=6281234567890 node examples/whatsapp-bot.js
const { Platform } = require("@hashan/sdk");

const wa = new Platform({
  platform: "whatsapp",
  plugins_dir: "./examples/plugins",
  session_dir: "./sessions/whatsapp",
  online: true,
  presence: true,
  prefix: "!",
  pairing: process.env.PAIRING_NUMBER
    ? { state: true, number: process.env.PAIRING_NUMBER }
    : { state: false, number: "" }
});

wa.on("ready", (x) => console.log(x.message));
wa.on("connect", (x) => console.log("Connected:", x.message || ""));
wa.on("error", (x) => console.error(x.message));

wa.start();
