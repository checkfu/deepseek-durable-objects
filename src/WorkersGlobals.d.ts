// The agents package types lifecycle storage with the Workers global DurableObjectStorage.
// Loading every Workers global clashes with the Node types, so declare only this one.
import type { DurableObjectStorage as WorkersDurableObjectStorage } from "@cloudflare/workers-types"

declare global {
	type DurableObjectStorage = WorkersDurableObjectStorage
}
