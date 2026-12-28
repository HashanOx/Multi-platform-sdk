# Project notes

- **Do not use sub agents.** Handle all work directly in this session.

## Test environment
`node_modules` is installed in this environment (Node 22). `npm run build` compiles CJS + ESM into `dist/`, `npm run typecheck` runs `tsc --noEmit`, and `npm run test:only` runs `node --test "test/*.test.mjs"` against the built output. `npm test` runs build + tests together.

## Stack
TypeScript SDK; build: `npm run build`; tests: `node --test "test/*.test.mjs"` after a successful build.

## New files (this session)
- `sdk/session-types.ts` — SessionPlatform, SessionStatus, SessionInfo, qualifySessionId, parseSessionId, validateAccountId, VALID_TRANSITIONS, isValidTransition
- `sdk/adapters/base.ts` — BaseAdapter with lifecycle state management
- `sdk/adapters/whatsapp.ts` — WhatsApp adapter wrapping lib/connection.js Connection
- `sdk/adapters/telegram.ts` — Telegram adapter wrapping grammy Bot
- `sdk/adapters/discord.ts` — Discord adapter wrapping discord.js Client
- `sdk/session-manager.ts` — SessionManager: multi-session lifecycle, recovery, shutdown
- `sdk/bot.ts` — HashanBot / createBot: unified developer-facing API
- `sdk/commands/types.ts` — CommandContext, CommandDefinition, CommandCategory types
- `sdk/commands/registry.ts` — CommandRegistry: registration, middleware, cooldowns, permissions
- `sdk/commands/loader.ts` — CommandLoader: dynamic category file loading
- `sdk/commands/index.ts` — Command system exports
- `commands/*.js` — Example command categories (general, admin, owner, group, media, download, utility)
- `test/session-manager.test.mjs` — Session manager tests
- `test/commands.test.mjs` — Command system tests
- `test/adapters.test.mjs` — Platform adapter tests
- `test/bot.test.mjs` — Bot-level integration tests

## Fixed files
- `sdk/sessions.ts` — Fixed invalid `throw;` syntax (now `throw e instanceof SessionError ? e : new SessionError(...)`)
- `sdk/index.ts` — Added exports for SessionManager, HashanBot, CommandRegistry, CommandLoader, and new types
- `sdk/session-manager.ts` — Removed invalid VALID_TRANSITIONS check in recover()
- `lib/index.ts` — Added missing imports: `Platform` from `../sdk/platform-class.js`, `DiscordVoice` from `../sdk/discordVoice.js`, `loadConfig` from `../sdk/config.js` (were referenced but not imported, causing compile errors)
- `sdk/adapters/whatsapp.ts` — Stored `opts` as `this.opts` in constructor; `initialize()` referenced `opts` directly causing a `ReferenceError` at runtime
- `sdk/session-types.ts` — `validateAccountId()` now rejects `.` and `..` to prevent path traversal via `sessionPath()`

## Build
`npm run build` = `tsc -p tsconfig.cjs.json` + `tsc -p tsconfig.esm.json` + writes `dist/esm/package.json`
`npm run typecheck` = `tsc --noEmit -p tsconfig.cjs.json`

## Tests
`node --test "test/*.test.mjs"` — requires `dist/cjs/` to be built first.

## Later additions
- `sdk/message.ts` — normalized `IncomingMessage`, `textOf`, `chatTypeOf`
- Adapters now emit normalized `message` events; Telegram uses `bot.init()` + background polling; Discord listens for `clientReady` + `messageCreate`
- `sdk/session-manager.ts` — forwards messages, persists `session.json` metadata per session, recover works for Telegram/Discord, destroy removes session dir
- `sdk/commands/registry.ts` — `parse`, `getHelp`, `unregisterCategory`, per-command middleware, cooldowns in seconds
- `sdk/commands/loader.ts` — absolute dir, idempotent `load`, `reload`, `setDir`, ESM-safe chokidar
- `sdk/bot.ts` — message → command dispatch, `bot.whatsapp/telegram/discord` handles, `sessions.directory` + `commands.prefix` aliases
- `sdk/loader.ts` — `freshRequire` clears cache under ESM so reloads pick up edits
- `examples/` — runnable per-platform and multi-platform examples
- `test/dispatch.test.mjs` — dispatch, parse, reload, nested bot API tests

