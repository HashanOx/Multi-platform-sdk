const category = "utility";
const description = "Utility commands";

const commands = [
  {
    name: "calc",
    aliases: ["calculate"],
    description: "Simple calculator",
    platform: "all",
    execute: async (ctx) => {
      await ctx.reply("Calculator (placeholder).");
    }
  },
  {
    name: "time",
    description: "Show current time",
    platform: "all",
    execute: async (ctx) => {
      await ctx.reply(new Date().toISOString());
    }
  }
];

module.exports = { category, description, commands };
