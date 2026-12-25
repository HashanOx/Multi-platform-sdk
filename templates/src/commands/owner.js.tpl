module.exports = {
  category: "owner",
  description: "Owner-only commands",
  commands: [
    {
      name: "stats",
      description: "Show session info (owners only)",
      ownerOnly: true,
      platform: "all",
      async execute(ctx) {
        await ctx.reply(`Platform: ${ctx.platform}\nChat: ${ctx.chat.id} (${ctx.chat.type})`);
      }
    }
  ]
};
