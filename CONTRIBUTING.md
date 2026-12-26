# Contributing to @hashanox/sdk

Thanks for helping improve the SDK! This guide covers setup, the quality gates
that CI enforces, and the conventions we follow.

## Requirements

- Node.js **>= 22** (CI runs Node 22 and 24)
- npm (the repo ships a `package-lock.json`; use `npm ci` for reproducible installs)

## Setup

```bash
git clone https://github.com/HashanOx/Multi-platform-sdk.git
cd Multi-platform-sdk
npm ci
npm run build     # compiles dist/cjs + dist/esm + .d.ts
npm test          # build + node --test
```

## Scripts

| Command | What it does |
|---|---|
| `npm run build` | Compile CJS + ESM + declarations into `dist/` |
| `npm run typecheck` | Strict TypeScript check (`tsc --noEmit`) |
| `npm run lint` / `npm run lint:fix` | ESLint over `sdk/`, `lib/`, `legacy/`, `tools/`, `test/`, `bin/` |
| `npm run format` / `npm run format:check` | Prettier for maintained sources (`sdk/`, `legacy/`, `tools/`, `test/`, `bin/`) |
| `npm test` | Build, then run the whole suite |
| `npm run test:only` | Run tests against the existing `dist/` |
| `npm run test:coverage` | Build, run tests, enforce the coverage gate |
| `npm run verify` | Everything CI runs: lint + format check + typecheck + coverage |

`npm run verify` is the gate before opening a PR. `prepublishOnly` runs it before
any `npm publish`.

## Conventions

### TypeScript

- `strict: true` is on — keep new code strictly typed.
- Avoid `any` when a real type is practical, but platform payloads (WhatsApp
  raw messages, Discord interactions, Telegram updates) are intentionally loose;
  `no-explicit-any` is disabled for that reason.
- Public API additions should include types exported from `sdk/index.ts`
  (root), `legacy/index.ts` (legacy v1 API) or `tools/index.ts` (optional
  tools), as appropriate, plus JSDoc. Keep the modern root free of legacy/tools
  imports.
- `sdk/version.ts` (`SDK_VERSION`) must match `package.json`'s `version`
  (enforced by tests).

### Performance

- **Never add a static import of a heavy dependency** (`discord.js`, `grammy`,
  `@whiskeysockets/baileys`, `sharp`, `mongodb`, …) to a module loaded from the
  package root. Load it lazily via `need("pkg")` (or dynamic `import()` in
  `SessionManager.loadAdapter`) at the point of use. Tests in
  `test/lazy-perf.test.mjs` guard the root and `createBot()` import paths.
- Session crypto derives its key via scrypt, which is cached — keep expensive
  derivations out of per-message hot paths.
- Auth/database writes are coalesced; don't add unbounded synchronous writes.

### Tests

- Tests use the built-in `node:test` runner and run against `dist/` (`npm test`
  builds first).
- Use the in-memory harness (`createTestBot` from `sdk/testing.ts`) for command,
  middleware, webhook and broadcast tests — **no network calls or real tokens**.
- Use temporary directories (`fs.mkdtempSync(path.join(os.tmpdir(), ...))`) and
  clean them up in `afterEach`; never write inside the repo during tests.
- Add a regression test for every bug fix.
- Coverage gate (`npm run test:coverage`): lines ≥ 70%, functions ≥ 70%,
  branches ≥ 65% across `dist/cjs/sdk/**` (modern core + shared engine); the
  large platform helper modules (`telegram`, `discord`, `senders`, `exif`,
  `voip`) are excluded from the gate. Legacy code under `legacy/` and tools
  under `tools/` are exercised by the legacy suites; new modern modules in
  `sdk/` are expected to be well covered (most are > 90%).

### Code style

- ESLint flat config lives in `eslint.config.mjs`; Prettier config in
  `.prettierrc.json`. Run `npm run lint:fix` and `npm run format` before
  committing.
- `sdk/`, `legacy/`, `tools/`, `test/`, `bin/` are Prettier-formatted and
  linted; `lib/` (shared engine inherited from v1) is linted but excluded from
  Prettier via `.prettierignore` to avoid churn.

## Pull requests

1. Branch from `main`: `git checkout -b fix/short-description`.
2. Keep changes focused; update `README.md` and `AGENTS.md` when behavior or
   internals change.
3. Run `npm run verify` and make sure it passes.
4. Write a clear PR description: what changed, why, and how it was tested.
5. Add an entry under `## [Unreleased]` in `CHANGELOG.md` for user-visible
   changes.

CI (`.github/workflows/ci.yml`) runs lint, format check, typecheck, build and
tests on Node 22 and 24, plus the coverage gate on Node 22.

## Releases

Releases are tag-driven:

1. Bump `version` in `package.json` and `SDK_VERSION` in `sdk/version.ts`.
2. Move `CHANGELOG.md` entries from `[Unreleased]` into the new version section.
3. Commit, tag `vX.Y.Z`, and push the tag.
4. `.github/workflows/publish.yml` runs `npm run verify` and publishes to npm.
   It uses the `NPM_TOKEN` repository secret when set, otherwise falls back to
   npm trusted publishing (GitHub OIDC).

## Reporting security issues

Please do **not** open public issues for vulnerabilities — see
[SECURITY.md](./SECURITY.md).
