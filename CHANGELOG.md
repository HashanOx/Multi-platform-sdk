# Changelog

All notable changes to `@hashanox/sdk` are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [2.3.0] - 2026-12-31

### Added

- Bot-level message middleware: `bot.use((msg, next) => ...)` and
  `createBot({ middleware: [...] })` run in order before command parsing and
  dispatch, including synthetic button-command messages. Middleware can
  short-circuit by skipping `next()`; failures are reported through `bot:error`
  and counted in `bot.metrics().errors`. Adds `MessageMiddleware` and
  `MessageDispatchResult` types.
- Lease observability: `SessionManager.leaseInfo()` returns a typed
  `SessionLeaseInfo` snapshot (`enabled`, `held`, `gateOpen`, `transition`,
  `store`, and lease epoch/expiry/guard timestamps), `BotHealth.lease` exposes
  it through `bot.health()`/the health webhook, and lease changes are forwarded
  to the bot as the typed `session:lease` event.
- Typed `BotCommands` facade methods (`register`, `registerCategory`,
  `unregister`, `get`, `list`, `use`) and typed `memory:limit` event payloads.
- `examples/production-bot.js` production starter and documentation for message
  middleware, lease monitoring and the new typed events.

### Fixed

- `SessionManager` shutdown races: `add()` resolving a slow adapter factory
  after `shutdown()` now destroys the adapter, avoids persisting metadata and
  rejects; `start()`/`restart()` re-check shutdown under the session lock;
  `recover()` no longer repopulates pending/standby work after shutdown begins;
  and idle lease release never touches the lease store after shutdown closes
  it.
- `CommandRegistry.registerCategory()` is now atomic: if any command throws
  (for example a conflicting alias), commands added earlier in the call are
  rolled back and the existing category description is preserved.
- `CommandLoader` reports watcher initialization failures through `onError`
  instead of silently ignoring them, and `stopWatch()` swallows asynchronous
  watcher `close()` rejections.
- `scheduler.schedule()` creates the replacement cron job before stopping the
  existing one, so an invalid timezone or schedule option no longer tears down
  a working job or its persisted metadata.

## [2.2.9] - 2026-12-29

### Fixed

- Session isolation: stopping one session while another holds the process lease
  no longer allows the stopped session's events, captured replies or outbound
  adapter methods to run. Idle lease release closes the ownership gate before
  releasing, and stale pending recovery/standby entries are cleaned up.
- Added outbound ownership fencing for Discord command and guild sync, Telegram
  API helpers and command sync, and WhatsApp send and group helpers.
- Component command IDs now dispatch named arguments from positional values and
  trim prefixed IDs; replay recording no longer duplicates Telegram/WhatsApp
  interactions as commands.
- Discord interaction image buffers are uploaded as attachments for both gateway
  and webhook responses, emoji-only REST poll answers are preserved, and inline
  image filenames strip URL fragments.
- Unified content exports `buildWhatsAppActionPayload` from the package root,
  supports select `min: 0`, caps Telegram/WhatsApp polls to platform limits, and
  clamps Discord modal length fields.
- Plugin loaders reload after atomic unlink/add saves, and `freshRequire` no
  longer executes a throwing module twice.
- `TypedModel.patch` validates once, shared database clients/pools are
  refcounted across `Database` handles, `authUrl("pg", …)` and `pg://` database
  URLs are normalized, `sizeLimit` parses units correctly, `Cooldown.set(…, 0)`
  honors zero, and `fetchUrl` supports timeout `0` and cancels oversized reads.

## [2.2.8] - 2026-12-29

### Fixed

- Discord uploads of image `Buffer` media (and `{ path }` or `{ buffer }` sources
  without a filename) now use an image filename with the right extension and are
  referenced from an embed as `attachment://…`, so they render inline as images
  instead of showing as downloadable files. Filenames are sanitised and buffer
  formats (PNG, JPEG, GIF, WebP, BMP) are detected from their magic bytes.

## [2.2.7] - 2026-12-29

### Added

- Native Discord polls in unified content: `poll` now renders as a real Discord poll
  (question, up to 10 answers trimmed to Discord's 55-character limit,
  `allowMultiselect`, and `duration` in hours — default 24, max 768), and the
  Discord adapter converts discord.js camelCase poll data to the snake_case REST
  shape for webhook replies.
- `buildWhatsAppActionPayload()` shared WhatsApp action builder used by unified
  content and the `WA.buttons()` / `flow()` helpers. It sends quick-reply
  buttons (up to 10) and CTA URL/call/copy buttons through native-flow
  interactive messages, sends selects and list sections as native WhatsApp list
  messages, keeps button ids as tap callbacks, and degrades mixed quick-reply +
  link messages without losing the links.