## Audit fixes (bug pass)
- `sdk/adapters/*` — normalized `message` events on all platforms; Discord listens to `clientReady`; Telegram uses `init()` + background polling; safe error emits; adapters reset clients on disconnect so restart works; `awaiting_auth` on QR/pairing.
- `sdk/session-manager.ts` — correct mutex (no poisoned lock), fresh entry lookup in lock, `session.json` metadata persistence, recover for TG/DC, destroy removes session directory, respects custom `session_dir`.
- `sdk/commands/registry.ts` / `loader.ts` — `parse`, `getHelp`, `unregisterCategory`, per-command middleware, cooldowns in seconds, deny unknown permissions, per-file unload so shared categories survive reload, `setDir` unloads old dir, idempotent `load()`, ESM-safe chokidar.
- `sdk/common/converter.ts` — allow ffmpeg filter args (sticker was broken by shell-metachar guard); read + unlink output (no FD/temp leaks); stream save errors clean up.
- `lib/function.ts` — `fetchUrl` composes timeout/caller signals, blocks private IPv6/IPv4 ranges and redirects to them.
- `lib/auth.ts` — BufferJSON-safe persistence, deep revive on key get, delete on null, getter for state.creds after clear.
- `lib/serialize.ts` — unwrap ephemeral/viewOnce/edit wrappers, text is always a string, media replies use sendMessage with quote.
- `lib/spam.ts` / `sdk/common/cooldown.ts` — ban escalation persists across expired bans, sticky HOLD/PERM/BANNED states, map pruning, `??` defaults so 0 works.
- `lib/database.ts` — custom JSON/sqlite paths, snapshot delete semantics for all backends, unique atomic temp files, corrupt JSON surfaces an error, per-name MySQL/PG tables, promise-cached pools.
- `lib/connection.ts` — auth handle `{state,saveCreds}` support, safe error emits, single socket lifecycle, presence before ws close, forwarded `reconnecting` in Platform.
- `sdk/platform-class.ts` — await all platform starts, Discord error listener + `destroy()` on stop, token shorthand per field, no duplicate event delivery, default Discord intents include message intents, `opts.extra` support.
- `sdk/runtime.ts` — stop also stops Telegram/Discord and closes the database.
- `sdk/define.ts` — WhatsApp ctx uses parsed args; `defineBot` exposes `.telegram`/`.discord`/`.whatsapp` handlers.
- Telegram helpers, WhatsApp tallyPoll, rich code highlight, airich `is_trusted`, Discord poll object, `sndAlb` media shorthand, card avatars, session deep-clone defaults, `loadConfig` root export + upward config search, scheduler destroy, wizard timer cleanup.
- `test/regressions.test.mjs` — regression coverage for the above.

## v1.1.0 additions (webhooks, unified actions, broadcast, test harness, CLI)
- `sdk/format.ts` — unified markdown formatter: `formatMarkdown`/`markdown`/`formatFor` (whatsapp, telegram MarkdownV2, discord, plain), `escapeTelegramMarkdownV2`.
- `sdk/actions.ts` — `UnifiedActions` interface + `scheduleTyping` helper. `IncomingMessage` and `CommandContext` now expose `edit`, `typing`, `read`, `forward` in addition to reply/send/react/delete.
- Adapters — all three implement the new actions (Telegram tracks last sent id, edits via `editMessageText`; Discord gateway edits last message or fetches by id; WhatsApp uses `{text, edit: key}` keys). `sendMessage` accepts an optional `opts` passthrough.
- `sdk/webhook.ts` — `WebhookServer`/`createWebhookServer`, `verifyDiscordSignature` (Ed25519 via node:crypto), `readRequestBody`, `headerOf`. Routes: `POST {basePath}/telegram/:accountId`, `POST {basePath}/discord/:accountId`, `GET {basePath}/health`; Express-style `bot.handleWebhookRequest(req)`.
- Telegram webhook mode — session opts `mode: "webhook"` or `webhook: { url?, secret?, autoSet?, allowedUpdates?, dropPendingUpdates? }`; `connect()` calls `setWebhook` when `url` is set and never polls; `handleWebhook()` verifies `X-Telegram-Bot-Api-Secret-Token`, feeds `bot.handleUpdate`. `opts.botInfo` supported (used by tests to avoid network).
- Discord webhook (HTTP interactions) mode — `mode: "webhook"` + `webhook: { publicKey }`; answers PING, verifies signatures, acks interactions with `{type:5}`, emits normalized messages with pre-parsed `command` (slash type 2 / component type 3); replies use interaction webhook endpoints; sending uses REST (no gateway client).
- `sdk/bot.ts` — pre-parsed `msg.command` bypasses prefix parsing (ctx.prefix = "/"); webhook server methods `startWebhookServer`/`closeWebhookServer`/`handleWebhookRequest` (shutdown closes server); `createBroadcast(opts)`; `SessionManagerOptions.adapterFactory` passed through for test harness; `AddSessionOptions.accountId` now optional (only `id` is required).
- `sdk/session-manager.ts` / `session-types.ts` — optional `adapterFactory` on SessionManagerOptions; optional `handleWebhook` on PlatformAdapter.
- `sdk/broadcast.ts` — `BroadcastEngine`/`createBroadcastEngine`, template `{name}/{chatId}/{platform}/{key}` + vars, render functions, raw content, rate limiting (`ratePerSecond`), retries with exponential backoff, dedupe, persistent opt-outs (`optOutFile`), `attach()` auto opt-out on /stop|/unsubscribe|stop, progress events.
- `sdk/testing.ts` — `MemoryAdapter`/`createMemoryAdapter` (records every outgoing action to an outbox), `TestBot`/`createTestBot` (in-memory HashanBot with all 3 platforms, `tb.send()`, `tb.command()`, `outboxFor`, `lastReply`, `replies`, `close()` removes temp dir).
- `bin/create-hashan-bot.js` + `templates/` — scaffolding CLI (`--platforms`, `--prefix`, `--yes`, `--no-install`, `--no-git`, `--force`); template conditional blocks via `// @if telegram` / `@endif` markers. `package.json` now has `bin`, `files: [dist, bin, templates]`, version 1.1.0.
- Tests: `test/unified.test.mjs`, `test/webhook.test.mjs`, `test/broadcast.test.mjs`, `test/testing.test.mjs`, `test/cli.test.mjs` — 184 tests total, all passing. Generated scaffold verified end-to-end by linking the local SDK and running `node --test "test/*.test.mjs"` (note: Node 22 here rejects `node --test test/`, so the template uses the glob form).

