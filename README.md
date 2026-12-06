# DeepSeek Durable Objects

Run a DeepSeek agent loop inside a SQLite-backed Cloudflare Durable Object. The package persists native session history, recovers interrupted turns, and resumes parked tool calls. It supports DeepSeek's API and the OpenRouter Messages route.

## Install

```sh
npm install @checkfu/deepseek-durable-objects
```

## Use with a Worker

Import `openDeepSeekSession` from `@checkfu/deepseek-durable-objects`. Construct one runtime per Durable Object. Pass the object's SQLite storage, a stable session ID, the initial model configuration, and a tool host. Keep the provider and model pinned for that runtime.

Use `baseUrl: null` for the default `deepseek` or `openrouter` endpoint. Set an explicit base URL for a custom provider. Set `reasoningEffort` to `low`, `high`, or `max` to override the provider default.

Call `submit`, `settle`, and `abort` from the host's turn lifecycle. Use the same operation ID when recovering or resuming a turn. Drive recovery from the Durable Object alarm. The host supplies credentials and decides which tools can run, how to publish replies, and how to record usage. Use `modelRequests` to observe provider requests and record usage. Set `fetchUpstream` if the host owns the inference connection.

A settled `refused` outcome contains a safe display message and the final token usage. Preview text is provisional. Replace it with the settled message when the provider refuses a response.

Add `deepSeekWorkerdBuild` from `@checkfu/deepseek-durable-objects/workerd` to the Worker bundler using Cloudflare's Node compatibility. With Alchemy, load the plugin in the Worker source provider so the build sidecar can resolve it. The [Worker starter](examples/worker/README.md) includes a SQLite Durable Object and alarm recovery.

## Develop

Run `bun install --frozen-lockfile` and `bun run verify`. Commit the generated `dist/` when source changes. CI also installs the package in clean consumers and exercises Workerd recovery.

Configure [trusted publishing](https://docs.npmjs.com/trusted-publishers/) for `checkfu/deepseek-durable-objects` and `ci.yml` with `npm publish` allowed. To release, merge the version bump and push the matching `v<version>` tag. CI publishes the verified tarball, checks its registry integrity, and attaches it to the GitHub release.
