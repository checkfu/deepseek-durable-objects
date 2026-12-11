import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { convertV4MiniflareOptions, Miniflare } from "miniflare"
import { expect, it } from "vitest"
import { z } from "zod"
import type { DeepSeekHarnessTool } from "../src/HarnessTypes.ts"
import type { Json } from "../src/Json.ts"
import { bundleWorkerdFixture } from "./helpers/BundleWorkerd.ts"
import { scriptedMessage } from "./helpers/ScriptedMessages.ts"
import type { SessionEvent, SessionWatch } from "agents/experimental/channels"

const writeLifecycleWorker = bundleWorkerdFixture(
	new URL("./fixtures/lifecycle-worker.mjs", import.meta.url),
)

type Answer = Parameters<typeof scriptedMessage>[1]
type Bindings = {
	CRASH_TOOL?: string
	BUSY?: string
	MISSING_KEY?: boolean
	PARALLEL_TOOL_CASE?: "approval" | "crash"
	REPLAY_SAFE?: boolean
	STANDARD_SCHEMA?: boolean
	PROVIDER?: "openrouter" | "deepseek"
}
type Session = {
	request(path: string, body?: Json): Promise<Json>
	restart(overrides?: Bindings): Promise<void>
	readonly upstream: ReadonlyArray<string>
}

async function withHarness(
	respond: (request: string, count: number) => Answer | Response | Promise<Answer | Response>,
	run: (session: Session) => Promise<void>,
	bindings: Bindings = {},
) {
	const dir = await mkdtemp(join(tmpdir(), "deepseek-harness-"))
	const script = join(dir, "worker.mjs")
	const requests: Array<string> = []
	const open = (vars: typeof bindings) =>
		new Miniflare(
			convertV4MiniflareOptions({
				modulesRoot: dir,
				modules: [{ type: "ESModule", path: script }],
				compatibilityDate: "2026-11-17",
				compatibilityFlags: ["nodejs_compat"],
				durableObjects: { AGENT: { className: "Agent", useSQLite: true } },
				resourcePersistencePath: join(dir, "storage"),
				bindings: vars,
				outboundService: async (request) => {
					const body = await request.text()
					requests.push(body)
					expect(request.url).toBe("https://provider.invalid/v1/messages")
					if (vars.PROVIDER === "openrouter") {
						expect(request.headers.get("authorization")).toBe("Bearer router-fixture")
						expect(request.headers.get("x-api-key")).toBeNull()
					} else {
						expect(request.headers.get("x-api-key")).toBe("fixture")
						expect(request.headers.get("authorization")).toBeNull()
					}
					const result = await respond(body, requests.length)
					return "headers" in result ? result : scriptedMessage(requests.length, result)
				},
			}),
		)
	let worker: Miniflare | undefined
	try {
		await writeLifecycleWorker(script)
		worker = open(bindings)
		await run({
			upstream: requests,
			async request(path, body) {
				const response = await worker!.dispatchFetch(
					`http://example.test/${path}`,
					body === undefined
						? {}
						: {
								method: "POST",
								body: JSON.stringify(body),
								headers: { "content-type": "application/json" },
							},
				)
				if (response.status !== 200) {
					throw new Error(await response.text())
				}
				return (await response.json()) as Json
			},
			async restart(overrides = {}) {
				await worker!.dispose()
				worker = open(overrides)
			},
		})
	} finally {
		await worker?.dispose()
		await rm(dir, { recursive: true, force: true })
	}
}

type Approval = { approvalId: string; toolName: string }
const approval = (call: Approval, approved = true) => ({
	type: "approval",
	approvalId: call.approvalId,
	approved,
})

async function holdReply(count: number, text: string, release: Promise<void>) {
	const response = scriptedMessage(count, { text })
	const events = await response.text()
	const boundary = events.indexOf("event: content_block_stop")
	expect(boundary).toBeGreaterThan(0)
	let cancelled = false
	return new Response(
		new ReadableStream<Uint8Array>({
			async start(controller) {
				const bytes = new TextEncoder()
				controller.enqueue(bytes.encode(events.slice(0, boundary)))
				await release
				if (cancelled) {
					return
				}
				controller.enqueue(bytes.encode(events.slice(boundary)))
				controller.close()
			},
			cancel() {
				cancelled = true
			},
		}),
		{ headers: response.headers },
	)
}

