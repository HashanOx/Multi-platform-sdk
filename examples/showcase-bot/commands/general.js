const { cards } = require("@hashanox/sdk");

const BRAND_EMBED_COLOR = "#2563EB";

module.exports = {
  category: "general",
  description: "General showcase commands",
  commands: [
    {
      name: "ping",
      description: "Check that the bot is alive",
      aliases: ["p"],
      cooldown: 2,
      execute: async (ctx) => {
        const started = Date.now();
        await ctx.reply("Pong!");
        await ctx.edit(`Pong! ${Date.now() - started}ms`);
      }
    },
    {
      name: "echo",
      description: "Echo text back as markdown",
      usage: "echo <text>",
      options: [
        {
          name: "text",
          type: "string",
          required: true,
          description: "Text to echo back"
        }
      ],
      execute: async (ctx) => {
        const first = String(ctx.named.text ?? "");
        const rest = ctx.args.slice(1).join(" ");
        const text = rest ? `${first} ${rest}` : first;
        return ctx.reply({ markdown: `**You said:** ${text}` });
      }
    },
    {
      name: "poll",
      description: "Send a native poll",
      execute: async (ctx) =>
        ctx.reply({
          text: "What should we eat?",
          poll: {
            question: "What should we eat?",
            options: ["Pizza", "Sushi", "Salad"],
            multiple: false
          }
        })
    },
    {
      name: "embed",
      description: "Send a rich embed (Discord native, text fallback elsewhere)",
      execute: async (ctx) =>
        ctx.reply({
          text: "Deployment status",
          embed: {
            title: "Deploy #42",
            description: "All checks passed",
            color: BRAND_EMBED_COLOR,
            fields: [
              { name: "Duration", value: "42s", inline: true },
              { name: "Environment", value: "production", inline: true }
            ],
            footer: "showcase-bot"
          }
        })
    },
    {
      name: "whoami",
      description: "Show platform, session, chat and sender details",
      execute: async (ctx) =>
        ctx.reply(
          [
            `platform: ${ctx.platform}`,
            `session: ${ctx.sessionId}`,
            `chat: ${ctx.chat.type} ${ctx.chat.id}`,
            `sender: ${ctx.sender.name} (${ctx.sender.id})`
          ].join("\n")
        )
    },
    {
      name: "download",
      description: "Download media attached to the command message",
      execute: async (ctx) => {
        if (!ctx.media) {
          return ctx.reply("Attach an image or file with the command to test media download.");
        }
        const file = await ctx.download();
        return ctx.reply(
          file
            ? `Downloaded ${file.buffer.length} bytes (${ctx.media.kind})`
            : "Download failed."
        );
      }
    },
    {
      name: "card",
      description: "Render a welcome card image with the SDK cards tool",
      execute: async (ctx) => {
        const image = await cards.welcome(ctx.sender.name, ctx.chat.name || "Showcase", 1);
        return ctx.reply({ image, caption: "Welcome card from @hashanox/sdk" });
      }
    }
  ]
};
