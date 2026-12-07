# DeepSeek launch and harness parity

## DeepSeek for Cloudflare Agents

1. Bundle the pinned DeepSeek engine so a clean npm install can run in a SQLite Durable Object with plain Wrangler. Keep the engine and its observer API independently usable. Verify request routing, metering hooks, and installed TypeScript declarations.
2. Add failure details, interrupted output when available, total usage, and explicit model settings to the engine. Keep segment usage unchanged for existing consumers.
3. Fix durable partial approvals and cancellation. Preserve existing operation, tool, and transcript records. Test upgrades from the published engine.
4. Build a `DeepSeekHarness` capability on the Cloudflare Agents Lifecycle. Queue new prompts behind approval and let answers reach the parked turn. Test that provider requests are sent once, unsafe tool calls are dispatched once, and restarts preserve approvals. Report the measured recovery time.
5. Ship a runnable, authenticated Worker starter and an approval-across-redeploy demo. Release 0.1.0 with trusted publishing after verifying the installed archive.
6. Add streaming events, multiple sessions, standard-schema tools, and model-supported images and reasoning in a follow-up release.

## Checkfu harness parity

Run one suite against Pi, DeepSeek, OpenCode, Codex, Claude Code, Antigravity, Grok Build, and custom endpoints. Cover the model request, tool outcomes, authorization, approvals, history, recovery, usage, and Checkfu's product surfaces. Test real adapters and keep current gaps explicit until each scenario passes. Validate controls against the selected harness and model during the transition.

Start with protocol negotiation and container isolation. Then qualify long turns, tool history, and recovery against both deployment orders. Prove each vendor's session and parallel tool behavior in isolation before depending on it. Complete images, reasoning, limits, and subagents with the same behavior across harnesses. Test capability limits against the selected model.

## Public Harnesses API

Expose Cloudflare Agents Lifecycle capabilities with a shared session interface. Use the native container binding for container-backed agents. Give the host control of tools, approvals, credentials, and accounting. Keep Checkfu's provider catalog, tenant policy, product workflows and publication in Checkfu. Make Pi and OpenCode extensions usable with the upstream Agents harnesses. Qualify each public starter in Workerd and make Checkfu use the same portable interfaces before the public 0.1.0 release.

## Compatibility and release criteria

Keep existing storage keys, tables, transcript formats and model-visible names readable. Make changes additive where possible, and test stored state from the last published release whenever a format changes. Document the difference between engine recovery and a harness's at-most-once tool dispatch guarantee. A tool marked safe to replay may run again after an interrupted call.

Verify fresh installs from the exact packed archives. Checkfu uses controlled providers for repeatable testing and qualifies the integrated product before release. Publish changed packages with Checkfu Server, with the standalone DeepSeek launch as a coordinated exception.
