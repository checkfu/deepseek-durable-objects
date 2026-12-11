import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { convertV4MiniflareOptions, Miniflare } from "miniflare"
import { expect, it } from "vitest"
import { bundleWorkerdFixture } from "./helpers/BundleWorkerd.ts"
import { scriptedMessage } from "./helpers/ScriptedMessages.ts"
import type { Json } from "../src/Json.ts"

const writeEngineWorker = bundleWorkerdFixture(new URL("./fixtures/worker.mjs", import.meta.url))

const refusals = [
	{ name: "text refusal", answer: { text: "Unreviewed provider text.", refusal: "complete" } },
	{ name: "tool refusal", answer: { tool: "confirm", refusal: "complete" } },
	{
		name: "incomplete refusal",
		answer: { text: "Unreviewed provider text.", refusal: "incomplete" },
	},
] as const
const hostRoute = {
	provider: "deepseek",
	baseUrl: "https://provider.invalid",
	url: "https://provider.invalid/v1/messages",
	apiKey: "fixture",
	authorization: null,
	effort: undefined,
}
const validImage = {
	media_type: "image/png",
	data: "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFklEQVR4nGOQDD1BEmIY1TCqYfhqAAAf1jYQ+DKwBwAAAABJRU5ErkJggg==",
}
const confirm = { tool: "confirm", refusal: undefined }
const twoTools = {
	tools: [
		{ id: "toolu_confirm", name: "confirm" },
		{ id: "toolu_review", name: "review" },
	],
	refusal: undefined,
}
type SentPart = {
	readonly type?: string
	readonly source?: { readonly data: string }
	readonly content: ReadonlyArray<SentPart>
}
const sentParts = (request: string): ReadonlyArray<SentPart> => {
	const sent: { messages: Array<{ content: Array<SentPart> }> } = JSON.parse(request)
	return sent.messages.flatMap(({ content }) => content)
}
const toolResultFrom = (request: string) =>
	sentParts(request).find((part) => part.type === "tool_result")
const toolResultImages = (request: string) =>
	toolResultFrom(request)
		?.content.filter((part) => part.type === "image")
		.map((part) => part.source)
const expectToolImage = (request: string) => {
	const images = toolResultImages(request)
	expect(images).toEqual([{ type: "base64", media_type: "image/jpeg", data: expect.any(String) }])
	expect(Buffer.from(images?.[0]?.data ?? "", "base64").subarray(0, 3)).toEqual(
		Buffer.from([255, 216, 255]),
	)
	expect(toolResultFrom(request)).toHaveProperty("tool_use_id", "toolu_confirmation")
	return images
}
const refused = {
	kind: "refused",
	text: "The model refused to complete the request.",
	usage: {
		input_tokens: 23,
		output_tokens: 7,
		cache_read_input_tokens: 3,
		cache_creation_input_tokens: 0,
	},
}
const normalUsage = {
	input_tokens: 19,
	output_tokens: 7,
	cache_read_input_tokens: 0,
	cache_creation_input_tokens: 0,
}
const emptyUsage = {
	input_tokens: 0,
	output_tokens: 0,
	cache_read_input_tokens: 0,
	cache_creation_input_tokens: 0,
}

