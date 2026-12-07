# DeepSeek Durable Objects

Run a DeepSeek agent loop inside a SQLite-backed Cloudflare Durable Object. The package persists native session history, recovers interrupted turns, and resumes parked tool calls. It supports DeepSeek's API and the OpenRouter Messages route.

## Install

```sh
npm install @checkfu/deepseek-durable-objects
```

Install `agents@^0.35.0` alongside the package to use `DeepSeekHarness` with the Cloudflare Agents Lifecycle. Engine-only consumers can use the `/engine` entry point on Node or Workers.

`DeepSeekHarness` journals each tool attempt before execution. A started parked tool runs again only if its original and current configurations both allow safe replay. A hard restart reports an interrupted model request without sending it again. Pass the supplied `AbortSignal` through tool calls. An uncooperative callback can hold the queue until it returns.

## Use with a Worker

Import `openDeepSeekSession` from `@checkfu/deepseek-durable-objects/engine`. Keep one live runtime per Durable Object session. Pass the object's SQLite storage, a stable session ID, the initial model configuration, and a tool host. Keep the provider and model pinned for that runtime.

Use `baseUrl: null` for the default `deepseek` or `openrouter` endpoint. Set an explicit base URL for a custom provider. Set `reasoningEffort` to `low`, `high`, or `max` to override the provider default.

Call `submit`, `settle`, and `abort` from the host's turn lifecycle. Use the same operation ID when recovering or resuming a turn. Drive recovery from the Durable Object alarm. The host supplies credentials and decides which tools can run, how to publish replies, and how to record usage. Use `modelRequests` to observe provider requests and record usage. Set `fetchUpstream` if the host owns the inference connection.

A settled `refused` outcome contains a safe display message and the final token usage. Preview text is provisional. Replace it with the settled message when the provider refuses a response.

Use `totalUsage` to include earlier segments after a tool pause. `usage` covers the latest segment. An interrupted turn reports whether it was aborted or recovered after a restart, and includes partial text when the engine saved it.

Set `recoveryAlarm: false` if your host already schedules recovery. To override the initial turn's configuration, set `model`, `provider`, `system`, `maxTokens`, or `contextWindow` on the runtime.

The engine saves each returned parked-tool result before resuming the model. If a tool is interrupted before it returns, the raw engine may call it again. Hosts should journal dispatch before starting a tool with side effects.

Call `cancel(operationId)` or `abort(operationId)` to stop a running turn or cancel a parked approval. A cancelled parked turn stays in the native log and is hidden from later model requests. Set `whenParked: "reject"` to refuse new turns while a visible approval is waiting.

Deploy with plain Wrangler and `nodejs_compat`. The [Worker starter](examples/worker/README.md) includes a SQLite Durable Object and alarm recovery. The previous `./workerd` plugin remains available for existing builds.

## Develop

Run `bun install --frozen-lockfile` and `bun run verify`. Commit the generated `dist/` when source changes. CI also installs the package in clean consumers and exercises Workerd recovery.

Configure [trusted publishing](https://docs.npmjs.com/trusted-publishers/) for `checkfu/deepseek-durable-objects` and `ci.yml` with `npm publish` allowed. To release, merge the version bump and push the matching `v<version>` tag. CI publishes the verified tarball, checks its registry integrity, and attaches it to the GitHub release.