## v1.2.0 additions (strict TS, persistence, command sync, rich content, encryption, broadcast v2, observability)
- TypeScript: `tsconfig.json` now `strict: true`; `sdk/shims.d.ts` declares untyped deps (syntax-error, qrcode-terminal, node-webpmux); fixed strict errors in connection.ts/cards.ts/session-manager.ts. `HashanBot` has typed `BotEvents` overloads for on/once/off/emit. `sdk/version.ts` holds `SDK_VERSION` (must match package.json; tested).
- `sdk/crypto.ts` — AES-256-GCM session encryption (`encryptString`/`decryptString`/`encryptJSON`/`decryptJSON`/`isEncrypted`/`resolveEncryptionKey`) keyed by `encryption.key` or `SDK_SESSION_KEY`.
- Session encryption wiring: `SessionManager` encrypts `session.json` (also saves mode/webhook/webhookUrl/webhookSecret/publicKey/botInfo/intents so webhook sessions recover), passes `encryption` to adapters; `WhatsAppAdapter` stores auth in encrypted `auth.enc.json` via `createAuthState(path, name, { key })`; `lib/auth.ts` encrypts creds/keys payload, throws clear errors on missing/wrong key.
- `sdk/store.ts` — `PersistentStore` namespaced KV over lib's Database drivers (sync cache + queued writes + flush/close), `openStore`.
- `sdk/wizard.ts` — `Wizard.snapshot()/restore()`, `WizardRunner` accepts `store`, `maxAgeMs` (default 24h), `keyPrefix`; persisted state resumes in a fresh runner; cancel/completion deletes stored state.
- `sdk/scheduler.ts` — `registerHandler`, `attachStore`/`detachStore`/`useStore`, `schedule(name, expr, fn?, opts)` persists `{expr, timezone}` per job when a store is attached, `stop(name, {persist})`, `persisted()`, `restore()` returns `{restored, missing}`, `stopAll({persist})`, `createScheduler({store, autoRestore})` factory.
- `sdk/content.ts` — unified rich content: `UnifiedContent`, `isUnifiedContent`, `normalizeContent`, `unifiedText` (media fallback `[image]`), pure builders `buildTelegramContent`/`buildDiscordContent`/`buildWhatsAppContent`, `resolveMediaBuffer`. Adapters implement `sendContent` and delegate to it from `sendMessage`/`reply`/`send` when content is unified; `MemoryAdapter` records unified content with formatted preview text. Discord interaction replies use unified payloads (files dropped on JSON webhook path).
- `sdk/commands/sync.ts` — `SyncCommand`, `SyncCommandsOptions`, `toTelegramCommands` (^[a-z0-9_]{1,32}$, ≤100, desc ≤256), `toDiscordCommands` (^[a-z0-9_-]{1,32}$, ≤100, desc ≤100), `isSyncableCommand`; filters hidden/ownerOnly/other-platform. Adapters: `TelegramAdapter.syncCommands` (setMyCommands), `DiscordAdapter.syncCommands` (REST PUT app/guild commands; needs applicationId — session/webhook option or opts), `MemoryAdapter.syncCommands` records commands. `HashanBot.syncCommands(opts)` + `bot.commands.sync`; gateway `interactionCreate` normalization added to DiscordAdapter (`handleGatewayInteraction`, pre-parsed command, reply/editReply/followUp).
- `sdk/broadcast.ts` v2 — `concurrency`, `platformRateLimits` (per-platform limiter overrides global), `SlotLimiter` reservation throttling, checkpoint/resume via `stateFile`/`resume`/`jobId` (per-recipient completed map, resumed flag), `logger` option. Unified content works via sendMessage delegation.
- `sdk/logger.ts` — `Logger` (levels silent/error/warn/info/debug, sink, child bindings), `createLogger`, `silentLogger`.
- Observability in `sdk/bot.ts` — `BotOptions.logger/logLevel/logSink`, `bot.logger`, metrics counters (`messagesReceived`, `commandsExecuted`, `commandErrors`, `unknownCommands`, `webhookRequests`, `errors`), `bot.metrics()`, `bot.health()` (status idle/running/degraded, version, sessions, commands, webhook, memory), `command:duration` event + `durationMs` on command events. `sdk/webhook.ts`: `WebhookBotLike.health/metrics`, `GET {basePath}/metrics`, health route includes `health` + `metrics`.
- Tests: `test/security.test.mjs`, `test/persistence.test.mjs`, `test/content.test.mjs`, `test/sync.test.mjs`, `test/broadcast-v2.test.mjs`, `test/observability.test.mjs` (incl. strict TS fixture compile test) — 222 tests total, all passing.

