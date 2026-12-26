<div align="center">

# __NAME__

Multi-platform bot built with **[@hashanox/sdk](https://www.npmjs.com/package/@hashanox/sdk)** — platforms: __PLATFORMS__

</div>

## Setup

```bash
cp .env.example .env   # fill in your tokens
npm install
npm start
```

## Commands

Commands live in `src/commands/*.js` (one file per category) and use the same
code on every platform. Drop-in plugins live in `src/plugins/*.js` — add a file
there and it is loaded (and hot-reloaded) automatically:

- `__PREFIX__ping` — replies "Pong!"
- `__PREFIX__hello [name]` — unified markdown formatting
- `__PREFIX__whoami` — platform / chat / user ids
- `__PREFIX__slow` — unified typing + reply + edit actions
- `__PREFIX__stats` — owner-only (`OWNERS` in `.env`)

## Tests

```bash
npm test
```

Uses the SDK's in-memory test harness (`createTestBot`) — no tokens or network needed.

## Platform notes

<!-- @if telegram -->
### Telegram
Get a token from [@BotFather](https://t.me/BotFather) and set `TELEGRAM_TOKEN`.
Polling is used by default. For webhook mode pass
`{ token, mode: "webhook", webhook: { url: "https://your-host/webhooks/telegram/main", secret: "..." } }`
and call `await bot.startWebhookServer({ port: 3000 })`.
<!-- @endif -->

<!-- @if discord -->
### Discord
Create a bot in the [Developer Portal](https://discord.com/developers), set `DISCORD_TOKEN`,
and enable the **Message Content** intent. For HTTP-interactions (webhook) mode pass
`{ token, mode: "webhook", webhook: { publicKey: "..." } }` and call `await bot.startWebhookServer({ port: 3000 })`.
<!-- @endif -->

<!-- @if whatsapp -->
### WhatsApp
No token needed — run `npm start` and scan the QR code (or use a pairing code).
Session credentials are stored in `sessions/`.
<!-- @endif -->

## Docs

Full SDK documentation: see the [@hashanox/sdk README](https://github.com/HashanOx/Multi-platform-sdk#readme).