- Automatic per-guild Discord slash-command sync: `syncCommands()` registers
  per-server commands (for up to 25 guilds) so `/` updates immediately instead of
  waiting for global propagation, removes duplicate global registration, and
  registers commands in guilds joined later. `autoGuildSync: false` forces
  global sync, and `DiscordSyncResult` / `SyncResult.warning` report the scope,
  guild count and any fallback to global commands.
- Component button ids that name commands (including prefixed ids such as
  `!ping` or `/ping`) dispatch that command on Telegram and WhatsApp.

### Fixed

- WhatsApp buttons, selects and polls now all go through the single
  `buildWhatsAppActionPayload()` → `sock.sendMessage()` path instead of separate
  legacy helper and adapter branches, fixing native button and select payloads.
- Telegram callbacks and WhatsApp taps no longer run twice: the message event
  skips interaction-only messages, and a button interaction whose id is not a
  registered interaction route falls back to a command dispatch exactly once.
- Polls no longer repeat the question as the Discord message body, and command
  sync warnings are logged and returned instead of being swallowed.

## [2.2.6] - 2026-12-29

### Changed

- Process-level session lease state is stored in MongoDB Atlas when configured
  (`MONGODB_URI` / `DATABASE_URL`, `MONGODB_DB`, and
  `MONGODB_COLLECTION_PREFIX`), using atomic claim, renewal and release
  operations so multiple servers coordinate one owner, expiry and persistent
  epoch. Without a MongoDB connection string, the local fallback is a single
  `.process.lease` file per session directory.
- Added `setOutboundGuard()` and ownership assertion helpers to `BaseAdapter`,
  with credential write fencing wired through `lib/auth.ts` and
  `lib/connection.ts`. Added `SessionLockOptions` timing fields
  (`renewMs`, `ttlMs`, `retryMs`, `guardMs`, `pollMs`,
  `gracefulShutdownMs`, `hardCloseMs`, `resumeSkewMs`); `stealStale` and
  `staleMs` are retained as deprecated no-op fields.
- Added `MongoLeaseStore` and `FileLeaseStore` implementations behind the
  `ProcessLeaseStore` interface, plus `lock.store` / `lock.mongo` options
  (`uri`, `dbName`, `collection`, `key`, `clientFactory`, `closeClient`).
- Replaced per-session `.session.lock` files with a single process-level
  `.process.lease` file per session directory. Standby processes never open
  sessions; they poll the lease and start desired sessions only after taking
  over.
- Lease records persist an incrementing epoch across releases/takeovers and use
  short-lived compare-and-set operations. Default timings: renew every 30s,
  expire 90s after the last successful renew, retry failed renewals after 5s,
  and start the deadline guard 45s before expiry.
- Shutdown, guard expiry, and ownership loss share one close sequence: close the
  ownership gate, cancel reconnects and new work, gracefully close sessions
  (30s max), hard-close anything still open (5s max), then release the lease
  only on normal shutdown or guard expiry. Ownership loss never releases
  another owner's lease.
- Added a fail-closed ownership gate and suspend/resume detection (wall-clock
  vs monotonic-clock divergence). Adapter events, inbound callbacks,
  reconnects, continuations, outbound actions, and credential/session state
  writes are synchronously fenced; commands and events are dropped rather than
  queued while ownership is unavailable.

## [2.2.5] - 2026-12-29

### Fixed

- Removed hardcoded publisher details from outgoing sender defaults, which
  caused the package to be flagged for injecting publisher metadata through
  user accounts. `sendContact()` now only includes `org`, `website`, and
  `email` vCard fields when the caller explicitly supplies them, and strips
  those fields from the outgoing WhatsApp message payload. Default sender quote
  names, link-preview titles, sticker pack metadata, and certificate footers
  are now neutral/empty unless configured by the caller.

## [2.2.4] - 2026-12-29

### Fixed

- `npm run build` now clears `dist/` before compiling, preventing stale files
  (such as the old compiled `cards` module) from remaining in published builds.

## [2.2.3] - 2026-12-28

### Fixed

- `saveStreamToFile()` now waits for the partial file to be removed before
  rejecting, so callers never observe a leftover file after a stream error.

## [2.2.2] - 2026-12-28

### Changed

- Renamed the core bot class from `AkanoBot` to `HashanBot`. `AkanoBot` stays
  exported as a deprecated alias (`AkanoBot === HashanBot`) so existing imports
  and `instanceof` checks keep working.
- Rebranded remaining Akano defaults and labels: sender watermark/contact
  stamps, default sticker pack name, contact vCard organisation/website, the
  certificate card footer, the default logger name, and README examples now use
  Hashan / HashanBot branding.

### Fixed

- **Hardening for long-running bots**: malformed WhatsApp quoted payloads no
  longer crash the serializer; `NO_PROXY` wildcard patterns escape regex
  metacharacters; redirects from `fetchViaProxy()` drop `Authorization`,
  `Cookie` and `Proxy-Authorization` on cross-origin hops; `fetchWithRetry()`
  reliably passes `timeoutMs: 0` through; and session/auth paths validate
  account ids (`parseSessionId`) to prevent path traversal.