it("streams text to live and reconnecting watchers and keeps only committed messages in the watch transcript", async () => {
	const release = Promise.withResolvers<void>()
	const text = "Partial reply."
	try {
		await withHarness(
			(_body, count) => holdReply(count, text, release.promise),
			async ({ request, restart, upstream }) => {
				await request("watch-open/early")
				expect(await request("submit/first", "Say something.")).toMatchObject({ accepted: true })
				const observed = () => request("watch-events/early") as Promise<Array<SessionEvent>>
				await expect.poll(observed).toContainEqual({
					type: "chunk",
					chunk: { type: "text-delta", id: "0", delta: text },
				})
				const late = (await request("watch-open/late")) as SessionWatch["state"]
				expect(late.run?.operations).toEqual(["first"])
				expect(late.run?.partial).toEqual([
					{ type: "text-start", id: "0" },
					{ type: "text-delta", id: "0", delta: text },
				])
				expect(late.messages).toHaveLength(1)
				release.resolve()
				expect(await request("wait/first")).toMatchObject({ status: "done", text })
				const closing = { type: "run-end", operations: ["first"] }
				await expect.poll(observed).toContainEqual(closing)
				await expect.poll(() => request("watch-events/late")).toContainEqual(closing)
				const earlyEvents = (await request("watch-close/early")) as Array<SessionEvent>
				const lateEvents = (await request("watch-close/late")) as Array<SessionEvent>
				expect(
					earlyEvents
						.filter(
							(event) =>
								(event.type === "message" && event.message.role === "assistant") ||
								(event.type === "operation" && event.status.status === "done"),
						)
						.map(({ type }) => type),
				).toEqual(["message", "operation"])
				expect(
					earlyEvents.flatMap((event) => (event.type === "chunk" ? [event.chunk] : [])),
				).toEqual([
					{ type: "text-start", id: "0" },
					{ type: "text-delta", id: "0", delta: text },
					{ type: "text-end", id: "0" },
				])
				expect(
					lateEvents.flatMap((event) => (event.type === "chunk" ? [event.chunk] : [])),
				).toEqual([{ type: "text-end", id: "0" }])
				await restart()
				const saved = (await request("watch-open/restarted")) as SessionWatch["state"]
				expect(saved.run).toBeUndefined()
				expect(saved.messages.filter(({ role }) => role === "assistant")).toEqual([
					expect.objectContaining({ parts: [{ type: "text", text }] }),
				])
				await request("watch-close/restarted")
				expect(upstream).toHaveLength(1)
			},
		)
	} finally {
		release.resolve()
	}
}, 30_000)

it("closes an interrupted watch part without publishing it or re-sending the model request", async () => {
	const release = Promise.withResolvers<void>()
	const text = "Unfinished thought."
	try {
		await withHarness(
			(_body, count) =>
				count === 1 ? holdReply(count, text, release.promise) : { text: "New reply." },
			async ({ request, restart, upstream }) => {
				await request("watch-open/live")
				await request("submit/first", "Start a reply.")
				const events = () => request("watch-events/live") as Promise<Array<SessionEvent>>
				await expect.poll(events).toContainEqual({
					type: "chunk",
					chunk: { type: "text-delta", id: "0", delta: text },
				})
				expect(await request("abort/first")).toBe(true)
				release.resolve()
				expect(await request("wait/first")).toMatchObject({
					status: "unanswered",
					reason: "interrupted",
				})
				const detached = (await request("watch-open/detached")) as SessionWatch["state"]
				expect(detached.run).toBeUndefined()
				await request("watch-close/detached")
				await expect.poll(events).toContainEqual({ type: "run-end", operations: ["first"] })
				const observed = (await request("watch-close/live")) as Array<SessionEvent>
				expect(
					observed
						.filter(
							(event) =>
								(event.type === "chunk" && event.chunk.type === "text-end") ||
								(event.type === "operation" && event.status.status === "unanswered"),
						)
						.map(({ type }) => type),
				).toEqual(["chunk", "operation"])
				expect(
					observed.some((event) => event.type === "message" && event.message.role === "assistant"),
				).toBe(false)
				await restart()
				expect(await request("submit/first", "Duplicate.")).toMatchObject({ accepted: false })
				expect(await request("transcript")).not.toEqual(
					expect.arrayContaining([expect.objectContaining({ role: "assistant" })]),
				)
				await request("submit/next", "A new question.")
				expect(await request("wait/next")).toMatchObject({ status: "done", text: "New reply." })
				expect(upstream).toHaveLength(2)
				expect(upstream[1]).not.toContain(text)
			},
		)
	} finally {
		release.resolve()
	}
}, 30_000)

it("closes a stalled watcher and lets it reconnect from the committed transcript", async () => {
	const replies = 700
	await withHarness(
		async (_body, count) => {
			const response = scriptedMessage(count, { text: "x" })
			const events = await response.text()
			const delta = events
				.split("\n\n")
				.find((frame) => frame.startsWith("event: content_block_delta"))
			expect(delta).toBeDefined()
			return new Response(
				events.replace(delta!, () => Array(replies).fill(delta).join("\n\n")),
				{
					headers: response.headers,
				},
			)
		},
		async ({ request, upstream }) => {
			await request("watch-open/stalled", {})
			await request("submit/first", "Start a reply.")
			expect(await request("wait/first")).toMatchObject({
				status: "done",
				text: "x".repeat(replies),
			})
			expect(await request("watch-closed/stalled")).toBe(true)
			const state = (await request("watch-open/fresh")) as SessionWatch["state"]
			expect(state.run).toBeUndefined()
			expect(state.messages.filter(({ role }) => role === "assistant")).toEqual([
				expect.objectContaining({ parts: [{ type: "text", text: "x".repeat(replies) }] }),
			])
			await request("watch-close/fresh")
			expect(upstream).toHaveLength(1)
		},
	)
}, 30_000)

