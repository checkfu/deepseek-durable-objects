# Low-level engine

Import `openDeepSeekSession` from `@checkfu/deepseek-durable-objects` or its `/engine` subpath. Use one live runtime per SQLite Durable Object session. Give it your storage, model settings, and tool host.

Use `baseUrl: null` for DeepSeek or OpenRouter. A custom provider needs an explicit endpoint. Set `model`, `provider`, `system`, `maxTokens`, or `contextWindow` on the runtime to override its first turn's settings.
Set `reasoningEffort` on the turn to override the runtime default. Pass the same turn when resuming after approval.

Call `submit` and `settle` with the same operation ID. Drive recovery through the object's alarm, or set `recoveryAlarm: false` if the host owns recovery. Use `modelRequests` for accounting and `fetchUpstream` for custom transport. Set `whenParked: "reject"` to refuse new prompts while an approval waits.

Read `totalUsage` for the whole operation and `usage` for the latest segment. An interrupted turn reports its cause and any saved partial text. Preview text is provisional until the turn settles.

Set `includeReasoning: true` to read the provider's reasoning as `reasoningText` on a finished operation. The field includes reasoning from segments before an approval and is absent when the provider returned none.

The engine saves a parked tool's outcome after it returns. It may call that tool again if the isolate stops inside its callback. Use `DeepSeekHarness` or a host-owned dispatch journal for tools with side effects.

The [engine Worker example](../examples/worker/) shows the raw alarm and HTTP integration.