- **Session and lifecycle reliability**: `bot.shutdown()` and
  `SessionManager.shutdown()` are idempotent; `dispatchInteraction()` counts
  toward graceful drain; failed adapter creation no longer leaves stale
  `session.json` metadata; `restart()` is serialized atomically; `recover()` is
  single-flight; reconnect timers keep the process alive; commands/plugins and
  session event listeners can no longer crash dispatch; stale session locks are
  removed with an atomic rename + token check; and signal handlers exit non-zero
  when shutdown fails.
- **Persistence and encryption**: `PersistentStore` is prototype-safe, rejects
  writes after `close()`, and closes idempotently; folder auth state preserves a
  valid `.bak` when saving over corrupt credentials and cleans up temp files;
  database writes stay atomic (failures are reported instead of falling back to
  a non-atomic overwrite) and prototype-like keys load as own properties;
  explicit encryption (`encryption: true`) now fails closed when no key is
  configured; model `set()` rejects `undefined` values.
- **Adapters and content**: per-chat message caches are bounded LRU maps;
  Discord emits `ready` once instead of twice; modern WhatsApp sessions no
  longer double-load legacy plugins; Telegram callback data is truncated by
  UTF-8 byte length and invalid reply ids are ignored; unparseable buttons and
  malformed poll/modal/style inputs degrade safely; webhook request errors are
  classified (413 only for oversized bodies) and monitoring callbacks cannot
  break responses; scheduler restore skips invalid entries instead of aborting.
- **Dependency compatibility**: relaxed the optional `mongodb` peer range to `>=6.0.0` — the SDK only uses core `MongoClient`/collection operations that are stable across drivers 6, 7 and 8.
- **Runtime and production hardening**: `buildWhatsAppContent()` now wraps
  remote media URLs in `{ url }` for Baileys (fixing URL-based image/document
  sends); `proxyFetch()` and `getProxyDispatcher()` reuse one undici
  `ProxyAgent` per proxy URL instead of leaking a connection pool per request
  (with `closeProxyDispatchers()` for cleanup); `WebhookServer` supports
  `maxBodyBytes`, request/header/keep-alive timeouts and graceful shutdown
  (`shutdownTimeoutMs`) without aborting in-flight requests; `fetchUrl()` drops
  credentials on cross-origin redirects; Telegram webhook secrets compare in
  constant time and stale polling loops cannot clear a newer bot's state; and
  `SessionManager` rejects mutations after shutdown and cleanly aborts an
  in-flight `recover()`.

## [2.2.1] - 2026-12-26

### Added

- `common.proxy.fetchWithRetry(url, init, opts)` (also a legacy flat export):
  fetch with per-attempt timeout and retries on network errors, 408/429/5xx
  responses and `Retry-After`. `proxyFetch()` and `fetchViaProxy()` now apply a
  30s timeout by default (`timeoutMs`, `0` disables). Used by Discord webhook
  and attachment fetches, Telegram `downloadFile()` and v1 sender media fetches.
- Discord interaction-derived actions are implemented: interaction `delete`
  removes the original response, and interaction messages support `react`,
  `delete`, `typing` and `forward` (webhook mode through Discord endpoints,
  gateway through the interaction response/channel/message). `read` remains a
  documented best-effort no-op because Discord has no bot mark-read API.
- Session metadata read failures (`session.json` corrupt or not a JSON object)
  now emit `storage:error` with `action: "read"` instead of silently returning
  `null`.
- Coverage gate now includes `dist/cjs/lib/**` in addition to
  `dist/cjs/sdk/**`.
- Publish workflow supports secret-based npm auth: when the `NPM_TOKEN`
  repository secret is configured it publishes with a temporary `.npmrc`
  (token never passed on the command line), otherwise it falls back to npm
  trusted publishing (GitHub OIDC).
- Added CodeQL code scanning (JavaScript/TypeScript, on push/PR/weekly/manual)
  and Dependency Review workflows (blocks PRs introducing high-severity
  vulnerabilities).

### Fixed

- `defineCommand()` and legacy `define()` / `defineBot()` now throw when no
  handler (`execute`/`run`/`async`) is supplied instead of registering a silent
  no-op command.
- `Notifier` queue delay timers are unref'd, and legacy
  `Platform.startTelegram()` uses bounded `autoRetry` defaults (3 attempts,
  60s max wait) matching the modern Telegram adapter.
- Removed unused runtime dependencies `moment` and `moment-timezone`, and moved
  `@types/node` to `devDependencies`.

## [2.2.0] - 2026-12-26

### Added

