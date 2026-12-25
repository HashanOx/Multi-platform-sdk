// Legacy per-file WhatsApp plugin loaded from plugins_dir.
module.exports = {
  name: "ping",
  command: ["ping", "p"],
  description: "Check latency",
  run: async (m) => {
    const t0 = Date.now();
    await m.reply("Pong! " + (Date.now() - t0) + "ms");
  }
};
