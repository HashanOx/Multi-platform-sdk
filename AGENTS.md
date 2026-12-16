# Project notes

## Test environment
`npm run test` runs `npm run build` (tsc) first. `node_modules` is not installed in this sandbox and `tsc` is not available globally, so `npm run test`/`npm run build` cannot complete here (`tsc: not found`). Project rule: do not run `npm install`. Verify fixes by reading the edited files and running standalone Node checks instead.

## Stack
TypeScript SDK; build: `npm run build`; tests: `node --test "test/*.test.mjs"` after a successful build.