- **Drop-in plugins directory**: `createBot()` now auto-detects and loads a
  `plugins/` folder (or `plugins: { dir, watch, autoLoad, extensions, maxFileSize }`),
  hot-reloads added/changed/removed `.js`/`.cjs` files, and exposes
  `bot.plugins` (`load`, `reload`, `list`, `stop`) plus `plugins:loaded` /
  `plugins:error` events. `PluginLoader` / `createPluginLoader` are exported.
  Supports modern commands, category files, arrays and v1 plugin shapes under
  the `plugins` category by default; the scaffolded template now ships with
  `src/plugins/hello.js`.
- **Hardened plugin loading**: files are isolated (one bad plugin never stops
  the rest), registration is atomic with rollback (including aliases), failed
  edits keep the previous working plugin loaded, and hidden/temp files,
  escaping symlinks and oversized files (default 2 MiB) are rejected. Watchers
  are stopped during `bot.shutdown()`. Legacy `Platform` and `Connection`
  `plugins_dir` loaders now apply the same file filtering/validation and error
  reporting.

- `auth.createFolderAuthState(folder)`: folder-backed Baileys auth state in the
  same multi-file JSON layout as existing `session_dir` folders (`creds.json`
  plus one file per key, atomic `.tmp`/`.bak` writes and corruption errors),
  without Baileys' deprecated `useMultiFileAuthState()`.

- **Incremental database saves**: `Database` drivers for SQLite, MongoDB,
  Redis, MySQL and PostgreSQL now track the last persisted snapshot and write
  only changed keys plus removed keys (upserts/deletes) after a `fetch()`
  baseline; a save before any fetch still replaces the whole store. Corrupt
  rows discovered during fetch are tracked and cleaned up on the next save.
  `PersistentStore` also coalesces writes made while a save is in flight into
  a single follow-up snapshot instead of queueing one full save per `set()`.
- **Telegram auto-retry**: the modern `TelegramAdapter` installs
  `@grammyjs/auto-retry` by default so 429 rate limits and 5xx API responses
  are retried automatically, with bounded adapter defaults (3 retries, max 60s
  wait) so an outage cannot hang API calls forever. New session option
  `autoRetry: false` disables it; an object overrides the defaults and is
  passed through to `autoRetry()` (`maxRetryAttempts`, `maxDelaySeconds`,
  `rethrowHttpErrors`, `rethrowInternalServerErrors`).
- **Discord proxy support**: `proxy` now covers Discord REST and fetch traffic
  (messages, webhook interaction replies, command sync, attachment downloads)
  through an undici `ProxyAgent` (`common/proxy` gained
  `getProxyDispatcher()`). Webhook-mode bots are fully proxied; the discord.js
  gateway WebSocket has no agent option, so gateway connections stay direct
  while their REST calls use the proxy. SOCKS proxies are unsupported for
  Discord (undici limitation).
- **Proxy support for WhatsApp and Telegram sessions**: new `proxy` session
  option (`http://`, `https://`, or `socks5://` when `socks-proxy-agent` is
  installed) that falls back to `HTTPS_PROXY`/`HTTP_PROXY`/`ALL_PROXY` and
  honors `NO_PROXY`. WhatsApp passes an `HttpsProxyAgent` to Baileys as
  `agent`/`fetchAgent` (WebSocket, media upload/download, link previews) from
  `Connection` and `WhatsAppAdapter`; Telegram passes it to grammY's
  `baseFetchConfig` and routes `downloadFile()` through `fetchViaProxy()`.
  `proxy` is persisted in `session.json` and restored by `recover()`.
- `common/proxy`: `fetchViaProxy()` (Node `http`/`https` GET through the
  configured proxy, following redirects; also exported from `legacy` flat
  exports), optional `socks-proxy-agent` support
  in `getProxyAgent()`, and `shouldProxy()` now normalizes IPv6 hosts, strips
  `:port` from `NO_PROXY` entries and handles host-only inputs like
  `localhost:3000`.
- WhatsApp `prepare` events now carry the raw pairing `code` / QR `qr` string,
  and `SessionManager` + `AkanoBot` forward them as `session:prepare` events so
  dashboards and bots can display pairing codes/QR images.
- Showcase bot web control room (`examples/showcase-bot/website/`): multi-session
  pairing and management for WhatsApp, Telegram and Discord, with live status,
  logs, command sync and password authentication.
- **Custom platform adapters**: `SessionManager#registerPlatform()`,
  `sessions.customPlatforms`, `bot.registerPlatform()` and `bot.platform(name)`
  let any `PlatformAdapter` work as a first-class platform. `SessionPlatform`
  and `CommandPlatform` accept registered platform names, `parseSessionId()`
  accepts custom names, command sync falls back to `toGenericCommands()` for
  custom platforms, and `WebhookServer` routes
  `POST /webhooks/:platform/:accountId` to any adapter implementing
  `handleWebhook()`. Note: `SessionPlatform`/`CommandPlatform` accept custom
  names, so consumers with an exhaustive `switch` over the old union should add
  a default branch.
