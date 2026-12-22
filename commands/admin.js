const category = "admin";
const description = "Administrator commands";

const commands = [
  {
    name: "kick",
    aliases: ["kt"],
    description: "Kick a user from the group",
    platform: ["whatsapp", "telegram", "discord"],
    permissions: ["admin"],
    execute: async (ctx) => {
      await ctx.reply("Kick command executed (placeholder).");
    }
  },
  {
    name: "ban",
    aliases: ["bn"],
    description: "Ban a user",
    platform: ["whatsapp", "telegram", "discord"],
    permissions: ["admin"],
    execute: async (ctx) => {
      await ctx.reply("Ban command executed (placeholder).");
    }
  },
  {
    name: "mute",
    description: "Mute a chat",
    platform: ["whatsapp", "telegram"],
    permissions: ["admin"],
    execute: async (ctx) => {
      await ctx.reply("Mute command executed (placeholder).");
    }
  }
];

module.exports = { category, description, commands };
