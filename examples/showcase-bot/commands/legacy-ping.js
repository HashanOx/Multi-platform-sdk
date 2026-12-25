// A v1-style plugin file: the modern CommandLoader detects `run` plugins and
// adapts them automatically. No migration needed to keep shipping old plugins.
module.exports = {
  name: "legacy",
  command: ["legacy", "lg"],
  description: "v1-style plugin loaded by the modern CommandLoader",
  run: async (m, extra) => {
    await extra.reply(`Legacy plugin replied to "${extra.command}" from ${m.platform || "unknown"}`);
  }
};
