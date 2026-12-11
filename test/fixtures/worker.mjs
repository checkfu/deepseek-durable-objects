import { DurableObject } from "cloudflare:workers"
import {
	DeepSeekImageAdmissionError,
	openDeepSeekSession,
} from "@checkfu/deepseek-durable-objects/engine"

const firstTurn = {
	operationId: "turn:1",
	modelId: "deepseek-flash",
	system: null,
	text: "Ask for confirmation first.",
	unpublishedOperationIds: [],
}

export class Session extends DurableObject {
	#runtime
	#holdReview = false
	#imageStarted = false
	#releaseImage = Promise.withResolvers()
	#releaseConfirm = Promise.withResolvers()
	#releaseRecovery = Promise.withResolvers()
	#recoveryScanning = false
	#cancelSubmitted = false

	async fetch(request) {
		const { storage } = this.ctx
		const turn = {
			...firstTurn,
			provider: this.env.PROVIDER_ROUTE.provider,
			...(this.env.INPUT_IMAGES === undefined ? {} : { images: this.env.INPUT_IMAGES }),
		}
		const { effort, turnEffort } = this.env.PROVIDER_ROUTE
		const toolNames = this.env.MULTI_TOOLS ? ["confirm", "review"] : ["confirm"]
		const images = this.env.IMAGES
		const binding =
			images === undefined ||
			(this.env.HOLD_IMAGE !== true && this.env.IMAGE_SERVICE_ERROR !== true)
				? images
				: {
						info: async (stream) => {
							if (this.env.IMAGE_SERVICE_ERROR === true) {
								throw new Error("Private image fixture diagnostic 9424.")
							}
							this.#imageStarted = true
							await this.#releaseImage.promise
							return images.info(stream)
						},
						input: (stream) => images.input(stream),
					}
		this.#runtime ??= openDeepSeekSession({
			storage:
				this.env.HOLD_RECOVERY_SCAN !== true
					? storage
					: {
							kv: storage.kv,
							sync: () => storage.sync(),
							transactionSync: (transaction) => storage.transactionSync(transaction),
							setAlarm: (at) => storage.setAlarm(at),
							list: async (options) => {
								if (options?.prefix === "dsh-parked:") {
									this.#recoveryScanning = true
									await this.#releaseRecovery.promise
								}
								return storage.list(options)
							},
						},
			sessionId: this.env.ENGINE_SESSION_ID ?? "workerd-test",
			...(this.env.OPERATION_NAMESPACE === undefined
				? {}
				: { operationNamespace: this.env.OPERATION_NAMESPACE }),
			...(this.env.ISOLATION_TEST
				? {
						whenParked: "reject",
						publishedSeed: [
							{
								turn: 1,
								user: this.env.CONTEXT_MARKER ?? "legacy context",
								assistant: "Context saved.",
							},
						],
					}
				: {}),
			first: turn,
			apiKey: "fixture",
			recoveryAlarm: this.env.ENABLE_RECOVERY_ALARM === true,
			...(binding === undefined ? {} : { imagesBinding: binding }),
			...(this.env.MAX_INPUT_IMAGES === undefined
				? {}
				: { maxInputImages: this.env.MAX_INPUT_IMAGES }),
			...(this.env.MAX_HISTORY_IMAGES === undefined
				? {}
				: { maxRetainedImages: this.env.MAX_HISTORY_IMAGES }),
			...(this.env.INCLUDE_REASONING ? { includeReasoning: true } : {}),
			...(effort === undefined ? {} : { reasoningEffort: effort }),
			baseUrl: this.env.PROVIDER_ROUTE.baseUrl,
			fetchUpstream: (input, init) => {
				const outgoing = new Request(input, init)
				outgoing.headers.set("x-dispatched-by", "host")
				return fetch(outgoing)
			},
			modelRequests: (_request, active) => () => ({
				dispatch: async (send) => {
					if (!active()) {
						throw new Error("The test no longer owns the provider request.")
					}
					storage.kv.put("dispatches", (storage.kv.get("dispatches") ?? 0) + 1)
					return send()
				},
				onChunk: async (chunk) => {
					if (chunk.type === "usage") {
						storage.kv.put("usage-seen", chunk.usage.outputTokens)
					}
				},
				close: async () => {
					storage.kv.put("stream-closed", true)
				},
			}),
			tools: {
				...(this.env.RECOVER_TOOL === true
					? {
							recover: async (_turn, call) => {
								if (
									call.id !== "toolu_confirmation" ||
									call.name !== "confirm" ||
									storage.kv.get("started:confirm") !== 1 ||
									storage.kv.get("completed:confirm") !== undefined
								) {
									return undefined
								}
								storage.kv.put(
									"reconciled:confirm",
									(storage.kv.get("reconciled:confirm") ?? 0) + 1,
								)
								return {
									kind: "result",
									text: "The tool may have changed provider state.",
									isError: true,
								}
							},
						}
					: {}),
				list: async () => {
					if (this.env.HOLD_TOOL_LIST === true) {
						this.#imageStarted = true
						await this.#releaseImage.promise
					}
					return toolNames.map((name) => ({
						name,
						description: "Wait for the caller.",
						parameters: { type: "object", properties: {} },
						...(this.env.PARALLEL_TOOLS?.includes(name) ? { parallel: true } : {}),
					}))
				},
				call: async (_turn, { name }) => {
					if (this.env.IMMEDIATE_TOOLS !== true && storage.kv.get("confirmed") !== true) {
						return { kind: "paused", action: { tool: name } }
					}
					const starts = `started:${name}`
					storage.kv.put(starts, (storage.kv.get(starts) ?? 0) + 1)
					if (name === "confirm" && this.env.HOLD_CONFIRM === true) {
						await this.#releaseConfirm.promise
					}
					if (name === "review" && this.#holdReview) {
						await new Promise((resolve) => {
							setTimeout(resolve, 12_000)
						})
					}
					const completes = `completed:${name}`
					storage.kv.put(completes, (storage.kv.get(completes) ?? 0) + 1)
					return {
						kind: "result",
						text: name === "confirm" ? "confirmed by the caller" : "review completed",
						isError: this.env.TOOL_ERROR === true,
						...(this.env.RESULT_IMAGES === undefined ? {} : { images: this.env.RESULT_IMAGES }),
					}
				},
			},
		})
		const runtime = await this.#runtime
		const path = new URL(request.url).pathname
		if (path === "/image-started") {
			return Response.json(this.#imageStarted)
		}
		if (path === "/release-image") {
			this.#releaseImage.resolve()
			return Response.json(null)
		}
		if (path === "/release-confirm") {
			this.#releaseConfirm.resolve()
			return Response.json(null)
		}
		if (path === "/alarm") {
			return Response.json(await storage.getAlarm())
		}
		if (path === "/image-count") {
			return Response.json((await storage.list({ prefix: "dsh-image:" })).size)
		}
		if (path === "/model-efforts") {
			const events = await storage.list({ prefix: "dsh-event:workerd-test:" })
			const efforts = [...events.values()]
				.filter((event) => event.type === "request/header")
				.sort((left, right) => left.seq - right.seq)
				.map(({ data: { header } }) => ({
					effort: header.config.reasoningEffort,
					fromAdapter: header.adapterDefaults?.reasoningEffort,
				}))
			return Response.json(efforts)
		}
		if (path === "/tool-stats") {
			return Response.json(
				Object.fromEntries(
					toolNames.map((name) => [
						name,
						{
							started: storage.kv.get(`started:${name}`) ?? 0,
							completed: storage.kv.get(`completed:${name}`) ?? 0,
						},
					]),
				),
			)
		}
		if (path === "/reconciled") {
			return Response.json(storage.kv.get("reconciled:confirm") ?? 0)
		}
		if (
			path === "/crash" &&
			request.method === "POST" &&
			(this.env.MULTI_TOOLS || this.env.HOLD_IMAGE || this.env.HOLD_CONFIRM)
		) {
			this.ctx.abort("Stop the isolated tool fixture.")
		}
		if (path === "/recovery-scanning") {
			return Response.json(this.#recoveryScanning)
		}
		if (path === "/cancel-submitted") {
			return Response.json(this.#cancelSubmitted)
		}
		if (path === "/release-recovery") {
			this.#releaseRecovery.resolve()
			return Response.json(null)
		}
		if (path === "/cancel" && request.method === "POST") {
			this.#cancelSubmitted = true
			return Response.json(await runtime.cancel(turn.operationId))
		}
		const input =
			path === "/followup"
				? { ...turn, operationId: "turn:2", text: "Continue our earlier conversation." }
				: path === "/third"
					? { ...turn, operationId: "turn:3", text: "Read the most recent image." }
					: path === "/fourth"
						? { ...turn, operationId: "turn:4", text: "Continue with the saved text." }
						: { ...turn, ...(turnEffort === undefined ? {} : { reasoningEffort: turnEffort }) }
		if (path === "/accounting") {
			return Response.json({
				dispatches: storage.kv.get("dispatches"),
				closed: storage.kv.get("stream-closed"),
				outputTokens: storage.kv.get("usage-seen"),
			})
		}
		if (request.method === "POST") {
			if (path === "/held-answer") {
				this.#holdReview = true
			}
			if (path === "/answer" || path === "/held-answer") {
				storage.kv.put("confirmed", true)
			}
			try {
				await runtime.submit(input, request.signal)
			} catch (error) {
				if (!(error instanceof DeepSeekImageAdmissionError)) {
					throw error
				}
				return Response.json(
					{ code: error.code, message: error.message },
					{
						status: error.code === "invalid_image" ? 400 : 503,
					},
				)
			}
		}
		return Response.json(await runtime.settle(input, request.signal))
	}

	async alarm() {}
}

export default {
	fetch(request, env) {
		return env.SESSION.getByName("test").fetch(request)
	},
}
