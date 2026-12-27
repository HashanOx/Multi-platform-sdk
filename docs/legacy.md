# Legacy API and the v2 consolidation

In v2 the package is split into three import surfaces:

| Import | What it is | Status |
|---|---|---|
| `@hashanox/sdk` | Modern API: `createBot`/`HashanBot`, `SessionManager`, command registry/loader/sync, unified content/actions/markdown, webhooks, broadcast, test harness, `PersistentStore`, crypto, logger, `wizard`, `scheduler` | Supported |
| `@hashanox/sdk/legacy` | The v1 API: `Platform`, `define`/`defineBot`, `runtime`, `sessions`, `session`, `senders`, `telegram`/`discord` helper modules, `core`, `text`, WhatsApp helpers, `Function`, `Exif`, `Spam`, `Database`, `auth`, `callFor`/`VoiceCall`, plugin support. Re-exports the modern API and `tools` so it is a drop-in replacement for the v1 root | Deprecated (bug fixes only) |
| `@hashanox/sdk/tools` | Optional tools: `cards`, `verify`, `i18n`, `voice`, `discordVoice`, `airich`, `antidelete`, `buttons`, `menu`, `common.anti`, `common.queue` | Supported |

The modern root does **not** load any legacy module, tool module, or platform
SDK (`baileys`, `grammy`, `discord.js`, `sharp`) on import. Adapters are
lazy-loaded by `SessionManager`; tools and v1 helper namespaces load only when a
lazy facade is accessed.

**v2.1 parity:** `@hashanox/sdk` now has modern equivalents for most v1 features —
`defineCommand`, command options/gates, plugin-file loading in `CommandLoader`,
`syncCommandsOnStart`, `installShutdownHandlers`, `watchMemory`, incoming
`media`/`download()`, WhatsApp group/call/poll/rich-send adapter methods,
Telegram poll/callback/profile/file helpers, Discord embeds + admin checks, flat
utility helpers, and lazy `whatsapp`/`senders`/`telegram`/`discord`/tool
facades. Prefer those for new code; use `@hashanox/sdk/legacy` only for exact v1
behavior (`Platform`, `runtime`, `defineBot` globals/DB hooks, legacy config
loading, `Sessions`/`createSession`, `smsg`/`serializeM`, `Function`).

## Migrating a v1 import

```javascript
// v1
const {
  Platform, runtime, define, menu, cards, verify,
  Database, Function, callFor, senders, Cooldown
} = require('@hashanox/sdk')

// v2 — pick the right surface
const { createBot, SessionManager, formatMarkdown } = require('@hashanox/sdk')
const { Platform, runtime, define, Database, Function, callFor, senders } = require('@hashanox/sdk/legacy')
const { cards, verify, menu } = require('@hashanox/sdk/tools')
```

If you are porting a big v1 codebase and want to do it in one step, change the
import path only:

```javascript
const sdk = require('@hashanox/sdk/legacy')
```

`@hashanox/sdk/legacy` re-exports everything the v1 root exported (legacy API,
tools, the old `sdk` namespace used for `Platform.*` helpers, and the modern
API). The old `Platform.*` static attachments (`Platform.whatsapp`,
`Platform.telegram`, `Platform.discord`, `Platform.menu`, `Platform.common`,
...) are attached by that entry only; the modern root does not define them.

## Breaking changes in v2

1. **Root is modern-only.** `Platform`, `define`, `defineBot`, `runtime`,
   `sessions`, `session`, `senders`, `Database`, `Function`, `Exif`, `Spam`,
   `callFor`, `VoiceCall`, `Config`, `loadConfig`, `auth`, the WhatsApp/TG/DC
   helper namespaces and the tools are no longer exported from `@hashanox/sdk`.
   Import them from `@hashanox/sdk/legacy` (or `@hashanox/sdk/tools` for tools).
2. **Root has no import-time side effects.** The legacy entry still loads
   `dotenv/config` in non-production and registers the global
   `unhandledRejection` logger; the modern root does neither. `Config`
   (`loadConfig()` evaluated at import) exists only in the legacy entry; use
   `createBot` options / environment variables with the modern API.
3. **Default legacy session directories changed** so v1 and v2 bots on the same
   machine cannot overwrite each other:
   - `Platform` / `Connection` default: `./session` → `./session-legacy`
   - `Sessions` default: `./sessions` → `./sessions-legacy`
   - Modern `createBot`/`SessionManager` keeps `./sessions` with the
     `<platform>/<accountId>/session.json` layout.
4. **Plugins are legacy-only.** The file-per-command plugin system
   (`plugins_dir`, `module.exports = { name, run }`, `define()`, `defineBot()`)
   lives in `@hashanox/sdk/legacy`. The modern equivalent is a category file
   loaded by `CommandLoader`:
   ```javascript
   // commands/general.js
   module.exports = {
     category: 'general',
     commands: [{ name: 'ping', description: 'Pong', async execute(ctx) { await ctx.reply('Pong!') } }]
   }
   ```
