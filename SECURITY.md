# Security Policy

## Supported versions

| Version | Supported |
|---|---|
| 1.2.x | ✅ |
| < 1.2 | ❌ |

## Reporting a vulnerability

Please **do not** report security issues in public GitHub issues, discussions or
pull requests.

- Preferred: open a private **GitHub Security Advisory** on the repository
  (`Security → Report a vulnerability`, or
  <https://github.com/HashanOx/Multi-platform-sdk/security/advisories/new>).
- Include a description, reproduction steps / proof of concept, affected
  versions and any suggested fix.
- You can expect an initial acknowledgement within a few days. Please allow
  time for a fix and release before public disclosure.

## Security notes for users and contributors

- **Never commit secrets.** Bot tokens, API keys, session directories
  (`sessions/`), `data/` and `.env` files are gitignored — keep them that way.
- **Session encryption at rest** is opt-in via `SDK_SESSION_KEY` /
  `sessions.encryption`. Use a long random passphrase and keep it out of source
  control. Encrypted sessions cannot be recovered without the key.
- **Webhooks**: configure a Telegram `secret` token and a Discord `publicKey`.
  Both are verified on every request (`X-Telegram-Bot-Api-Secret-Token`,
  Ed25519 signature). Terminate TLS in front of the webhook server.
- **Untrusted input**: message content, updates, webhook bodies and media are
  untrusted. Do not `eval` or shell-interpolate them; ffmpeg/converter arguments
  are validated, keep it that way when extending converters.
- **Dependencies**: `npm audit` reports are reviewed; Dependabot is enabled for
  npm and GitHub Actions.
- **Tests must not make network calls or use real credentials** — use
  `createTestBot()` / temp directories.