it.each([
	{ name: "parked tool", answer: confirm, route: hostRoute },
	{
		name: "parked tool with inline image history",
		answer: confirm,
		route: hostRoute,
		image: validImage,
	},
	{
		name: "parked tool with an image result",
		answer: confirm,
		route: hostRoute,
		resultImage: validImage,
	},
	{
		name: "parked tool with incompatible image media",
		answer: confirm,
		route: hostRoute,
		resultImage: { ...validImage, media_type: "image/jpeg" },
		invalidImage: true,
	},
	{
		name: "parked tool whose image preparation is interrupted",
		answer: confirm,
		route: hostRoute,
		resultImage: validImage,
		stopImage: "crash",
	},
	{
		name: "cancelled parked tool image preparation",
		answer: confirm,
		route: hostRoute,
		resultImage: validImage,
		stopImage: "cancel",
	},
	{
		name: "immediately failed tool with an image result",
		answer: confirm,
		route: hostRoute,
		resultImage: validImage,
		immediateTool: true,
	},
	{
		name: "parked tool with opted-in reasoning",
		answer: confirm,
		route: hostRoute,
		includeReasoning: true,
	},
	{
		name: "parked tool with reasoning omitted by default",
		answer: confirm,
		route: hostRoute,
		includeReasoning: false,
	},
	{
		name: "cancellation of a parked tool",
		answer: confirm,
		route: hostRoute,
		cancelAfterPark: true,
	},
	{
		name: "two tools when a restart cuts off a resumed call",
		answer: twoTools,
		route: hostRoute,
		crashDuringResume: true,
	},
	{
		name: "a host-reconciled tool interrupted before it returned",
		answer: confirm,
		route: hostRoute,
		recoverStartedTool: true,
	},
	{
		name: "a host-reconciled tool when its continuation request is interrupted",
		answer: confirm,
		route: hostRoute,
		recoverStartedTool: true,
		crashDuringContinuation: true,
	},
	{
		name: "a host-reconciled tool cancelled while recovering durable state",
		answer: confirm,
		route: hostRoute,
		recoverStartedTool: true,
		cancelDuringRecovery: true,
	},
	{
		name: "two explicitly parallel tools",
		answer: twoTools,
		route: hostRoute,
		parallelTools: ["confirm", "review"],
	},
	{
		name: "a parallel tool with a serial sibling",
		answer: twoTools,
		route: hostRoute,
		parallelTools: ["confirm"],
	},
	{
		name: "refusal after a parked tool",
		answer: confirm,
		route: hostRoute,
		continuation: "refused",
	},
	{
		name: "HTTP 401 after a parked tool",
		answer: confirm,
		route: hostRoute,
		continuation: "failed",
	},
	...refusals.map((fixture) => ({ ...fixture, route: hostRoute })),
	{
		name: "parked tool using the DeepSeek default",
		answer: confirm,
		turnEffort: "low",
		route: {
			...hostRoute,
			baseUrl: null,
			url: "https://api.deepseek.com/anthropic/v1/messages",
		},
	},
	{
		name: "parked tool using the OpenRouter default",
		answer: confirm,
		turnEffort: "low",
		route: {
			provider: "openrouter",
			baseUrl: null,
			url: "https://openrouter.ai/api/v1/messages",
			apiKey: null,
			authorization: "Bearer fixture",
			effort: "max",
		},
	},
] as const)(
	"preserves the $name outcome through a SQLite Durable Object restart",
	async (scenario) => {
		const { answer, route } = scenario
		const continuation = "continuation" in scenario ? scenario.continuation : undefined
		const crashDuringResume = "crashDuringResume" in scenario
		const heldContinuation =
			"crashDuringContinuation" in scenario ? Promise.withResolvers<void>() : undefined
		const parallelTools = "parallelTools" in scenario ? scenario.parallelTools : undefined
		const withReasoning = "includeReasoning" in scenario
		const includeReasoning = withReasoning && scenario.includeReasoning
		const turnEffort = "turnEffort" in scenario ? scenario.turnEffort : undefined
		const compatibilityDate = "2026-11-17"
		const compatibilityFlags = ["nodejs_compat"]
		const output = await mkdtemp(join(tmpdir(), "deepseek-workerd-"))
		const script = join(output, "worker.mjs")
		const requests: Array<string> = []
		const dispatches: Array<{
			readonly url: string
			readonly apiKey: string | null
			readonly authorization: string | null
		}> = []
		let worker: Miniflare | undefined
		try {
			await writeEngineWorker(script)
			const open = (holdRecoveryScan = false) =>
				new Miniflare(
					convertV4MiniflareOptions({
						modulesRoot: output,
						modules: [{ type: "ESModule", path: script }],
						compatibilityDate,
						compatibilityFlags,
						durableObjects: { SESSION: { className: "Session", useSQLite: true } },
						...("image" in scenario || "resultImage" in scenario
							? { images: { binding: "IMAGES" } }
							: {}),
						bindings: {
							...("image" in scenario ? { INPUT_IMAGES: [scenario.image] } : {}),
							...("resultImage" in scenario ? { RESULT_IMAGES: [scenario.resultImage] } : {}),
							...("immediateTool" in scenario ? { IMMEDIATE_TOOLS: true, TOOL_ERROR: true } : {}),
							...("recoverStartedTool" in scenario
								? {
										IMMEDIATE_TOOLS: true,
										HOLD_CONFIRM: true,
										RECOVER_TOOL: true,
									}
								: {}),
							...(parallelTools === undefined
								? {}
								: {
										IMMEDIATE_TOOLS: true,
										HOLD_CONFIRM: true,
										PARALLEL_TOOLS: [...parallelTools],
									}),
							HOLD_IMAGE: "stopImage" in scenario,
							HOLD_RECOVERY_SCAN: holdRecoveryScan,
							MULTI_TOOLS: crashDuringResume || parallelTools !== undefined,
							INCLUDE_REASONING: includeReasoning,
							PROVIDER_ROUTE: {
								provider: route.provider,
								baseUrl: route.baseUrl,
								...(route.effort === undefined ? {} : { effort: route.effort }),
								...(turnEffort === undefined ? {} : { turnEffort }),
							},
						},
						resourcePersistencePath: join(output, "storage"),
						outboundService: async (request) => {
							expect(request.headers.get("x-dispatched-by")).toBe("host")
							dispatches.push({
								url: request.url,
								apiKey: request.headers.get("x-api-key"),
								authorization: request.headers.get("authorization"),
							})
							requests.push(await request.text())
							if (requests.length === 2 && heldContinuation !== undefined) {
								await heldContinuation.promise
							}
							if ("image" in scenario || "resultImage" in scenario) {
								expect(request.headers.get("anthropic-beta") ?? "").not.toContain("files-api")
							}
							if (requests.length === 2 && continuation === "failed") {
								return Response.json(
									{
										type: "error",
										error: {
											type: "authentication_error",
											message: "Untrusted provider response.",
										},
									},
									{ status: 401 },
								)
							}
							if (requests.length === 2 && continuation === "refused") {
								return scriptedMessage(2, {
									text: "Unreviewed provider text.",
									refusal: "complete",
								})
							}
							return scriptedMessage(
								requests.length,
								requests.length === 1
									? { ...answer, ...(withReasoning ? { reasoning: "Need confirmation." } : {}) }
									: {
											text: "Continuation received.",
											...(withReasoning && requests.length === 2
												? { reasoning: "Confirmation received." }
												: {}),
										},
							)
						},
					}),
				)
			const parked = answer.refusal === undefined
			const expected = parked
				? {
						kind: "paused",
						calls: [{ tool: "confirm" }],
						usage: normalUsage,
					}
				: answer.refusal === "complete"
					? refused
					: { kind: "failed" }
			worker = open()
			if ("recoverStartedTool" in scenario) {
				let endedBeforeCrash: string | undefined
				const started = worker.dispatchFetch("http://example.test/", { method: "POST" }).then(
					async (response) => {
						endedBeforeCrash = await response.text()
						return response.status
					},
					(error: unknown) => {
						endedBeforeCrash = String(error)
						return 0
					},
				)
				const stats = async () =>
					(await worker!.dispatchFetch("http://example.test/tool-stats")).json()
				await expect
					.poll(
						async () => ({
							counts: await stats(),
							providerRequests: requests.length,
							endedBeforeCrash,
						}),
						{ timeout: 5000 },
					)
					.toEqual({
						counts: { confirm: { started: 1, completed: 0 } },
						providerRequests: 1,
						endedBeforeCrash: undefined,
					})
				expect(requests).toHaveLength(1)
				await worker.dispatchFetch("http://example.test/crash", { method: "POST" }).catch(() => {})
				expect(await started).not.toBe(200)
				await worker.dispose()
				worker = open("cancelDuringRecovery" in scenario)
				expect(await (await worker.dispatchFetch("http://example.test/")).json()).toEqual({
					kind: "interrupted",
					cause: "restarted",
				})
				expect(requests).toHaveLength(1)
				const recovering = worker.dispatchFetch("http://example.test/", { method: "POST" })
				let finished: Json
				if ("cancelDuringRecovery" in scenario) {
					const readFixtureState = (path: string) =>
						worker!.dispatchFetch("http://example.test/" + path).then((response) => response.json())
					try {
						await expect.poll(() => readFixtureState("recovery-scanning")).toBe(true)
						const cancelled = worker.dispatchFetch("http://example.test/cancel", { method: "POST" })
						await expect.poll(() => readFixtureState("cancel-submitted")).toBe(true)
						await worker.dispatchFetch("http://example.test/release-recovery")
						expect(await (await cancelled).json()).toBe(true)
					} finally {
						await worker.dispatchFetch("http://example.test/release-recovery")
					}
					finished = { kind: "interrupted", cause: "cancelled" }
					expect(await (await recovering).json()).toEqual(finished)
				} else if (heldContinuation === undefined) {
					const recovered = await recovering
					expect(recovered.status, await recovered.clone().text()).toBe(200)
					finished = (await recovered.json()) as Json
					expect(finished).toMatchObject({ kind: "finished", text: "Continuation received." })
				} else {
					const status = recovering
						.then(async (response) => {
							await response.text()
							return response.status
						})
						.catch(() => 0)
					try {
						await expect.poll(() => requests.length, { timeout: 5000 }).toBe(2)
						await worker
							.dispatchFetch("http://example.test/crash", { method: "POST" })
							.catch(() => {})
					} finally {
						heldContinuation.resolve()
					}
					expect(await status).not.toBe(200)
					finished = { kind: "interrupted", cause: "restarted" }
				}
				const expectedRequests = "cancelDuringRecovery" in scenario ? 1 : 2
				expect(requests).toHaveLength(expectedRequests)
				if (expectedRequests === 2) {
					expect(toolResultFrom(requests[1]!)).toMatchObject({
						tool_use_id: "toolu_confirmation",
						is_error: true,
						content: [{ type: "text", text: "The tool may have changed provider state." }],
					})
				}
				await worker.dispose()
				worker = open()
				expect(
					await (await worker.dispatchFetch("http://example.test/", { method: "POST" })).json(),
				).toEqual(finished)
				expect(await stats()).toEqual({ confirm: { started: 1, completed: 0 } })
				expect(await (await worker.dispatchFetch("http://example.test/reconciled")).json()).toBe(
					expectedRequests - 1,
				)
				expect(requests).toHaveLength(expectedRequests)
				return
			}
			if (parallelTools !== undefined) {
				const running = worker.dispatchFetch("http://example.test/", { method: "POST" }).then(
					(response) => ({ response }),
					(error: unknown) => ({ error }),
				)
				const stats = async () =>
					(await worker!.dispatchFetch("http://example.test/tool-stats")).json()
				try {
					await expect.poll(stats, { timeout: 5000 }).toEqual({
						confirm: { started: 1, completed: 0 },
						review: {
							started: parallelTools.length === 2 ? 1 : 0,
							completed: parallelTools.length === 2 ? 1 : 0,
						},
					})
					if (parallelTools.length === 1) {
						await new Promise((resolve) => {
							setTimeout(resolve, 300)
						})
						expect(await stats()).toMatchObject({ review: { started: 0, completed: 0 } })
					}
					expect(requests).toHaveLength(1)
				} finally {
					await worker.dispatchFetch("http://example.test/release-confirm", { method: "POST" })
				}
				const settled = await running
				if ("error" in settled) {
					throw settled.error
				}
				const { response } = settled
				expect(response.status, await response.clone().text()).toBe(200)
				const finished = await response.json()
				expect(finished).toMatchObject({ kind: "finished", text: "Continuation received." })
				expect(requests).toHaveLength(2)
				const results = sentParts(requests[1]!).filter(({ type }) => type === "tool_result")
				expect(results).toMatchObject([
					{
						tool_use_id: "toolu_confirm",
						content: [{ type: "text", text: "confirmed by the caller" }],
					},
					{ tool_use_id: "toolu_review", content: [{ type: "text", text: "review completed" }] },
				])
				await worker.dispose()
				worker = open()
				expect(await (await worker.dispatchFetch("http://example.test/")).json()).toEqual(finished)
				expect(await stats()).toEqual({
					confirm: { started: 1, completed: 1 },
					review: { started: 1, completed: 1 },
				})
				expect(requests).toHaveLength(2)
				return
			}
			const start = await worker.dispatchFetch("http://example.test/", { method: "POST" })
			expect(start.status, await start.clone().text()).toBe(200)
			const initial = await start.json()
			if ("immediateTool" in scenario) {
				expect(initial).toMatchObject({ kind: "finished", text: "Continuation received." })
				expect(requests).toHaveLength(2)
				expect(toolResultFrom(requests[1]!)).toMatchObject({ is_error: true })
				const images = expectToolImage(requests[1]!)
				await worker.dispose()
				worker = open()
				const receipt = await worker.dispatchFetch("http://example.test/")
				expect(await receipt.json()).toEqual(initial)
				expect(requests).toHaveLength(2)
				const next = await worker.dispatchFetch("http://example.test/followup", { method: "POST" })
				expect(await next.json()).toMatchObject({ kind: "finished" })
				expect(requests).toHaveLength(3)
				expect(toolResultImages(requests[2]!)).toEqual(images)
				const counts = await worker.dispatchFetch("http://example.test/tool-stats")
				expect(await counts.json()).toEqual({ confirm: { started: 1, completed: 1 } })
				return
			}
			if (crashDuringResume) {
				expect(initial).toMatchObject({
					kind: "paused",
					calls: [{ tool: "confirm" }, { tool: "review" }],
				})
				const running = worker
					.dispatchFetch("http://example.test/held-answer", { method: "POST" })
					.then(async (response) => {
						await response.text()
						return response.status
					})
					.catch(() => 0)
				const toolStats = async () =>
					(await worker!.dispatchFetch("http://example.test/tool-stats")).json()
				await expect.poll(toolStats, { timeout: 5000 }).toEqual({
					confirm: { started: 1, completed: 1 },
					review: { started: 1, completed: 0 },
				})
				await worker.dispatchFetch("http://example.test/crash", { method: "POST" }).catch(() => {})
				expect(await running).not.toBe(200)
				await worker.dispose()
				worker = open()
				expect(requests).toHaveLength(1)

				const recovered = await worker.dispatchFetch("http://example.test/answer", {
					method: "POST",
				})
				expect(await recovered.json()).toMatchObject({
					kind: "finished",
					text: "Continuation received.",
				})
				expect(await toolStats()).toEqual({
					confirm: { started: 1, completed: 1 },
					review: { started: 2, completed: 1 },
				})
				expect(requests).toHaveLength(2)
				expect(requests[1]?.match(/confirmed by the caller/g)).toHaveLength(1)
				expect(requests[1]?.match(/review completed/g)).toHaveLength(1)
				return
			}
			const target = { url: route.url, apiKey: route.apiKey, authorization: route.authorization }
			expect(dispatches).toEqual([target])
			const initialUsage = "usage" in expected ? expected.usage : emptyUsage
			expect(initial).toMatchObject({ ...expected, totalUsage: initialUsage })
			expect(requests).toHaveLength(1)
			const alarm = await worker.dispatchFetch("http://example.test/alarm")
			expect(await alarm.json()).toBeNull()
			const firstAccounting = await worker.dispatchFetch("http://example.test/accounting")
			expect(await firstAccounting.json()).toMatchObject({ dispatches: 1 })

			await worker.dispose()
			worker = open()
			const recovered = await worker.dispatchFetch("http://example.test/")
			expect(await recovered.json()).toEqual(initial)
			expect(requests).toHaveLength(1)

			if ("cancelAfterPark" in scenario) {
				const cancel = await worker.dispatchFetch("http://example.test/cancel", { method: "POST" })
				expect(await cancel.json()).toBe(true)
				await worker.dispose()
				worker = open()
				const cancelled = await worker.dispatchFetch("http://example.test/")
				expect(await cancelled.json()).toEqual({ kind: "interrupted", cause: "cancelled" })
				const next = await worker.dispatchFetch("http://example.test/followup", { method: "POST" })
				expect(await next.json()).toMatchObject({
					kind: "finished",
					text: "Continuation received.",
				})
				expect(requests).toHaveLength(2)
				expect(requests[1]).toContain("Continue our earlier conversation.")
				expect(requests[1]).not.toContain("Ask for confirmation first.")
				expect(requests[1]).not.toContain("toolu_confirmation")
				return
			}
			if ("stopImage" in scenario) {
				const running = worker
					.dispatchFetch("http://example.test/answer", { method: "POST" })
					.then(async (response) => {
						await response.text()
						return response.status
					})
					.catch(() => 0)
				await expect
					.poll(
						async () => (await worker!.dispatchFetch("http://example.test/image-started")).json(),
						{
							timeout: 10_000,
						},
					)
					.toBe(true)
				if (scenario.stopImage === "cancel") {
					const cancelled = await worker.dispatchFetch("http://example.test/cancel", {
						method: "POST",
					})
					expect(await cancelled.json()).toBe(true)
					await worker.dispatchFetch("http://example.test/release-image")
					expect(await running).toBe(200)
					const settled = await worker.dispatchFetch("http://example.test/")
					expect(await settled.json()).toEqual({ kind: "interrupted", cause: "cancelled" })
					expect(requests).toHaveLength(1)
					const stored = await worker.dispatchFetch("http://example.test/image-count")
					expect(await stored.json()).toBe(0)
					return
				}
				await worker.dispatchFetch("http://example.test/crash", { method: "POST" }).catch(() => {})
				expect(await running).not.toBe(200)
				await worker.dispose()
				worker = open()
				expect(requests).toHaveLength(1)

				const recovered = await worker.dispatchFetch("http://example.test/answer", {
					method: "POST",
				})
				expect(await recovered.json()).toMatchObject({
					kind: "finished",
					text: "Continuation received.",
				})
				expect(requests).toHaveLength(2)
				expect(toolResultFrom(requests[1]!)).toMatchObject({
					is_error: true,
					content: [
						{
							type: "text",
							text: "confirmed by the caller\nThe tool's images were interrupted before they could be prepared.",
						},
					],
				})
				const counts = await worker.dispatchFetch("http://example.test/tool-stats")
				expect(await counts.json()).toEqual({ confirm: { started: 1, completed: 1 } })
				return
			}
			const followupPath = parked ? "answer" : "followup"
			const resumed = await worker.dispatchFetch(`http://example.test/${followupPath}`, {
				method: "POST",
			})
			const final = await resumed.json()
			if (continuation === "failed") {
				expect(final).toEqual({
					kind: "failed",
					error: { code: "AUTH", message: "The provider rejected the credentials.", status: 401 },
					totalUsage: normalUsage,
				})
			} else if (continuation === "refused") {
				expect(final).toEqual({
					...refused,
					totalUsage: { ...refused.usage, input_tokens: 42, output_tokens: 14 },
				})
			} else {
				expect(final).toMatchObject({
					kind: "finished",
					text: "Continuation received.",
					usage: normalUsage,
					totalUsage: { input_tokens: parked ? 38 : 19, output_tokens: parked ? 14 : 7 },
				})
				if (includeReasoning) {
					expect(final).toHaveProperty(
						"reasoningText",
						"Need confirmation.\nConfirmation received.",
					)
					await worker.dispose()
					worker = open()
					const reread = await worker.dispatchFetch("http://example.test/")
					expect(await reread.json()).toEqual(final)
				} else {
					expect(final).not.toHaveProperty("reasoningText")
				}
			}
			expect(requests).toHaveLength(2)
			const accounting = await worker.dispatchFetch("http://example.test/accounting")
			expect(await accounting.json()).toEqual({ dispatches: 2, closed: true, outputTokens: 7 })
			expect(dispatches).toEqual([target, target])
			for (const request of requests) {
				expect(JSON.parse(request)).toMatchObject({
					output_config: { effort: turnEffort ?? route.effort ?? "high" },
					thinking: { type: route.provider === "openrouter" ? "adaptive" : "enabled" },
				})
			}
			if ("image" in scenario) {
				const imageFrom = (request: string) =>
					sentParts(request).find((part) => part.type === "image")?.source
				const firstImage = imageFrom(requests[0]!)
				expect(firstImage).toMatchObject({ type: "base64", media_type: "image/jpeg" })
				expect(Buffer.from(firstImage?.data ?? "", "base64").subarray(0, 3)).toEqual(
					Buffer.from([255, 216, 255]),
				)
				expect(imageFrom(requests[1]!)).toEqual(firstImage)
			}
			if ("invalidImage" in scenario) {
				expect(toolResultFrom(requests[1]!)).toMatchObject({
					is_error: true,
					content: [
						{
							type: "text",
							text: "confirmed by the caller\nThe image could not be admitted. Check its format and size.",
						},
					],
				})
				expect(toolResultImages(requests[1]!)).toEqual([])
				const stored = await worker.dispatchFetch("http://example.test/image-count")
				expect(await stored.json()).toBe(0)
			} else if ("resultImage" in scenario) {
				const images = expectToolImage(requests[1]!)
				await worker.dispose()
				worker = open()
				const settled = await worker.dispatchFetch("http://example.test/")
				expect(await settled.json()).toEqual(final)
				expect(requests).toHaveLength(2)
				const next = await worker.dispatchFetch("http://example.test/followup", { method: "POST" })
				expect(await next.json()).toMatchObject({ kind: "finished" })
				expect(requests).toHaveLength(3)
				expect(toolResultImages(requests[2]!)).toEqual(images)
				const counts = await worker.dispatchFetch("http://example.test/tool-stats")
				expect(await counts.json()).toEqual({ confirm: { started: 1, completed: 1 } })
			}
			if (parked) {
				expect(requests.at(-1)).toContain("confirmed by the caller")
			} else {
				expect(requests[1]).toContain("Ask for confirmation first.")
				expect(requests[1]).not.toContain("Unreviewed provider text.")
				expect(requests[1]).not.toContain("Untrusted provider explanation.")
				expect(requests[1]).not.toContain("toolu_confirmation")
			}
			if (includeReasoning || turnEffort !== undefined) {
				const next = await worker.dispatchFetch("http://example.test/followup", { method: "POST" })
				const nextOutcome = await next.json()
				expect(nextOutcome).toMatchObject({ kind: "finished", text: "Continuation received." })
				if (includeReasoning) {
					expect(nextOutcome).not.toHaveProperty("reasoningText")
				}
				expect(requests).toHaveLength(3)
			}
			if (turnEffort !== undefined) {
				expect(dispatches).toEqual([target, target, target])
				expect(JSON.parse(requests[2]!)).toMatchObject({
					output_config: { effort: route.effort ?? "high" },
					thinking: { type: route.provider === "openrouter" ? "adaptive" : "enabled" },
				})
				const efforts = await worker.dispatchFetch("http://example.test/model-efforts")
				expect(await efforts.json()).toEqual([
					{ effort: turnEffort, fromAdapter: true },
					{ effort: turnEffort, fromAdapter: true },
					{ effort: route.effort ?? "high", fromAdapter: true },
				])
			}
		} finally {
			heldContinuation?.resolve()
			await worker?.dispose()
			await rm(output, { recursive: true, force: true })
		}
	},
	30_000,
)

