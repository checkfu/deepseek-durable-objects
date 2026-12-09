import assert from "node:assert/strict"
import { openDeepSeekSession } from "@checkfu/deepseek-durable-objects"
import { openDeepSeekSession as engine } from "@checkfu/deepseek-durable-objects/engine"
import { withDeepSeekDispatch } from "@checkfu/deepseek-durable-objects/transport"

assert.equal(typeof engine, "function")
assert.equal(openDeepSeekSession, engine)
assert.equal(typeof withDeepSeekDispatch, "function")
