# Showcase Bot web control room

A complete web dashboard + backend for the showcase bot. It pairs and manages **multiple sessions on all three platforms** (WhatsApp, Telegram and Discord) from one page, while every session shares the same showcase command registry.

## What it does

- **Multi-platform pairing**
  - **WhatsApp:** pairing code (enter a phone number) or QR code (leave the number empty)
  - **Telegram:** validates the bot token with `getMe` and starts polling
  - **Discord:** validates the token with `/users/@me` and logs in through the gateway
- **Multi-session:** add as many accounts as you want per platform (e.g. `telegram:alerts`, `telegram:support`, `whatsapp:main`, `whatsapp:sales`, `discord:community`, `discord:mods`). Each has its own saved credentials and independent Start / Stop / Restart / Remove controls.
- **Live status and logs:** per-session status, pairing code/QR panel, error reporting, incoming messages, command executions and platform events.
- **Command menu sync:** pushes the showcase commands to Telegram (`setMyCommands`) and Discord slash commands for online sessions.
- **Showcase commands:** lists the loaded command registry (options, aliases, cooldowns, owner gates) from the shared `commands/` folder, including the v1-compatible `!legacy` plugin.
- **Security:** password login with signed `HttpOnly` cookie, rate-limited login attempts and token redaction (tokens are never returned by the API).
- **Recovery:** saved sessions reconnect automatically when the service starts.

## Run locally (inside this repository)

```bash
cd examples/showcase-bot/website
npm install
DASHBOARD_PASSWORD=change-me \
SESSION_SECRET=$(openssl rand -hex 32) \
PORT=4310 \
COMMANDS_DIR=../commands \
DATA_DIR=../data \
npm start
```

Open `http://127.0.0.1:4310/` and sign in with `DASHBOARD_PASSWORD`.

## Environment variables

| Variable | Required | Purpose |
| --- | --- | --- |
| `DASHBOARD_PASSWORD` | yes | Dashboard login password (also accepted as `Authorization: Bearer <password>` for API clients) |
| `SESSION_SECRET` | recommended | HMAC secret for login cookies (random per process if omitted) |
| `PORT` / `HOST` | no | Listen address (default `127.0.0.1:4310`) |
| `COMMANDS_DIR` | no | Showcase commands folder (default `../commands`) |
| `DATA_DIR` | no | Dashboard metadata + default sessions folder (default `../data`) |
| `SESSIONS_DIR` | no | SDK session storage (default `<DATA_DIR>/sessions`) |
| `BOT_PREFIX` | no | Command prefix (default `!`) |
| `OWNER_IDS` | no | Comma-separated owner IDs |
| `COOKIE_SECURE` | no | Force `Secure` cookies (also set automatically from `X-Forwarded-Proto: https`) |

## Standalone deployment layout

When deploying outside the SDK repository, install dependencies at the project root so both `website/server.js` and `commands/*.js` resolve `@hashanox/sdk`:

```text
showcase-site/
  package.json        # "@hashanox/sdk" + "qrcode"
  node_modules/
  commands/           # copied from examples/showcase-bot/commands
  website/            # server.js + dashboard.js
  public/             # index.html + styles.css + app.js
  data/               # sessions + meta.json (writable by the service user)
  plugins/            # WhatsApp plugin directory
```

Serve `public/` with Apache/nginx over HTTPS and proxy `/api/` to the Node process. The live ClodHost deployment uses Apache with a self-signed origin certificate behind Cloudflare, `RequestHeader set X-Forwarded-Proto "https"`, and a dedicated `showcase-bot.service` systemd unit.

## API

All routes except `/api/health`, `/api/auth`, `/api/login` and `/api/logout` require authentication (session cookie or `Authorization: Bearer <DASHBOARD_PASSWORD>`).

| Method | Route | Purpose |
| --- | --- | --- |
| `GET` | `/api/health` | Public health probe |
| `GET` | `/api/auth` | Whether the caller is signed in |
| `POST` | `/api/login` / `/api/logout` | Session login/logout |
| `GET` | `/api/state?since=<seq>` | Bot health, platforms, sessions (+ pairing), commands and incremental logs |
| `POST` | `/api/sessions` | Add + start a session: `{ platform, accountId, token? , number? }` |
| `POST` | `/api/sessions/:id/start` / `stop` / `restart` | Session lifecycle (`:id` is `platform:accountId`) |
| `DELETE` | `/api/sessions/:id` | Stop and delete a session and its saved credentials |
| `POST` | `/api/sync` | Sync commands to Telegram/Discord sessions |

## Tests

Covered by `test/showcase-website.test.mjs` at the SDK repository root using `createTestBot` (in-memory adapters): auth, multi-session/multi-platform adds, token validation, pairing code + QR event rendering, start/stop/restart, sync, remove and logout.
