# Showcase bot

A complete example bot built on `@hashanox/sdk` v2, showing the modern API:

- Multi-platform `createBot` (WhatsApp, Telegram, Discord) with session persistence
- Modern commands with options, cooldowns, owner gates, unified replies, embeds, polls and media download
- Lazy `cards` tool for generated images
- A v1-style plugin file loaded compatibly by the modern `CommandLoader`
- Graceful shutdown and memory watching
- An offline `--demo` mode using the SDK test harness (no tokens needed)
- A web control room ([`website/`](./website/README.md)) to pair and manage multiple sessions on all three platforms from one dashboard

## Try it without tokens (offline demo)

From the repository root:

```bash
node examples/showcase-bot/index.js --demo
```

This uses `createTestBot` with the in-memory adapter to simulate messages and print replies.

## Run it for real

From the repository root:

```bash
TELEGRAM_TOKEN=123456:ABC... node examples/showcase-bot/index.js
```

Set any combination of platforms:

| Environment variable | Purpose |
| --- | --- |
| `TELEGRAM_TOKEN` | Telegram bot token from BotFather |
| `DISCORD_TOKEN` | Discord bot token |
| `PAIRING_NUMBER` | WhatsApp phone number for pairing-code login (e.g. `15551234567`) |
| `WHATSAPP_ENABLED=1` | Start WhatsApp with saved session credentials |
| `BOT_PREFIX` | Text command prefix (default `!`) |
| `OWNER_IDS` | Comma-separated owner user IDs (unlocks owner commands) |
| `ADMIN_IDS` / `PREMIUM_IDS` | Comma-separated gate lists |
| `TELEGRAM_ACCOUNT` / `DISCORD_ACCOUNT` / `WHATSAPP_ACCOUNT` | Session account suffix (default `main`) |
| `SESSIONS_DIR` | Where session credentials are stored (default `data/sessions`) |
| `LOG_LEVEL` | Logger level (default `info`) |
| `MEMORY_LIMIT_MB` | Memory watch threshold (default `512`) |

To use it outside this repository, copy this folder into your own project and add the SDK:

```bash
npm install @hashanox/sdk
```

## Web control room (`website/`)

The dashboard adds multi-session, multi-platform pairing on top of the same commands and SDK:

- Add multiple Telegram, Discord and WhatsApp sessions with independent account IDs
- Pair WhatsApp with a phone-number pairing code or a QR code (displayed live in the browser)
- Validate Telegram/Discord bot tokens before connecting
- Start, stop, restart, remove, sync platform command menus and watch live activity
- Password-protected control room with signed session cookies

Live deployment: <https://showcase-bot.clodhost.com/> (password is kept on the server in `/etc/showcase-bot.env`).

See [`website/README.md`](./website/README.md) for local setup, environment variables, deployment layout and API routes.

## Commands

| Command | Description |
| --- | --- |
| `!help` / `!h` / `!menu` | List all loaded commands |
| `!ping` / `!p` | Latency check (edits the reply with timing) |
| `!echo <text>` | Markdown reply using a required command option |
| `!poll` | Native poll (unified stop) |
| `!embed` | Rich embed (Discord-native, text fallback elsewhere) |
| `!whoami` | Platform, session, chat and sender info |
| `!download` | Download media attached to the message |
| `!card` | Render a welcome card image with the SDK `cards` tool |
| `!legacy` / `!lg` | v1-style plugin loaded by the modern loader |
| `!sessions` | Owner-only session list |

## Files

- `index.js` — bot setup, logging, shutdown/memory handling, platform startup and offline demo
- `commands/general.js` — modern category command module
- `commands/legacy-ping.js` — v1-style plugin file kept compatible
- `website/` — web dashboard + Node API for pairing and managing multi-session sessions on all three platforms
