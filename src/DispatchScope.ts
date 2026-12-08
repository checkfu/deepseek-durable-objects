import { AsyncLocalStorage } from "node:async_hooks"

import type { DeepSeekDispatch } from "./WorkerdTransport.ts"

export const deepSeekDispatchScope = new AsyncLocalStorage<{
	readonly source: "host" | "engine"
	readonly provider: string
	readonly dispatch: DeepSeekDispatch
	readonly fetchUpstream: typeof globalThis.fetch
}>()
