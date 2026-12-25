const category = "download";
const description = "Download commands";

const commands = [
  {
    name: "dl",
    aliases: ["download"],
    description: "Download media",
    platform: ["whatsapp", "telegram"],
    execute: async (ctx) => {
      await ctx.reply("Download command (placeholder).");
    }
  }
];

module.exports = { category, description, commands };
