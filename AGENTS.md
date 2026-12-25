# Project notes

## Test environment
`npm run test` runs `npm run build` (tsc) first. `node_modules` is not installed in this sandbox and `tsc` is not available globally, so `npm run test`/`npm run build` cannot complete here (`tsc: not found`). Project rule: do not run `npm install`. Verify fixes by reading the edited files and running standalone Node checks instead.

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
Cannot run `npm run build` or `npm run test` in this sandbox (no `tsc`, no `node_modules`).