- **Cross-process session locking**: active sessions hold
  `<session dir>/.session.lock` (PID, hostname, process start marker, token,
  timestamp) with exclusive creation, stale-lock recovery for dead PIDs,
  recycled PIDs (same host) and old corrupt locks, and release on
  stop/destroy/shutdown (configurable via `sessions.lock`). `recover()` reports
  lock conflicts instead of taking over an active session.
- **Automatic reconnect policy**: `sessions.reconnect` (enabled by default:
  5 attempts, exponential backoff with jitter, 1s base / 30s max) restarts
  sessions that enter unexpected `failed`/`offline` states or emit `error` /
  throw from `connect()`. Attempts reset on `online`, cancel on manual stop or
  adapter-driven `reconnecting`, never start sessions that were never started or
  were explicitly stopped, and emit `reconnect` / `session:reconnect` events
  (`scheduled`, `attempt`, `recovered`, `exhausted`). `maxDelayMs: 0` means no
  delay and non-finite numeric options fall back to defaults.
- **Graceful shutdown draining**: `bot.drain(timeoutMs?)` waits for in-flight
  command dispatches before sessions stop; `bot.shutdown(timeoutMs?)` uses
  `shutdownTimeoutMs` (default 5000 ms), emits a `shutdown` event with
  `{ drained, activeDispatches }`, and logs when the drain times out.
- Public API type tests (`test/types/public-api.ts` via `test/types.test.mjs`),
  fixture-based adapter tests (`telegram`, `discord`, `whatsapp` payloads and
  message actions), and tests for the previously excluded helper modules
  (`senders`, `telegram`, `discord`, `exif`, `voip`); 307 tests total.

### Fixed

- `WebhookServer.handleRequest()` now only routes paths under its configured
  `basePath` (default `/webhooks`); paths like `/other/telegram/main` return
  404 instead of being matched by suffix. Absolute URLs are reduced to their
  pathname first, so full-URL requests keep working.
- Discord interaction replies that receive a non-2xx webhook response now emit
  an `error` event instead of silently returning `undefined` (covers the
  webhook-mode reply/send/edit paths and gateway interaction responses).
- `converter` ffmpeg argument validation now actually blocks URL arguments
  (the previous `startsWith("-") && includes("://")` check could never match
  a URL), closing the SSRF gap the guard was meant to cover.
- The root entry no longer loads `node-cron`/`scheduler` at import time: the
  `scheduler` export is a lazy facade (root `require` ~59 ms → ~34 ms;
  `node-cron` loads on first `scheduler` access).
- **Silent failures**:
  - `SessionManager` error events were lost (and `onEvent` was skipped) when no
    `error` listener was attached, because `EventEmitter` throws on unhandled
    `error` events; `emitSession` now guards the emit and always notifies
    `onEvent`. `session.json` read/write failures are reported as `storage:error`
    session events (forwarded by bots as `session:storage:error`).
  - `scheduler`: a handler throwing synchronously could escape as an uncaught
    exception and async rejections were swallowed. Failures are now caught
    (including sync throws) and reported via the new per-job `onError` option,
    `scheduler.setErrorHandler(fn)`, or stderr logging by default.
  - `BroadcastEngine` opt-out/checkpoint read/write failures were swallowed;
    they now emit `storage:error`, call the new `onStorageError` option and
    `logger.warn`, while the broadcast still completes.
- `Cooldown` now removes expired entries (on read and periodically as entries
  are written) instead of growing the map forever in long-running bots.
- `encodeSelectCallback` truncates long ids/values at character boundaries
  within 64 bytes so callback data always decodes (previously a mid-escape cut
  made `parseSelectCallback` return `null` and dropped the selection).
- `kindOf()` derives the media type from the URL pathname only, ignoring dots
  in hosts and query strings (`pic.jpg?token=a.b` is now `image`).
- `getPermission()` falls back to the bare user id when looking up `db.users`,
  matching how owner/admin lists are normalized.
- `SessionStatus` transitions now allow `offline -> reconnecting` so adapters
  that report offline before reconnecting (e.g. Discord shard events) reflect
  the real state.
- Session metadata (`session.json`) is written atomically through a temporary
  file + rename, preventing truncated metadata on a crash mid-write.
- Reserved the custom platform name `all` to avoid colliding with the `"all"`
  command-platform filter.

- **WhatsApp pairing code flow**: `Connection.maybePairing()` now waits for the
  Baileys Noise handshake / `pair-device` frame instead of polling a
  non-existent `sock.ws.readyState` (which added a 30 second delay and made
  codes fail). Pairing-code mode also suppresses QR `prepare` events so the
  dashboard keeps showing the code, and emits the raw 8-character code plus a
  formatted display value.
