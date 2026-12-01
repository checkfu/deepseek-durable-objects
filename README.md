# DeepSeek Durable Objects

Run a DeepSeek agent loop inside a SQLite-backed Cloudflare Durable Object. The package persists native session history, recovers interrupted turns, and resumes parked tool calls. It supports DeepSeek's API and the OpenRouter Messages route.

## Install

```sh
bun add github:checkfu/deepseek-durable-objects#v0.0.1
```

GitHub releases also include an installable tarball and its SHA-256 checksum. Checkfu pins this repository to an exact commit in its Bun catalog.

## Use with a Worker

Import `openDeepSeekSession` from `deepseek-durable-objects`. Construct one runtime per Durable Object. Pass the object's SQLite storage, a stable session ID, the initial model configuration, and a tool host. Keep the provider and model pinned for that runtime.

Call `submit`, `settle`, and `abort` from the host's turn lifecycle. Use the same operation ID when recovering or resuming a turn. Drive recovery from the Durable Object alarm. The host supplies credentials and decides which tools can run, how to publish replies, and how to record usage. Use `withDeepSeekDispatch` from `deepseek-durable-objects/transport` to intercept a model dispatch for accounting.

Add `deepSeekWorkerdBuild` from `deepseek-durable-objects/workerd` to the Worker bundler using Cloudflare's Node compatibility. With Alchemy, load the plugin in the Worker source provider so the build sidecar can resolve it. The [standalone Worker fixture](test/fixtures/worker.mjs) shows the storage and tool interfaces in use.

## Develop

Run `bun install --frozen-lockfile` and `bun run verify`. The checks include the compiled package, direct provider fixtures, and a Workerd restart against the same SQLite Durable Object. Commit the generated `dist/` after changing the source so pinned Git installs can use it directly. To release, update the version and lockfile, merge to `main`, and push the matching `v<version>` tag.