## Performance pass
- `sdk/senders.ts` — lazy-loads Baileys via `need("@whiskeysockets/baileys")` instead of a static import (biggest root-import cost, ~290ms / ~50MB).
- `sdk/cards.ts` — lazy-loads `sharp` via `sharpLib()` inside functions.
- `sdk/session-manager.ts` — adapters are lazy-loaded with dynamic `import()` in `loadAdapter()`; `createAdapter()` is now async. A bot only loads the platform SDK it uses. Also added `peekSessionOptions()` (no per-message copy) used by `bot.dispatch`.
- `sdk/crypto.ts` — derived scrypt key is cached (LRU, max 8 passphrases); scrypt was ~33-36ms per encrypt/decrypt call.
- `lib/auth.ts` — auth persists are coalesced (one in-flight + one trailing write; concurrent callers await the trailing snapshot). Important: `writing`/`queued` declarations must stay above the initial `await persist()` (TDZ bug fixed).
- `lib/index.ts` — `Config` const reused in default export (was calling `loadConfig()` twice at import).
- `sdk/bot.ts` — guard logger calls with `logger.enabled(level)` on the dispatch hot path so meta objects aren't allocated when logging is off.
- Measured: root require 990ms/165MB → 136ms/95MB; `createBot` path 346ms/114MB → 24ms/60MB; encrypted auth 50 key updates 1537ms → 10ms; crypto cached ~13µs/op; dispatch ~9µs/msg; broadcast internal ~225k msg/s (concurrency 1) / ~410k (8).
- Remaining ideas (not done): `sdk/telegram.ts` re-exports grammy at module load (~48ms, root import); lazy-loading `lib/connection` from the root entry; incremental DB saves in `lib/database.ts` (SQLite/MySQL/PG currently full-snapshot delete+insert); append-only checkpoint journal for very large broadcasts (`stateFile` rewrites full JSON every 150ms).

## Performance verification follow-up
- Found during verification: `sdk/common/converter.ts` still statically imported sharp — now lazy via `sharpLib()` too. Root import no longer loads baileys, sharp or discord.js (only grammy via `sdk/telegram.ts` re-exports, ~48ms).
- Root require now ~102ms / 84MB RSS (was 990ms / 165MB). `createBot` path ~24ms.
- Added `test/lazy-perf.test.mjs`: child-process probes assert root/bot imports don't load baileys/sharp/discord.js/grammy; exercises lazy senders (Baileys), cards + converter.resize (sharp), Config equality, crypto LRU eviction correctness, and coalesced auth persistence (plain + encrypted, concurrent + awaited). 228 tests total.
- Verified CJS + ESM smoke scripts (real telegram webhook adapter, cards, senders) and scaffolded-project tests against the updated SDK.

## Development hardening pass
- Tooling: ESLint 10 flat config (`eslint.config.mjs`, typescript-eslint scoped to `*.ts`, `no-this-alias` allows `adapter`/`self`), Prettier (`printWidth 110`, no trailing commas) formatting `sdk/`, `test/`, `bin/`, `index.ts`, `eslint.config.mjs` (`lib/` legacy excluded via `.prettierignore`), `.editorconfig`.
- Scripts: `lint`, `lint:fix`, `format`, `format:check`, `test:coverage` (Node `--experimental-test-coverage` with include `dist/cjs/sdk/**/*.js`, thresholds lines 55 / functions 50 / branches 55), `verify` (lint + format:check + typecheck + coverage), `prepublishOnly: npm run verify`; `test`/`test:only` use unquoted `test/*.test.mjs` so shell expands on Node 20 as well.
- CI: `.github/workflows/ci.yml` (Node 22 & 24: npm ci, lint, format:check, typecheck, build, tests, coverage gate on 22), `.github/workflows/publish.yml` (tag `v*`, npm publish --provenance, NPM_TOKEN), `.github/dependabot.yml`.
- Deps/security: Node engines >= 22; `file-type` 22.4.0 (ESM-only) via `sdk/common/filetype.ts` native dynamic import helper (supports old CJS API too); `sharp` 0.35.6, `form-data` 4.0.7; `mongodb` and `@discordjs/voice`/`@discordjs/opus` moved to optional peer deps; `typescript` moved to devDependencies; `publishConfig.access = public`; fresh package-lock → `npm audit` = 0 vulnerabilities.
- Lint fixes: removed unused imports/vars, dead assignments, async Promise executor in converter `getMediaDuration`, `preserve-caught-error` cause in database, `_`-prefixed unused callback params; tests updated accordingly.
- Docs: `CONTRIBUTING.md`, `SECURITY.md`, `CHANGELOG.md` (Unreleased + 1.0.0–1.2.0), README badges + Development section; `test/package.test.mjs` verifies exports/bin/publish metadata/scripts/hardening files; `test/filetype.test.mjs`. 235 tests total.
- Note: `test:coverage` numbers ~59% lines across `dist/cjs/sdk` (new modules 88–100%, legacy helpers lower).