- **WhatsApp reconnect**: unexpected connection closes now clear the dead
  socket before retrying, so reconnects work (including the server's
  `restartRequired` close right after a successful pairing).
- **WhatsApp error reporting**: `Connection.emitError()` emits the `error`
  event instead of recursing and swallowing it, so pairing/session failures
  surface in logs and the dashboard.

### Changed

- **Deprecated/legacy API cleanup**:
  - WhatsApp `Connection` now calls the named `makeWASocket` export (falling
    back to the default export on older Baileys) and loads folder sessions
    through `createFolderAuthState()` instead of the deprecated
    `useMultiFileAuthState`; the dead `makeInMemoryStore` branch was removed
    (Baileys no longer exports it) while existing `session_dir` folders remain
    compatible.
  - `discord.thinking()` and legacy Discord reply wrappers use
    `flags: MessageFlags.Ephemeral` (or its numeric value) instead of the
    deprecated `ephemeral: true` option.
  - `telegram.fetchFile()` now builds the file URL from `file_path` + API token
    when `@grammyjs/files` is not hydrated, and fetches through `proxyFetch()`;
    legacy `Platform.startTelegram()` uses grammY's `baseFetchConfig.agent`
    instead of a custom `baseFetch`.
  - v1 WhatsApp senders pass the socket's configured `proxy` to media,
    thumbnail and contact-photo fetches, and rename their legacy `ephemeral`
    options-bag parameter to `sendOptions` (same positional behaviour).
  - `buttons.sendTelegram()` uses Telegram HTML parse mode with escaped text
    instead of legacy Markdown.
- Upgraded `@whiskeysockets/baileys` from `v7.0.0-rc14` to `7.3.0`. The release
  includes the pairing-code fixes (waiting for the `companion_hello` reply,
  checking the `primary_hello` notification stage, fixing the pairing nonce and
  handling interrupted pairing), which fixes phone-number pairing completing
  with `pair-success` followed by the expected `restartRequired` reconnect.
- License changed from MIT to **MPL-2.0**: `LICENSE` now contains the full
  Mozilla Public License 2.0 text, `package.json` reports `MPL-2.0`, and the
  README badge and package metadata test were updated.
- Coverage gate now includes `sdk/telegram`, `sdk/discord`, `sdk/senders`,
  `sdk/exif` and `sdk/voip` (no test exclusions) and is raised to lines ≥ 80%,
  functions ≥ 78%, branches ≥ 68% (current ~84% / 82% / 72%).

### Removed

- Unused runtime dependencies with no references in the codebase:
  `fluent-ffmpeg`, `form-data`, `libsodium-wrappers`, `mime-types`, `miniget`,
  `node-id3` and `rootpath` (lockfile pruned; `npm audit` remains clean).

## [2.1.1] - 2026-12-26

### Changed

- npm releases now publish from GitHub Actions using OIDC trusted publishing
  with automatic provenance, without a long-lived `NPM_TOKEN` secret.

## [2.1.0] - 2026-12-25

### Added

- **Modern parity for v1 features** in `@hashanox/sdk`:
  - Commands: `defineCommand()` (maps v1 `define`/`defineBot` fields), option
    schemas with `ctx.named` + coercion/choices/required checks, gates
    (`groupOnly`, `privateOnly`, `botAdminOnly`, `registeredOnly` with
    `commands.isRegistered`), Discord slash option sync (`options`), auto sync
    on start (`syncCommandsOnStart`), and `CommandLoader` compatibility with v1
    plugin files (`{ name, command, run }`, `define()`, `defineBot()` shapes).
  - Lifecycle: `bot.installShutdownHandlers()` and
    `bot.watchMemory({ limitMb, onLimit })` (emits `memory:limit`).
  - Incoming media: `IncomingMessage`/`CommandContext` gain `media` metadata and
    `download()` (`extract*Media` helpers exported from adapters).
  - WhatsApp adapter: group admin/metadata (`promote`, `demote`,
    `addParticipants`, `removeParticipants`, `groupApprove`, `leaveGroup`,
    `groupInviteCode`, subject/description/announce/restrict), calls/polls/cache
    (`rejectCall`, `watchCalls`, `watchPoll`, `getCachedMessage`), `isBotAdmin`,
    and rich sends (`sendButtons`, `sendIAMessage`, `sendCarousel`, `sendAd`,
    `sendHtml`, `sendRichResponse`, `sendMetaMessage`, `sendAlbum`,
    `sendProgress`, `sendContact`, `sendPtv`, `deleteMessage`,
    `newsletterQuery`).
  - Telegram adapter: `sendVote`, `answerCallback`, `deleteReaction`, `setBio`,
    `setName`, `setShortDescription`, `sendLivePhoto`, `downloadFile`,
    `isBotAdmin`, `api` getter.
  - Discord adapter/content: `embed` in unified content (native embeds on
    Discord, text fallback elsewhere), `isBotAdmin`, media metadata/download.
  - Root utilities/facades: `core`, `text`, `utils`, `menu`, `i18n`, `anti`,
    `queue`, `permission`, `Spam`, `Cooldown`, `Database`, `auth`, `loadConfig`;
    lazy facades for `whatsapp`, `senders`, `telegram`, `discord`, `converter`,
    `proxy`, `exif`, `voip`, `cards`, `verify`, `airich`, `antidelete`,
    `buttons`, `voice`, `discordVoice`, `tools` (loaded only on first access;
    root import stays free of heavy deps/legacy/tools).
  - MemoryAdapter/TestBot: `media`/`download` simulation, `setBotAdmin`.