5. **Deep imports.** `@hashanox/sdk/lib/voip` is now `@hashanox/sdk/legacy/voip`.
   `@hashanox/sdk/legacy/*`, `@hashanox/sdk/tools/*`, `@hashanox/sdk/sdk/*` and
   `@hashanox/sdk/lib/*` remain available.
6. **Version 2.0.0** — majors track breaking changes; see `CHANGELOG.md`.

## v1 quick start (kept for reference)

### WhatsApp

```javascript
const { Platform } = require('@hashanox/sdk/legacy')

const wa = new Platform({
  platform: 'whatsapp',
  plugins_dir: './plugins',
  session_dir: './session-legacy',
  online: true,
  presence: true
})

wa.on('ready', x => console.log(x.message))
wa.on('error', x => console.error(x.message))
wa.start()
```

Pairing code instead of QR:

```javascript
const wa = new Platform({
  platform: 'whatsapp',
  session_dir: './session-legacy',
  pairing: { state: true, number: '6281234567890' }
})
wa.start()
```

### Telegram

```javascript
const { Platform } = require('@hashanox/sdk/legacy')

const api = new Platform({ platform: 'telegram', telegram_token: '123456:ABCDEF' })
await api.startTelegram()
```

### Discord

```javascript
const { Platform } = require('@hashanox/sdk/legacy')

const api = new Platform({ platform: 'discord', discord_token: 'YOUR_DISCORD_TOKEN' })
await api.startDiscord()
```

### All platforms (`runtime`)

```javascript
const { runtime } = require('@hashanox/sdk/legacy')

const bot = runtime.createRuntime({
  platforms: 'whatsapp,telegram,discord',
  whatsapp: { plugins_dir: './plugins', session_dir: './session-legacy' },
  telegramToken: '123456:ABCDEF',
  discordToken: 'YOUR_DISCORD_TOKEN'
})

await bot.start()
```

## What to use instead of the legacy API

| Legacy | Modern replacement |
|---|---|
| `new Platform(...)` + `plugins_dir` | `createBot({ commands: { dir } })` + `bot.*Add()` + `bot.start()` |
| `runtime.createRuntime(...)` | `createBot(...)` with one session per platform; `bot.start()` starts all |
| `define()` / `defineBot()` plugin files | `defineCommand()` + `CommandRegistry` (or keep the files: `CommandLoader` loads v1 plugin shapes too) |
| `sessions` multi-account manager | `bot.session` (`SessionManager`) or `createSessionManager()` |
| `Platform` send helpers | `ctx.reply` / `ctx.edit` / `ctx.typing` / `ctx.read` / `ctx.forward` and unified content objects (now with `embed`) |
| `Platform` group/call/poll/cache methods | WhatsApp adapter methods (`promote`/`demote`, `groupMetadata`, `rejectCall`, `watchCalls`, `watchPoll`, `getCachedMessage`, …) |
| Telegram helpers (`sendVote`, `answerTap`, `setBio`, …) | Telegram adapter methods (`sendVote`, `answerCallback`, `setBio`, `setName`, `setShortDescription`, `deleteReaction`, `downloadFile`) + lazy `telegram` namespace |
| Discord helpers/builders | Unified content `embed`, adapter `clientInstance`/`isBotAdmin`, lazy `discord`/`discordVoice` namespaces |
| WhatsApp raw socket helpers | Lazy `whatsapp`/`senders` namespaces from `@hashanox/sdk` (or adapter methods); legacy `whatsapp` namespace still works |
| `runtime` RAM watchdog | `bot.watchMemory({ limitMb, onLimit })`; global shutdown → `bot.installShutdownHandlers()` |
| Incoming media download (`fetchFile`, `download`, `downloadAndSaveMediaMessage`) | `msg.media` / `ctx.media` + `await msg.download()` (all platforms); `telegram.downloadFile` |
| `auth` / `Database` | Still usable from `@hashanox/sdk/legacy`; `PersistentStore` (`@hashanox/sdk`) wraps the same database drivers for app state |
| `cards`, `verify`, `i18n`, `voice`, `airich`, `antidelete`, `buttons`, `menu` | `@hashanox/sdk/tools` (`cards`, `verify`, `i18n`, ...) |
| `wizard` / `scheduler` | Already modern — import from `@hashanox/sdk` (`wizard`, `scheduler` namespaces) |
| `core`, `text`, `menu`, `i18n`, `anti`/`queue`/permission, `Spam`, `Exif`, `voip` | Flat helpers/namespaces exported from `@hashanox/sdk` (or lazy `exif`/`voip` facades) |

Legacy modules are kept working and tested, but new features land on the modern
API only. In v2.1 the shared implementations of many helpers moved into `sdk/`
and `legacy/*` re-exports them, so both entries stay behaviorally identical.