it("advertises and validates a Zod tool schema before approval", async () => {
	const refundInput = z.strictObject({
		orderId: z.literal("8841"),
	}) satisfies DeepSeekHarnessTool["inputSchema"]
	await withHarness(
		(body, index) => {
			if (index === 1 || index === 3) {
				const request: { tools: Array<{ name: string; input_schema: unknown }> } = JSON.parse(body)
				expect(request.tools.find(({ name }) => name === "refund")?.input_schema).toMatchObject({
					type: "object",
					properties: {
						orderId: { const: refundInput.shape.orderId.value },
					},
					required: ["orderId"],
				})
				return {
					tools: [
						{
							id: "refund-" + index,
							name: "refund",
							input: { orderId: index === 1 ? "bad" : "8841" },
						},
					],
				}
			}
			if (index === 2) {
				expect(body).toContain("Invalid tool input.")
			}
			if (index === 4) {
				expect(body).toContain("refund was executed.")
			}
			return { text: "Settled." }
		},
		async ({ request, restart, upstream }) => {
			await request("submit/invalid", "Try the invalid refund.")
			expect(await request("wait/invalid")).toMatchObject({ status: "done" })
			expect(await request("approvals")).toEqual([])
			expect(await request("stats")).toMatchObject({ refunds: 0 })
			await request("submit/valid", "Try the valid refund.")
			expect(await request("wait/valid")).toMatchObject({
				status: "unanswered",
				reason: "awaiting_approval",
				approvals: [{ toolName: "refund", input: { orderId: "8841" } }],
			})
			await restart({ STANDARD_SCHEMA: true })
			const [call] = (await request("approvals")) as Array<Approval>
			await request("submit/approve", approval(call!))
			expect(await request("wait/approve")).toMatchObject({ status: "done" })
			expect(await request("stats")).toMatchObject({ refunds: 1 })
			expect(upstream).toHaveLength(4)
		},
		{ STANDARD_SCHEMA: true },
	)
})

it("resumes a saved approval before a queued follow-up without re-sending the prompt", async () => {
	await withHarness(
		(_request, index) => {
			if (index === 1) {
				return { tool: "refund" }
			}
			return { text: index === 2 ? "Refund settled." : "Follow-up settled." }
		},
		async ({ request, restart, upstream }) => {
			expect(await request("submit/first", "Please refund.")).toMatchObject({ accepted: true })
			const paused = await request("wait/first")
			expect(paused).toMatchObject({
				status: "unanswered",
				reason: "awaiting_approval",
				approvals: [{ toolName: "refund" }],
				usage: { input_tokens: 19, output_tokens: 7 },
			})
			expect(await request("submit/first", "Duplicate.")).toMatchObject({ accepted: false })
			expect(await request("submit/follow-up", "Check again.")).toMatchObject({ accepted: true })
			expect(await request("stats")).toMatchObject({
				pending: [{ operationId: "follow-up", status: "queued" }],
			})
			expect(upstream).toHaveLength(1)
			await restart()
			const [call] = (await request("approvals")) as Array<Approval>
			expect(call).toMatchObject({ toolName: "refund" })
			await request("submit/yes", approval(call!))
			expect(await request("wait/yes")).toMatchObject({
				status: "done",
				text: "Refund settled.",
				usage: { input_tokens: 38, output_tokens: 14 },
			})
			expect(await request("wait/follow-up")).toMatchObject({
				status: "done",
				text: "Follow-up settled.",
			})
			expect(upstream).toHaveLength(3)
			expect(upstream[1]).toContain("refund was executed.")
			expect(await request("transcript")).toContainEqual({
				id: `approval:${call!.approvalId}`,
				role: "assistant",
				parts: [
					{
						type: "tool",
						toolCallId: "toolu_confirmation",
						toolName: "refund",
						input: {},
						state: "approval-responded",
						approval: { id: call!.approvalId, approved: true },
					},
				],
			})
			await expect
				.poll(() => request("stats"))
				.toMatchObject({ pending: [], alarm: null, refunds: 1, reviews: 0 })
		},
	)
}, 30_000)