- Tests: `test/parity.test.mjs` and `test/utility.test.mjs` (261 tests total).
- Docs: README Modern Parity section, updated `docs/legacy.md`,
  `CONTRIBUTING.md` and project structure notes.

### Changed

- Pure/helper modules moved from `legacy/`/`tools/` into `sdk/` (`core`, `text`,
  `exif`, `spam`, `telegram`, `discord`, `senders`, `voip`, `menu`, `i18n`,
  `common/anti`, `common/queue`); `legacy/*`/`tools/*` paths are re-export shims
  so existing imports and subpath exports keep working.
- Coverage gate: lines ≥ 70%, functions ≥ 70%, branches ≥ 65% for
  `dist/cjs/sdk` (heavy platform helper modules excluded; current ~75/67/74).
- Repository metadata, README badges, clone instructions, security advisory
  link, CLI template docs and npm provenance metadata now point at
  `HashanOx/Multi-platform-sdk`.

## [2.0.0] - 2026-12-25

### Added

- **Subpath split**: `@hashanox/sdk/legacy` (v1 compatibility layer: `Platform`,
  `define`/`defineBot`, `runtime`, `sessions`, `senders`, WhatsApp helpers,
  plugins, tools, and modern re-exports) and `@hashanox/sdk/tools` (`cards`,
  `verify`, `i18n`, `voice`, `discordVoice`, `airich`, `antidelete`, `buttons`,
  `menu`, `common.anti`, `common.queue`), plus `@hashanox/sdk/legacy/voip`.
  Documented in `docs/legacy.md`.
- `test/consolidation.test.mjs`: locks the root/legacy/tools boundaries, root
  lazy-loading (no baileys/sharp/discord.js/grammY/legacy/tools on import) and
  the non-colliding default session directories.
- Development hardening: ESLint (flat config, TypeScript-aware), Prettier,
  `.editorconfig`, GitHub Actions CI (Node 20/22), tag-driven publish workflow
  with npm provenance, Dependabot, coverage gate for `dist/cjs/sdk`, package
  integrity tests, `CONTRIBUTING.md`, `SECURITY.md` and this `CHANGELOG.md`.
- `package.json`: `publishConfig.access = "public"`, `verify`/`lint`/`format`/
  `test:coverage`/`prepublishOnly` scripts, homepage and bugs links (now
  `HashanOx/Multi-platform-sdk`).

### Changed

- **Breaking — root is modern-only**: `@hashanox/sdk` now exports `createBot`,
  `AkanoBot`, `SessionManager`, commands, unified content/actions/markdown,
  webhooks, broadcast, testing, `PersistentStore`, crypto, logger, `wizard` and
  `scheduler`. The v1 API (`Platform`, `define`, `runtime`, `sessions`,
  `senders`, `Database`, `Function`, `Exif`, `Spam`, `callFor`, WhatsApp/TG/DC
  helper namespaces, `Config`, `loadConfig`) moved to `@hashanox/sdk/legacy`;
  tools moved to `@hashanox/sdk/tools`. `Platform.*` static attachments are
  attached by the legacy entry only.
- **Breaking — no import-time side effects at the root**: `dotenv/config`
  loading, the global `unhandledRejection` handler and eager `Config =
  loadConfig()` moved to the legacy entry.
- **Breaking — legacy default session directories changed** to avoid colliding
  with modern `./sessions`: `Platform`/`Connection` use `./session-legacy` and
  `Sessions` uses `./sessions-legacy`.
- **Breaking — plugins are legacy-only**: the `plugins_dir` / `define()` /
  `defineBot()` file-plugin system lives in `@hashanox/sdk/legacy`; modern bots use
  category command files (`{ category, commands }`) with `CommandLoader`.
- Source layout consolidated: legacy modules moved to `legacy/`, optional tools
  to `tools/`; shared engine stays in `lib/` (`auth`, `connection`, `database`,
  `serialize`) and `sdk/` (`whatsapp`, `common/converter|proxy|filetype|cooldown|permission`).
  Usage audit found no orphaned modules, so no files were deleted.
