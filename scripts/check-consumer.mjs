import assert from "node:assert/strict";
import { openDeepSeekSession } from "@checkfu/deepseek-durable-objects";
import { openDeepSeekSession as engine } from "@checkfu/deepseek-durable-objects/engine";
import { withDeepSeekDispatch } from "@checkfu/deepseek-durable-objects/transport";
import { deepSeekWorkerdBuild } from "@checkfu/deepseek-durable-objects/workerd";

assert.equal(typeof openDeepSeekSession, "function");
assert.equal(openDeepSeekSession, engine);
assert.equal(typeof withDeepSeekDispatch, "function");
assert.deepEqual(deepSeekWorkerdBuild, { name: "deepseek-durable-objects-workerd" });
