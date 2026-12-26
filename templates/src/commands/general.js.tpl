const { formatMarkdown } = require("@hashanox/sdk");

module.exports = {
  category: "general",
  description: "General commands",
  commands: [
    {
      name: "ping",
      aliases: ["p"],
      description: "Check that the bot is alive",
      platform: "all",
      async execute(ctx) {
        await ctx.reply("Pong!");
      }
    },
    {
      name: "hello",
      description: "Say hello — works the same on every platform",
      usage: "hello [name]",
      platform: "all",
      async execute(ctx) {
        const name = ctx.args[0] || ctx.sender.name;
        const text = `Hello **${name}**! 👋\nPlatform: ${ctx.platform}`;
        await ctx.reply(formatMarkdown(text, ctx.platform));
      }
    },
    {
      name: "whoami",
      description: "Show your platform, chat and user id",
      platform: "all",
      async execute(ctx) {
        await ctx.reply(
          `platform: ${ctx.platform}\nchat: ${ctx.chat.id} (${ctx.chat.type})\nuser: ${ctx.sender.id}`
        );
      }
    },
    {
      name: "slow",
      description: "Demo of the unified typing + reply + edit actions",
      platform: "all",
      async execute(ctx) {
        await ctx.typing(2000);
        await ctx.reply("Working...");
        await ctx.edit("Done ✅");
      }
    }
  ]
};
