# Changelog

## Unreleased

- Removed the `./workerd` export and the `recordRequests` option. Both were deprecated and unused; use `modelRequests` to observe provider streams.

- Create and fork named harness sessions in one Durable Object. Each session owns its operations, approvals, and reset. Named tools receive a stable invocation ID for deduplication.

- Run isolated engine sessions in shared Durable Object storage with an operation namespace and host-owned alarm recovery.

- Define harness tool inputs with JSON Schema or Standard JSON Schema converters such as Zod. The harness validates the original JSON arguments before requesting approval or calling the tool.

## 0.0.6

- Preserve the dispatch and fetch hooks installed by existing `/transport` callers. Engines configured with their own request hooks use those settings.

- A host with durable tool receipts can reconcile an interrupted tool and continue without sending the tool again.

- Keep saved replies and approval events when a submitted message reuses their ID.
- Tools that do not change shared state or pause for approval can opt into DeepSeek's concurrent execution.
- Return inline images from engine tools for vision models. Restarting image preparation does not repeat a completed tool.

- Hosts can set the maximum number of images in a combined turn.
- Send images to a vision model through the engine with a Cloudflare Images binding. Image references survive restart, and older images are pruned from model input as the request budget fills.
- Set reasoning effort on an individual engine turn without changing the default for later turns.
- DeepSeekHarness watches stream reply text. A watcher that reconnects during a running turn sees its current text.

## 0.0.5

- Use the Cloudflare Agents `DeepSeekHarness` capability from `/harness`. Install `agents` to use it.
- Cancel parked operations with `cancel` or `abort`. Set `whenParked: "reject"` to require a parked approval to settle before admitting new turns.
- Preserve completed tool outcomes across partial approvals and isolate restarts. A concurrent resume uses the outstanding operation.
- Read structured model failures, the cause of interruption, and any saved partial reply. Use `totalUsage` for totals across tool pauses. Existing `usage` still reports the latest segment.
- Configure the engine's model, provider, system prompt and token limits. Set `recoveryAlarm: false` when the host already owns recovery.
- Deploy the DeepSeek engine with plain Wrangler. The npm package bundles the pinned engine and its Worker transport.
- Import the standalone engine from the package root or `/engine`. The `/workerd` export remains a compatibility plugin.
