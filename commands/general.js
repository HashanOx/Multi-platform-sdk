const category = "general";
const description = "General-purpose commands";

const commands = [
  {
    name: "ping",
    aliases: ["p"],
    description: "Check response time",
    platform: "all",
    execute: async (ctx) => {
      const t0 = Date.now();
      await ctx.reply("Pong!");
      const dt = Date.now() - t0;
      await ctx.send(`Response time: ${dt}ms`);
    }
  },
  {
    name: "help",
    aliases: ["h"],
    description: "Display available commands",
    platform: "all",
    execute: async (ctx) => {
      await ctx.reply("Available commands: ping, help, info");
    }
  },
  {
    name: "info",
    description: "Show bot and session info",
    platform: "all",
    execute: async (ctx) => {
      await ctx.reply(`Platform: ${ctx.platform}\nSession: ${ctx.sessionId}\nAccount: ${ctx.accountId}`);
    }
  }
];

module.exports = { category, description, commands };