it("preserves saved transcript messages when caller and generated IDs collide", async () => {
	await withHarness(
		(_request, index) => ({ text: `Provider reply ${index}.` }),
		async ({ request, restart, upstream }) => {
			await request("submit/first", "First prompt.")
			expect(await request("wait/first")).toMatchObject({
				status: "done",
				text: "Provider reply 1.",
			})
			const savedReply = {
				id: "reply:0:first",
				role: "assistant",
				parts: [{ type: "text", text: "Provider reply 1." }],
			}
			await expect(
				request("submit/conflict", {
					messageId: savedReply.id,
					parts: [{ type: "text", text: "Must not overwrite the saved reply." }],
				}),
			).rejects.toThrow()
			await expect(
				request(`submit/${savedReply.id}`, "Must not overwrite by operation ID either."),
			).rejects.toThrow()
			expect(upstream).toHaveLength(1)
			expect(await request("transcript")).toContainEqual(savedReply)

			const reservedByUser = {
				id: "reply:0:future",
				role: "user",
				parts: [{ type: "text", text: "A caller owns this ID." }],
			}
			expect(
				await request("submit/owner", {
					messageId: reservedByUser.id,
					parts: reservedByUser.parts,
				}),
			).toMatchObject({ accepted: true })
			await request("wait/owner")
			await restart()
			expect(
				await request("submit/future", "Append a reply without changing past IDs."),
			).toMatchObject({ accepted: true })
			expect(await request("wait/future")).toMatchObject({
				status: "done",
				text: "Provider reply 3.",
			})
			const messages = (await request("transcript")) as SessionWatch["state"]["messages"]
			expect(messages).toContainEqual(savedReply)
			expect(messages).toContainEqual(reservedByUser)
			expect(messages.at(-1)).toMatchObject({
				role: "assistant",
				parts: [{ type: "text", text: "Provider reply 3." }],
			})
			expect(messages.at(-1)?.id).not.toBe(reservedByUser.id)
			expect(upstream).toHaveLength(3)
		},
	)
}, 30_000)

it("deduplicates an accepted operation after result pruning", async () => {
	await withHarness(
		() => ({ text: "Answered." }),
		async ({ request, upstream }) => {
			await request("submit/first", "The first prompt.")
			expect(await request("wait/first")).toMatchObject({ status: "done" })
			await request("seed-retention")
			await request("submit/new", "Advance retention.")
			expect(await request("wait/new")).toMatchObject({ status: "done" })
			expect(await request("wait/first")).toMatchObject({
				status: "unanswered",
				reason: "not_found",
			})
			expect(await request("submit/first", "The first prompt.")).toMatchObject({ accepted: false })
			expect(upstream).toHaveLength(2)
		},
	)
}, 30_000)

it("requires separate approval when the provider reuses a tool call ID", async () => {
	await withHarness(
		(_request, index) => (index < 3 ? { tool: "refund" } : { text: "Both resolved." }),
		async ({ request, upstream }) => {
			await request("submit/first", "Resolve both calls separately.")
			await request("wait/first")
			const [first] = (await request("approvals")) as Array<Approval>
			await request("submit/yes", approval(first!))
			await request("wait/yes")
			const [second] = (await request("approvals")) as Array<Approval>
			expect(second?.approvalId).not.toBe(first?.approvalId)
			expect(await request("stats")).toMatchObject({ refunds: 1 })
			await request("submit/stale", approval(first!))
			expect(await request("wait/stale")).toMatchObject({
				status: "unanswered",
				reason: "no_pending_approval",
			})
			expect(upstream).toHaveLength(2)
			await request("submit/last", approval(second!, false))
			expect(await request("wait/last")).toMatchObject({ status: "done", text: "Both resolved." })
			expect(await request("stats")).toMatchObject({ refunds: 1 })
			expect(upstream).toHaveLength(3)
		},
	)
}, 30_000)

it("aborts a held operation and its queued follow-up before either can dispatch again", async () => {
	const sent = Promise.withResolvers<void>()
	const blocked = Promise.withResolvers<void>()
	await withHarness(
		async (_request, count) => {
			if (count === 1) {
				sent.resolve()
				await blocked.promise
			}
			return { text: "New prompt settled." }
		},
		async ({ request, upstream }) => {
			await request("submit/first", "Hold one request.")
			await sent.promise
			await request("submit/pending", "This prompt must be withdrawn.")
			try {
				expect(await request("abort/unknown")).toBe(false)
				const stopping = request("abort")
				expect(await request("wait/pending")).toMatchObject({
					status: "unanswered",
					reason: "aborted",
				})
				blocked.resolve()
				expect(await stopping).toBe(true)
				expect(await request("wait/first")).toMatchObject({
					status: "unanswered",
					reason: "interrupted",
					cause: "aborted",
				})
				expect(upstream).toHaveLength(1)
				await request("submit/new", "Start a clean turn.")
				expect(await request("wait/new")).toMatchObject({
					status: "done",
					text: "New prompt settled.",
				})
				expect(upstream).toHaveLength(2)
				expect(upstream[1]).not.toContain("This prompt must be withdrawn.")
			} finally {
				blocked.resolve()
			}
		},
	)
}, 30_000)

