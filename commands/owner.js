const category = "owner";
const description = "Owner-only commands";

const commands = [
  {
    name: "eval",
    aliases: ["e"],
    description: "Evaluate code (owner only)",
    platform: "all",
    ownerOnly: true,
    execute: async (ctx) => {
      await ctx.reply("Eval command (owner only, placeholder).");
    }
  },
  {
    name: "restart",
    description: "Restart the bot (owner only)",
    platform: "all",
    ownerOnly: true,
    execute: async (ctx) => {
      await ctx.reply("Restarting... (placeholder)");
    }
  },
  {
    name: "setstatus",
    description: "Set bot status (owner only)",
    platform: "all",
    ownerOnly: true,
    execute: async (ctx) => {
      await ctx.reply("Status updated (placeholder).");
    }
  }
];

module.exports = { category, description, commands };
