const category = "group";
const description = "Group management commands";

const commands = [
  {
    name: "grouplink",
    aliases: ["gl"],
    description: "Get group invite link",
    platform: ["whatsapp", "telegram"],
    permissions: ["admin"],
    execute: async (ctx) => {
      await ctx.reply("Group link (placeholder).");
    }
  },
  {
    name: "settings",
    description: "Group settings",
    platform: ["whatsapp", "telegram", "discord"],
    permissions: ["admin"],
    execute: async (ctx) => {
      await ctx.reply("Group settings (placeholder).");
    }
  },
  {
    name: "welcome",
    description: "Toggle welcome messages",
    platform: ["whatsapp", "telegram"],
    permissions: ["admin"],
    execute: async (ctx) => {
      await ctx.reply("Welcome toggle (placeholder).");
    }
  }
];

module.exports = { category, description, commands };
