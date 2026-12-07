# Changelog

## Unreleased

- The package root exports the Cloudflare Agents `DeepSeekHarness` capability. Install `agents` to use it. Engine-only consumers should import from `/engine`.
- Cancel parked operations with `cancel` or `abort`. Set `whenParked: "reject"` to require a parked approval to settle before admitting new turns.
- Preserve completed tool outcomes across partial approvals and isolate restarts. A concurrent resume uses the outstanding operation.
- Read structured model failures, the cause of interruption, and any saved partial reply. Use `totalUsage` for totals across tool pauses. Existing `usage` still reports the latest segment.
- Configure the engine's model, provider, system prompt and token limits. Set `recoveryAlarm: false` when the host already owns recovery.
- Deploy the DeepSeek engine with plain Wrangler. The npm package bundles the pinned engine and its Worker transport.
- Import the standalone engine from `@checkfu/deepseek-durable-objects/engine`. The `./workerd` export remains a compatibility plugin.