it("interrupts a started model request once and advances the queued prompt after Workerd stops", async () => {
	const sent = Promise.withResolvers<void>()
	const blocked = Promise.withResolvers<void>()
	await withHarness(
		async (_request, count) => {
			if (count === 1) {
				sent.resolve()
				await blocked.promise
			}
			return { text: count === 1 ? "Discarded after eviction." : "Follow-up finished." }
		},
		async ({ request, restart, upstream }) => {
			await request("submit/first", "Hold this model request open.")
			await sent.promise
			await request("submit/follow-up", "Continue after the stopped turn.")
			try {
				await new Promise((resolve) => {
					setTimeout(resolve, 31_000)
				})
				expect(upstream).toHaveLength(1)
				expect(await request("stats")).toMatchObject({
					pending: [
						{ operationId: "first", status: "placed" },
						{ operationId: "follow-up", status: "queued" },
					],
				})
				const started = Date.now()
				await expect(request("crash")).rejects.toThrow()
				blocked.resolve()
				await restart()
				expect(await request("wait/first")).toMatchObject({
					status: "unanswered",
					reason: "interrupted",
					cause: "restarted",
				})
				const recoveryMs = Date.now() - started
				expect(recoveryMs).toBeLessThanOrEqual(60_000)
				expect(await request("wait/follow-up")).toMatchObject({
					status: "done",
					text: "Follow-up finished.",
				})
				expect(upstream).toHaveLength(2)
				expect(upstream[1]).toContain("Continue after the stopped turn.")
				expect(upstream[1]).not.toContain("Hold this model request open.")
			} finally {
				blocked.resolve()
			}
		},
	)
}, 100_000)

it.each([false, true])(
	"honors the admitted tool replay policy across restart (safe: %s)",
	async (safe) => {
		await withHarness(
			(_request, index) =>
				index === 1 ? { tool: "refund" } : { text: "The tool result was uncertain." },
			async ({ request, restart, upstream }) => {
				await request("submit/first", "Please refund.")
				await request("wait/first")
				const [call] = (await request("approvals")) as Array<Approval>
				await request("submit/yes", approval(call!))
				await expect
					.poll(() => request("stats").catch(() => undefined), { timeout: 8000 })
					.toMatchObject({ refunds: 1 })
				await restart({ REPLAY_SAFE: true })
				expect(await request("wait/yes")).toMatchObject({
					status: "done",
					text: "The tool result was uncertain.",
				})
				expect(await request("stats")).toMatchObject({ refunds: safe ? 2 : 1 })
				expect(upstream).toHaveLength(2)
				expect(upstream[1]).toContain(
					safe ? "refund was executed." : "The tool was interrupted and may have run.",
				)
			},
			{ CRASH_TOOL: "refund", REPLAY_SAFE: safe },
		)
	},
	70_000,
)

it("settles an unset provider key without dispatch", async () => {
	await withHarness(
		() => {
			throw new Error("An unconfigured harness must not contact the provider.")
		},
		async ({ request, upstream }) => {
			await request("submit/no-key", "Private prompt.")
			expect(await request("wait/no-key")).toMatchObject({
				status: "unanswered",
				reason: "no_credentials",
			})
			expect(upstream).toHaveLength(0)
		},
		{ MISSING_KEY: true },
	)
}, 30_000)

it("withdraws a saved approval if its provider credential is gone", async () => {
	await withHarness(
		(_request, index) => (index === 1 ? { tool: "refund" } : { text: "Other turn." }),
		async ({ request, restart, upstream }) => {
			await request("submit/first", "Please refund the first order.")
			await request("wait/first")
			const [call] = (await request("approvals")) as Array<Approval>
			await restart({ MISSING_KEY: true })
			await request("submit/yes", approval(call!))
			expect(await request("wait/yes")).toMatchObject({
				status: "unanswered",
				reason: "no_credentials",
			})
			expect(await request("approvals")).toEqual([])
			expect(await request("stats")).toMatchObject({ refunds: 0 })
			expect(upstream).toHaveLength(1)
			await restart()
			await request("submit/next", "An unrelated question.")
			expect(await request("wait/next")).toMatchObject({ status: "done", text: "Other turn." })
			expect(upstream).toHaveLength(2)
			expect(upstream[1]).not.toContain("Please refund the first order.")
			expect(upstream[1]).not.toContain("toolu_confirmation")
		},
	)
}, 30_000)

it("does not send another provider's credential when a saved turn resumes", async () => {
	await withHarness(
		(_request, index) => (index === 1 ? { tool: "refund" } : { text: "Other turn." }),
		async ({ request, restart, upstream }) => {
			await request("submit/first", "Refund through OpenRouter.")
			await request("wait/first")
			const [call] = (await request("approvals")) as Array<Approval>
			await restart({ PROVIDER: "deepseek" })
			await request("submit/yes", approval(call!))
			expect(await request("wait/yes")).toMatchObject({
				status: "unanswered",
				reason: "no_credentials",
			})
			expect(upstream).toHaveLength(1)
			expect(await request("stats")).toMatchObject({ refunds: 0 })
			await request("submit/reset-needed", "Try the new provider in the previous session.")
			expect(await request("wait/reset-needed")).toMatchObject({
				status: "unanswered",
				reason: "reset_required",
			})
			expect(upstream).toHaveLength(1)
			await request("reset", "Start on the new provider.")
			await request("submit/next", "An unrelated DeepSeek question.")
			expect(await request("wait/next")).toMatchObject({ status: "done", text: "Other turn." })
			expect(upstream).toHaveLength(2)
			expect(upstream[1]).not.toContain("Refund through OpenRouter.")
		},
		{ PROVIDER: "openrouter" },
	)
}, 30_000)

