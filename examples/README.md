# Examples

Small, runnable starting points. From the repo root, build once and install the
optional peer dependencies you need (`npm install better-sqlite3` etc.), then:

| Example | What it shows |
|---|---|
| `telegram-bot.js` | A Telegram bot with slash commands built from plain objects |
| `discord-bot.js` | A Discord bot with slash commands and rich embeds |
| `whatsapp-bot.js` | A WhatsApp bot (QR / pairing code) with the modern command registry |
| `multi-platform-bot.js` | One bot on WhatsApp + Telegram + Discord with a shared command registry |
| `production-bot.js` | Production starter: message middleware, structured logs, lease/reconnect/memory events, health endpoint and graceful shutdown |
| `legacy-whatsapp-bot.js` | The v1 `Platform` API importing from `@hashanox/sdk/legacy` |
| `showcase-bot/` | Complete multi-platform example with options, gates, embeds, polls, media download, cards, a v1 plugin and an offline `--demo` mode |
| `showcase-bot/website/` | Web control room to pair/manage multiple WhatsApp, Telegram and Discord sessions with live pairing codes/QR, logs and command sync |
| `commands/` | Category-based commands loaded by `bot.commands.load()` |
| `plugins/` | Legacy per-file plugins (`module.exports = { name, run }`) used by `legacy-whatsapp-bot.js` |

Set your tokens as environment variables before running, for example:

```bash
TELEGRAM_TOKEN=123456:ABCDEF \
DISCORD_TOKEN=your-discord-token \
OWNER_IDS=6281234567890,123456789012345678 \
node examples/multi-platform-bot.js
```

> Note: Discord bots need the **Message Content** privileged intent enabled in
> the Discord Developer Portal for text commands to work. The SDK requests it
> automatically.
