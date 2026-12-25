// Category file auto-loaded by `bot.commands.load()` (see multi-platform-bot.js).
// Plain CommonJS so Node can require it directly.
module.exports = {
  category: "general",
  description: "General commands",
  commands: [
    {
      name: "ping",
      aliases: ["p"],
      description: "Check the bot is alive",
      platform: "all",
      async execute(ctx) {
        await ctx.reply("Pong! 🏓");
      }
    },
    {
      name: "echo",
      description: "Repeat text back",
      usage: "echo <text>",
      platform: "all",
      async execute(ctx) {
        if (!ctx.args.length) return ctx.reply("Usage: echo <text>");
        await ctx.reply(ctx.args.join(" "));
      }
    }
  ]
};