it("rejects busy input, cancels parked requests, and carries a reset handoff", async () => {
	await withHarness(
		(_request, index) => (index === 1 ? { tool: "refund" } : { text: "New context." }),
		async ({ request, upstream }) => {
			await request("submit/first", "Please refund.")
			await request("wait/first")
			await expect(request("submit/blocked", "This must wait.")).rejects.toThrow()
			expect(upstream).toHaveLength(1)
			expect(await request("abort/first")).toBe(true)
			expect(await request("wait/first")).toMatchObject({
				status: "unanswered",
				reason: "interrupted",
				cause: "cancelled",
			})
			expect(await request("approvals")).toEqual([])
			expect(await request("reset", "A handoff for the next request.")).toBe(true)
			expect(await request("submit/follow-up", "What next?")).toMatchObject({ accepted: true })
			expect(await request("wait/follow-up")).toMatchObject({
				status: "done",
				text: "New context.",
			})
			expect(upstream).toHaveLength(2)
			expect(upstream[1]).toContain("A handoff for the next request.")
			expect(upstream[1]).not.toContain("Please refund.")
		},
		{ BUSY: "reject" },
	)
}, 30_000)

it("keeps two approvals distinct and does not run the denied tool", async () => {
	await withHarness(
		(_request, index) =>
			index === 1
				? {
						tools: [
							{ id: "toolu_refund", name: "refund" },
							{ id: "toolu_review", name: "review" },
						],
					}
				: { text: "Decisions applied." },
		async ({ request, upstream }) => {
			await request("submit/first", "Ask for both tools.")
			await request("wait/first")
			const [refund, review] = (await request("approvals")) as Array<Approval>
			expect(refund).toMatchObject({ toolName: "refund" })
			expect(review).toMatchObject({ toolName: "review" })
			expect(await request("stats")).toMatchObject({ refunds: 0, reviews: 0 })
			await request("submit/deny", approval(refund!, false))
			expect(await request("wait/deny")).toMatchObject({
				status: "unanswered",
				reason: "awaiting_approval",
				approvals: [review],
			})
			expect(upstream).toHaveLength(1)
			await request("submit/yes", approval(review!))
			expect(await request("wait/yes")).toMatchObject({
				status: "done",
				text: "Decisions applied.",
			})
			await request("submit/stale", approval(refund!))
			expect(await request("wait/stale")).toMatchObject({
				status: "unanswered",
				reason: "no_pending_approval",
			})
			expect(await request("stats")).toMatchObject({ refunds: 0, reviews: 1 })
			expect(upstream).toHaveLength(2)
			expect(upstream[1]).toContain("The user denied this call.")
			expect(upstream[1]).toContain("review was executed.")
		},
		{ PARALLEL_TOOL_CASE: "approval" },
	)
}, 30_000)

it("never reissues a model request or either tool when overlapping calls are interrupted", async () => {
	await withHarness(
		(_request, index) =>
			index === 1
				? {
						tools: [
							{ id: "toolu_refund", name: "refund" },
							{ id: "toolu_review", name: "review" },
						],
					}
				: { text: "Follow-up after eviction." },
		async ({ request, restart, upstream }) => {
			await request("submit/first", "Start both fixture reads.")
			await expect
				.poll(() => request("stats"), { timeout: 8000 })
				.toMatchObject({ refunds: 1, reviews: 1 })
			expect(upstream).toHaveLength(1)
			await expect(request("crash")).rejects.toThrow()
			await restart({ PARALLEL_TOOL_CASE: "crash" })
			expect(await request("wait/first")).toMatchObject({
				status: "unanswered",
				reason: "interrupted",
				cause: "restarted",
			})
			expect(await request("stats")).toMatchObject({ refunds: 1, reviews: 1 })
			expect(upstream).toHaveLength(1)
			await request("submit/next", "Open a fresh turn.")
			expect(await request("wait/next")).toMatchObject({
				status: "done",
				text: "Follow-up after eviction.",
			})
			expect(upstream).toHaveLength(2)
			expect(upstream[1]).not.toContain("Start both fixture reads.")
			expect(await request("stats")).toMatchObject({ refunds: 1, reviews: 1 })
		},
		{ PARALLEL_TOOL_CASE: "crash" },
	)
}, 70_000)