## v2 consolidation (2.0.0): modern root, legacy & tools split
- Import surfaces: root `@hashanox/sdk` (`lib/index.ts` → `sdk/index.ts` barrel) is modern-only (createBot, SessionManager, commands, content/actions/markdown, webhook, broadcast, testing, store, crypto, logger, wizard, scheduler; no config/legacy/tools). `@hashanox/sdk/legacy` (`legacy/index.ts`) is the old fat root (legacy API + tools + shared + modern re-exports + `sdk` namespace + `Platform.*` static attachments + old side effects dotenv/unhandledRejection/Config). `@hashanox/sdk/tools` (`tools/index.ts`) exposes optional tools.
- Moves: `legacy/` = platform-class, runtime, define, sessions, session, senders, telegram, discord, core, text (from sdk/) and function, exif, spam, voip/index (from lib/). `tools/` = cards, verify, i18n, voice, discordVoice, airich, antidelete, buttons, menu, common/{anti,queue}. Shared engine stayed: `lib/{auth,connection,database,serialize}`, `sdk/whatsapp.ts`, `sdk/common/{converter,cooldown,filetype,permission,proxy}`, `sdk/loader.ts`. Relative imports were rewritten (moved files use `../sdk/...` or same-dir imports; `legacy/function.ts` imports `../tools/menu.js`).
- Usage audit before moving found zero orphans (every module reachable from an entry or test); nothing deleted, only moved/isolated.
- Session-dir collision fixed: legacy `Platform`/`Connection` default `./session-legacy`, `Sessions` default `./sessions-legacy`; modern unchanged `./sessions` (`<platform>/<accountId>/session.json`). Tested in `test/consolidation.test.mjs`.
- Exports map: `./legacy`, `./tools`, `./legacy/voip`, `./legacy/*`, `./tools/*`; `./lib/voip` removed (use `@hashanox/sdk/legacy/voip`). Version 2.0.0, `SDK_VERSION = 2.0.0`.
- Tooling: tsconfig include adds legacy/tools; lint/format scripts cover legacy/ + tools/; `lib/` stays in `.prettierignore` (shared engine inherited from v1, linted only) to avoid reformat churn. Coverage gate raised to lines 70 / functions 70 / branches 68 (`dist/cjs/sdk/**`; current ~71.9/70.3/72.3). Root import no longer loads grammy/legacy/tools (probe updated in `test/lazy-perf.test.mjs`).
- Tests: legacy suites (addons, addons2, advanced, features, forward, plugin, regressions, tap-guards, text-menu, verify-guards) import `dist/cjs/legacy/index.js`; modern tests unchanged; added `test/consolidation.test.mjs` (boundaries, `Platform.*` attachments, tools, non-colliding session dirs); `package.test.mjs` checks subpath exports + v2 version. 239 tests.
- Docs/examples: README modernized (v2 callout, subpath table, createBot Quick Start, legacy imports pointed at legacy/tools, removed stale Scraper section, updated Structure/TS/Development), new `docs/legacy.md` migration guide, `examples/whatsapp-bot.js` now createBot + `examples/legacy-whatsapp-bot.js` added, CHANGELOG 2.0.0, CONTRIBUTING updated.

