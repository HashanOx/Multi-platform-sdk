// Legacy v1 WhatsApp bot with plugin files from ./examples/plugins.
// The v1 API lives behind `@hashanox/sdk/legacy` in v2.
//   PAIRING_NUMBER=6281234567890 node examples/legacy-whatsapp-bot.js
const { Platform } = require("@hashanox/sdk/legacy");

const wa = new Platform({
  platform: "whatsapp",
  plugins_dir: "./examples/plugins",
  session_dir: "./sessions-legacy/whatsapp",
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