it("keeps named sessions, reused operation IDs, and reset state independent across restart", async () => {
	await withHarness(
		(body) => {
			const prompt = ["Alpha only", "Beta only", "After reset"].find((marker) =>
				body.includes(marker),
			)
			expect(prompt).toBeDefined()
			return { text: prompt + " reply" }
		},
		async ({ request, restart, upstream }) => {
			const alpha = (await request("create", {})) as { id: string }
			const beta = (await request("create", {})) as { id: string }
			expect(alpha.id).not.toBe("")
			expect(beta.id).not.toBe(alpha.id)
			const call = (session: { id: string }, path: string, body?: string) =>
				request(path + "?named=" + encodeURIComponent(session.id), body)
			expect(await call(alpha, "submit/shared", "Alpha only")).toMatchObject({
				session: alpha.id,
				accepted: true,
			})
			expect(await call(beta, "submit/shared", "Beta only")).toMatchObject({
				session: beta.id,
				accepted: true,
			})
			expect(await call(alpha, "wait/shared")).toMatchObject({
				status: "done",
				text: "Alpha only reply",
			})
			expect(await call(beta, "wait/shared")).toMatchObject({
				status: "done",
				text: "Beta only reply",
			})
			await restart()
			expect(await request("list")).toEqual(
				expect.arrayContaining([
					{ id: "", busy: false },
					{ id: alpha.id, busy: false },
					{ id: beta.id, busy: false },
				]),
			)
			expect(await call(alpha, "submit/shared", "Duplicate")).toMatchObject({ accepted: false })
			await call(alpha, "reset", "Fresh handoff")
			await call(alpha, "submit/fresh", "After reset")
			expect(await call(alpha, "wait/fresh")).toMatchObject({
				status: "done",
				text: "After reset reply",
			})
			expect(await call(beta, "wait/shared")).toMatchObject({
				status: "done",
				text: "Beta only reply",
			})
			expect(await call(beta, "transcript")).toEqual(
				expect.arrayContaining([
					expect.objectContaining({ role: "user", parts: [{ type: "text", text: "Beta only" }] }),
				]),
			)
			expect(upstream).toHaveLength(3)
			expect(upstream[2]).toContain("Fresh handoff")
			expect(upstream[2]).not.toContain("Alpha only")
			expect(upstream[2]).not.toContain("Beta only")
		},
	)
}, 30_000)

it("keeps reused vendor tool IDs and approval receipts scoped to their named session", async () => {
	await withHarness(
		(body) =>
			body.includes("refund was executed.") ? { text: "Refund complete." } : { tool: "refund" },
		async ({ request, restart, upstream }) => {
			const alpha = (await request("create", {})) as { id: string }
			const beta = (await request("create", {})) as { id: string }
			const call = (session: { id: string }, path: string, body?: Json) =>
				request(path + "?named=" + encodeURIComponent(session.id), body)
			await call(alpha, "submit/shared", "Refund alpha.")
			await call(beta, "submit/shared", "Refund beta.")
			expect(await call(alpha, "wait/shared")).toMatchObject({ reason: "awaiting_approval" })
			expect(await call(beta, "wait/shared")).toMatchObject({ reason: "awaiting_approval" })
			await restart()
			const [alphaApproval] = (await call(alpha, "approvals")) as Array<Approval>
			const [betaApproval] = (await call(beta, "approvals")) as Array<Approval>
			expect(alphaApproval?.approvalId).not.toEqual(betaApproval?.approvalId)
			await call(beta, "submit/stale", approval(alphaApproval!))
			expect(await call(beta, "wait/stale")).toMatchObject({
				status: "unanswered",
				reason: "no_pending_approval",
			})
			expect(upstream).toHaveLength(2)
			expect(await request("stats")).toMatchObject({ refunds: 0 })
			await call(beta, "submit/approve", approval(betaApproval!))
			expect(await call(beta, "wait/approve")).toMatchObject({
				status: "done",
				text: "Refund complete.",
			})
			expect(await call(alpha, "approvals")).toEqual([alphaApproval])
			await call(alpha, "submit/approve", approval(alphaApproval!))
			expect(await call(alpha, "wait/approve")).toMatchObject({
				status: "done",
				text: "Refund complete.",
			})
			expect(await request("stats")).toMatchObject({ refunds: 2 })
			expect(await request("named-executions")).toEqual([
				{
					sessionId: beta.id,
					invocationId: betaApproval?.approvalId,
					toolCallId: "toolu_confirmation",
				},
				{
					sessionId: alpha.id,
					invocationId: alphaApproval?.approvalId,
					toolCallId: "toolu_confirmation",
				},
			])
			expect(upstream).toHaveLength(4)
			expect(upstream[2]).toContain("Refund beta.")
			expect(upstream[2]).not.toContain("Refund alpha.")
			expect(upstream[3]).toContain("Refund alpha.")
			expect(upstream[3]).not.toContain("Refund beta.")
		},
	)
}, 30_000)

it("forks the native tool history without inheriting executable operations", async () => {
	await withHarness(
		(body, index) => {
			if (index === 1) {
				return { tool: "refund" }
			}
			if (index === 2) {
				return { text: "Refund complete." }
			}
			expect(body).toContain("Refund the parent order.")
			expect(body).toContain("refund was executed.")
			expect(body).toContain("toolu_confirmation")
			expect(body).toContain("Read the fork.")
			return { text: "Fork sees the refund." }
		},
		async ({ request, restart, upstream }) => {
			await request("submit/original", "Refund the parent order.")
			expect(await request("wait/original")).toMatchObject({ reason: "awaiting_approval" })
			const [call] = (await request("approvals")) as Array<Approval>
			await request("submit/approval", approval(call!))
			expect(await request("wait/approval")).toMatchObject({ status: "done" })

			const fork = (await request("fork", {})) as { id: string }
			const child = (path: string, body?: Json) =>
				request(path + "?named=" + encodeURIComponent(fork.id), body)
			await restart()
			expect(await request("list")).toEqual(
				expect.arrayContaining([{ id: fork.id, parent: "", busy: false }]),
			)
			expect(await child("wait/original")).toMatchObject({
				status: "unanswered",
				reason: "not_found",
			})
			expect(await child("approvals")).toEqual([])
			expect(await child("transcript")).toEqual(await request("transcript"))

			await child("submit/original", {
				messageId: "branch-request",
				parts: [{ type: "text", text: "Read the fork." }],
			})
			expect(await child("wait/original")).toMatchObject({
				status: "done",
				text: "Fork sees the refund.",
			})
			expect(await request("wait/original")).toMatchObject({ reason: "awaiting_approval" })
			expect(await request("stats")).toMatchObject({ refunds: 1 })
			expect(upstream).toHaveLength(3)
		},
	)
}, 30_000)

