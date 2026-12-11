> [!WARNING]
> **Deprecated:** Checkfu has simplified to a single Pi Durable runtime in [`checkfu/checkfu`](https://github.com/checkfu/checkfu) (`packages/pi`). DeepSeek models remain supported in Checkfu through OpenRouter, Cloudflare Workers AI, and custom OpenAI/Anthropic-compatible provider endpoints. This standalone repository is no longer actively maintained.

# DeepSeek Durable Objects

Run DeepSeek's own agent loop in a SQLite Durable Object, with durable approvals and tools you control.

```sh
npm install @checkfu/deepseek-durable-objects agents@^0.35.0
```

```ts
import { DurableObject } from "cloudflare:workers";
import { Lifecycle } from "agents/lifecycle";
import { DeepSeekHarness } from "@checkfu/deepseek-durable-objects/harness";

interface Env {
  DEEPSEEK_API_KEY: string;
}

export class Assistant extends DurableObject<Env> {
  harness = new DeepSeekHarness({
    apiKey: this.env.DEEPSEEK_API_KEY,
    model: "deepseek-flash",
  });

  lifecycle = Lifecycle.install(this).use(this.harness);
}
```

Deploy with plain Wrangler. The [approval starter](examples/harness-worker/) includes a refund tool, bearer authentication, and a demo that resumes a waiting approval after redeploy.

- Started model requests are sent once. Workerd recovered a hard-stopped request in about 29 seconds and reported it as interrupted. [Recovery tests](test/Harness.test.ts)
- Approvals survive restarts. Started tools run again only when explicitly marked safe for replay at both admission and recovery. Pass the supplied `AbortSignal` to tool callbacks. [Approval and replay tests](test/Harness.test.ts)
- Tool inputs accept JSON Schema or a [Standard JSON Schema](https://standardschema.dev/json-schema) converter such as a Zod object.
- The package bundles the pinned release candidate of DeepSeek's open-source harness. The adapter sends a stable per-object identifier in `x-deepseek-harness-user-id`.

Use the default session or create named sessions with the same Lifecycle capability. Forks keep the source history and start with their own operations and approvals. This package uses the experimental Cloudflare Agents harness interface. [Pi](https://developers.cloudflare.com/agents/harnesses/pi/) · [OpenCode](https://developers.cloudflare.com/agents/harnesses/opencode/)

Reset the session before changing its provider or model, or start a different Durable Object.

The [low-level engine](docs/ENGINE.md) is available at the package root and `/engine` on Node 22.18+ or Workers. To develop, run `bun install --frozen-lockfile` and `bun run verify`.
