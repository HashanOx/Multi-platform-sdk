<div align="center">

# @hashanox/sdk

**One SDK for WhatsApp, Telegram and Discord bots — in TypeScript.**

Forked from *kutashiakanocanzy*

[![CI](https://github.com/HashanOx/Multi-platform-sdk/actions/workflows/ci.yml/badge.svg)](https://github.com/HashanOx/Multi-platform-sdk/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@hashanox/sdk.svg)](https://www.npmjs.com/package/@hashanox/sdk)
[![node](https://img.shields.io/node/v/@hashanox/sdk.svg)](https://www.npmjs.com/package/@hashanox/sdk)
[![license](https://img.shields.io/badge/license-MPL--2.0-blue.svg)](./LICENSE)

*CJS + ESM + `.d.ts`. Connection, session, plugins, serialize and media convert handled — you just write commands.*

| Platform | Engine | Login |
|---|---|---|
| **WhatsApp** | [Baileys](https://github.com/WhiskeySockets/Baileys) | QR once / pairing code |
| **Telegram** | [grammy](https://grammy.dev) | [@BotFather](https://t.me/BotFather) token |
| **Discord** | [discord.js](https://discord.js.org) | Developer Portal token |

</div>

> **v2.2 — modern root with v1 parity, legacy and tools subpaths.** `@hashanox/sdk`
> exports the modern `createBot`/`SessionManager` API plus modern equivalents for
> v1 features (command options/gates/`defineCommand`, plugin-file loading, media
> download, embeds, WhatsApp/Telegram/Discord helper methods, utility namespaces
> and lazy feature facades). The old `Platform`/`define`/`runtime` API remains at
> **`@hashanox/sdk/legacy`** and optional tools at **`@hashanox/sdk/tools`**.
> See [docs/legacy.md](./docs/legacy.md) for the migration guide.

## Contents

- [Requirements](#requirements)
- [Install](#install)
- [Legacy & Tools Subpaths](#legacy--tools-subpaths)
- [Modern Parity (v1 equivalents)](#modern-parity-v1-equivalents)
- [Quick Start](#quick-start)
- [Examples](#examples)
- [Concepts](#concepts)
- [WhatsApp](#whatsapp)
- [Telegram](#telegram)
- [Discord](#discord)
- [Plugins](#plugins)
- [Rich Messages (Telegram)](#rich-messages-telegram)
- [Runtime](#runtime)
- [Database Auth and Sessions](#database-auth-and-sessions)
- [Typed Models](#typed-models)
- [Tools](#tools)
- [Unified Actions & Markdown](#unified-actions--markdown)
- [Webhooks (Telegram & Discord)](#webhooks-telegram--discord)
- [Broadcast Engine](#broadcast-engine)
- [Testing (in-memory harness)](#testing-in-memory-harness)
- [Scaffolding CLI](#scaffolding-cli)
- [Command Sync](#command-sync)
- [Session Encryption](#session-encryption)
- [Persistent Wizard & Scheduler](#persistent-wizard--scheduler)
- [Observability & Health](#observability--health)
- [Configuration](#configuration)
- [Project Structure](#project-structure)
- [Troubleshooting](#troubleshooting)
- [TypeScript](#typescript)
- [Development](#development)

## Requirements

| Need | Detail |
|---|---|
| Node.js | `>= 22` |
| Media | `ffmpeg` + `ffprobe` in PATH (sticker, PTT, video, voice) |
| WhatsApp | 1x QR scan (or pairing code), session auto-persist |
| Telegram | Token from [@BotFather](https://t.me/BotFather), needs `grammy` |
| Discord | Token from [Developer Portal](https://discord.com/developers), needs `discord.js`, intent `Guilds` minimum; invite with `bot` + `applications.commands` for `/` slash commands |
| Optional DB | `better-sqlite3`, `ioredis`, `mysql2`, `pg`, or `mongodb` (peer deps, install only what you use) |

## Install

```bash
npm install @hashanox/sdk
# pin a version:
npm install @hashanox/sdk@2.1.0
# optional peer deps — install only what you use:
npm install better-sqlite3   # sqlite://
# npm install ioredis        # redis://
# npm install mysql2         # mysql://
# npm install pg             # postgres://
# npm install mongodb        # mongodb://
# npm install @discordjs/voice @discordjs/opus   # Discord voice helpers
```

Build output is `dist/cjs` (require) + `dist/esm` (import) + `.d.ts`, built via `prepare` (`npm run build`).

```javascript
// CommonJS — modern API from the root
const { createBot, SessionManager, formatMarkdown } = require('@hashanox/sdk')
// v1 API compatibility layer (Platform, define, runtime, sessions, plugins, senders, ...)
const { Platform, define, sessions } = require('@hashanox/sdk/legacy')
// optional tools (cards, verify, i18n, voice, airich, antidelete, buttons, menu)
const { cards, verify, i18n } = require('@hashanox/sdk/tools')
```

```typescript
// ESM + types (equivalent, pick one)
import { createBot, type IncomingMessage, type BotHealth } from '@hashanox/sdk'
import { Platform, define } from '@hashanox/sdk/legacy'
import { cards, verify, i18n } from '@hashanox/sdk/tools'
import type { PlatformOptions, ButtonInput, HtmlOptions } from '@hashanox/sdk/legacy'
```

## Legacy & Tools Subpaths

v2 splits the package into three import surfaces so the root stays lean and the
modern path never loads legacy code or platform SDKs:

| Subpath | Contains | Notes |
|---|---|---|
| `@hashanox/sdk` | `createBot`/`HashanBot` (`AkanoBot` alias), `SessionManager`, command registry/loader/sync, unified content/actions/markdown, webhooks, broadcast, test harness, `PersistentStore`, crypto, logger, `wizard`, `scheduler`; utility helpers (`core`, `text`, `utils`, `menu`, `i18n`, `anti`, `queue`, `permission`, `Spam`, `Cooldown`, `Database`, `auth`, `loadConfig`); lazy feature facades (`whatsapp`, `senders`, `telegram`, `discord`, `converter`, `proxy`, `exif`, `voip`, `cards`, `verify`, `airich`, `antidelete`, `buttons`, `voice`, `discordVoice`, `tools`) | No legacy imports; no platform SDKs or tools loaded until a session/feature is used |
| `@hashanox/sdk/legacy` | v1 API: `Platform`, `define`/`defineBot`, `runtime`, `sessions`, `session`, `Function`, `Exif`, `callFor`/`VoiceCall`, `smsg`/`serializeM`, plugin helpers and `common`; also re-exports the modern API and `tools` for drop-in migration | Compatibility layer; most features now have modern equivalents (see below). Default session dirs are `./session-legacy` and `./sessions-legacy` |
| `@hashanox/sdk/tools` | Optional tools: `cards`, `verify`, `i18n`, `voice`, `discordVoice`, `airich`, `antidelete`, `buttons`, `menu`, `common.anti`, `common.queue` | Still supported; the same tools are reachable lazily from the modern root (`@hashanox/sdk`) |

Legacy `Platform.menu`/`Platform.whatsapp`-style static attachments and the
global `dotenv`/`unhandledRejection` import side effects live only in
`@hashanox/sdk/legacy`. Legacy plugin files are also loaded by the modern
`CommandLoader` (see [Modern Parity](#modern-parity-v1-equivalents)), and the
modern `CommandRegistry`/category-file system (`{ category, commands }`) is the
recommended replacement. See [docs/legacy.md](./docs/legacy.md).

## Modern Parity (v1 equivalents)

Modern `@hashanox/sdk` now includes equivalents for the v1 feature set so you
rarely need `@hashanox/sdk/legacy`:

- **Commands**: `defineCommand()` (v1 `define`/`defineBot` flags map to modern
  fields), argument schemas with `ctx.named`, gates (`groupOnly`, `privateOnly`,
  `botAdminOnly`, `registeredOnly` + `commands.isRegistered`), required-option
  checks, Discord slash option sync, `syncCommandsOnStart`, and `CommandLoader`
  compatibility with v1 plugin files (`{ name, command, run }`, `define()`,
  `defineBot()` shapes).
- **Lifecycle**: `bot.installShutdownHandlers()` (graceful SIGINT/SIGTERM) and
  `bot.watchMemory({ limitMb, onLimit })` (RAM watchdog; emits `memory:limit`).
- **Media**: incoming messages expose `msg.media` / `ctx.media` and
  `msg.download()` / `ctx.download()` on all three platforms.
- **WhatsApp**: adapter methods for groups (`groupMetadata`, `promote`, `demote`,
  `addParticipants`, `removeParticipants`, `groupApprove`, `leaveGroup`,
  `groupInviteCode`, `setGroupSubject/Description/Announce/Restrict`), calls and
  polls (`rejectCall`, `watchCalls`, `watchPoll`, `getCachedMessage`), rich sends
  (`sendButtons`, `sendIAMessage`, `sendCarousel`, `sendAd`, `sendHtml`,
  `sendRichResponse`, `sendMetaMessage`, `sendAlbum`, `sendProgress`,
  `sendContact`, `sendPtv`, `deleteMessage`, `newsletterQuery`).
- **Telegram**: adapter methods `sendVote`, `answerCallback`, `deleteReaction`,
  `setBio`, `setName`, `setShortDescription`, `sendLivePhoto`, `downloadFile`,
  `isBotAdmin`; the `telegram` helper namespace is available lazily from the root.
- **Discord**: `embed` in unified content (native Discord embeds, text fallback
  elsewhere), `isBotAdmin`, lazy `discord` helper namespace and `discordVoice`.
- **Utilities/tools**: flat `core`/`text`/`utils` helpers and namespaces (`menu`,
  `i18n`, `anti`, `queue`, `permission`), `Spam`, `Cooldown`, `Database`,
  `auth`, `loadConfig`; optional tools (`cards`, `verify`, `airich`,
  `antidelete`, `buttons`, `voice`, `discordVoice`) via lazy root facades or
  `@hashanox/sdk/tools`.

```javascript
const { createBot, defineCommand } = require('@hashanox/sdk')

const bot = createBot({ prefix: '!', syncCommandsOnStart: true })

bot.commands.register(
  defineCommand({
    command: ['greet', 'hi'],
    help: 'Greet someone',
    group: true,
    owner: true,
    options: [{ name: 'name', type: 'string', required: true }],
    run: async (ctx) => ctx.reply(`Hi ${ctx.named.name}`)
  }),
  'general'
)
```

## Quick Start

### WhatsApp bot

```javascript
const { createBot } = require('@hashanox/sdk')

const bot = createBot({
  sessions: { dir: './sessions' },
  commands: { dir: './commands' },
  prefix: '!'
})

bot.commands.load()

bot.on('message', (msg) => console.log(`[whatsapp] ${msg.sender.name}: ${msg.message.text}`))

;(async () => {
  await bot.whatsappAdd({
    accountId: 'main',
    online: true,
    presence: true,
    pairing: process.env.PAIRING_NUMBER
      ? { state: true, number: process.env.PAIRING_NUMBER }
      : { state: false, number: '' }
  })
  await bot.start('whatsapp:main')
})()

process.once('SIGINT', () => bot.shutdown().finally(() => process.exit(0)))
```

First login: scan the QR in the terminal (or set `PAIRING_NUMBER` for a pairing
code). The session persists in `./sessions/whatsapp/main`; delete it to switch
account.

### Telegram bot

```javascript
const { createBot } = require('@hashanox/sdk')

const bot = createBot({ sessions: { dir: './sessions' }, prefix: '!' })
bot.commands.load()

await bot.telegramAdd({ accountId: 'main', token: process.env.TELEGRAM_TOKEN })
await bot.start('telegram:main')
```

### Discord bot

```javascript
const { createBot } = require('@hashanox/sdk')

const bot = createBot({ sessions: { dir: './sessions' }, prefix: '!' })
bot.commands.load()

await bot.discordAdd({ accountId: 'main', token: process.env.DISCORD_TOKEN })
await bot.start('discord:main')
```

### All platforms at once

```javascript
const { createBot } = require('@hashanox/sdk')

const bot = createBot({ commands: { dir: './commands' }, prefix: '!' })
bot.commands.load()

await bot.whatsappAdd({ accountId: 'main' })
await bot.telegram.add({ id: 'main', token: process.env.TELEGRAM_TOKEN })
await bot.discord.add({ id: 'main', token: process.env.DISCORD_TOKEN })
await bot.start() // starts every configured session
```

The v1 `Platform`/`runtime` starters live in [docs/legacy.md](./docs/legacy.md)
and import from `@hashanox/sdk/legacy`.

## Unified Session Manager (createBot)

The SDK now provides a unified multi-session manager via `createBot`. Each platform account is identified by `platform:accountId` (e.g. `whatsapp:main`, `telegram:support`), so the same account ID can be used on different platforms.

```javascript
const { createBot } = require('@hashanox/sdk')

const bot = createBot({
  sessions: { directory: "./sessions" }, // `dir` also works
  commands: { dir: "./commands", prefix: "!" },
  owners: ["owner123"]
})

await bot.whatsapp.add({ id: "main" }) // `accountId` also works
await bot.telegram.add({ id: "support", token: process.env.TELEGRAM_TOKEN })
await bot.discord.add({ id: "community", token: process.env.DISCORD_TOKEN })

bot.commands.load()          // loads ./commands/*.js (category files)
await bot.start("telegram:support")

// Handle every incoming message and every matched command
bot.on("message", (msg) => console.log(`[${msg.platform}] ${msg.sender.name}: ${msg.message.text}`))
bot.on("command", ({ command, ctx, result }) => {
  if (result.error) console.error(command, result.error.message)
})

// On restart, bring back every persisted session
// const { recovered, failed } = await bot.recover()
```

> `bot.whatsapp.add` / `bot.telegram.add` / `bot.discord.add` are shorthand for the
> top-level `bot.whatsappAdd(...)` / `bot.telegramAdd(...)` / `bot.discordAdd(...)`.
> Each platform handle also has `start`, `stop`, `destroy`, `restart`, `get`,
> `status` and `list`; when you have a single session on a platform you can omit
> its id (`await bot.telegram.start()`).

### Custom platforms

Any adapter that implements `PlatformAdapter` (or extends `BaseAdapter`) can be
registered as a new platform. The name becomes part of session IDs
(`slack:team1`) and session directories, so it must match
`/^[a-z][a-z0-9_-]{0,31}$/` and cannot be a built-in name.

```javascript
const { createBot, MemoryAdapter } = require('@hashanox/sdk')

class SlackAdapter extends MemoryAdapter {
  // implement initialize/connect/disconnect/destroy/sendMessage/getCapabilities
  // optionally handleWebhook(req), isBotAdmin(chatId), syncCommands(commands)
}

const bot = createBot({
  sessions: {
    dir: './sessions',
    customPlatforms: {
      slack: (platform, sessionId, accountId, opts) =>
        new SlackAdapter(platform, sessionId, accountId)
    }
  }
})

// Or register later:
// bot.registerPlatform('matrix', (platform, sessionId, accountId, opts) => adapter)

await bot.platform('slack').add({ id: 'team1', token: 'xoxb-...' })
bot.commands.register(
  { name: 'hello', platform: 'slack', execute: (ctx) => ctx.reply(`hi on ${ctx.platform}`) },
  'general'
)
await bot.platform('slack').start('team1')
```

Custom adapters can also implement `handleWebhook(req)` — the webhook server
routes `POST {basePath}/<platform>/<accountId>` (default basePath `/webhooks`)
to any adapter that supports it, and returns 404 for paths outside the base
path. `syncCommands()` converts commands to a generic `{ name, description }`
menu via `toGenericCommands()` for platforms other than Telegram/Discord/WhatsApp.

### Session lifecycle states

`stopped` → `starting` → `connecting` → `awaiting_auth` → `online` → (`reconnecting` | `offline` | `stopping` | `logged_out` | `failed`)

### Bot API

| Method | Description |
|---|---|
| `bot.whatsapp.add(opts)` | Add a WhatsApp session (`id`/`accountId`, `session_dir`/`auth`) |
| `bot.telegram.add(opts)` | Add a Telegram session (`id`, `token`) |
| `bot.discord.add(opts)` | Add a Discord session (`id`, `token`) |
| `bot.platform(name)` | Get a `PlatformHandle` for any built-in or custom platform |
| `bot.registerPlatform(name, factory)` | Register a custom `PlatformAdapterFactory` |
| `bot.start(sessionId?)` | Initialize + connect a session, or all stopped sessions when omitted |
| `bot.stop(sessionId)` | Disconnect a session |
| `bot.destroy(sessionId)` | Stop + remove a session (also deletes its persisted session directory — use `bot.stop()` to keep credentials) |
| `bot.restart(sessionId)` | Stop + start a session |
| `bot.stopAll()` | Disconnect all sessions |
| `bot.destroyAll()` | Stop + remove all sessions |
| `bot.drain(timeoutMs?)` | Wait for in-flight command dispatches to finish (`true` when drained) |
| `bot.shutdown(timeoutMs?)` | Close webhook server, wait for in-flight commands, then stop all sessions (default drain timeout `5000` ms via `shutdownTimeoutMs`) |
| `bot.getStatus(sessionId)` | Get session status |
| `bot.getSession(sessionId)` | Get the platform adapter |
| `bot.listSessions()` | List all session info |
| `bot.recover()` | Recover persisted sessions on startup (uses each session's `session.json` metadata + stored auth) |
| `bot.startWebhookServer(opts?)` | Start the HTTP webhook server (`port`, `host`, `basePath`) |
| `bot.closeWebhookServer()` | Stop the webhook server (`shutdown()` does this too) |
| `bot.handleWebhookRequest(req)` | Handle one webhook request from your own HTTP framework |
| `bot.createBroadcast(opts?)` | Create a `BroadcastEngine` bound to this bot |
| `bot.syncCommands(opts?)` | Push the command registry to Telegram menus and Discord slash commands |
| `bot.health()` | Health snapshot: version, sessions, commands, webhook, lease (held/epoch/expiry), memory, metrics |
| `bot.metrics()` | Runtime counters: messages, commands, errors, webhook requests, uptime |
| `bot.use(fn)` | Register message middleware `(msg, next)` that runs before parsing/dispatch (also `createBot({ middleware: [...] })`) |
| `bot.dispatch(msg)` | Run a normalized incoming message through the command registry |
| `bot.on("message", fn)` | Every incoming message, already normalized (see below) |
| `bot.on("command", fn)` | A registered command was matched (`{ command, resolved, ctx, result }`) |
| `bot.on("command:executed" / "command:error", fn)` | Command finished successfully / with an error (includes `durationMs`) |
| `bot.on("command:duration", fn)` | Every matched command's timing: `{ command, resolved, platform, sessionId, durationMs }` |
| `bot.on("unknown", fn)` | A prefixed message named an unknown command |
| `bot.on("session:reconnect", fn)` | Auto-reconnect lifecycle: `{ state: "scheduled" \| "attempt" \| "recovered" \| "exhausted", attempt?, delayMs?, reason? }` |
| `bot.on("session:lease", fn)` | Process lease changes: `{ state, epoch?, reason?, sessionId?, at }` |
| `bot.on("memory:limit", fn)` | RSS reached the `watchMemory` limit: `{ rssMb, limitMb }` |
| `bot.on("bot:error", fn)` | Unhandled bot/middleware errors: `{ error }` |
| `bot.on("shutdown", fn)` | Shutdown began after draining: `{ drained, activeDispatches }` |

Events are typed — `bot.on("message", msg => ...)` infers `IncomingMessage`, and
`bot.on("command:executed", e => ...)` infers `{ command, resolved, ctx, result, durationMs }`
(unknown event names fall back to untyped listeners).

### Incoming messages

Every adapter normalizes platform payloads into the same `IncomingMessage`
shape and emits a `message` event. `HashanBot` then parses the text with the
session's prefix (default `bot.commands.getPrefix()`, overridable per session
via the session's `prefix` option) and executes the matching command.

| Field | Description |
|---|---|
| `msg.platform` | `"whatsapp" \| "telegram" \| "discord"` or a registered custom platform |
| `msg.sessionId` / `msg.accountId` | `"platform:accountId"` / account id |
| `msg.chat` | `{ id, type: "private" \| "group" \| "channel", name? }` |
| `msg.sender` | `{ id, name, username? }` |
| `msg.message` | `{ id, text, timestamp }` |
| `msg.reply(content)` / `msg.send(content)` | Reply to the message / send to the chat |
| `msg.edit(content, id?)` | Edit the last message the bot sent to the chat (or a specific message id) |
| `msg.typing(durationMs?)` | Typing indicator; pass a duration to keep it refreshed |
| `msg.read()` | Mark the message as read (best-effort; no-op where unsupported) |
| `msg.forward(chatId)` | Forward the message to another chat |
| `msg.react(emoji)` / `msg.delete(id?)` | React / delete the message |
| `msg.command` | Pre-parsed `{ name, args }` from Discord slash/component interactions (bypasses the prefix) |
| `msg.raw` | The original platform object |

You can also call `await bot.dispatch(normalizedMessage)` yourself (for example
from a webhook). `bot.commands.parse(text)` uses the same parser the bot uses.

### Message middleware

Use `bot.use(fn)` — or `createBot({ middleware: [fn] })` — to run middleware for
every incoming message before command parsing and dispatch, including synthetic
button-command messages. Middleware receives `(msg, next)`; call `await next()`
to continue to the next middleware/command and return its result, or skip
`next()` to drop the message. Errors thrown by middleware are reported through
`bot:error` (and counted in `bot.metrics().errors`), and the message is dropped.

```javascript
bot.use(async (msg, next) => {
  const started = Date.now()
  try {
    return await next()
  } finally {
    console.log(`[${msg.platform}] ${msg.sender.id} -> ${Date.now() - started}ms`)
  }
})

bot.use(async (msg, next) => {
  if (msg.chat.type === "private" && msg.message.text === "spam") return
  return next()
})
```

Command-level middleware is separate: `bot.commands.use(middleware)` runs after
parsing for every command, and `middleware: [fn]` on a command definition runs
only for that command — both receive the `CommandContext`.

### Session options

| Option | Type | Description |
|---|---|---|
| `platform` | `"whatsapp" \| "telegram" \| "discord"` or a registered custom platform | Platform (default: `"whatsapp"`) |
| `accountId` | string | Unique account identifier (alias: `id`) |
| `token` | string | Bot token (Telegram, Discord) |
| `session_dir` | string | Auth/session directory (alias: `auth`) |
| `pairing` | object | WhatsApp pairing `{ state, number, code }` |
| `prefix` | string | Command prefix (default: `"."`) |
| `online` | boolean | Mark online on connect |
| `presence` | boolean \| object | Presence/activity status |
| `proxy` | string | Proxy URL for this connection (`http://`, `https://`, or `socks5://` with `socks-proxy-agent`). Applies to WhatsApp (socket, media, previews), Telegram (Bot API, file downloads) and Discord REST/fetch (messages, interactions, command sync, downloads); falls back to `HTTPS_PROXY`/`HTTP_PROXY`/`ALL_PROXY` and honors `NO_PROXY` |
| `autoRetry` | boolean \| object | Telegram: retry 429/5xx API responses via `@grammyjs/auto-retry` (default `true`: 3 retries, max 60s wait). `false` disables; an object sets `maxRetryAttempts`, `maxDelaySeconds`, etc. |

Session metadata (`platform`, `accountId`, `token`, `prefix`, `pairing`, ...) is
saved atomically to `<sessions dir>/<platform>/<accountId>/session.json` (mode
0600) when a session is added, so `bot.recover()` can bring Telegram and Discord
sessions back after a restart. On WhatsApp, `creds.json` is used as well.

#### Proxy

Set `proxy` on a session (or `HTTPS_PROXY`/`HTTP_PROXY`/`ALL_PROXY` in the
environment; `NO_PROXY` is honored) to route a platform connection through an
HTTP(S) or SOCKS5 proxy. The option is saved in `session.json` and restored by
`recover()`:

```javascript
await bot.whatsapp.add({ id: "main", proxy: "http://user:pass@proxy:8080" })
await bot.telegram.add({ id: "support", token, proxy: "http://proxy:8080" })
```

- **WhatsApp** passes an `HttpsProxyAgent` to Baileys as its socket and fetch
  agent, covering the WebSocket, media upload/download and link previews.
- **Telegram** passes the agent to grammY for Bot API calls and downloads files
  through the same tunnel.
- **Discord** routes all REST/fetch traffic through an undici `ProxyAgent`:
  messages, interaction replies, command sync and attachment downloads. This
  covers webhook-mode bots completely. Discord's gateway WebSocket
  (discord.js/`ws`) does not expose an agent option, so gateway connections
  still connect directly while their REST calls use the proxy. SOCKS proxies
  are not supported for Discord (undici limitation).

### Session manager options (`createBot({ sessions: ... })`)

| Option | Type | Description |
|---|---|---|
| `dir` / `directory` | string | Root directory for session data |
| `encryption` | boolean \| string \| object | Encrypt `session.json` and auth state at rest |
| `customPlatforms` | `Record<string, PlatformAdapterFactory>` | Register custom adapters before recovery |
| `lock` | boolean \| `SessionLockOptions` | Cross-process process lease (default enabled, stored in MongoDB Atlas when configured) |
| `reconnect` | boolean \| `{ enabled?, maxAttempts?, baseDelayMs?, maxDelayMs?, jitter? }` | Auto-reconnect policy for unexpected `failed`/`offline` states |
| `adapterFactory` | `PlatformAdapterFactory` | Override adapter creation (used by tests/custom setups) |

A process that runs sessions holds **one exclusive process lease** for the
whole deployment namespace, persisted in MongoDB Atlas (owner token, expiry,
PID/host, and a persistent `epoch` that increments on every takeover). The
lease is renewed every 30s (`renewMs`) by an atomic MongoDB update and expires
90s (`ttlMs`) after the last successful renewal, so a killed/hibernated process
is automatically replaceable after expiry even when its hostname changes.
`epoch` is preserved across graceful release and used to fence stale
credential/session-state writes.

When no MongoDB connection is configured (or `lock.store: "file"` is selected),
the lease is stored at `<sessions dir>/.process.lease` (same fields). Use
`lock.mongo` to point at a MongoDB Atlas cluster: `uri` (or the `MONGODB_URI`
env var, or a `DATABASE_URL` starting with `mongodb://` / `mongodb+srv://`)
sets the connection string, `dbName` (defaults to `MONGODB_DB` or the database
in the URI), `collection` (default `sdk_process_leases`, or
`${MONGODB_COLLECTION_PREFIX}process_leases` when that env var is set), and
`key` (default `"default"`). Set `lock.store` to `"auto"` (default) or `"mongo"`
to select MongoDB; `"file"` forces the local file backend.

Every inbound callback, outbound send/action and reconnect checks a fail-closed
ownership gate synchronously. If wall-clock vs monotonic time diverges (for
example after suspend/hibernate resume), the gate closes and ownership is
revalidated from the lease store before reopening; stale validations cannot
reopen it. If ownership is lost, sessions are hard-closed immediately and the
lease is not released. Near expiry (`guardMs`, default 45s before expiry) the
process closes the gate, gracefully closes sessions (`gracefulShutdownMs`,
default 30s), falls back to a hard close (`hardCloseMs`, default 5s), and only
then conditionally releases the lease. `shutdown()` follows the same sequence.
Standby processes poll (`pollMs`, default 60s) and take over pending starts or
recoveries when the lease becomes free. Pass `lock: false` to disable the
lease and ownership gate.

For monitoring, `bot.health().lease` (and `bot.session.leaseInfo()` /
`manager.leaseInfo()`) returns `{ enabled, held, gateOpen, transition, store,
epoch?, ttlMs?, acquiredAt?, expiresAt?, guardAt? }`. Lease transitions are
also emitted as `session:lease` on the bot and `lease` on the
`SessionManager`.



## Unified Actions & Markdown

Every normalized incoming message — and every command context — has the same
action surface on WhatsApp, Telegram and Discord, so one command works
everywhere:

| Action | Description |
|---|---|
| `reply(content, opts?)` | Reply (quoted where supported) |
| `send(content, opts?)` | Send to the same chat |
| `edit(content, idOrOpts?)` | Edit the last message the bot sent to the chat — or a specific id via `edit(text, "id")` / `edit(text, { messageId })` |
| `delete(id?)` / `react(emoji)` | Delete / react |
| `typing(durationMs?)` | Typing indicator; with a duration it refreshes until elapsed and returns `{ sent, loop }` (`loop.stop()`) |
| `read()` | Mark as read (best-effort; no-op where the platform has no API) |
| `forward(chatId)` | Forward the message to another chat |

```javascript
bot.commands.register({
  name: "slow",
  async execute(ctx) {
    await ctx.typing(2000)
    await ctx.reply("Working...")
    await ctx.edit("Done ✅")   // edits the message sent above, on every platform
  }
}, "general")
```

> Actions are best-effort: when a platform cannot do something (e.g. Telegram
> bots have no "mark as read" API) the call resolves to `undefined` instead of
> throwing.

### Markdown formatter

Write one message in standard markdown and let `formatMarkdown()` render it in
each platform's native dialect:

```javascript
const { formatMarkdown, formatFor } = require("@hashanox/sdk")

formatMarkdown("Hello **world** — [docs](https://example.com)", "whatsapp")
// "Hello *world* — docs (https://example.com)"
formatMarkdown("Hello **world**!", "telegram")   // MarkdownV2: "Hello *world*\\!"
formatMarkdown("Hello **world**", "discord")     // "Hello **world**"

const tg = formatFor("telegram")                 // bound formatter
```

| Input | WhatsApp | Telegram | Discord | plain |
|---|---|---|---|---|
| `**bold**` | `*bold*` | `*bold*` | `**bold**` | `bold` |
| `*italic*` | `_italic_` | `_italic_` | `_italic_` | `italic` |
| `~~strike~~` | `~strike~` | `~strike~` | `~~strike~~` | `strike` |
| `` `code` `` | unchanged | escaped | unchanged | `code` |
| `[label](url)` | `label (url)` | `[label](url)` | `label (url)` | `label (url)` |
| `# Heading` | bold | bold | bold | text |
| fenced code | ```` ```code``` ```` | ```` ```lang ...``` ```` | ```` ```lang ...``` ```` | code |

Reserved characters are escaped for Telegram MarkdownV2
(`escapeTelegramMarkdownV2`), and `snake_case` words are left alone. To send
the Telegram result:
`ctx.reply(formatMarkdown(text, "telegram"), { parse_mode: "MarkdownV2" })`.

### Unified rich content

`reply()`, `send()`, `sendMessage()`, broadcasts and `ctx.reply()` accept a
unified content object alongside plain strings — each adapter renders it with
that platform's native features:

```javascript
await ctx.reply({
  markdown: "**Order ready** — [view](https://example.com/order)",
  image: "https://example.com/photo.jpg",       // or Buffer / { path } / { url, filename }
  caption: "Your order",                        // optional caption for media
  buttons: [[{ text: "Track", id: "track:42" }, { text: "Site", url: "https://example.com" }]],
  silent: true,
  replyTo: ctx.message.id,                      // quote the incoming message
  poll: { question: "Lunch?", options: ["Yes", "No"], multiple: false }
})
```

| Field | Type | Notes |
|---|---|---|
| `text` | string | Plain text |
| `markdown` | string | GitHub-style markdown, formatted per platform (`parseMode` overrides Telegram) |
| `caption` | string | Media caption (falls back to text/markdown) |
| `image` / `video` / `document` / `audio` / `sticker` | URL string, `Buffer`, `{ url }`, `{ path }`, `{ buffer, filename }` | First media field wins |
| `buttons` | `ContentButton[]` or `ContentButton[][]` | `{ text, id?, url?, style? }` — Telegram inline keyboards, Discord components, WhatsApp native quick-reply / CTA buttons |
| `poll` | `{ question, options, multiple?, anonymous?, duration? }` | Native poll on Telegram, WhatsApp and Discord (Discord `duration` is in hours, default 24, max 768) |
| `embed` | `UnifiedEmbed \| UnifiedEmbed[]` | Native Discord embeds; formatted text fallback on Telegram/WhatsApp |
| `replyTo` | message id / `true` | Quote the message |
| `silent` | boolean | Suppress notification (Telegram `disable_notification`, Discord `SUPPRESS_NOTIFICATIONS`) |

Rendering details per platform:

- **Telegram** — `sendPhoto` / `sendVideo` / `sendDocument` / `sendAudio` / `sendSticker` / `sendPoll`, inline keyboard from `buttons` (`callback_data` = button `id` or text, `url` for links), captions + `parse_mode: "MarkdownV2"` when `markdown` is used.
- **Discord** — `embed` becomes native embeds (title/description/fields/color/image/thumbnail/footer/author/timestamp), image URLs become embeds, image buffers/`{ path }` are uploaded with an image filename and referenced from an embed as `attachment://…` so they render inline as images (other buffers become attachments), `buttons` become action rows (link buttons = style 5), poll becomes a native Discord poll (question, up to 10 answers, `allow_multiselect`, `duration` in hours; longer answer text is trimmed to Discord's 55-character limit); works in gateway, REST (webhook) and interaction replies.
- **WhatsApp** — media message (`image`/`video`/`document`/`audio`/`sticker` + `caption`), native `poll`, native `list` for `selects`, or an interactive `buttons` message: quick-reply buttons (up to 10; button `id` is sent as the tap callback) and URL buttons (up to 3 CTA links; when a message mixes both, links are placed in the body text so the quick replies stay clickable). Select options become list rows; extra quick-reply buttons become an `Actions` row section, and URL buttons are added to the body text. With media, button labels are appended to the caption.

Pure builders are exported for custom pipelines: `normalizeContent`, `unifiedText`,
`buildTelegramContent`, `buildDiscordContent`, `buildWhatsAppContent`,
`isUnifiedContent`.

### Select menus, modals and interactions

Unified content also supports `selects`, and every adapter emits a common
`interaction` event for buttons, select menus, and modal submissions:

```javascript
await ctx.reply({
  markdown: "**Pick a color**",
  selects: {
    id: "color",
    placeholder: "Choose",
    options: [
      { label: "Red", value: "red" },
      { label: "Blue", value: "blue", emoji: "🔵" }
    ],
    min: 1,
    max: 1
  }
})

// Discord only (gateway): open a modal/form
await ctx.showModal({
  id: "feedback",
  title: "Feedback",
  fields: [
    { id: "name", label: "Name", required: true },
    { id: "note", label: "Note", type: "paragraph" }
  ]
})

bot.interactions
  .onButton("confirm", (i) => i.edit("Confirmed"))
  .onSelect("color", (i) => i.reply(`Picked: ${i.values.join(", ")}`))
  .onSubmit("feedback", (i) => i.reply(`Thanks ${i.fields.name}!`))

// Component collector
const interaction = await bot.interactions.waitFor("button", "next", { timeoutMs: 30_000 })
```

| Field | Type | Notes |
|---|---|---|
| `selects` | `UnifiedSelect \| UnifiedSelect[]` | `{ id?, placeholder?, options, min?, max?, disabled? }`; options may be strings or `{ label, value, description?, emoji? }` |
| `showModal` | `(modal: UnifiedModal) => Promise<unknown>` | `ctx.showModal(...)` (Discord gateway; webhook interactions are acknowledged before commands run) |

Platform behavior:

- **Telegram** — `selects` become inline option rows using callback data (`__s:<selectId>:<value>`); `callback_query` updates emit `interaction` events and auto-answer the callback. `i.reply`, `i.edit`, and `i.delete` work on the callback message.
- **Discord** — `selects` become native string-select components (`type: 3`); buttons/selects and modal submits emit `interaction` events in gateway and webhook modes (modal submit payloads are interaction type `5`).
- **WhatsApp** — button/list replies (`tapId`) emit `interaction` events; when `selects` are present (without media/poll), `sendContent()` sends a native WhatsApp list message (the only select UI supported on WhatsApp Web and iPhone), with row ids encoded the same way. Media/fallback content renders options as text.

Interaction object fields: `kind` (`"button" | "select" | "submit"`), `id`,
`value`, `values`, `fields`, `messageId`, `chat`, `sender`, `platform`,
`sessionId`, `accountId`, plus `reply`, `send`, `edit`, `delete`, and
`showModal` when supported. Use `bot.on("interaction", handler)` for raw
events, `bot.interactions.onButton/onSelect/onSubmit` for routing, and
`waitFor()` for one-off collectors (waiters consume the interaction before
routes run).

## Webhooks (Telegram & Discord)

Telegram and Discord can receive updates over HTTP instead of polling / a
gateway connection. Add the session with `mode: "webhook"`, then either use the
built-in server or hand requests to `bot.handleWebhookRequest()` from Express,
Fastify, etc.

### Telegram webhook

```javascript
const bot = createBot()
await bot.telegram.add({
  id: "main",
  token: process.env.TELEGRAM_TOKEN,
  mode: "webhook",
  webhook: {
    url: "https://your-host.example/webhooks/telegram/main", // set via setWebhook on connect
    secret: "a-random-secret",   // checked against X-Telegram-Bot-Api-Secret-Token
    autoSet: true,               // default true when url is set
    allowedUpdates: ["message", "callback_query"],
    dropPendingUpdates: false
  }
})
await bot.start("telegram:main")
const { port, basePath } = await bot.startWebhookServer({ port: 3000 })
// POST {basePath}/telegram/main → grammY handleUpdate → normalized message → commands
```

If your proxy already set the webhook, omit `url` (or pass `autoSet: false`).
On `connect()` the adapter calls `setWebhook` only when `url` is given; it
never starts long polling in webhook mode. If Telegram's secret token is not
configured, no header check is performed.

### Discord interactions (webhook mode)

Discord webhook mode receives signed HTTP interactions (slash commands and
components) instead of connecting to the gateway. Point an Interactions
Endpoint URL in the Developer Portal at `/webhooks/discord/<accountId>` and
pass the app's **public key**:

```javascript
await bot.discord.add({
  id: "main",
  token: process.env.DISCORD_TOKEN,
  mode: "webhook",
  webhook: { publicKey: "your-app-public-key-hex" }
})
await bot.start("discord:main")
```

- `PING` (type 1) is answered automatically with `{ type: 1 }`.
- Slash commands (type 2) and components (type 3) are acknowledged with a
  deferred response (`{ type: 5 }`) and emitted as normalized messages with a
  pre-parsed `command: { name, args }` — the command registry runs them without
  a prefix, and `ctx.reply(...)` / `ctx.edit(...)` answer through the
  interaction webhook (`@original` first, followups after).
- Signatures are verified with Ed25519 (`verifyDiscordSignature`) and stale or
  future timestamps (> 5 minutes by default) are rejected to prevent replay;
  unsigned, tampered or replayed requests get `401`. Pass
  `{ maxAgeMs }` to `verifyDiscordSignature` to tune the window (`0` disables).
- Sending messages in webhook mode uses the Discord REST API directly (no
  gateway client is created).

### Server routes

`bot.startWebhookServer({ port, host, basePath })` (defaults: `3000`,
`0.0.0.0`, `/webhooks`) serves:

| Route | Description |
|---|---|
| `POST /webhooks/telegram/:accountId` | Telegram update → `telegram:accountId` session |
| `POST /webhooks/discord/:accountId` | Discord interaction → `discord:accountId` session |
| `POST /webhooks/:platform/:accountId` | Any custom adapter implementing `handleWebhook` |
| `GET /webhooks/health` | `{ ok: true }` liveness probe by default; full session/health/metrics payload when monitoring is authorized |
| `GET /webhooks/metrics` | Runtime counters when monitoring is authorized |

Monitoring endpoints are protected by default: pass
`monitoringToken: process.env.MONITORING_TOKEN` to `startWebhookServer()` and
send `Authorization: Bearer <token>` (or `X-Monitoring-Token: <token>`). Without
a token, `/health` returns only `{ ok: true }` and `/metrics` returns `404`; set
`allowPublicMonitoring: true` to explicitly restore unauthenticated full
payloads.

Mount it in your own framework instead:

```javascript
// Express example (use express.raw() for Discord so the signature body stays intact)
app.post("/hooks/:kind/:account", async (req, res) => {
  const out = await bot.handleWebhookRequest({
    body: req.rawBody,                 // string/Buffer keeps Discord signatures valid
    headers: req.headers,
    method: req.method,
    url: `/webhooks/${req.params.kind}/${req.params.account}`
  })
  res.status(out.status).json(out.body)
})
```

`bot.shutdown()` closes the webhook server too. Lower-level pieces
(`WebhookServer`, `createWebhookServer`, `verifyDiscordSignature`,
`readRequestBody`) are exported for custom setups.

## Category-Based Commands

Commands are organized in category files. Each file exports `category`, `description`, and `commands`:

```javascript
// commands/general.js
module.exports = {
  category: "general",
  description: "General commands",
  commands: [
    {
      name: "ping",
      aliases: ["p"],
      description: "Check response time",
      platform: "all",
      execute: async (ctx) => {
        await ctx.reply("Pong!")
      }
    }
  ]
}
```

Load categories:

```javascript
const result = bot.commands.load()            // loads ./commands by default
const same = bot.commands.load("./commands")  // or a specific directory
const fresh = bot.commands.reload()           // reload files from disk
// { categories: 7, commands: 15 }

console.log(bot.commands.help())          // formatted command list
console.log(bot.commands.parse("!ping"))  // { command: "ping", args: [], prefix: "!", raw: "!ping" }
```

Every loaded category file is **idempotent** — calling `load()` twice does not
throw duplicate-command errors, and `reload()` replaces the commands of the
categories it re-reads. With `watch: true`, edited files are reloaded live.

### Drop-in plugins directory

For the simplest workflow, put one plugin file in a `plugins/` folder — no
`bot.commands.load()` call is needed. `createBot()` auto-detects `./plugins`
in the working directory, loads it, and hot-reloads files as you add, edit or
delete them:

```javascript
// plugins/hello.js — just add the file and it works
module.exports = {
  name: "hello",
  aliases: ["hi"],
  description: "Say hello from a plugin",
  execute: async (ctx) => ctx.reply(`Hello ${ctx.sender.name}!`)
}
```

```javascript
const path = require("node:path")
const bot = createBot({
  prefix: "!",
  plugins: { dir: path.join(__dirname, "plugins") } // or "true" for ./plugins
})
// bot.commands.registry already contains "hello"; category defaults to "plugins"

bot.on("plugins:loaded", ({ category, count }) => console.log("loaded plugins", category, count))
bot.on("plugins:error", ({ file, error }) => console.warn("plugin failed:", file, error))
```

`bot.plugins` exposes `{ dir, enabled, loader, load(), reload(), list(), stop() }`.

- **Supported files**: modern commands (`{ name, execute }`), category files
  (`{ category?, description?, commands: [...] }`), plain command arrays, and
  v1 plugin shapes (`define()`, `defineBot()`, `{ name, command, run }`) —
  loaded under the `plugins` category unless they declare their own.
- **Hardened loading**: files are isolated from each other (one broken plugin
  never stops the rest), registration is atomic (a failing command rolls back
  the whole file, including shared aliases), a failed edit keeps the previous
  working plugin live, and deleted files are unloaded cleanly.
- **Safety limits**: hidden/temp files (`.*`, `*~`, `*.swp`), non-plugin
  extensions, symlinks that escape the directory and files larger than
  `maxFileSize` (default 2 MiB) are rejected and reported through
  `plugins:error` / `onError`. Watchers stop automatically in `bot.shutdown()`.
- **Options**: `plugins: false` disables plugins, `plugins: true` or a string
  chooses `./plugins` or a path; the object form accepts
  `{ dir, watch, autoLoad, extensions, maxFileSize }`.

### Command context

| Property | Description |
|---|---|
| `ctx.platform` | `"whatsapp" \| "telegram" \| "discord"` |
| `ctx.sessionId` | `"platform:accountId"` |
| `ctx.sender` | `{ id, name, username? }` |
| `ctx.chat` | `{ id, type, name? }` |
| `ctx.message` | `{ id, text, timestamp, raw }` |
| `ctx.args` | `string[]` |
| `ctx.named` | Named values mapped from `options` (or Discord slash option names) |
| `ctx.command` | `{ name, aliases }` |
| `ctx.reply(content)` | Send a reply |
| `ctx.send(content)` | Send a message |
| `ctx.edit(content, id?)` | Edit the last message sent to this chat (or a specific id) |
| `ctx.typing(durationMs?)` | Typing indicator; refreshes until `durationMs` elapses |
| `ctx.read()` | Mark the incoming message as read (best-effort) |
| `ctx.forward(chatId)` | Forward the incoming message to another chat |
| `ctx.react(emoji)` | React to message |
| `ctx.delete(messageId?)` | Delete message |
| `ctx.media` | Incoming media metadata (`{ kind, mime?, filename?, size?, id?, url? }`) |
| `ctx.download()` | Download the incoming media as a `Buffer` (null when none) |
| `ctx.botAdmin` | Set when `botAdminOnly` is checked (`adapter.isBotAdmin`) |
| `ctx.adapter` | The platform adapter for this session |
| `ctx.raw` | Raw platform object |

### Command features

- **Aliases**: Multiple names per command
- **Permissions**: `ownerOnly`, `permissions: ["admin"]` / `["owner", "admin", "premium"]`
- **Gates**: `groupOnly`, `privateOnly`, `botAdminOnly`, `registeredOnly` (pair with `commands: { isRegistered: (ctx) => boolean }`)
- **Options**: `options: [{ name, type, required?, choices?, description? }]` → `ctx.named` (coerced) + Discord slash options
- **Platform restrictions**: `platform: "whatsapp"` or `platform: ["whatsapp", "telegram"]`
- **Cooldowns**: Per-user, per-command `cooldown` in **seconds**
- **Middleware**: `bot.commands.use(middleware)` for global middleware, or `middleware: [fn]` on a command definition
- **Dynamic loading**: Hot-reload category files with `watch: true`; `load()` is idempotent and `reload()` replaces loaded categories. `CommandLoader` also accepts single-command files and v1 plugin files (`{ name, command, run }`, `define()`/`defineBot()` shapes)
- **defineCommand()**: v1-style builder (`command`, `help`, `owner`, `group`, `botAdmin`, `reg`, `cooldown`, `options`, `run`) returning a modern `CommandDefinition`
- **Auto sync**: `createBot({ syncCommandsOnStart: true })` pushes menus after `start()`

### Command sync

Push the command registry to the platform command menus so users see your
commands in Telegram's menu button and Discord's slash-command picker:

```javascript
const results = await bot.syncCommands()
// [{ sessionId: "telegram:main", platform: "telegram", ok: true, count: 4 }, ...]
// or: await bot.commands.sync(opts)

await bot.syncCommands({
  platforms: ["discord"],
  guildIds: ["123456789012345678"],   // guild commands instead of global
  autoGuildSync: true,                // default true: per-server commands for instant `/` updates
  applicationId: "1234567890",        // needed in Discord webhook mode
  includeOwnerOnly: false,            // default false
  includeHidden: false                // default false
})
```

- Names are lowercased and filtered per platform: Telegram allows `^[a-z0-9_]{1,32}$`
  (max 100 commands, descriptions ≤256), Discord allows `^[a-z0-9_-]{1,32}$`
  (max 100, descriptions ≤100).
- Commands hidden with `hidden: true`, owner-only commands (unless
  `includeOwnerOnly: true`) and commands restricted to other platforms are skipped.
- **Discord instant `/` visibility:** by default (`autoGuildSync: true`), when no
  `guildIds` are given and the bot is in 25 or fewer servers, the adapter
  registers the commands per server and clears the global command list. Guild
  commands update in Discord's `/` picker immediately, whereas global commands
  can take up to an hour to propagate (and having both global and guild commands
  with the same name shows duplicates). Servers the bot joins later get the
  commands automatically on the gateway. Set `autoGuildSync: false` to force
  global registration, or pass `guildIds` to target specific servers only.
  Invite the bot with the **`applications.commands`** scope (plus `bot`);
  without it, Discord cannot show slash commands in that server and per-server
  registration falls back to global with a warning.
- On Discord, the adapter now also handles **gateway** slash commands and
  message components (`interactionCreate`) the same way as webhook
  interactions: they become normalized messages with a pre-parsed `command`,
  dispatched through the registry without a prefix, and `ctx.reply()` answers
  via `interaction.reply` / `editReply` / `followUp`.
- Helpers: `toTelegramCommands`, `toDiscordCommands`, `toSyncCommands`,
  `isSyncableCommand`.

## Examples

Runnable starters live in [`examples/`](./examples):

| File | Shows |
|---|---|
| `examples/telegram-bot.js` | Telegram bot with the command registry |
| `examples/discord-bot.js` | Discord bot with the command registry |
| `examples/whatsapp-bot.js` | WhatsApp bot using `createBot` + QR/pairing |
| `examples/legacy-whatsapp-bot.js` | Legacy `Platform` bot with plugin files (`@hashanox/sdk/legacy`) |
| `examples/multi-platform-bot.js` | WhatsApp + Telegram + Discord sharing one command registry |
| `examples/showcase-bot/` | Complete showcase bot: options, gates, embeds, polls, media download, cards, v1 plugin, offline `--demo` |
| `examples/showcase-bot/website/` | Web control room for multi-session WhatsApp + Telegram + Discord pairing (codes/QR), status, logs and command sync |
| `examples/production-bot.js` | Production starter: message middleware, structured logs, lease/reconnect/memory events, health endpoint and graceful shutdown |
| `examples/commands/general.js` | A category file loaded by `bot.commands.load()` |
| `examples/plugins/ping.js` | A legacy per-file WhatsApp plugin (used by `legacy-whatsapp-bot.js`) |

```bash
TELEGRAM_TOKEN=123456:ABCDEF node examples/telegram-bot.js
```

## Concepts

### Platform

`Platform` is the single entry point. One class drives WhatsApp, Telegram, and Discord. You pick the platform with `platform: 'whatsapp' | 'telegram' | 'discord' | 'all'`, then call `start()`, `startWhatsapp()`, `startTelegram()`, or `startDiscord()`.

In v2 `Platform` lives in `@hashanox/sdk/legacy`; its static helper attachments (`Platform.whatsapp`, `Platform.telegram`, `Platform.discord`, `Platform.menu`, `Platform.common`, and so on) are attached by that legacy entry, not by the modern root.

```javascript
const { Platform } = require('@hashanox/sdk/legacy')

const wa = Platform.whatsapp // static helper, same object used inside Connection
console.log(typeof wa.reply, typeof wa.buttons, typeof wa.carousel)
```

### Plugin (legacy)

> This describes the legacy `Platform` plugin loader. Modern bots use the drop-in [`plugins/` directory](#drop-in-plugins-directory) and category command registry (`CommandRegistry`/`CommandLoader`).

One file in `plugins_dir` = one command. Files are plain CJS (`module.exports`), hot-reloaded with chokidar on WhatsApp. Each file can export a WhatsApp handler plus optional `.telegram` and `.discord` handlers, or be built with `define()` for a unified shape.

```javascript
// plugins/ping.js
module.exports = {
  name: 'ping',
  command: ['ping', 'p'],
  description: 'Check latency',
  run: async (m, { conn }) => {
    const t0 = Date.now()
    await m.reply('Pong! ' + (Date.now() - t0) + 'ms')
  }
}
```

### Context

Each platform gives you a different context object, but the idea is the same: who sent it, what they said, and how to reply.

| Platform | Context | Who | Text | Reply |
|---|---|---|---|---|
| WhatsApp | serialized `m` | `m.sender`, `m.chat` | `m.text`, `m.args`, `m.command` | `m.reply()`, `m.react()` |
| Telegram | grammy `ctx` (+ `readMsg`) | `chatId`, `userId`, `username` | `text` | `ctx.reply()`, helpers |
| Discord | message / interaction (+ `readMsg`) | `userId`, `guildId` | `text` | `reply()`, `editReply()`, `followUp()` |
| Unified | `define()` ctx | `ctx.user` | `ctx.text`, `ctx.args`, `ctx.named` | `ctx.reply()` |

## WhatsApp

Single entry point — no separate `Connection` import. The started client is `wa.client` (also returned by `start()`).

### Options

Shared by all platforms (`PlatformOptions`):

| Option | Type | Default | Description |
|---|---|---|---|
| `platform` | string | `'whatsapp'` | `whatsapp`, `telegram`, `discord`, or `all` |
| `plugins_dir` | string | `'plugins'` | command folder |
| `session_dir` | string | `'./session'` | auth folder |
| `prefix` | string | `'.'` | command prefix |
| `online` | boolean | `false` | always-online |
| `presence` | boolean / object | `false` | auto presence update |
| `pairing` | object | off | `{ state, number, code }` pairing-code login |
| `token` | string | `''` | shorthand copied to `telegram_token` and `discord_token` |
| `telegram_token` | string | `''` | BotFather token |
| `discord_token` | string | `''` | Developer Portal token |
| `discord_guild_id` | string / array | none | instant slash-command register for these guilds |
| `extra` | object | `{}` | passed through (`botOptions`, `clientOptions`) |

WhatsApp-only (`ConnectionOptions` extra):

| Option | Type | Default | Description |
|---|---|---|---|
| `browser` | array | Firefox on macOS | WA client identity |
| `version` | array | latest | WA Web version override |
| `syncFullHistory` | boolean | `false` | sync full chat history |
| `bot` | function / null | `null` | custom bot-JID detector `(id) => bool` |
| `reconnectBaseMs` | number | `1000` | reconnect backoff base, exponential + jitter |

```javascript
const { Platform } = require('@hashanox/sdk/legacy')

const wa = new Platform({
  platform: 'whatsapp',
  plugins_dir: './bot/plugins',
  session_dir: './session',
  online: false,
  presence: false,
  prefix: '.',
  browser: ['Ubuntu', 'Chrome', '1.0'],
  syncFullHistory: false,
  reconnectBaseMs: 1000
})

wa.start()
```

### Events

| Event | When | Payload |
|---|---|---|
| `prepare` | QR shown, pairing code, or session ready | `{ display, message }` |
| `connect` | connected | `{ display, message }` |
| `reconnecting` | connection closed, retrying | `{ display, message }` |
| `error` | any error | `{ message }` |
| `import` | every command message | parsed message payload |
| `call` | incoming call offer | call array |
| `messages.update` | poll votes, edits | updates array |
| `message.delete` | message deleted | delete info |
| `group.add` / `group.remove` | member join / leave | `{ action, jid, author, member }` |
| `group.promote` / `group.demote` | admin change | `{ action, jid, author, member }` |
| `group.subject` / `group.desc` | group name / description change | update object |
| `group.announce` / `group.restrict` | group settings change | update object |
| `group.memberAddMode` / `group.joinApprovalMode` | join settings change | update object |
| `baileys:<event>` | raw Baileys mirror | raw data |

`Platform` re-maps WhatsApp `prepare` to `ready`, so `wa.on('ready', ...)` works on every platform.

```javascript
wa.on('call', async calls => {
  for (const c of calls || []) {
    if (c.status === 'offer') await wa.rejectCall(c.id, c.from)
  }
})
```

<details>
<summary><b>Group events and raw Baileys mirror</b></summary>

```javascript
wa.on('group.add', x => console.log('join:', x.member, 'by', x.author))
wa.on('group.subject', x => console.log('new subject:', x.subject))
wa.on('baileys:group.join-request', u => console.log('join request', u))
```

</details>

### Send text and media

| Method | Function |
|---|---|
| `sendMessage(jid, content, options)` | raw send |
| `reply(jid, text, quoted)` | quick text reply |
| `sendMessageModify(jid, text, quoted, preview)` | text with link preview options |
| `sendLinkPreview(jid, text, quoted, preview)` | text + fetched link preview |
| `sendFile(jid, src, filename, caption, quoted)` | file from URL, path, or Buffer |
| `sendSticker(jid, bufOrPath, quoted, meta)` | webp sticker with pack meta |
| `sendPoll(jid, question, options, quoted)` | native poll |
| `sendReact(jid, key, emoji)` | emoji reaction |
| `sendContact(jid, name, number, quoted)` | vCard contact |
| `sendPtv(jid, src, quoted, caption)` | video note (round video) |
| `sendAlbumMessage(jid, items, quoted)` | media album |
| `sendProgress(jid, text, steps, quoted)` | progress message edited per step |
| `replyAI(jid, text, quoted)` | AI-styled reply |

```javascript
const wa = Platform.whatsapp

await wa.reply(sock, chat, 'Hello', m)
await wa.sendFile(sock, chat, 'https://example.com/song.mp3', 'song.mp3', 'Here', m)
await wa.sendSticker(sock, chat, buffer, m, { packname: 'hashan', author: 'bot' })
await wa.poll(sock, chat, 'Lunch?', ['Rice', 'Noodles'])
```

### Groups presence and channels

| Method | Function |
|---|---|
| `groupAdmin(chat, action, users)` | `promote`, `demote`, `add`, or `remove` |
| `groupApprove(chat, users, approve)` | approve or reject join requests |
| `groupInvite(participant, groupJid, code, ttl, name, caption)` | send a group invite |
| `groupStatus(jid, content)` | post a status update |
| `newsletterQuery(type, jid)` | channel metadata, `null` on fail |
| `broadcast(jids, content, gapMs)` | queued send with delay between chats |
| `typing(chat, action, ms)` | `composing`, `recording`, `paused` |
| `markRead(sock, key)` | blue-tick a message |
| `presenceSubscribe(jid)` | subscribe to presence updates |

```javascript
const wa = Platform.whatsapp

await wa.groupAdmin(sock, '120363xxx@g.us', 'promote', ['62812xxxxxxx@s.whatsapp.net'])
await wa.groupApprove(sock, '120363xxx@g.us', ['62812xxxxxxx@s.whatsapp.net'], true)
await wa.broadcast(sock, [jid1, jid2], jid => ({ text: 'Hi' }), 1500)
await wa.typing(sock, chat, 'composing', 3000)
```

### Polls

Poll votes arrive encrypted through `messages.update`, so use the watcher instead of reading messages.

| Method | Function |
|---|---|
| `sendPoll(jid, question, options, quoted)` | create a poll |
| `watchPoll(fn)` | tally updates `(key, tally, updates)` |
| `getCachedMessage(key)` | lookup original message for a vote key |
| `tallyPoll(message)` | count options from a poll creation message |

```javascript
const wa = Platform.whatsapp

wa.watchPoll(sock, async key => wa.client.getCachedMessage(key), (key, tally) => console.log(tally))
```

### Message object

Every incoming message is serialized to `m` with helpers attached.

| Field | Meaning |
|---|---|
| `m.sender` / `m.chat` | sender JID / chat JID |
| `m.text` / `m.args` / `m.command` | text, args array, command name |
| `m.isCommand` | true when text starts with prefix |
| `m.quoted` | quoted message or `null` |
| `m.isForwarded` / `m.forwardScore` | forward flags |
| `m.isBaileys` / `m.fromMe` | bot noise / own message flags |
| `m.reply()` / `m.react()` | reply and react |
| `m.download()` / `m.copy()` | download media / copy message |
| `m.forward()` / `m.copyNForward()` | forward helpers |
| `m.delete()` | delete own message |

```javascript
// plugins/who.js
module.exports = {
  name: 'who',
  run: async m => {
    await m.reply('You: ' + m.sender + ' in ' + m.chat)
  }
}
```

<details>
<summary><b>Forward, copy, delete, download</b></summary>

| Method | Function |
|---|---|
| `forward(jid, msg, force, options)` | forward a message |
| `copyNForward(jid, msg, force, options)` | copy then forward |
| `deleteMessage(jid, keyOrId)` | delete a message |
| `downloadMediaMessage(msg, kind)` | media to Buffer |
| `download(msg, kind, save)` | helper, optional save to path |
| `media(msg, kind)` | media helper |
| `forwardInfo(msg)` | `{ forwarded, score }` |
| `kindOf(msg)` | message type string |
| `mention(text)` | extract mentioned JIDs |

```javascript
const wa = Platform.whatsapp

const buf = await wa.download(m, 'image')
await wa.forward(sock, otherChat, m)
await wa.deleteMessage(sock, chat, sent.key)
console.log(wa.forwardInfo(m))
```

Self-reply guards are built in: own sends, `@newsletter`, `@broadcast`, and `status@broadcast` are dropped as noise, while own-account messages still work as owner commands.

</details>

<details>
<summary><b>Buttons (nativeFlow, max 10)</b></summary>

Button ids ARE commands — id `.ping` runs the ping plugin on tap.

| Builder | Purpose |
|---|---|
| `quick(id, label)` | inline reply, returns `id` on tap |
| `url(link, label)` | open URL |
| `copy(code, label)` | copy to clipboard |
| `call(number, label)` | dial number |
| `section(title, rows)` | one dropdown section |
| `menu(label, sections)` | multi-section dropdown |
| `sendButtons(jid, text, list, footer, quoted, media, flow)` | send them |
| `sendIAMessage(jid, list, quoted, opts)` | interactive message variant |
| `tap(message)` | read tapped id, or `null` |
| `normInteractive(input)` | normalize one button input |

Media header: `{ image }`, `{ video }`, `{ video, gif: true }`, or `{ location: { lat, lng }, title }`.

```javascript
const wa = Platform.whatsapp

await wa.buttons(sock, chat, 'Pick:', [['vote-yes', 'Yes'], ['vote-no', 'No']])
await wa.buttons(sock, chat, 'Links:', [wa.url('https://example.com', 'Open'), wa.copy('CODE123', 'Copy')])
await wa.buttons(sock, chat, 'Eat:', [wa.section('Menu', [['rice', 'Rice'], ['noodle', 'Noodles']])])

const id = wa.tap(m.message)
if (id) console.log('tapped', id)
```

</details>

<details>
<summary><b>Rich HTML, Meta blocks, Carousel, Ads</b></summary>

| Method | Function |
|---|---|
| `sendHtml(jid, opts)` | HTML card, always forwarded (required for render) |
| `sendMetaMsg(jid, blocks, opts)` | Meta-style AI blocks |
| `sendRichResponse(jid, blocks, opts)` | rich response blocks |
| `carousel(jid, cards, opts)` | swipeable cards |
| `sendAd(jid, text, ad, quoted)` | message with ad reply context |
| `adReply(options)` | build the ad context object |
| `flow(messageParamsJson)` | interactive flow button |

```javascript
const wa = Platform.whatsapp

await wa.sendHtml(sock, chat, { id: 'promo', title: 'Promo', html: '<b>Hi</b>', source: 'sdk', quoted: m })

await wa.sendMetaMsg(sock, chat, [
  { text: 'Result:' },
  { code: 'console.log(42)', language: 'javascript' },
  { table: { title: 'Score', headers: ['Name', 'Points'], rows: [['A', '10']] } }
], { title: 'Demo', footer: 'sdk', quoted: m })

await wa.carousel(sock, chat, [
  { image: 'https://example.com/a.jpg', title: 'Card 1', body: 'Body 1', footer: 'F1', buttons: [{ id: 'c_1', text: 'Pick' }] },
  { video: 'https://example.com/b.mp4', title: 'Card 2', body: 'Body 2', buttons: [] }
], { text: 'Catalog', quoted: m })
```

</details>

<details>
<summary><b>Group verification (captcha gate)</b></summary>

Join request goes to the group, captcha goes to DM, correct answer approves the member.

| Export | Function |
|---|---|
| `verify.createVerifier(opts)` | `{ onJoinRequest, handleReply, sweepExpired }` |
| `verify.generateCaptcha(len)` | random captcha string |
| `verify.STATUS` | pending / approved / expired states |

```javascript
const { verify } = require('@hashanox/sdk/tools')

const gate = verify.createVerifier({
  config: { captchaLength: 6, expiresIn: 300000, maxAttempts: 3 },
  state: {},
  chats: groupSettingsMap,
  save: async () => {}
})

wa.on('baileys:group.join-request', u => gate.onJoinRequest(wa.client.sock, u))
// inside the message handler:
await gate.handleReply(wa.client.sock, m)
```

</details>

<details>
<summary><b>VoIP calls (external engine)</b></summary>

Baileys only detects and rejects calls. Real voice or video needs an external engine process.

| Export | Function |
|---|---|
| `rejectCall(callId, callFrom)` | reject one call |
| `watchCalls(fn)` | auto-handle every incoming call |
| `callFor(sock, opts)` | create the VoIP wrapper |
| `VoiceCall` | low-level call class |
| `RESOLUTIONS` | `240p` to `1080p` |

Env: `VOIP_ENGINE`, `VOIP_FFPROBE`, `VOIP_LOG` (default `warn`), `VOIP_TMPDIR`.

```javascript
const { callFor } = require('@hashanox/sdk/legacy')

wa.watchCalls(sock, c => wa.rejectCall(sock, c.id, c.from))

const voip = callFor(sock, { engineFile: '/path/to/engine/index.js' })
const call = await voip.call('62812xxxxxxx', 'https://example.com/audio.mp3', '480p', { autoEndCall: true })
call.on('connected', () => console.log('talking'))
await voip.end()
```

Media can be `'silence'`, a URL or path, a playlist array, or `{ video }` / `{ audio }`.

</details>

### Rich senders

Beyond the basics above, the SDK ships the full set of WhatsApp rich senders. All take `(sock, ...)` and are imported from the root:

| Export | Function |
|---|---|
| `sendMessageModify(sock, jid, text, msg, opts)` | message with external ad reply + link preview |
| `sendMessageVerify(sock, jid, text, fakeName, opts)` | verified forward-style message |
| `sendProgress(sock, jid, text, quoted, opts)` | progress message, edited in place |
| `sndAlb(sock, jid, medias, opts)` | real album message (`sendAlbumMessage` / `sendAlbum` aliases) |
| `sendVideoAsSticker(sock, jid, src, quoted, opts)` | video or GIF to sticker with exif |
| `sendContact(sock, jid, data, quoted, opts)` | contact cards, single or multiple |
| `pollResult(sock, jid, pollData, quoted, opts)` | poll result aggregation message |
| `sendPtv(sock, jid, src, quoted, opts)` | push-to-talk voice note |
| `groupStatus(sock, jid, content, opts)` | status broadcast with background |
| `copyNForward(sock, jid, msg, force, opts)` | copy + forward, view-once aware |
| `downloadAndSaveMediaMessage(sock, msg, filename)` | download media straight to disk |

```javascript
const { sndAlb, sendContact, sendProgress } = require('@hashanox/sdk/legacy')

await sndAlb(sock, chat, [{ image: 'https://x/a.jpg' }, { video: 'https://x/b.mp4' }], { text: 'Catalog' })
await sendContact(sock, chat, [{ name: 'Bo', number: '62812xxxxxxx' }])
const sent = await sendProgress(sock, chat, 'Working...', m)
```

## Telegram

Needs `grammy`. Proxy-aware (`HTTPS_PROXY` supported).

| Helper | Function |
|---|---|
| `readMsg(ctx)` | `{ chatId, userId, username, text, messageId, files, reply, video, react, download }` |
| `typing(ctx)` | typing action |
| `presence(ctx)` | presence action |
| `reply(ctx, text, opts)` | reply to a message |
| `sendVideo(ctx, bufOrUrl, opts)` | send video |
| `sendLivePhoto(ctx, bufOrUrl, opts)` | live photo |
| `sendVote(api, chatId, q, options)` | send a poll |
| `keyboard(rows)` | inline keyboard builder |
| `answerTap(ctx, text)` | answer a callback query |
| `sendReact(ctx, emoji)` | react to a message |
| `deleteMessageReaction(ctx)` | remove a reaction |
| `fetchFile(ctx, fileId)` | download a file |
| `mediaFile(ctx)` | pick media from a message |
| `setBio(text)` / `setName(text)` | update bot profile |
| `setShortDescription(text)` | update short description |
| `sendRetry(api, ...)` | send with auto retry |
| `Esc(text)` / `chop(text, len)` | escape HTML / truncate |
| `isConflict(err)` | true on 409 double-polling |
| `classifyError(err)` | error kind string |

```javascript
const { Platform } = require('@hashanox/sdk/legacy')
const tg = Platform.telegram

const msg = tg.readMsg(ctx)
await tg.typing(ctx)
await tg.sendVideo(ctx, bufOrUrl, { caption: 'Here' })
await tg.answerTap(ctx, 'Saved!')
await tg.sendReact(ctx, '👍') // emoji reaction, functional in code samples
```

### Rich messages (Bot API 10.1+)

Native rich blocks — headings, tables, quotes, code, spoilers — plus live streaming with a thinking indicator and a Stop button. No HTML escaping needed.

```javascript
const { sendRichMessage, sendRichMessageDraft } = require('@hashanox/sdk/legacy')

const blocks = [
  { type: 'heading', text: 'Results', size: 2 },
  { type: 'table', cells: [
    [{ text: 'Name', is_header: true, align: 'left', valign: 'top' }, { text: 'Score', is_header: true, align: 'center', valign: 'top' }],
    [{ text: 'Bo', align: 'left', valign: 'top' }, { text: '10', align: 'center', valign: 'top' }]
  ], is_bordered: true },
  { type: 'blockquote', blocks: [{ type: 'paragraph', text: 'Quoted text' }] },
  { type: 'paragraph', text: [{ type: 'bold', text: 'Bold' }, ' and ', { type: 'spoiler', text: 'hidden' }] }
]

// Streaming: thinking draft first, partial updates on the same draft id, then finalize
const draftId = Date.now() % 2147483647
await sendRichMessageDraft(token, chatId, draftId, { blocks: [{ type: 'thinking', text: 'Thinking…' }] }, { can_stop: true })
await sendRichMessageDraft(token, chatId, draftId, { blocks: partialBlocks }, { can_stop: true })
await sendRichMessage(token, chatId, { blocks: blocks }) // persists the final message
```

Drafts are ephemeral (30-second preview, private chats only). When the user presses Stop, the bot receives an `stopped_message_generation` update with the `draft_id`.

## Discord

Needs `discord.js` (minimum intent `Guilds`).

### Basics

| Helper | Function |
|---|---|
| `readMsg(msg)` | `{ chatId, guildId, userId, text, attachments, reply, react, editReply, followUp, thread }` |
| `card()` | embed builder |
| `button(id, label)` | button builder |
| `actionRow(buttons)` | action row builder |
| `icons(dir)` | load custom icons |
| `attach(file)` / `thumb(url)` | attachments and thumbnails |
| `meter(now, max, len)` | progress bar string |
| `clock(ms)` | `90000` becomes `1m 30s` |
| `md(text)` / `chop(text, len)` | markdown helpers |
| `typing(msg)` | typing indicator |
| `thinking(interaction)` | defer, for work longer than 3s |
| `editReply(interaction, text)` | edit a deferred reply |
| `followUp(interaction, text)` | extra message after reply |
| `poll(options)` | poll builder |
| `watch(client, fn)` | watch every message |
| `clear(messages)` | bulk delete |

```javascript
const { Platform } = require('@hashanox/sdk/legacy')
const dc = Platform.discord

const card = dc.card().setColor('#5865F2').setTitle('Hi')
const row = dc.actionRow([dc.button('buy', 'Buy'), dc.button('no', 'Cancel')])
await dc.typing(message)

const m = dc.readMsg(message)
await m.reply('Hello!')
```

### Voice

| Method | Function |
|---|---|
| `join(opts)` | `{ channelId, guildId, adapterCreator }` |
| `play(source, opts)` | play file, URL, or stream |
| `stop()` | stop playback |
| `silent(bool)` | mute or unmute |
| `leave()` | leave the channel |

Events: `connected`, `playing`, `idle`, `stopped`, `error`, `ended`.

```javascript
const { discordVoice } = require('@hashanox/sdk/tools')

const vc = new discordVoice.DiscordVoice()
vc.join({ channelId, guildId, adapterCreator: interaction.guild.voiceAdapterCreator })
vc.play('https://example.com/song.mp3')
vc.on('idle', () => vc.leave())
```

`sdk/voice.ts` also exposes opus helpers (`opus`, `encoder`, `encodePcm`, `decodeOpus`) for raw pipelines.

### Slash commands

`.discord` plugin handlers register as slash commands automatically (global register takes about 1 hour; instant when `discord_guild_id` is set).

```javascript
// plugins/ping.js
module.exports.discord = {
  command: ['ping'],
  run: async interaction => interaction.reply('Pong!')
}
```

## Plugins

One file per command (ESM or CommonJS, hot-reloaded):

```javascript
// plugins/ping.js
export default {
  name: 'ping',
  command: ['ping', 'p'],
  description: 'Check latency',
  run: async (m, { conn, args, command }) => {
    const t0 = Date.now()
    await m.reply('Pong! ' + (Date.now() - t0) + 'ms')
  }
}
```

WhatsApp handler signature is `run(m, extra)` where `extra` holds `{ conn, sock, args, command, plugins }`. Message fields: `m.sender`, `m.chat`, `m.text`, `m.command`, `m.args`, `m.isCommand`, `m.quoted`, `m.reply()`, `m.react()`, `m.download()`. Watch all traffic with `wa.on('import', x => {})`.

### Telegram and Discord plugins

```javascript
// plugins/ping.js
export const telegram = {
  command: ['ping'],
  run: async ctx => ctx.reply('Pong!')
}

export const discord = {
  command: ['ping'],
  run: async interaction => interaction.reply('Pong!')
}
```

Aliases also work: `wa` for `whatsapp`, `tg` for `telegram`, `dc` for `discord`.

### Unified plugin with define

`define()` builds all six handlers (`whatsapp`, `telegram`, `discord`, `wa`, `tg`, `dc`) from one `run(ctx)` with per-user cooldown.

| Field | Meaning |
|---|---|
| `name` / `names` / `command` | trigger names (string or array) |
| `description` / `help` | shown in menu |
| `tags` / `category` | menu grouping |
| `use` | usage example string |
| `options` | slash-command options |
| `cooldown` | seconds per user |
| `run(ctx)` | unified handler |

`DefineContext`: `{ platform, text, args, named, user, reply, raw }`.

```javascript
const { define } = require('@hashanox/sdk/legacy')

const plugin = define({
  name: ['profile', 'me'],
  description: 'Show your profile',
  cooldown: 3,
  run: async ctx => ctx.reply(`Hi ${ctx.user.name} via ${ctx.platform}`)
})
module.exports = plugin
```

Cooldown is per `name:user`. When hit, the bot replies with the cooldown message and skips `run`.

### Gated plugin with defineBot

`defineBot()` keeps the same shape but adds permission gates and Discord slash-command mapping. Gates are plain data — the host checks them before calling `run()`.

| Field | Meaning |
|---|---|
| all `define()` fields | names, description, options, cooldown, run |
| `owner` / `rowner` | owner-only / real-owner-only |
| `premium` / `reg` / `limit` | premium users, registered users, usage limit |
| `group` / `admin` / `private` / `botAdmin` | group-only, admin-only, DM-only, needs bot admin |
| `example` / `use` / `wait` / `hidden` | usage text, wait flag, hide from menu |

```javascript
const { defineBot } = require('@hashanox/sdk/legacy')

module.exports = defineBot({
  name: ['ban'],
  description: 'Ban a member',
  owner: false,
  group: true,
  admin: true,
  botAdmin: true,
  run: async ctx => ctx.reply('Banned.')
})
```

## Runtime

Database + autosave + RAM guard in one call.

| Option | Meaning |
|---|---|
| `platforms` | `'whatsapp,telegram,discord'` or `'all'` |
| `whatsapp` | options passed to `Connection` |
| `telegramToken` / `telegram_token` | Telegram token |
| `discordToken` / `discord_token` | Discord token |
| `databaseUrl` | `null` = JSON, or `mongo://`, `redis://`, `mysql://`, `postgres://`, `sqlite://` |
| `databaseName` | collection or file prefix, default `'sdk'` |
| `saveInterval` | autosave ms, default `120000` |
| `ramLimit` | RSS bytes that trigger `onMemoryLimit` |
| `onEvent(platform, evt, data)` | one listener for every platform |
| `onMemoryLimit(rss)` | RAM guard callback |

```javascript
const { runtime } = require('@hashanox/sdk/legacy')

const bot = runtime.createRuntime({
  platforms: 'whatsapp,telegram,discord',
  whatsapp: { plugins_dir: './plugins', session_dir: './session' },
  telegramToken: '123456:ABCDEF',
  discordToken: 'YOUR_DISCORD_TOKEN',
  databaseUrl: null,
  databaseName: 'sdk',
  saveInterval: 120000,
  ramLimit: 805306368,
  onEvent: (platform, evt, x) => console.log(`[${platform}]`, x.message || x)
})

await bot.start()
await bot.stop()
```

`bot.start()` returns the runtime with `bot.whatsapp`, `bot.telegram`, `bot.discord`, and `bot.data` (`{ users, groups, chats, setting }`).

## Database Auth and Sessions

### Database

One API over JSON, SQLite, MongoDB, Redis, MySQL, and Postgres. Pick by URL scheme.

| URL | Backend | Needs |
|---|---|---|
| `null` | JSON file | nothing |
| `sqlite://./bot.db` | SQLite | `better-sqlite3` |
| `mongodb://...` / `mongodb+srv://...` | MongoDB | `mongodb` |
| `redis://...` | Redis | `ioredis` |
| `mysql://...` | MySQL | `mysql2` |
| `postgres://...` / `postgresql://...` | Postgres | `pg` |

```javascript
const { Database } = require('@hashanox/sdk/legacy')

const { database } = Database.create(null, 'sdk')
await database.save({ users: {} })
const data = await database.fetch()
```

For SQLite, MongoDB, Redis, MySQL and Postgres, `save()` is incremental after a
`fetch()`: only keys that changed or were removed are written (upserts/deletes)
instead of replacing the whole store. `PersistentStore` additionally coalesces
writes made while a save is in flight into a single follow-up snapshot. Like
the JSON driver, incremental saves assume a single writer per store/table.

### Auth state on any backend

| Helper | Function |
|---|---|
| `auth.createAuthState(url, name)` | `{ state, saveCreds }` on any DB |
| `auth.createFolderAuthState(folder)` | `{ state, saveCreds }` in Baileys' multi-file JSON layout (used by `session_dir` folders) |
| `auth.authUrl(protocol, target)` | build a DB URL from parts |

```javascript
const { auth } = require('@hashanox/sdk/legacy')

const handle = await auth.createAuthState('mongodb://localhost:27017', 'wa-session')
```

### Per-user session store

| Method | Function |
|---|---|
| `createSession(opts)` | `{ get, set, session, clear }` with defaults and save hook |
| `get(id)` | read one user state |
| `set(id, patch)` | merge and persist |
| `session(id)` | get or create with defaults |
| `clear(id)` | reset one user |

```javascript
const { session } = require('@hashanox/sdk/legacy')

const store = session.createSession({ defaults: { xp: 0 }, save: async (id, d) => db.save(id, d) })
await store.set(userId, { xp: 5 })
```

### Multi-bot sessions manager

| Method | Function |
|---|---|
| `createSessions(opts)` | manager over a directory |
| `loadAll()` | list known account ids |
| `info(id)` | `{ id, status, phoneNumber, updatedAt }` |
| `create(id, opts)` | start one more bot account |
| `stop(id)` | stop one account |
| `validateSession(dir)` | `{ valid, reason }` check |

Status values: `stopped`, `starting`, `online`, `offline`, `loggedOut`.

```javascript
const { sessions } = require('@hashanox/sdk/legacy')

const mgr = sessions.createSessions({ dir: './sessions' })
await mgr.create('bot1', { platform: 'whatsapp', pairing: { state: true, number: '62812xxxxxxx' } })
```

## Typed Models

`defineModel()` / `createModel()` (or `store.model()`) adds typed records on
top of `PersistentStore`:

```javascript
const { PersistentStore, defineModel, ModelValidationError } = require("@hashanox/sdk")

const store = await PersistentStore.open({ url: "./data/bot.json" })
const Users = defineModel({
  name: "users",
  store,
  defaults: { active: true },
  schema: {
    name: { type: "string", required: true },
    xp: { type: "number", default: 0, min: 0 },
    role: { type: "string", default: "user", enum: ["user", "admin"] },
    born: { type: "date" }
  }
})

Users.set("42", { name: "Ada", born: "2000-01-01" }) // validates + applies defaults
Users.patch("42", { xp: 10 })
Users.update("42", (u) => ({ ...u, xp: u.xp + 5 }))
Users.get("42")                    // clone of the record
Users.find((u) => u.role === "admin")
Users.filter((u) => u.xp >= 10)
Users.count() / Users.entries() / Users.list()
```

| Option / method | Notes |
|---|---|
| `schema` fields | `type` (`string`, `number`, `boolean`, `object`, `array`, `date`, `any`), `required`, `default`, `min`/`max` (number or string/array length), `enum`, `validate` |
| `defaults` / `validate` | Default object/factory and an optional whole-object validator |
| `ttlMs` / `set(id, value, { ttlMs })` | Per-record expiry; expired records are dropped lazily and by `prune()` |
| `version` / `migrate(value, from, to)` | Automatic in-place migration when reading older records |
| `scope(namespace)` | Separate namespace view (`Users.scope("group:123")`) that does not appear in the parent model's listings |
| `get/set/patch/update/delete/has/ttl/list/entries/find/filter/count/clear/prune` | Full record API; validation failures throw `ModelValidationError` with an `issues` array |
| `clock` | Optional `Clock` (e.g. `new FakeClock()`) used for TTL and timestamps |

Records are stored under `model:<name>:` with `{ __sdkModel: 1, version, value, createdAt, updatedAt, expiresAt? }`.
Scoped prefixes use `model:<name>[<namespace>]:`. Returned values are
defensive clones, so mutating them never mutates store state.

## Tools

### Text and menu

`Function` (also `Platform.core` and `sdk/text.ts`) formats per platform: bold on WhatsApp is `*Hi*`, on Telegram `<b>Hi</b>`, on Discord `**Hi**`.

| Helper | Function |
|---|---|
| `B(text, platform)` / `I()` / `Code()` / `Strike()` / `Link()` | platform-aware format |
| `Esc(text)` / `sanitize(text)` | escape markup |
| `splitSmart(text, len)` | split long text cleanly |
| `stripMd(text)` | remove markdown |
| `greeting(date)` | morning / afternoon / evening |
| `similarity(a, b)` | 0 to 1 string match |
| `role(level)` / `xpForLevel(n)` / `levelStats(xp)` | game levels |
| `toBytes(str)` / `getSize` / `formatSize` | size helpers |
| `mention` / `parseMention` | mention helpers |
| `toTime` / `toTimeShort` / `toDate` | time helpers |
| `matcher` / `ucword` / `delay` / `uuid` | misc helpers |
| `TG_TEXT_MAX` / `TG_CAPTION_MAX` / `TG_PHOTO_MAX` | Telegram limits |

```javascript
const { Function } = require('@hashanox/sdk/legacy')
const { menu } = require('@hashanox/sdk/tools')

Function.B('Hi', 'telegram')

const c = menu.collect(plugins, { hidden: ['main'] })
await m.reply(menu.renderText(c, { prefix: '.', header: 'Hi', footer: 'bot' }))
```

Menu API:

| Helper | Function |
|---|---|
| `collect(plugins, opts)` | group plugins by tags |
| `box(items, prefix)` | box-style list |
| `renderText(collected, opts)` | plain text menu |
| `renderSections(collected, opts)` | section array for buttons |
| `fillTemplate(text, vars)` | `{name}` placeholder fill |
| `paginate(items, page, perPage)` | slice a list |
| `renderPage(collected, opts)` / `pageId` / `parsePageId` / `pageKeyboard` | paged menu with buttons |

### I18n and scheduler

Built-in English and Indonesian strings: `cooldown`, `error`, `banned`, `expired`, `success`, `wrongCode`, `noPermission`.

| Helper | Function |
|---|---|
| `t(lang, key, vars)` | translate, `{s}` style placeholders |
| `addStrings(lang, dict)` | add or override strings |
| `schedule(name, cron, fn, opts)` | cron job with timezone |
| `stop(name)` / `list()` / `stopAll()` | manage jobs |

```javascript
const { i18n } = require('@hashanox/sdk/tools')
const { scheduler } = require('@hashanox/sdk')

i18n.t('id', 'cooldown', { s: 5 })
i18n.addStrings('id', { hello: 'Halo {name}' })
scheduler.schedule('backup', '0 */2 * * *', () => saveDb(), { timezone: 'Asia/Jakarta' })
```

### Cards

PNG cards rendered with sharp: `welcome`, `goodbye`, `rankCard`, `profileCard`, `levelUpCard`, `certificate`.

```javascript
const { cards } = require('@hashanox/sdk/tools')

await conn.sendMessage(chat, { image: await cards.welcome('Bo', 'Grup', 42), caption: 'Welcome!' })
await conn.sendMessage(chat, { image: await cards.rankCard({ name: 'Bo', level: 5, rank: 3, xp: 150, maxXp: 200 }) })
```

### AI rich messages

`AIRichBuilder` composes forwarded AI-style blocks, then sends them through a connected socket.

| Method | Function |
|---|---|
| `setTitle(t)` / `setFooter(f)` | header and footer |
| `addText(t)` / `addTip(t)` | text and tip block |
| `addCode(lang, code)` | highlighted code |
| `addTable(rows)` | table block |
| `addImage(src)` | image block |
| `addSuggest(s)` / `addProcess(t)` / `addSource(list)` | suggestions, process, sources |
| `build(opts)` | message object |
| `send(jid, opts)` | needs a bound client |
| `aiRichBuilderFromSpec(spec)` | build from a plain object |
| `extractInlineEntities(text)` | inline entity parser |
| `tokenizeAIRichCode(code, lang)` | code highlighter tokens |

```javascript
const { airich } = require('@hashanox/sdk/tools')

const b = new airich.AIRichBuilder()
b.setTitle('Demo').addText('Hello').addCode('javascript', 'const a = 1;')
await sock.sendMessage(chat, b.build({ forwarded: false }))
```

### Wizard

Multi-step question flow with timeout and per-user state.

```javascript
const { wizard } = require('@hashanox/sdk')

const quiz = new wizard.Wizard([{ prompt: 'Name?', key: 'name' }])
new wizard.WizardRunner(() => quiz, {
  send: async (id, text) => sock.sendMessage(id, { text }),
  onDone: async (id, data) => console.log(id, data),
  timeoutMs: 120000
})
```

### Anti delete

| Helper | Function |
|---|---|
| `watchAntiDelete(conn, fn)` | resend deleted WhatsApp messages |
| `watchAntiDeleteDiscord(client, fn)` | same for Discord |
| `trackFromSerialized(m)` | store one message manually |
| `AntiDeleteStore` | storage class |

```javascript
const { antidelete } = require('@hashanox/sdk/tools')

antidelete.watchAntiDelete(conn, d => conn.sendMessage(d.chat, { text: 'Deleted: ' + d.text }))
```

### Proxy

Honors `HTTPS_PROXY` and `NO_PROXY` env. Used by WhatsApp/Telegram/Discord
sessions (see Session options → Proxy), converter/sender fetches, and the
helpers below.

| Helper | Function |
|---|---|
| `getProxyUrl(opts)` | resolve proxy URL |
| `shouldProxy(url)` | false for NO_PROXY hosts |
| `proxyFetch(url, opts)` | fetch through proxy when needed (`timeoutMs` default 30000, `0` disables) |
| `fetchWithRetry(url, init, opts)` | fetch with timeout/retries on network errors, 408/429/5xx and `Retry-After` |
| `getProxyAgent()` / `createProxyAgent(url)` / `getFetchAgent(url)` | agents (`HttpsProxyAgent`, or `SocksProxyAgent` for `socks5://` when installed) |
| `getProxyDispatcher(url, opts)` | undici `ProxyAgent` dispatcher for `fetch`/Discord REST (undefined for SOCKS or NO_PROXY matches) |
| `fetchViaProxy(url, opts)` | Node `http`/`https` GET through the proxy (follows redirects; `timeoutMs` default 30000) |
| `parseNoProxy(list)` / `normalizeProxyUrl(url)` | parsing helpers |

```javascript
const { common } = require('@hashanox/sdk/legacy')
const proxy = common.proxy

proxy.getProxyUrl({ proxy: 'http://user:pass@host:8080' })
proxy.shouldProxy('https://api.telegram.org')
```

### Permission cooldown and queue

| Helper | Function |
|---|---|
| `getPermission(userId, opts)` | owner, premium, admin check |
| `isOwner(id)` / `isPremium(id)` / `isAdmin(id)` / `isBotAdmin(id)` | single checks |
| `Cooldown` / `SpamDetection` | rate limit classes |
| `Queue` | serial task queue |
| `isLink(text)` / `isVirtex(text)` / `extractLinks(text)` | anti-link and anti-virtex |
| `AntiDelete` | anti-delete class variant |
| `need(name)` / `freshRequire(path)` | optional deps and fresh loader |

```javascript
const { common } = require('@hashanox/sdk/legacy')
const permission = common.permission

if (!permission.isOwner(sender)) return m.reply('Owner only')
```

### Converter Exif and media

| Helper | Function |
|---|---|
| `toPTT(src, out)` | audio to voice note |
| `toAudio(src, out)` | extract audio |
| `toVideo(src, out)` | convert to video |
| `resize(buf, w, h)` | image resize (lazy `sharp`) |
| `Exif.writeExifImg/Webp/Vid` | sticker pack metadata |
| `Exif.imageToWebp(buf)` / `Exif.videoToWebp(buf)` | sticker convert |
| `Spam.check(text)` | spam score check |

Needs `ffmpeg` and `ffprobe` in PATH.

```javascript
const { toPTT, Exif } = require('@hashanox/sdk/legacy')

await toPTT('in.mp3', 'out.ogg')
await Exif.writeExifImg('in.webp', { packname: 'hashan', author: 'bot' })
```

## Broadcast Engine

Cross-platform broadcast with throttling, retries, opt-outs and per-recipient
results:

```javascript
const broadcast = bot.createBroadcast({
  ratePerSecond: 8,                       // default 5; 0 disables throttling
  maxRetries: 2,                          // default 2 (backoff = retryDelayMs * 2^(n-1), default 500ms)
  optOutFile: "./data/optouts.json",      // persist opt-outs across restarts
  stopOnError: false
})

broadcast.attach()   // listen to bot messages: "/stop", "/unsubscribe" or "stop" opts the chat out
broadcast.on("optout", ({ platform, chatId }) => console.log("opted out:", platform, chatId))

const result = await broadcast.broadcast(
  [
    { platform: "telegram", chatId: "123456", name: "Ada" },
    { platform: "discord", chatId: "987654", name: "Bob", accountId: "support" },
    { platform: "whatsapp", chatId: "628123@s.whatsapp.net", name: "Citra", vars: { plan: "pro" } }
  ],
  "Hi {name}, your {plan} plan is ready! Reply STOP to opt out.",
  { onProgress: (p) => console.log(p.index + 1, "/", p.total, p.result.status) }
)

console.log(result.sent, result.failed, result.skipped)
// result.results = [{ platform, chatId, sessionId, status: "sent"|"failed"|"skipped", attempts, messageId?, error?, reason? }]
```

- **Session resolution**: pass `sessionId` or `accountId`; otherwise the bot
  picks the single online session for that platform (skips with `no_session` /
  `ambiguous_session` when it cannot).
- **Templates**: `{name}`, `{chatId}`, `{platform}`, `{key}`, plus `vars` — or
  pass `{ render: (recipient) => content }` for full control, or
  `{ content: object }` for raw platform content.
- **Opt-outs**: `optOut(platform, chatId)`, `optIn(...)`,
  `isOptedOut(...)`, `getOptOuts()`; opted-out chats are skipped
  (`reason: "opted_out"`). `attach()` returns a detach function.
- **Dedupe**: duplicate `platform:chatId` recipients are dropped by default
  (`dedupe: false` to keep them).
- **Failures** never throw — inspect `result.results`; `attempts` counts the
  first try plus retries.
- **Concurrency**: `concurrency: 4` runs parallel workers while the rate limit
  is still enforced across all of them; results keep recipient order.
- **Per-platform rates**: `platformRateLimits: { telegram: 20, discord: 5 }`
  overrides the global rate for those platforms (e.g. Telegram allows ~30
  msg/s globally, Discord's channel limit is lower).
- **Resume after crash**: pass a `stateFile` (and `jobId` if you want to pin it)
  to checkpoint per-recipient results; call again with `resume: true` and the
  same `stateFile` to skip chats already delivered (they come back with
  `resumed: true`) and retry failures. `result.jobId` identifies the job.
- **Rich content**: pass a unified content object (possibly via
  `render: (recipient) => ({ image, caption: "Hi " + recipient.name })`) for
  media/button broadcasts — see [Unified rich content](#unified-rich-content).
  String templates still work: `"Hi {name}"`, `{chatId}`, `{platform}`, `{key}`.
- **Storage errors**: unreadable or unwritable opt-out/checkpoint files emit
  `storage:error`, call the `onStorageError(error, { kind, action, file })`
  option and `logger.warn` instead of failing silently; the broadcast still
  completes.

```javascript
const result = await broadcast.broadcast(recipients, "Hi {name}!", {
  concurrency: 4,
  platformRateLimits: { telegram: 20, discord: 5 },
  stateFile: "./data/broadcast-job.json",
  resume: true,               // continues a previous run if the file exists
  logger: bot.logger
})
```

`createBroadcastEngine(bot, opts)` and the `BroadcastEngine` class are exported
for use without a full `HashanBot`.

## Testing (in-memory harness)

`createTestBot()` gives you a real `HashanBot` wired to in-memory adapters — no
tokens, no network, no session files left behind:

```javascript
const { createTestBot } = require("@hashanox/sdk")

const tb = await createTestBot({ prefix: "!", owners: ["owner-1"] })

tb.command("ping", { execute: (ctx) => ctx.reply("Pong!") })
tb.command("slow", {
  async execute(ctx) {
    await ctx.typing()
    await ctx.reply("step 1")
    await ctx.edit("step 2")
  }
})

const res = await tb.send("!ping", { platform: "telegram", chatId: "c1", userId: "u1", userName: "Ada" })
res.matched                                  // true
tb.lastReply().text                          // "Pong!"
tb.outboxFor({ kind: "edit" })[0].targetId   // id of the reply it edited

await tb.send("!slow", { platform: "discord", chatId: "d1" })
tb.outboxFor({ chatId: "d1" }).map((r) => r.kind) // ["typing", "reply", "edit"]

// Slash-style pre-parsed command
await tb.send({ text: "/ping", command: { name: "ping", args: [] } })

await tb.close()
```

`TestBot` API:

| Member | Description |
|---|---|
| `tb.send(textOrInput, overrides?)` | Simulate an incoming message; runs it through `bot.dispatch()` and returns `{ matched, result, error, message }` |
| `tb.command(name, def, category?)` | Register a command (same options as `bot.commands.register`) |
| `tb.outbox` / `tb.outboxFor(filter)` | All outgoing actions recorded (`kind`: `send`, `reply`, `edit`, `delete`, `react`, `typing`, `read`, `forward`) |
| `tb.lastReply(chatId?)` / `tb.replies(chatId?)` | Last / all reply+send records (`text`, `content`, `chatId`, `platform`, `targetId`, ...) |
| `tb.adapters` | The per-platform `MemoryAdapter` instances |
| `tb.bot` | The underlying `HashanBot` (register categories, load command dirs, events, ...) |
| `tb.clearOutbox()` / `tb.close()` | Reset recorded actions / shut down + remove temp dir |

Options: `{ prefix, owners, commands: { dir }, platforms: ["telegram"], accountId: "test", ... }`
— `platforms` defaults to all three. Lower-level `MemoryAdapter` /
`createMemoryAdapter(platform)` expose `buildIncoming()`, `inject()` (emits a
`message` event) and `connect()` for custom tests. `MemoryAdapter` also has
`buildInteraction()` / `injectInteraction()`, and `tb.interaction({ kind, id, values?, fields? })`
dispatches a simulated interaction through `bot.interactions`.

### Record/replay, fake clock, webhooks and snapshots

```javascript
const {
  createRecorder, replayScenario, saveScenario,
  FakeClock, WebhookSimulator, createDiscordKeyPair,
  snapshot, assertSnapshot, runAdapterContract
} = require("@hashanox/sdk")

// Record normalized incoming messages + interactions from a live bot/adapter
const recorder = createRecorder(bot, { name: "checkout-flow" })
// ... bot receives messages/interactions ...
const scenario = recorder.stop()          // or await recorder.save("./fixtures/flow.json")
const replayed = await replayScenario(scenario, {
  setup: (tb) => { tb.command("ping", { execute: () => "pong" }) }
})
replayed.steps                            // [{ event, matched, result, error }, ...]
replayed.bot.replies()                    // inspect the replay outbox

// Deterministic time for cooldowns, wizard expiry, scheduler ticks and model TTL
const clock = new FakeClock(1_700_000_000_000)
const restore = clock.install()
clock.tick(60_000)
restore()                                  // always restore

// Simulate signed Discord interactions / Telegram updates against a bot or adapter
const keys = createDiscordKeyPair()
const sim = new WebhookSimulator(bot, { keys })
await sim.telegram("main", { update_id: 1, message: { /* ... */ } }, { secret: "s3cret" })
await sim.discord("main", { type: 1 })

// Deterministic snapshots (sorted keys, dates, hashed buffers)
const snap = snapshot({ b: 1, a: new Date("2026-01-01T00:00:00Z") })
assertSnapshot({ b: 1, a: new Date("2026-01-01T00:00:00Z") }, snap)
snapshotContent({ markdown: "**hi**", buttons: [{ text: "Go", id: "go" }] }, "telegram")

// Structural/action checks usable across adapters
const report = await runAdapterContract(createMemoryAdapter("telegram"))
assert.equal(report.ok, true)
```

| Helper | Purpose |
|---|---|
| `ScenarioRecorder` / `createRecorder(source, opts)` | Record `message` + `interaction` events from `HashanBot`, `TestBot` or an adapter into a JSON-safe `Scenario` (`{ version: 1, recordedAt, durationMs, events }`) |
| `replayScenario` / `replayScenarioFile` | Replay a scenario into a fresh or supplied `TestBot`; `setup(tb)` registers commands/routes first |
| `saveScenario` / `loadScenario` / `serializeScenario` | Persist/load scenario fixtures |
| `FakeClock` / `systemClock` | Virtual time with `tick()`, `runAll()`, and `install()/uninstall()` global timer + `Date.now` replacement |
| `WebhookSimulator` / `createWebhookSimulator` | Dispatch Telegram, Discord (Ed25519-signed, fresh timestamp) and custom webhook requests to `handleWebhookRequest()`, `handleRequest()` or `handleWebhook()` |
| `createDiscordKeyPair` / `signDiscordInteraction` / `telegramWebhookRequest` / `customWebhookRequest` / `createTelegramUpdate` | Low-level request builders |
| `snapshot` / `snapshotContent` / `assertSnapshot` | Deterministic snapshots for cards, menus, formatted messages and outbox data |
| `runAdapterContract` / `assertAdapterContract` | Contract checks for adapter shape/capabilities and unified message actions |

## Scaffolding CLI

Generate a ready-to-run bot project in seconds:

```bash
npx @hashanox/sdk create-hashan-bot my-bot --platforms telegram,discord --prefix "!"
# or from a checkout:
node bin/create-hashan-bot.js my-bot
```

| Flag | Description |
|---|---|
| `--platforms <list>` | `telegram,discord,whatsapp` (default: all) |
| `--prefix <p>` | Command prefix (default `!`) |
| `--yes`, `-y` | Accept defaults, no prompts |
| `--no-install` | Skip `npm install` |
| `--no-git` | Skip `git init` |
| `--force` | Write into a non-empty directory |
| `--help` / `--version` | Usage / version |

The generated project includes `src/index.js` (wired for the platforms you
picked), `src/commands/` (general + owner-only demo commands using the unified
actions), `.env.example`, session directory handling, and a
`test/bot.test.mjs` that uses `createTestBot` so `npm test` works before you
add any tokens. Prompts only run on a TTY; in scripts the CLI behaves like
`--yes`.

## Command Sync

See [Command sync](#command-sync) under commands: `bot.syncCommands(opts?)` /
`bot.commands.sync(opts)` pushes your registry to Telegram (`setMyCommands`) and
Discord (application or guild slash commands), and Discord gateway slash/component
interactions are dispatched through the same command registry.

## Session Encryption

Session data can be encrypted at rest (AES-256-GCM, key derived with scrypt):

```javascript
process.env.SDK_SESSION_KEY = "a-long-random-passphrase"
const bot = createBot()                       // env key is picked up automatically
// or explicitly:
const bot2 = createBot({ sessions: { dir: "./sessions", encryption: { key: "..." } } })
// or disabled: encryption: false (even if SDK_SESSION_KEY is set)
```

What gets encrypted when a key is configured:

- **`session.json`** per session — bot tokens, webhook secrets, prefixes etc.
  (`mode: "webhook"` and `botInfo` are now persisted too, so webhook sessions
  recover after a restart.)
- **WhatsApp auth state** — stored as a single encrypted `auth.enc.json`
  (via `createAuthState(..., { key })`) instead of plaintext `creds.json`.
- Files keep `0600` permissions. Reading encrypted data with the wrong or
  missing key never wipes it: recovery simply skips undecryptable sessions, and
  auth state throws a clear "encrypted / wrong key" error.

`createAuthState(url, name, { key })` also works standalone with any Database
backend (JSON, SQLite, Redis, MySQL, Postgres, Mongo). Low-level helpers:
`encryptString`, `decryptString`, `encryptJSON`, `decryptJSON`, `isEncrypted`,
`resolveEncryptionKey`.

> Keep the key safe and stable: data encrypted with one key cannot be read with
> another, and there is no recovery path if it is lost.

## Persistent Wizard & Scheduler

Both the wizard runner and the cron scheduler keep their state in memory by
default. Attach a `PersistentStore` (JSON file or any `Database` URL) to make
them survive restarts.

### Persistent wizard

```javascript
const { PersistentStore, wizard } = require("@hashanox/sdk")

const store = await PersistentStore.open({ url: "./data/wizards.json" })

const runner = new wizard.WizardRunner(() => new wizard.Wizard(steps), {
  send: (key, text) => sendToChat(key, text),
  onDone: async (key, data) => saveProfile(key, data),
  store,                       // progress saved after every step
  maxAgeMs: 24 * 60 * 60 * 1000 // stale wizards are discarded (0 = never)
})

await runner.start("telegram:12345")
// ... after a restart, a brand-new runner with the same store resumes:
// runner.handle("telegram:12345", "answer") continues where it left off
```

`Wizard` gained `snapshot()` / `restore(state)`. `WizardRunner.active(key)`
also checks the store (honouring `maxAgeMs`), `handle()` lazily rehydrates the
wizard, and `cancel()`/completion delete the stored entry.

### Persistent scheduler

```javascript
const scheduler = require("@hashanox/sdk").scheduler

scheduler.registerHandler("daily-report", runDailyReport)   // handlers can't be serialized
const sched = await scheduler.createScheduler({ store: { url: "./data/scheduler.json" } })
// ^ attaches the store and re-schedules persisted jobs whose handler is registered:
//   { restored: ["daily-report"], missing: [] }

sched.schedule("daily-report", "0 9 * * *", undefined, { timezone: "Asia/Colombo" })
// ^ metadata { expr, timezone } persisted; pass fn to set/replace the handler inline

scheduler.stop("daily-report")     // stops + removes persisted metadata
scheduler.stopAll({ persist: false }) // stop in memory only (for controlled restarts)
```

Persisted jobs whose handler is not registered are reported in `missing` and
kept in the store so you can register the handler and restore later. Module
helpers (`attachStore`, `detachStore`, `useStore`, `restore`, `persisted`,
`list`, `stopAll`) are exported for manual control.

Job failures (including synchronous throws) are never silently dropped: pass
`onError: (error, name) => ...` to `schedule()`, or a module-wide reporter with
`scheduler.setErrorHandler(fn)`. Without one, failures are logged to stderr.

## Observability & Health

### Structured logging

```javascript
const bot = createBot({ logLevel: "info" })   // console logger
// or bring your own sink:
const logs = []
const bot2 = createBot({
  logger: createLogger({ level: "debug", sink: (record) => logs.push(record) })
})
```

`Logger` (`createLogger`, `silentLogger`) supports `error` / `warn` / `info` /
`debug` / `silent`, `.child(bindings)` for scoped loggers, and pluggable sinks
(JSON records with `level`, `time`, `msg`, bindings + meta). The bot logs
session lifecycle events, message receipts (debug), command executions with
duration, failures and webhook server startup. `bot.logger` is exposed, and
`bot.createBroadcast()` passes it to the broadcast engine.

### Health and metrics

```javascript
const health = bot.health()
// {
//   ok, status: "idle" | "running" | "degraded", version, startedAt, uptimeMs,
//   sessions: { total, online, byStatus, list },
//   commands: { total, categories },
//   webhook: { listening },
//   memory: { rss, heapUsed, heapTotal },
//   metrics: { messagesReceived, commandsExecuted, commandErrors, unknownCommands, webhookRequests, errors }
// }

const metrics = bot.metrics()
// { messagesReceived, commandsExecuted, commandErrors, unknownCommands,
//   webhookRequests, errors, uptimeMs }
```

- Every matched command emits `command:duration` (`{ command, resolved, platform, sessionId, durationMs }`)
  and includes `durationMs` on the `command`, `command:executed` and
  `command:error` events.
- The webhook server exposes `GET {basePath}/health` (sessions + `health` +
  `metrics`) and `GET {basePath}/metrics` (flat counters) alongside the existing
  routes — handy for uptime checks and dashboards. Full payloads require
  `monitoringToken` (Bearer or `X-Monitoring-Token`) unless
  `allowPublicMonitoring: true` is set; without either, `/health` is a minimal
  `{ ok: true }` probe and `/metrics` is hidden.

## Configuration

`loadConfig()` reads `config.json` in the working directory:

| Key | Description | Env fallback |
|---|---|---|
| `pairing_number` | WA pairing number, no `+` | `BOT_NUMBER`, `PAIRING_CODE` |
| `pairing_code` | WA pairing code | `PAIRING_CODE` |
| `telegram_token` | BotFather token | `TELEGRAM_TOKEN` |
| `discord_token` | Developer Portal token | `DISCORD_TOKEN` |
| `prefix` | WA prefix, default `.` | `BOT_PREFIX` |

```javascript
const { loadConfig } = require('@hashanox/sdk/legacy')

const cfg = loadConfig()
console.log(cfg.prefix)
```

Other env vars used by the SDK: `HTTPS_PROXY`, `NO_PROXY`, `VOIP_ENGINE`, `VOIP_FFPROBE`, `VOIP_LOG`, `VOIP_TMPDIR`.

## Project Structure

```
index.ts          package entry (re-exports lib/index.ts)
lib/index.ts      modern root entry (re-exports sdk/index.ts)
lib/              shared engine used by modern + legacy: auth, connection, database, serialize
sdk/index.ts      modern API barrel (createBot, SessionManager, commands, content, parity helpers, ...)
sdk/adapters/     whatsapp, telegram, discord adapters (lazy-loaded; media download, admin checks)
sdk/commands/     CommandRegistry, CommandLoader, defineCommand, options/gates, platform sync
sdk/              bot, session-manager, session-types, message, actions, content, format
sdk/              webhook, broadcast, testing, store, crypto, logger, scheduler, wizard, config
sdk/features.ts   lazy facades (whatsapp, senders, telegram, discord, converter, tools, ...)
sdk/whatsapp.ts   shared WhatsApp socket toolbox
sdk/common/       converter, proxy, filetype, cooldown, permission, anti, queue
sdk/              core, text, utils, menu, i18n, spam, exif, senders, telegram, discord, voip helpers
legacy/index.ts   v1 compatibility layer (old root surface, drop-in migration)
legacy/           Platform, runtime, define, sessions, session, function + re-export shims
tools/index.ts    optional tools entry (cards, verify, airich, antidelete, buttons, voice, discordVoice)
bin/              create-hashan-bot scaffolding CLI
templates/        project templates used by the CLI
dist/             build output (gitignored): cjs (require) + esm (import)
test/             node:test suites run after build
```

## Troubleshooting

| Symptom | Fix |
|---|---|
| Missing `grammy` / `discord.js` | install only for platforms you use |
| QR never shows | delete `session_dir`, restart |
| Logged out loop | delete `session_dir`, scan again |
| Plugin not loading | `node --check`, ensure `module.exports`, `.js` extension |
| Plugin syntax error in log | fix the file, chokidar reloads it |
| Discord `interaction failed` | call `thinking()` / `deferReply()` first for work over 3s |
| No Discord voice | `join()` then `play()` after connect, `ffmpeg` in PATH |
| grammy 409 conflict | stop the other instance polling the same token |
| Buttons do not render | needs the `baileys_helper` dep |
| `VOIP engine is not configured` | set `opts.engineFile` or `VOIP_ENGINE` |
| Rich HTML must stay forwarded | forwarded envelope is required for render, cannot disable |
| Poll votes look empty | votes arrive via `messages.update`, use `watchPoll` |
| Tapped button id is null | only `quick_reply` and `single_select` return ids |
| Discord bot receives no messages | enable **Message Content** (and Server Members) privileged intents in the Developer Portal |
| Telegram `409 Conflict` / polling error | another process is polling the same token |
| Commands not firing | check `bot.commands.getPrefix()`, the session's `prefix`, and that `bot.commands.load()` ran |
| Session recover does nothing for Telegram/Discord | the token is saved in `<session dir>/session.json` — add sessions via `bot.*.add()` so it is written |

## TypeScript

Sources are TypeScript compiled with `strict: true`, and the package ships both module systems plus declarations.

Bot events are typed through `BotEvents` — `bot.on("message", msg => ...)`,
`bot.on("command:executed", e => ...)`, `bot.on("command:duration", e => ...)`
and `bot.once("error", err => ...)` all infer their payloads; custom/unknown
event names still work through an untyped fallback overload. `bot.health()`
returns `BotHealth`.

```javascript
const { Platform } = require('@hashanox/sdk/legacy')
```

```typescript
import { createBot, type IncomingMessage, type BotHealth } from '@hashanox/sdk'
import { Platform, DiscordVoice, callFor } from '@hashanox/sdk/legacy'
import type { PlatformOptions, ButtonInput, HtmlOptions } from '@hashanox/sdk/legacy'
```

```bash
npm run build # build:cjs -> dist/cjs, build:esm -> dist/esm
npm run typecheck # tsc --noEmit
npm test # build then node --test "test/*.test.mjs"
```

```javascript
// Modern root
const { createBot, formatMarkdown, createTestBot } = require('@hashanox/sdk')
// Legacy helpers
const { Platform, Cooldown, resize, texted, reply, media, smsg } = require('@hashanox/sdk/legacy')
// Optional tools
const { Queue, AIRichBuilder } = require('@hashanox/sdk/tools')
```

Deep imports are still available for development: `@hashanox/sdk/legacy/*`,
`@hashanox/sdk/tools/*`, `@hashanox/sdk/sdk/*`, `@hashanox/sdk/lib/*`.

## Development

See [CONTRIBUTING.md](./CONTRIBUTING.md) for the full guide. Quick reference:

| Command | What it does |
|---|---|
| `npm run build` | Compile CJS + ESM + declarations into `dist/` |
| `npm run typecheck` | Strict TypeScript check (`tsc --noEmit`) |
| `npm run lint` / `npm run lint:fix` | ESLint over `sdk/`, `lib/`, `legacy/`, `tools/`, `test/`, `bin/` |
| `npm run format` / `npm run format:check` | Prettier for maintained sources (`sdk/`, `lib/`, `legacy/`, `tools/`, `test/`, `bin/`) |
| `npm test` | Build + all tests (`node --test`) |
| `npm run test:coverage` | Tests + coverage gate for `dist/cjs/sdk` and `dist/cjs/lib` (lines ≥ 80%, functions ≥ 78%, branches ≥ 68%) |
| `npm run verify` | lint + format check + typecheck + coverage — what CI runs |

CI ([`.github/workflows/ci.yml`](./.github/workflows/ci.yml)) runs lint, format
check, typecheck, build and tests on Node 22 and 24, plus the coverage gate on
Node 22. Releases are tag-driven (`v*`) via
[`.github/workflows/publish.yml`](./.github/workflows/publish.yml), which
publishes with the `NPM_TOKEN` repository secret when configured or falls back
to npm trusted publishing (OIDC). CodeQL scanning runs on pushes, pull requests
and weekly, and Dependency Review checks dependency changes on pull requests.
Dependabot watches npm and GitHub Actions. See
[CHANGELOG.md](./CHANGELOG.md) for release history and
[SECURITY.md](./SECURITY.md) for vulnerability reporting and security notes.

## Limitations

- `define()` only gates per-user `cooldown` — for full permission gates (`owner`, `group`, `admin`, `premium`, `reg`, `limit`) use `defineBot()`.
- Telegram and WhatsApp sessions honor `proxy` and `HTTPS_PROXY`/`NO_PROXY`; Discord REST/fetch traffic uses the proxy (gateway WebSocket cannot, and SOCKS is unsupported for Discord).
- Types: compiled with `strict: true`; WhatsApp raw payloads are still largely `any`/`unknown` — validate at runtime.
