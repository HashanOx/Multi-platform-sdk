## Confirmed Bugs (verified against source)

| # | File | Line | Bug | Impact |
|---|------|------|-----|--------|
| 1 | `sdk/voice.ts` | `decodeOpus` | Calls `encoder()` (an Opus **encoder**) then `dec.decode(packet)`. Encoders have no `.decode()` method. | `dec.decode is not a function` — voice decode always throws |
| 2 | `sdk/senders.ts` | `sendProgress` | Calls `await sock.delay(800)`. Baileys sockets have no `.delay()` method. | Progress animation never runs; falls back to single message |
| 3 | `sdk/senders.ts` | `sndAlb` | `delete options.text`, `delete options.caption`, `delete options.delay`, etc. | Mutates the caller's `options` object, corrupting it for reuse |
| 4 | `sdk/telegram.ts` | `sendRichMessage`, `sendRichMessageDraft` | Calls `/sendRichMessage` and `/sendRichMessageDraft` Telegram API endpoints | These are not real Telegram Bot API methods — always fails |
| 5 | `sdk/verify.ts` | `sweepExpired` | `isStale = now > expiresAt + config.expiresIn` where `expiresAt` was already `creation + expiresIn` | Sessions expire at **2×** the configured interval |
| 6 | `lib/database.ts` | `mongoDriver.close` | Closes and deletes the **shared cached** Mongo client from the `mongoClients` map | Closing one driver breaks all other drivers sharing the same URL |
| 7 | `sdk/buttons.ts` | `Buttons.build("discord")` | All buttons in one Discord action row, `.slice(0, 5)` | Discord allows 5 components per row; buttons 6+ are silently dropped |
| 8 | `sdk/core.ts` | `formatSize` | `if (!n \|\| n < 0 \|\| !isFinite(n)) return ""` — `0` is falsy | `formatSize(0)` returns `""` instead of `"0.0B"` |

## Additional bug

| # | File | Line | Bug |
|---|------|------|-----|
| 9 | `sdk/whatsapp.ts` | `file()`, `media()` | Sets `content.mimetype` at the **top level** of the message object (`{ audio: buf, mimetype: "audio/mpeg" }`). Baileys expects mimetype inside the media object, so the top-level `mimetype` is silently ignored. |

## Files to Fix

- `sdk/voice.ts` — fix `decodeOpus` to use a real Opus decoder
- `sdk/senders.ts` — replace `sock.delay()` with `delay()` from `lib/function.ts`; stop mutating caller's `options` in `sndAlb`
- `sdk/telegram.ts` — remove/fix calls to non-existent Telegram API methods
- `sdk/verify.ts` — fix `sweepExpired` interval math (don't double-count `expiresIn`)
- `lib/database.ts` — `mongoDriver.close` should not destroy the shared cached client
- `sdk/core.ts` — `formatSize(0)` should return `"0.0B"`
- `sdk/buttons.ts` — split Discord buttons into multiple action rows (max 5 per row)
- `sdk/whatsapp.ts` — nest `mimetype` inside the media object in `file()` and `media()`