// Drop-in plugin example: add any .js file to this folder and it becomes a
// command automatically (with hot reload in development).
module.exports = {
  name: "pluginhello",
  aliases: ["ph"],
  description: "Hello from a drop-in plugin",
  execute: async (ctx) => {
    await ctx.reply(`Hello ${ctx.sender.name}! This came from src/plugins/hello.js.`);
  }
};
