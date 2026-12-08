# DeepSeek Durable Objects

Set up with `bun install --frozen-lockfile`. Before pushing, run `bun run build && bun run typecheck`
and the tests next to what you changed (`bun x vitest run <file>`). CI runs `bun run verify` in full.

`dist/` and `THIRD_PARTY_LICENSES.md` are committed. `bun run build` rewrites both. Commit the
result with the source change, or CI fails.

`checkfu/harnesses` pins this package by commit in its `package.json`. A change reaches it only
when that pin moves.
