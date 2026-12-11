import type { MessageId } from "@deepseek-ai/dsh-llm"
import type { SessionEvent } from "@deepseek-ai/dsh-session"
import fc from "fast-check"
import { expect, it } from "vitest"
import { operationEvents, segmentEvents } from "../src/History.ts"
import { isJsonObject, parseJsonObject } from "../src/Json.ts"
import type { Json, JsonObject } from "../src/Json.ts"
import { openRouterMessagesInit, openRouterMessagesResponse } from "../src/OpenRouterMessages.ts"

const jsonObject = fc.dictionary(fc.string(), fc.jsonValue()).map((value) => value as JsonObject)

it("round-trips any JSON object and never throws on any text", () => {
	fc.assert(
		fc.property(jsonObject, (value) => {
			const text = JSON.stringify(value)
			expect(parseJsonObject(text)).toEqual(JSON.parse(text))
		}),
	)
	fc.assert(
		fc.property(fc.oneof(fc.string(), fc.json()), (text) => {
			const parsed = parseJsonObject(text)
			expect(parsed === undefined || isJsonObject(parsed)).toBe(true)
		}),
	)
	fc.assert(
		fc.property(
			fc
				.jsonValue()
				.filter((value) => typeof value !== "object" || value === null || Array.isArray(value)),
			(value) => {
				expect(parseJsonObject(JSON.stringify(value))).toBeUndefined()
			},
		),
	)
})

const thinking = fc.oneof(
	fc.constant(undefined),
	fc.jsonValue().map((value) => value as Json),
	fc.record({ type: fc.constantFrom("enabled", "disabled", "adaptive") }),
	fc.record({ type: fc.constant("enabled"), budget_tokens: fc.nat() }),
)

it("rewrites only an enabled thinking type in any Messages request", () => {
	fc.assert(
		fc.property(jsonObject, thinking, fc.string(), (payload, mode, other) => {
			const sent: JsonObject = mode === undefined ? { ...payload } : { ...payload, thinking: mode }
			const body = JSON.stringify(sent)
			const routed = openRouterMessagesInit({
				headers: {
					"x-deepseek-harness-user-id": "user",
					"x-deepseek-harness-session-id": "session",
					"x-other": other.replaceAll(/[^\w]/g, ""),
				},
				body,
			})
			const headers = new Headers(routed.headers)
			expect(headers.has("x-deepseek-harness-user-id")).toBe(false)
			expect(headers.has("x-deepseek-harness-session-id")).toBe(false)
			expect(headers.get("x-other")).toBe(other.replaceAll(/[^\w]/g, ""))
			const enabled = isJsonObject(mode) && mode["type"] === "enabled"
			const expected = JSON.parse(body)
			if (enabled) {
				expected.thinking.type = "adaptive"
			}
			expect(JSON.parse(String(routed.body))).toEqual(expected)
		}),
	)
})

const usageCounter = fc.oneof(fc.constant(null), fc.nat())
const sseEvent = fc.oneof(
	fc
		.record({
			cache_read_input_tokens: usageCounter,
			cache_creation_input_tokens: usageCounter,
			input_tokens: fc.nat(),
		})
		.map((usage) => ({
			event: "message_start",
			data: { type: "message_start", message: { usage } },
		})),
	fc
		.record({ cache_creation_input_tokens: usageCounter, output_tokens: fc.nat() })
		.map((usage) => ({ event: "message_delta", data: { type: "message_delta", usage } })),
	fc.string({ unit: "grapheme" }).map((text) => ({
		event: "content_block_delta",
		data: { type: "content_block_delta", delta: { type: "text_delta", text } },
	})),
)
const sseStream = fc
	.array(fc.tuple(sseEvent, fc.boolean()), { maxLength: 8 })
	.map((events) =>
		events
			.map(([{ event, data }, comment]) =>
				[
					...(comment ? [": keep-alive"] : []),
					`event: ${event}`,
					`data: ${JSON.stringify(data)}`,
					"",
					"",
				].join("\n"),
			)
			.join(""),
	)

const transform = async (bytes: Uint8Array, cuts: ReadonlyArray<number>): Promise<string> => {
	const edges = [
		...new Set([0, ...cuts.map((cut) => cut % (bytes.length + 1)), bytes.length]),
	].toSorted((left, right) => left - right)
	const body = new ReadableStream<Uint8Array>({
		start(controller) {
			for (const [index, edge] of edges.slice(0, -1).entries()) {
				controller.enqueue(bytes.slice(edge, edges[index + 1]))
			}
			controller.close()
		},
	})
	return openRouterMessagesResponse(
		new Response(body, { headers: { "content-type": "text/event-stream" } }),
	).text()
}

it("normalizes an event stream the same way however its bytes are split", async () => {
	await fc.assert(
		fc.asyncProperty(sseStream, fc.array(fc.nat()), async (stream, cuts) => {
			const bytes = new TextEncoder().encode(stream)
			const whole = await transform(bytes, [])
			expect(await transform(bytes, cuts)).toBe(whole)
			expect(await transform(new TextEncoder().encode(whole), cuts)).toBe(whole)
			expect(whole).not.toMatch(/"cache_(read|creation)_input_tokens":null/)
		}),
		{ numRuns: 200 },
	)
})

const sessionEvent = fc
	.oneof(
		fc
			.constantFrom("turn/start", "turn/end", "step/start", "assistant/message")
			.map((type) => ({ type })),
		fc
			.record({ id: fc.constantFrom("m1", "m2"), kind: fc.constantFrom("user", "system") })
			.map(({ id, kind }) => ({ type: "user/message", data: { id, source: { kind } } })),
	)
	.map((event) => event as unknown as SessionEvent)
const segment = fc.record({
	start: fc.nat({ max: 24 }),
	messageId: fc.constantFrom("m1", "m2").map((id) => id as MessageId),
})

it("owns one contiguous turn of the log from any operation start", () => {
	fc.assert(
		fc.property(
			fc.array(sessionEvent, { maxLength: 20 }),
			fc.nat({ max: 4 }),
			fc.oneof(fc.nat({ max: 24 }), segment),
			fc.array(sessionEvent, { maxLength: 4 }),
			(events, offset, operation, padding) => {
				const owned = segmentEvents(events, offset, operation)
				const start = (typeof operation === "number" ? operation : operation.start) - offset
				if (owned.length > 0) {
					expect(owned).toEqual(events.slice(start, start + owned.length))
				}
				const ends = owned.filter((event) => event.type === "turn/end")
				expect(ends.length).toBeLessThanOrEqual(1)
				if (ends.length === 1) {
					expect(owned.at(-1)?.type).toBe("turn/end")
				}
				expect(owned.filter((event) => event.type === "turn/start").length).toBeLessThanOrEqual(1)
				if (start < 0) {
					expect(owned).toEqual([])
					return
				}
				const shifted =
					typeof operation === "number"
						? operation + padding.length
						: { ...operation, start: operation.start + padding.length }
				expect(segmentEvents([...padding, ...events], offset, shifted)).toEqual(owned)
				if (typeof operation === "number") {
					expect(operationEvents(events, offset, operation)).toEqual(owned)
				}
			},
		),
	)
})