## v2.1 modern parity pass
- Version 2.1.0 (`SDK_VERSION` synced). Added modern equivalents for v1 features so `@hashanox/sdk` root covers them and `@hashanox/sdk/legacy` is optional for new code.
- Helper modules moved into `sdk/` and re-exported by `legacy/` + `tools/` shims: `core`, `text`, `exif`, `spam`, `telegram`, `discord`, `senders`, `voip`, `menu`, `i18n`, `common/anti`, `common/queue`. New `sdk/utils.ts` (delay/uuid/makeId/fetchUrl/getFile/fsExists) and `sdk/features.ts` (lazy Proxy facades using `localRequire` from `sdk/loader.ts`; root import does not load tools/legacy/platform SDKs).
- Root now exports flat core/text/utils helpers + namespaces (`core`, `text`, `menu`, `i18n`, `anti`, `queue`, `permission`, `spam`, `utils`, `Database`, `auth`, `loadConfig`, `Spam`, `Cooldown`, `Queue`, `getPermission`, etc.) and lazy facades (`whatsapp`, `senders`, `telegram`, `discord`, `converter`, `proxy`, `exif`, `voip`, `cards`, `verify`, `airich`, `antidelete`, `buttons`, `voice`, `discordVoice`, `dcvoice`, `tools`).
- Commands: `CommandOption` schemas + `ctx.named` coercion (`buildNamedArgs`), required-option check, gates (`groupOnly`, `privateOnly`, `botAdminOnly` via adapter `isBotAdmin`, `registeredOnly` via `commands.isRegistered`/`ctx.registered`), `defineCommand()` (maps v1 define/defineBot flags), `CommandLoader` compat for modern single-command / v1 plain / define() / defineBot() plugin files (`commandFromExport`), Discord slash options in `toDiscordCommands` + adapter payload + named interaction args, `bot.syncCommandsOnStart`/`commands.syncOnStart`, `bot.installShutdownHandlers()`, `bot.watchMemory({limitMb,intervalMs,onLimit})` (emits `memory:limit`).
- Media: `IncomingMessage`/`CommandContext` add `media` + `download()`; `extractWhatsAppMedia`/`extractTelegramMedia`/`extractDiscordMedia` exported; adapter implementations (WhatsApp Connection.downloadMediaMessage/m.download, Telegram getFile+fetch, Discord attachments fetch). MemoryAdapter/TestBot support `media`, `download`, `setBotAdmin`.
- Content: `UnifiedContent.embed` (`UnifiedEmbed`/fields) → native Discord embeds, text fallback on Telegram/WhatsApp; `unifiedText` falls back to embed text.
- WhatsApp adapter methods: groups (`isBotAdmin`, `groupMetadata`, `groupAdmin`, `promote`, `demote`, `addParticipants`, `removeParticipants`, `groupApprove`, `groupRequestParticipants`, `leaveGroup`, `groupInviteCode`, `setGroupSubject/Description/Announce/Restrict`), calls/polls/cache (`rejectCall`, `watchCalls`, `watchPoll`, `getCachedMessage`), rich sends (`sendButtons`, `sendIAMessage`, `sendCarousel`, `sendAd`, `sendHtml`, `sendRichResponse`, `sendMetaMessage`, `sendAlbum`, `sendProgress`, `sendContact`, `sendPtv`, `deleteMessage`, `newsletterQuery`); capabilities extended.
- Telegram adapter methods: `api`, `isBotAdmin`, `downloadFile`, `sendVote`, `answerCallback`, `deleteReaction`, `setBio`, `setName`, `setShortDescription`, `sendLivePhoto`; capabilities extended.
- Discord adapter: embed rendering via content, `isBotAdmin` (gateway permissions / webhook app_permissions), media download from attachments; capabilities updated.
- Coverage: gate lines 70 / functions 70 / branches 65 with excludes for `dist/cjs/sdk/{telegram,discord,senders,exif,voip}.js`; current ~75.4/67.4/74.5. Added `test/parity.test.mjs` (16 tests) + `test/utility.test.mjs` (5 tests); updated consolidation/lazy tests; 261 tests pass.
- Docs: README Modern Parity section + content/commands/structure/development updates; docs/legacy.md parity notes/table; CHANGELOG 2.1.0; CONTRIBUTING coverage note.

## Proxy support pass (WhatsApp + Telegram)
- `sdk/session-types.ts` — `SessionOptions.proxy` documented (persisted automatically in `session.json`, restored by `recover()`).
- `sdk/common/proxy.ts` — `getProxyAgent()` now supports optional `socks-proxy-agent` for `socks4/5://`; `shouldProxy()` normalizes IPv6 hosts and strips `:port` from `NO_PROXY` entries, and handles host-only inputs (`localhost:3000`) via a raw-string fallback; added `fetchViaProxy(url, opts)` (Node `http`/`https` GET through the agent, follows redirects, returns a fetch-like `{ok,status,headers,arrayBuffer(),text()}`).
- `lib/connection.ts` — `ConnectionOptions.proxy`; `link()` resolves an agent via `getProxyAgent("https://web.whatsapp.com", ...)` (honors `HTTPS_PROXY`/`NO_PROXY`) and passes it as Baileys `agent` + `fetchAgent` (extra can still override).
- `sdk/adapters/whatsapp.ts` — forwards `opts.proxy` to `Connection`.
- `sdk/adapters/telegram.ts` — `TelegramAdapter` stores `opts.proxy`, passes `getProxyAgent("https://api.telegram.org", ...)` into grammY `client.baseFetchConfig.agent`, and `downloadFile()` uses `fetchViaProxy()` only when a proxy agent resolves (plain `fetch` otherwise).
- Discord connections intentionally not proxied (discord.js gateway/REST own agents); documented in README Limitations.
- Tests: new `test/proxy.test.mjs` (14 tests): helper/env/NO_PROXY/IPv6/port edge cases, lazy loading probe, `fetchViaProxy` + `proxyFetch` against a local HTTP CONNECT proxy (redirects, 404, maxRedirects, NO_PROXY), Telegram grammY config + download routing, WhatsApp Connection `agent`/`fetchAgent` wiring with a stubbed Baileys, adapter -> Connection forwarding, session.json persistence + recover.

## Silent-error audit pass
- `sdk/session-manager.ts` — `emitSession()` guarded `emit("error")` with `listenerCount` so unhandled error events no longer throw/skip `onEvent`; `saveMeta()` failures emit `storage:error` (bot forwarding list includes it); `emitSession` calls `onEvent` in its own try/catch.
- `sdk/scheduler.ts` — `Promise.resolve().then(handler).catch(reportJobError)` catches sync throws + rejections; `ScheduleOptions.onError`, new `setErrorHandler(fn)` module default, stderr fallback. Exported `ScheduleOptions` type from root.
- `sdk/common/cooldown.ts` — `get()` deletes expired keys, `set()` prunes every 256 writes, `prune(now)` + `size` getter.
- `sdk/content.ts` — `encodeSelectCallback()` keeps ≤64 bytes via `encodeWithin()` (character-boundary truncation, budget split between id/value) so escapes/UTF-8 never split.
- `sdk/broadcast.ts` — opt-out/checkpoint load+save failures call `storageError()` → emits `storage:error`, `logger.warn`, new `BroadcastOptions.onStorageError`; corrupt `loadCheckpoint` only errors when `resume` is set.
- `sdk/whatsapp.ts kindOf()` — URL pathname-only extension detection; `sdk/common/permission.ts getPermission()` falls back to bare id in `db.users`.
- Tests: `test/silent-errors.test.mjs` (13 tests). README/CHANGELOG updated.
- Not fixed (reported): `sdk/webhook.ts` route regex ignores `basePath`; Discord webhook reply `patchOriginal`/`followUp` swallow non-2xx; `sdk/common/permission.ts` `Notifier` 1s timer not unref'd.