it("forks a parked session without publishing or executing its unfinished tool call", async () => {
	await withHarness(
		(body, index) => {
			if (index === 1) {
				return { tool: "refund" }
			}
			if (index === 2) {
				expect(body).not.toContain("Private unfinished refund.")
				expect(body).not.toContain("toolu_confirmation")
				expect(body).toContain("Child continues safely.")
				return { text: "Child is independent." }
			}
			expect(body).toContain("refund was executed.")
			return { text: "Parent finished." }
		},
		async ({ request, upstream }) => {
			await request("submit/pending", "Private unfinished refund.")
			expect(await request("wait/pending")).toMatchObject({ reason: "awaiting_approval" })
			const queued = {
				messageId: "unique-queued",
				parts: [{ type: "text", text: "Queued input." }],
			}
			await request("submit/queued", queued)
			await expect(request("submit/duplicate", queued)).rejects.toThrow()
			expect(await request("abort/queued")).toBe(true)
			const [pending] = (await request("approvals")) as Array<Approval>

			const fork = (await request("fork", {})) as { id: string }
			expect(await request("approvals?named=" + fork.id)).toEqual([])
			expect(await request("transcript?named=" + fork.id)).toEqual([])
			await request("submit/child?named=" + fork.id, "Child continues safely.")
			expect(await request("wait/child?named=" + fork.id)).toMatchObject({
				status: "done",
				text: "Child is independent.",
			})
			expect(await request("approvals")).toEqual([pending])
			expect(await request("stats")).toMatchObject({ refunds: 0 })

			await request("submit/approve", approval(pending!))
			expect(await request("wait/approve")).toMatchObject({
				status: "done",
				text: "Parent finished.",
			})
			expect(await request("stats")).toMatchObject({ refunds: 1 })
			expect(upstream).toHaveLength(3)
		},
	)
}, 30_000)

it("recovers the exact named job after an isolate loss without repeating its model request", async () => {
	const release = Promise.withResolvers<void>()
	const marker = "Unfinished named reply."
	try {
		await withHarness(
			(body, count) =>
				body.includes("Crash this named turn.")
					? holdReply(count, marker, release.promise)
					: { text: "Independent reply." },
			async ({ request, restart, upstream }) => {
				const alpha = (await request("create", {})) as { id: string }
				const beta = (await request("create", {})) as { id: string }
				const alphaRoute = "?named=" + alpha.id
				const betaRoute = "?named=" + beta.id
				await request("watch-open/held" + alphaRoute)
				await request("submit/shared" + alphaRoute, "Crash this named turn.")
				await expect
					.poll(() => request("watch-events/held" + alphaRoute))
					.toContainEqual({
						type: "chunk",
						chunk: { type: "text-delta", id: "0", delta: marker },
					})
				await request("submit/shared" + betaRoute, "Finish the sibling.")
				expect(await request("wait/shared" + betaRoute)).toMatchObject({
					status: "done",
					text: "Independent reply.",
				})
				await expect(request("crash")).rejects.toThrow()
				release.resolve()
				await restart()
				expect(await request("wait/shared" + alphaRoute)).toMatchObject({
					status: "unanswered",
					reason: "interrupted",
					cause: "restarted",
				})
				expect(await request("wait/shared" + betaRoute)).toMatchObject({ status: "done" })
				expect(upstream).toHaveLength(2)
				await request("submit/follow-up" + alphaRoute, "Continue after recovery.")
				expect(await request("wait/follow-up" + alphaRoute)).toMatchObject({ status: "done" })
				expect(upstream).toHaveLength(3)
			},
		)
	} finally {
		release.resolve()
	}
}, 90_000)

it("retains the source provider fence when forking after a configured route change", async () => {
	await withHarness(
		() => ({ text: "Saved on the original route." }),
		async ({ request, restart, upstream }) => {
			await request("submit/first", "Keep this on the original route.")
			expect(await request("wait/first")).toMatchObject({ status: "done" })
			await restart({ PROVIDER: "openrouter" })
			const { id } = (await request("fork", {})) as { id: string }
			await request("submit/new?named=" + id, "Continue after the route change.")
			expect(await request("wait/new?named=" + id)).toMatchObject({
				status: "unanswered",
				reason: "reset_required",
			})
			expect(upstream).toHaveLength(1)
		},
	)
}, 30_000)
