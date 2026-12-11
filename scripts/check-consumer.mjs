import assert from "node:assert/strict"
import { openDeepSeekSession } from "@checkfu/deepseek-durable-objects"
import { withDeepSeekDispatch } from "@checkfu/deepseek-durable-objects/transport"

const { openDeepSeekSession: engine } = await import("@checkfu/deepseek-durable-objects/engine")

assert.equal(typeof engine, "function")
assert.equal(openDeepSeekSession, engine)
assert.equal(typeof withDeepSeekDispatch, "function")