## Improvements pass (DB incremental, Telegram retry, Discord proxy, small fixes)
- `lib/database.ts` — `createDeltaTracker()` tracks the last persisted snapshot (reset on `fetch`, commit after successful `save`); sqlite/mongo/redis/mysql/pg drivers write only changed keys (`INSERT ... ON CONFLICT`/`ON DUPLICATE KEY`/`bulkWrite`/`hset`) and delete removed keys; save-before-fetch still replaces the whole store; corrupt rows from fetch are tracked with a sentinel key and removed on next save; values serialized once (`serializeValue`, undefined → "null").
- `sdk/store.ts` — `PersistentStore` now uses `dirty` + `saving` drain loop (`drainWrites`) so sets during an in-flight save collapse into one follow-up snapshot; `flush()` waits the drain loop; error cleared on later success.
- `sdk/adapters/telegram.ts` — installs `@grammyjs/auto-retry` in `initialize()` (lazy via `need`), disabled by `autoRetry: false`, options object passed through; `TelegramAutoRetryOptions` exported; `SessionOptions.autoRetry` documented.
- `sdk/common/proxy.ts` — `loadUndici()` (need → resolve via discord.js/@discordjs/rest fallback), `getProxyDispatcher(targetUrl?, opts)` (undici ProxyAgent; undefined for SOCKS/NO_PROXY); `proxyFetch` uses it.
- `sdk/adapters/discord.ts` — `proxy` stored; `restDispatcher()` (cached), `createRest()` (REST with agent), `withDispatcher(init)` for raw fetch; wired into webhook/gateway REST, syncCommands fallback, attachment download, webhook interaction PATCH/POST. Gateway WebSocket still direct (documented). Non-2xx interaction replies throw and emit `error` (webhook reply/send/edit + gateway respond/showModal).
- `sdk/webhook.ts` — `handleRequest()` requires paths under `basePath` (default `/webhooks`), root `/` supported.
- `sdk/features.ts` + `sdk/index.ts` — `scheduler` is now a lazy facade (root require ~59→~34ms, node-cron loaded on first access); `SchedulerNamespace` type exported.
- `sdk/common/converter.ts` — fixed ffmpeg URL-argument guard (`/^[a-z][a-z0-9+.-]*:\/\//i` instead of dead `startsWith("-") && includes("://")`).
- Tests: `test/db-incremental.test.mjs` (8), `test/telegram-retry.test.mjs` (2), `test/discord-proxy.test.mjs` (4), `test/converter.test.mjs` (10), `test/whatsapp-helpers.test.mjs` (19), `test/small-fixes.test.mjs` (3), lazy-perf node-cron probes.
- Bug review follow-up: Telegram auto-retry now applies bounded defaults (`DEFAULT_TELEGRAM_AUTO_RETRY = { maxRetryAttempts: 3, maxDelaySeconds: 60 }`, user options override) because grammY's defaults are unlimited; `WebhookServer.handleRequest()` normalizes absolute URLs to their pathname before the `basePath` check. Tests added in telegram-retry (4 calls max) and small-fixes (absolute URLs). 420 tests.

## Deprecated API cleanup pass
- `lib/auth.ts`: added `createFolderAuthState(folder, B?)` implementing Baileys' multi-file JSON auth layout (atomic `.tmp`/`.bak` writes, corruption recovery/errors, `fixAuthFileName`, app-state-sync-key decoding) without calling deprecated `useMultiFileAuthState`.
- `lib/connection.ts`: string `session_dir` now uses `createFolderAuthState`; socket creation prefers named `makeWASocket` with `default` fallback; removed dead `makeInMemoryStore` wiring/cache branches; exposes configured `proxy` on the socket for v1 senders.
- `sdk/discord.ts` + `legacy/define.ts`: replaced deprecated `ephemeral: true` / magic `64` with `flags: MessageFlags.Ephemeral` (numeric fallback `1 << 6`).
- `sdk/telegram.ts`: `fetchFile()` falls back to `file_path` + `api.token` URL and uses `proxyFetch`; `legacy/platform-class.ts` uses `baseFetchConfig.agent` via `getProxyAgent`.
- `sdk/senders.ts`: `proxyOf(sock)` forwards explicit proxy to `fetchBuf`/`sdkResize`; legacy `ephemeral` param renamed `sendOptions`.
- `tools/buttons.ts`: `sendTelegram()` sends escaped HTML (`parse_mode: "HTML"`).
- Tests: new `test/auth-folder.test.mjs` (3), updated proxy/platform-helpers/addons/senders tests. 423 tests pass; build/typecheck/lint/format green; CHANGELOG/README updated.

