# Project notes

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
- `sdk/bot.ts` — AkanoBot / createBot: unified developer-facing API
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
- `sdk/index.ts` — Added exports for SessionManager, AkanoBot, CommandRegistry, CommandLoader, and new types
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
