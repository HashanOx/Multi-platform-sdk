const category = "media";
const description = "Media commands";

const commands = [
  {
    name: "sticker",
    aliases: ["s"],
    description: "Create a sticker",
    platform: ["whatsapp", "telegram"],
    execute: async (ctx) => {
      await ctx.reply("Sticker command (placeholder).");
    }
  },
  {
    name: "audio",
    description: "Send audio",
    platform: ["whatsapp", "telegram", "discord"],
    execute: async (ctx) => {
      await ctx.reply("Audio command (placeholder).");
    }
  }
];

module.exports = { category, description, commands };