## Drop-in plugins hardening pass
- `sdk/commands/loader.ts` — atomic per-file registration with rollback on alias/registration errors; per-file error isolation so bad files never stop loading others; safe atomic reload (new export parsed/validated before old commands are removed; previous commands restored on failure); load() prunes deleted files; filters hidden/temp files, supports `.js`/`.cjs`, rejects escaping symlinks and files over `maxFileSize` (default 2 MiB); debounced watcher with ready-sweep and `listLoaded()`.
- `sdk/plugins.ts` — `PluginLoader`/`createPluginLoader` (default category `plugins`), exported from root + types (`CommandLoaderOptions`, `LoadedFileInfo`).
- `sdk/bot.ts` — `plugins` option (`true`/string/`{ dir, watch, autoLoad, extensions, maxFileSize }`/`false`); auto-detects `./plugins` when present; loads during `createBot()`; `bot.plugins` API + `plugins:loaded`/`plugins:error` events; `shutdown()` stops command/plugin watchers.
- Legacy hardening: `lib/connection.ts` Connection plugin loader and `legacy/platform-class.ts` loadPlugins use the same extension/temp/symlink/size/name+run validation and error reporting; Connection plugin watcher ignores initial events, handles errors and sweeps on ready.
- Templates/docs: scaffolded projects now include `src/plugins/hello.js` and pass `plugins: { dir: ... }`; README documents the drop-in plugins directory and hardening; CHANGELOG updated.
- Tests: new `test/plugins.test.mjs` (9 tests: auto-load/dispatch, auto-detect/disable, manual reload, invalid isolation/rollback, atomic reload/prune, live watch, bot events, legacy Platform + Connection loaders). Full suite passes.

## Hardening pass (placeholders, core engine, package hygiene)
- Placeholders: `defineCommand()` and legacy `define()`/`defineBot()` now throw on missing handlers; Discord interaction actions implemented (`delete` original response, interaction-message `react`/`delete`/`typing`/`forward` via webhook endpoints or gateway objects); `read` remains a documented no-op for Discord/Telegram.
- Core: `SessionManager.readMeta()` emits `storage:error` (`action: "read"`) for corrupt/non-object `session.json`; `Notifier` delay timer unref'd; legacy `startTelegram` uses bounded autoRetry defaults; pairing timeout const lint fixed.
- Network: `fetchWithRetry` added to `common/proxy` (timeouts/retries/Retry-After); `proxyFetch`/`fetchViaProxy` default 30s timeout; Discord webhook/attachment fetches, Telegram downloads and v1 sender fetches use retries/timeouts.
- Package: removed unused `moment`/`moment-timezone`; moved `@types/node` to devDependencies; coverage gate now includes `dist/cjs/lib/**`; package test asserts clean runtime deps and lib coverage include.
- Tests: new `test/hardening.test.mjs` (9) + proxy retry/timeout tests + updated Discord fixture tests; 444 tests pass; verify EXIT 0 (coverage 89.22 lines / 74.20 branches / 82.85 funcs); `npm pack --dry-run` 426 files; `npm audit --omit=dev` 0 vulnerabilities.

## CI security workflows
- Added `.github/workflows/codeql.yml` (CodeQL v4, javascript-typescript build-mode none; push/PR main, weekly schedule, manual dispatch; security-events write) and `.github/workflows/dependency-review.yml` (actions/dependency-review-action v5.0.1 on PRs to main, fails on high severity).
- Publish workflow now prefers `NPM_TOKEN` repo secret via temporary 0600 npmrc and falls back to OIDC trusted publishing.
- package test asserts both new workflow files exist; README/CONTRIBUTING/CHANGELOG updated.

## Runtime production-readiness pass
- `sdk/content.ts`: `buildWhatsAppContent()` sends URL media as `{ url }` objects for Baileys, preserving Buffers; tests updated.
- `sdk/common/proxy.ts`: shared undici `ProxyAgent` cache per proxy URL (`closeProxyDispatchers()` exported); `proxyFetch` respects caller-supplied dispatchers.
- `sdk/session-manager.ts`: `recover()` runs per-session under `withLock`, aborts cleanly on shutdown and removes partial entries/process locks; `shutdown()` awaits in-flight recovery and stops sessions added during it; `add`/`start`/`restart` reject after shutdown.
- `sdk/webhook.ts`: configurable `maxBodyBytes`, request/headers/keep-alive timeouts, body reader drains oversize requests so 413 responses survive, and `close()` waits for in-flight requests up to `shutdownTimeoutMs` (closing idle keep-alives as requests finish) instead of aborting immediately.
- `sdk/adapters/telegram.ts`: timing-safe webhook secret comparison; stale polling `.then` callbacks cannot overwrite a newer connection's polling/error state.
- `sdk/utils.ts`: `fetchUrl()` strips Authorization/Cookie/Proxy-Authorization on cross-origin redirect hops.
- Verification: `npm run verify` passes with 468 tests (lint, format, typecheck, coverage included).