it("isolates reused operation IDs, parked calls, and seeded history in one SQLite object", async () => {
	const output = await mkdtemp(join(tmpdir(), "deepseek-operation-scope-"))
	const script = join(output, "worker.mjs")
	const providerBodies: Array<string> = []
	let worker: Miniflare | undefined
	const switchTo = async (scope?: { namespace: string; sessionId: string; marker: string }) => {
		await worker?.dispose()
		worker = new Miniflare(
			convertV4MiniflareOptions({
				modulesRoot: output,
				modules: [{ type: "ESModule", path: script }],
				compatibilityDate: "2026-11-17",
				compatibilityFlags: ["nodejs_compat"],
				durableObjects: { SESSION: { className: "Session", useSQLite: true } },
				resourcePersistencePath: join(output, "storage"),
				bindings: {
					PROVIDER_ROUTE: { provider: hostRoute.provider, baseUrl: hostRoute.baseUrl },
					ISOLATION_TEST: true,
					...(scope === undefined
						? {}
						: {
								OPERATION_NAMESPACE: scope.namespace,
								ENGINE_SESSION_ID: scope.sessionId,
								CONTEXT_MARKER: scope.marker,
							}),
				},
				outboundService: async (request) => {
					const body = await request.text()
					providerBodies.push(body)
					return scriptedMessage(
						providerBodies.length,
						toolResultFrom(body) === undefined ? confirm : { text: "Scoped continuation." },
					)
				},
			}),
		)
	}
	const request = async (path: string, method = "GET") => {
		const reply = await worker!.dispatchFetch("http://example.test" + path, { method })
		expect(reply.status).toBe(200)
		return reply.json()
	}
	const sharedNamespace = String.raw`one:"two\three`
	const alpha = { namespace: sharedNamespace, sessionId: "shared", marker: "alpha context" }
	const beta = { namespace: "two", sessionId: "shared", marker: "beta context" }
	const gamma = { namespace: sharedNamespace, sessionId: "other", marker: "gamma context" }
	try {
		await writeEngineWorker(script)
		await switchTo()
		expect(await request("/", "POST")).toMatchObject({ kind: "paused" })

		await switchTo(alpha)
		expect(await request("/")).toBeNull()
		expect(await request("/", "POST")).toMatchObject({ kind: "paused" })

		await switchTo(beta)
		expect(await request("/")).toBeNull()
		expect(await request("/", "POST")).toMatchObject({ kind: "paused" })
		expect(await request("/cancel", "POST")).toBe(true)
		expect(await request("/")).toMatchObject({ kind: "interrupted", cause: "cancelled" })

		await switchTo(gamma)
		expect(await request("/")).toBeNull()
		expect(await request("/", "POST")).toMatchObject({ kind: "paused" })

		await switchTo(alpha)
		expect(await request("/")).toMatchObject({ kind: "paused" })
		expect(await request("/answer", "POST")).toMatchObject({
			kind: "finished",
			text: "Scoped continuation.",
		})

		await switchTo()
		expect(await request("/")).toMatchObject({ kind: "paused" })

		const markers = ["legacy context", alpha.marker, beta.marker, gamma.marker]
		expect(providerBodies.map((body) => markers.filter((marker) => body.includes(marker)))).toEqual(
			[["legacy context"], [alpha.marker], [beta.marker], [gamma.marker], [alpha.marker]],
		)
	} finally {
		await worker?.dispose()
		await rm(output, { recursive: true, force: true })
	}
}, 30_000)