- Coverage gate raised to lines ≥ 70%, functions ≥ 70%, branches ≥ 68% for
  `dist/cjs/sdk`; lint/format now cover `legacy/` and `tools/` as well.
- README Quick Start now uses `createBot` for all platforms; legacy docs moved
  to `docs/legacy.md`; `examples/whatsapp-bot.js` modernized and
  `examples/legacy-whatsapp-bot.js` added.
- **Node.js >= 22 required** (Node 20 reached end-of-life in April 2026); CI runs
  Node 22 and 24.
- Dependency hardening: `file-type` upgraded to 22.4.0 (ESM-only, loaded through
  an ESM-safe helper that also supports the old CJS API), `sharp` 0.35.6 and
  `form-data` 4.0.7 (security fixes), `mongodb` and Discord voice packages
  (`@discordjs/voice`, `@discordjs/opus`) moved to optional peer dependencies —
  install them only when you use those features. `npm audit --omit=dev` is clean.
- `typescript` moved from `dependencies` to `devDependencies`.
- Performance: root import ~990 ms → ~100 ms and ~165 MB → ~84 MB RSS; `createBot()`
  path 346 ms → ~24 ms. Baileys, sharp, grammY/discord.js adapters now load
  lazily; scrypt-derived session keys are cached; auth writes are coalesced;
  per-message logger/options allocations removed.
- Repository metadata and generated-project docs link to `HashanOx/Multi-platform-sdk`; fork
  attribution in README simplified to "Forked from kutashiakanocanzy".

### Fixed

- `converter.ts` no longer statically imports `sharp`; ffmpeg duration helper
  avoids an async Promise executor; corrupt-database errors include `cause`.

## [1.2.0] - 2026-12-25

### Added

- **Strict TypeScript**: `strict: true` across the build, typed `BotEvents`
  overloads for `bot.on/once/off/emit`, and a strict-DTS compile fixture test.
- **Persistence**: `PersistentStore` (JSON file or any Database URL), serializable
  wizard snapshots (`Wizard.snapshot()/restore()`) with resumable
  `WizardRunner` state + `maxAgeMs`, and persisted scheduler jobs with
  `registerHandler` / `restore` / `createScheduler`.
- **Command sync**: `bot.syncCommands()` pushes commands to Telegram
  `setMyCommands` and Discord slash commands (global/guild); Discord gateway
  slash commands and components now dispatch through the command registry.
- **Unified rich content**: `UnifiedContent` objects (`markdown`, media,
  captions, buttons, polls, silent, replyTo) rendered natively per platform,
  with pure builders for custom pipelines.
- **Session encryption at rest**: AES-256-GCM for `session.json` and WhatsApp
  auth state (`SDK_SESSION_KEY` / `sessions.encryption`).
- **Broadcast v2**: `concurrency`, `platformRateLimits`, checkpoint/resume via
  `stateFile`/`resume`/`jobId`, rich media broadcasts, logger integration.
- **Observability**: `Logger`/`createLogger`, `bot.health()`, `bot.metrics()`,
  `command:duration` events with `durationMs`, webhook `/metrics` endpoint.
- Performance: lazy-loaded Baileys/sharp/adapters, cached scrypt key, coalesced
  auth writes, hot-path trims; 38 new tests (222 total).

### Changed

- `AddSessionOptions.accountId` is optional when `id` is provided.
- Session metadata now also persists `mode`, webhook settings, `publicKey` and
  `botInfo` so webhook sessions recover after restart.

## [1.1.0] - 2026-12-25

### Added

- Webhook mode for Telegram (secret-token verified updates) and Discord (HTTP
  interactions with Ed25519 verification, PING, deferred responses, slash and
  component commands), plus `WebhookServer`, `bot.startWebhookServer()` and
  `bot.handleWebhookRequest()`.
- Unified message actions on all platforms: `edit`, `typing(durationMs?)`,
  `read`, `forward`, alongside reply/send/react/delete.
- `formatMarkdown` / `formatFor` unified markdown formatter for WhatsApp,
  Telegram MarkdownV2, Discord and plain text.
- `BroadcastEngine` cross-platform broadcasts with throttling, retries, dedupe,
  persistent opt-outs and `attach()` auto opt-out.
- In-memory test harness: `createTestBot`, `TestBot`, `MemoryAdapter`.
- `create-hashan-bot` scaffolding CLI with project templates and generated tests.
- 43 new tests (184 total).

## [1.0.0] - 2026-12-24

### Added

- Initial production release of the multi-platform bot SDK: WhatsApp (Baileys),
  Telegram (grammy) and Discord (discord.js) via unified adapters, session
  manager (`createBot`), category-based command registry with permissions,
  cooldowns and middleware, plugins, rich messages, voice helpers, database auth
  and sessions, tools (menus, i18n, scheduler, cards, AI rich messages, wizard,
  anti-delete, scraper, proxy, converters), examples and 141 tests.
