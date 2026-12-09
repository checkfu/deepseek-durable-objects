# Low-level engine

Import `openDeepSeekSession` from `@checkfu/deepseek-durable-objects` or its `/engine` subpath. Use one live runtime per SQLite Durable Object session. Give it your storage, model settings, and tool host.

Use `baseUrl: null` for DeepSeek or OpenRouter. A custom provider needs an explicit endpoint. Set `model`, `provider`, `system`, `maxTokens`, or `contextWindow` on the runtime to override its first turn's settings.
Set `reasoningEffort` on the turn to override the runtime default. Pass the same turn when resuming after approval.

For a vision model such as `deepseek-flash`, pass a Cloudflare Images binding as `imagesBinding` and send turn `images` with `media_type` and base64 `data`. Each turn accepts up to eight PNG, JPEG, GIF, or WebP images, totaling at most 1,125,000 decoded bytes. The binding converts images to inline JPEG and uses the first frame of animations. Cloudflare can charge for those transformations.

`submit` throws `DeepSeekImageAdmissionError` before model dispatch. Its `code` is `invalid_image` for rejected input or `image_preparation_failed` when image preparation is unavailable.

Hosts that combine several user messages into one turn can set `maxInputImages` up to 600. A lower `maxRetainedImages` also limits new turns, so the engine can send every admitted image. The byte and pixel limits still apply.

The engine stores bytes under session-scoped `dsh-image:` keys and cancelled image admissions under `dsh-cancelled-preparation:` keys. When retained images exceed the provider request budget or `maxRetainedImages`, the request retains the text and replaces the oldest images with placeholders. The engine prepares and sends images inline through Messages.

Call `submit` and `settle` with the same operation ID. Drive recovery through the object's alarm, or set `recoveryAlarm: false` if the host owns recovery. Use `modelRequests` for accounting and `fetchUpstream` for custom transport. Set `whenParked: "reject"` to refuse new prompts while an approval waits.

To run several logical sessions in one Durable Object, give each runtime a unique pair of `operationNamespace` and `sessionId` values. Preserve the pair on reopen and let the host own recovery with `recoveryAlarm: false`. Leave the namespace unset for existing sessions that use the original storage keys. The anonymous identifier sent to DeepSeek remains shared by sessions in the same object.

Read `totalUsage` for the whole operation and `usage` for the latest segment. An interrupted turn reports its cause and any saved partial text. Preview text is provisional until the turn settles.

Set `includeReasoning: true` to read the provider's reasoning as `reasoningText` on a finished operation. The field includes reasoning from segments before an approval and is absent when the provider returned none.

A tool can return `images` alongside `text` on a vision route. The engine uses the same image binding and bounds, and sends the JPEGs inside that tool's result. If a restart interrupts image preparation after a parked tool returned, the engine sends the saved text and reports that the images were interrupted.

The engine saves a parked tool's outcome after it returns. It may call that tool again if the isolate stops inside its callback. Use `DeepSeekHarness` or a host-owned dispatch journal for tools with side effects.

A host with a durable tool journal can supply `tools.recover` to reconcile an interrupted tool. Return the saved result or your journal’s unknown-outcome result for the exact call. Return `undefined` if you cannot confirm its identity. The callback must never execute the tool. Resubmitting the same operation can continue from a reconciled result. If the continuation already reached the provider before a restart, it stays interrupted.

Set `parallel: true` on a tool declaration only if the tool can run alongside siblings, leaves shared state unchanged, and never pauses. The DeepSeek scheduler keeps serial tools exclusive and returns results in model order.

The [engine Worker example](../examples/worker/) shows the raw alarm and HTTP integration.
