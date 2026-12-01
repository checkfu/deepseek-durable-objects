import assert from "node:assert/strict";
import { access } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { openDeepSeekSession } from "@checkfu/deepseek-durable-objects";
import { withDeepSeekDispatch } from "@checkfu/deepseek-durable-objects/transport";
import { deepSeekWorkerdBuild } from "@checkfu/deepseek-durable-objects/workerd";

assert.equal(typeof openDeepSeekSession, "function");
assert.equal(typeof withDeepSeekDispatch, "function");
const provider = fileURLToPath(import.meta.resolve("@deepseek-ai/dsh-llm-deepseek"));
const transport = deepSeekWorkerdBuild.resolveId.handler(
  "deepseek-durable-objects:workerd-transport",
  provider,
);
assert.ok(transport?.endsWith("/dist/WorkerdTransport.js"));
await access(transport);
assert.match(deepSeekWorkerdBuild.transform("", provider) ?? "", /import \{ fetch \}/u);
