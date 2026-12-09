import assert from "node:assert/strict"
import { createServer } from "node:http"
import { once } from "node:events"
import { text } from "node:stream/consumers"
import { openDeepSeekSession } from "@checkfu/deepseek-durable-objects/engine"
import type { DeepSeekStorage, DeepSeekTurn } from "@checkfu/deepseek-durable-objects/engine"
import { withDeepSeekDispatch } from "@checkfu/deepseek-durable-objects/transport"
import { expect, it } from "vitest"
import { scriptedMessage } from "./helpers/ScriptedMessages.ts"

const memoryStorage = (): Omit<DeepSeekStorage, "setAlarm"> => {
	const rows = new Map<string, unknown>()
	return {
		kv: {
			get: <Value>(key: string) => rows.get(key) as Value | undefined,
			put: (key, value) => {
				rows.set(key, structuredClone(value))
			},
		},
		list: async <Value>({ prefix }: { prefix: string }) =>
			new Map(
				Array.from(rows)
					.filter(([key]) => key.startsWith(prefix))
					.map(([key, value]) => [key, structuredClone(value) as Value]),
			),
		sync: async () => {},
		transactionSync: (transaction) => transaction(),
	}
}
const firstTurn: DeepSeekTurn = {
	operationId: "first",
	provider: "deepseek",
	modelId: "deepseek-flash",
	system: null,
	text: "Hello.",
	unpublishedOperationIds: [],
}
const noTools = {
	list: async () => [],
	call: async () => {
		throw Error("Unexpected tool call.")
	},
}

it("requires a custom provider endpoint before opening the runtime", async () => {
	const unexpected = () => {
		throw new Error("Invalid provider configuration must not touch the session.")
	}
	await expect(
		openDeepSeekSession({
			storage: {
				kv: { get: unexpected, put: unexpected },
				list: unexpected,
				sync: unexpected,
				transactionSync: unexpected,
				setAlarm: unexpected,
			},
			sessionId: "external-host",
			first: {
				operationId: "first",
				provider: "custom",
				modelId: "deepseek-flash",
				system: null,
				text: "Hello.",
				unpublishedOperationIds: [],
			},
			apiKey: "fixture",
			baseUrl: null,
			tools: { list: unexpected, call: unexpected },
		}),
	).rejects.toThrow("A base URL is required for a custom DeepSeek provider.")
})

it("rejects a storage namespace when the engine would own the object's alarm", async () => {
	const unexpected = () => {
		throw new Error("Invalid recovery configuration must not open storage.")
	}
	const options = {
		storage: {
			kv: { get: unexpected, put: unexpected },
			list: unexpected,
			sync: unexpected,
			transactionSync: unexpected,
			setAlarm: unexpected,
		},
		sessionId: "named",
		operationNamespace: "shared",
		first: firstTurn,
		apiKey: "fixture",
		baseUrl: null,
		tools: noTools,
	}
	await expect(Reflect.apply(openDeepSeekSession, undefined, [options])).rejects.toThrow(
		"requires host-owned alarm recovery",
	)
})

it.each(["standalone", "legacy", "explicit"] as const)(
	"restores the native conversation and preserves %s request routing",
	async (mode) => {
		let chunks = 0
		let legacyDispatches = 0
		let explicitDispatches = 0
		const requests: Array<string> = []
		const hostHeaders: Array<string | string[] | undefined> = []
		const markHost =
			(host: string): typeof fetch =>
			(input, init) => {
				const request = new Request(input, init)
				request.headers.set("x-fixture-host", host)
				return fetch(request)
			}
		const withHost = <Value>(run: () => Value): Value =>
			mode === "standalone"
				? run()
				: withDeepSeekDispatch(
						"deepseek",
						(send) => {
							legacyDispatches++
							return send()
						},
						run,
						markHost("legacy"),
					)
		const provider = createServer((request, response) => {
			void text(request).then(
				(body) => {
					requests.push(body)
					hostHeaders.push(request.headers["x-fixture-host"])
					const reply = requests.length === 1 ? "The marker is violet." : "Violet is still saved."
					const stream = scriptedMessage(requests.length, { text: reply })
					response.writeHead(stream.status, Object.fromEntries(stream.headers))
					return stream.text().then((body) => response.end(body))
				},
				(error: unknown) =>
					response.destroy(
						error instanceof Error ? error : new Error("Unreadable request.", { cause: error }),
					),
			)
		})
		try {
			provider.listen(0, "127.0.0.1")
			await once(provider, "listening")
			const address = provider.address()
			assert.ok(address && typeof address !== "string")
			const storage = memoryStorage()
			const first: DeepSeekTurn = {
				...firstTurn,
				modelId: "ignored-model",
				text: "Remember violet.",
			}
			const reopen = () =>
				openDeepSeekSession({
					storage,
					sessionId: "external-host",
					first,
					apiKey: "fixture",
					reasoningEffort: "low",
					model: "deepseek-flash",
					maxTokens: 64,
					system: "Use this session policy.",
					recoveryAlarm: false,
					baseUrl: `http://127.0.0.1:${address.port}`,
					...(mode === "legacy"
						? {
								recordRequests: () =>
									async function* (source) {
										for await (const chunk of source) {
											chunks++
											yield chunk
										}
									},
							}
						: {}),
					...(mode === "explicit"
						? {
								fetchUpstream: markHost("explicit"),
								recordRequests: () => {
									throw new Error("The explicit observer must own dispatch.")
								},
								modelRequests: () => () => ({
									dispatch: (send: () => Promise<Response>) => {
										explicitDispatches++
										return send()
									},
									onChunk: async () => {},
									close: async () => {},
								}),
							}
						: {}),
					tools: noTools,
				})
			const signal = AbortSignal.timeout(10_000)
			const driver = await reopen()
			await withHost(() => driver.submit(first, signal))
			const result = await driver.settle(first, signal)
			expect(result).toMatchObject({ kind: "finished", text: "The marker is violet." })
			const restarted = await reopen()
			expect(await restarted.settle(first, signal)).toEqual(result)
			const followup = { ...first, operationId: "second", text: "What is the marker?" }
			await withHost(() => restarted.submit(followup, signal))
			expect(await restarted.settle(followup, signal)).toMatchObject({
				kind: "finished",
				text: "Violet is still saved.",
			})
			expect(requests).toHaveLength(2)
			expect(hostHeaders).toEqual(mode === "standalone" ? [undefined, undefined] : [mode, mode])
			expect(legacyDispatches).toBe(mode === "legacy" ? 2 : 0)
			expect(explicitDispatches).toBe(mode === "explicit" ? 2 : 0)
			if (mode === "legacy") expect(chunks).toBeGreaterThan(0)
			for (const request of requests) {
				expect(JSON.parse(request)).toMatchObject({
					model: "deepseek-flash",
					max_tokens: 64,
					output_config: { effort: "low" },
				})
				expect(request).toContain("Use this session policy.")
			}
			expect(requests[1]).toContain("Remember violet.")
			expect(requests[1]).toContain("The marker is violet.")
		} finally {
			provider.closeAllConnections()
			await new Promise<void>((resolve, reject) => {
				provider.close((error) => (error === undefined ? resolve() : reject(error)))
			})
		}
	},
)

it.each([
	{
		status: 400,
		type: "invalid_request_error",
		code: "INVALID_REQUEST",
		message: "The provider rejected the model request.",
	},
	{
		status: 401,
		type: "authentication_error",
		code: "AUTH",
		message: "The provider rejected the credentials.",
	},
])(
	"returns a safe, durable $code outcome from HTTP $status",
	async ({ status, type, code, message }) => {
		const storage = memoryStorage()
		let requests = 0
		const open = () =>
			openDeepSeekSession({
				storage,
				sessionId: "failure",
				first: firstTurn,
				apiKey: "fixture",
				baseUrl: "https://provider.invalid",
				recoveryAlarm: false,
				fetchUpstream: async () => {
					requests++
					return Response.json(
						{ type: "error", error: { type, message: "Untrusted provider response." } },
						{ status, headers: { "request-id": "untrusted-request-id" } },
					)
				},
				tools: noTools,
			})
		const signal = AbortSignal.timeout(10_000)
		const driver = await open()
		await driver.submit(firstTurn, signal)
		const result = await driver.settle(firstTurn, signal)
		expect(result).toEqual({
			kind: "failed",
			error: { code, message, status },
			totalUsage: {
				input_tokens: 0,
				output_tokens: 0,
				cache_read_input_tokens: 0,
				cache_creation_input_tokens: 0,
			},
		})
		expect(await (await open()).settle(firstTurn, signal)).toEqual(result)
		expect(requests).toBe(1)
	},
)

it("keeps the partial reply after aborting a running model request", async () => {
	const storage = memoryStorage()
	const text = "The reply was still streaming."
	const preview = Promise.withResolvers<string>()
	let requests = 0
	const open = () =>
		openDeepSeekSession({
			storage,
			sessionId: "abort",
			first: firstTurn,
			apiKey: "fixture",
			baseUrl: "https://provider.invalid",
			recoveryAlarm: false,
			fetchUpstream: async (_input, init) => {
				requests++
				const response = scriptedMessage(requests, { text })
				const [start, block, delta] = (await response.text()).split("\n\n")
				const stream = new ReadableStream<Uint8Array>({
					start(controller) {
						controller.enqueue(new TextEncoder().encode(`${start}\n\n${block}\n\n${delta}\n\n`))
						const signal = init?.signal
						signal?.addEventListener("abort", () => controller.error(signal.reason), { once: true })
					},
				})
				return new Response(stream, { headers: response.headers })
			},
			startPreview: () => ({ text: (_index, delta) => preview.resolve(delta), thinking: () => {} }),
			tools: noTools,
		})
	const signal = AbortSignal.timeout(10_000)
	const driver = await open()
	try {
		await driver.submit(firstTurn, signal)
		expect(await preview.promise).toBe(text)
	} finally {
		await driver.abort(firstTurn.operationId)
	}
	const expected = { kind: "interrupted", cause: "aborted", partialText: text }
	expect(await driver.settle(firstTurn, signal)).toEqual(expected)
	expect(await (await open()).settle(firstTurn, signal)).toEqual(expected)
	expect(requests).toBe(1)
}, 15_000)

it("resumes two parked tools without invoking a completed call again", async () => {
	const storage = memoryStorage()
	const requests: Array<string> = []
	const allowed = new Set<string>()
	const executions: Array<string> = []
	const tools = [
		{ id: "toolu_confirm", name: "confirm" },
		{ id: "toolu_review", name: "review" },
	]
	const open = () =>
		openDeepSeekSession({
			storage,
			sessionId: "parked",
			first: firstTurn,
			apiKey: "fixture",
			baseUrl: "https://provider.invalid",
			recoveryAlarm: false,
			fetchUpstream: async (_input, init) => {
				requests.push(String(init?.body))
				return scriptedMessage(
					requests.length,
					requests.length === 1 ? { tools } : { text: "Both complete." },
				)
			},
			tools: {
				list: async () =>
					tools.map(({ name }) => ({ name, description: name, parameters: { type: "object" } })),
				call: async (_request, { name }) => {
					if (!allowed.has(name)) return { kind: "paused", action: { name } }
					executions.push(name)
					return { kind: "result", text: `${name} completed`, isError: false }
				},
			},
		})
	const signal = AbortSignal.timeout(10_000)
	const first = await open()
	await first.submit(firstTurn, signal)
	expect(await first.settle(firstTurn, signal)).toMatchObject({
		kind: "paused",
		calls: [{ name: "confirm" }, { name: "review" }],
	})
	allowed.add("confirm")
	await first.submit(firstTurn, signal)
	expect(await first.settle(firstTurn, signal)).toMatchObject({
		kind: "paused",
		calls: [{ name: "review" }],
	})
	expect(executions).toEqual(["confirm"])
	expect(requests).toHaveLength(1)

	const reopened = await open()
	allowed.add("review")
	await reopened.submit(firstTurn, signal)
	expect(await reopened.settle(firstTurn, signal)).toMatchObject({
		kind: "finished",
		text: "Both complete.",
	})
	expect(executions).toEqual(["confirm", "review"])
	expect(requests).toHaveLength(2)
	expect(requests[1]).toContain("confirm completed")
	expect(requests[1]).toContain("review completed")
})

it("admits a concurrent resume only once while the saved tool runs", async () => {
	const started = Promise.withResolvers<void>()
	const invokedTwice = Promise.withResolvers<"invoked twice">()
	const release = Promise.withResolvers<void>()
	let ready = false
	let calls = 0
	let requests = 0
	const runtime = await openDeepSeekSession({
		storage: memoryStorage(),
		sessionId: "parallel-resume",
		first: firstTurn,
		apiKey: "fixture",
		baseUrl: "https://provider.invalid",
		recoveryAlarm: false,
		fetchUpstream: async () => {
			requests++
			return scriptedMessage(
				requests,
				requests === 1 ? { tool: "confirm" } : { text: "Confirmed once." },
			)
		},
		tools: {
			list: async () => [
				{ name: "confirm", description: "Confirm.", parameters: { type: "object" } },
			],
			call: async () => {
				if (!ready) return { kind: "paused", action: { name: "confirm" } }
				calls++
				if (calls > 1) invokedTwice.resolve("invoked twice")
				started.resolve()
				await release.promise
				return { kind: "result", text: "Confirmed.", isError: false }
			},
		},
	})
	const signal = AbortSignal.timeout(10_000)
	await runtime.submit(firstTurn, signal)
	expect(await runtime.settle(firstTurn, signal)).toMatchObject({ kind: "paused" })
	ready = true
	const resume = runtime.submit(firstTurn, signal)
	await started.promise
	const duplicate = runtime.submit(firstTurn, signal)
	try {
		const result = await Promise.race([duplicate.then(() => "deduplicated"), invokedTwice.promise])
		expect(result).toBe("deduplicated")
		expect(calls).toBe(1)
	} finally {
		release.resolve()
		await Promise.allSettled([resume, duplicate])
	}
	expect(await runtime.settle(firstTurn, signal)).toMatchObject({
		kind: "finished",
		text: "Confirmed once.",
	})
	expect(requests).toBe(2)
})

it("advertises only the admitted turn's tools while another turn is rejected", async () => {
	const listing = Promise.withResolvers<void>()
	const release = Promise.withResolvers<void>()
	const requests: Array<string> = []
	const runtime = await openDeepSeekSession({
		storage: memoryStorage(),
		sessionId: "tool-ownership",
		first: firstTurn,
		apiKey: "fixture",
		baseUrl: "https://provider.invalid",
		recoveryAlarm: false,
		fetchUpstream: async (_input, init) => {
			requests.push(String(init?.body))
			return scriptedMessage(requests.length, { text: "Only the admitted turn." })
		},
		tools: {
			...noTools,
			list: async ({ operationId }) => {
				if (operationId === firstTurn.operationId) {
					listing.resolve()
					await release.promise
				}
				return [{ name: operationId, description: "Fixture.", parameters: { type: "object" } }]
			},
		},
	})
	const signal = AbortSignal.timeout(10_000)
	const admitted = runtime.submit(firstTurn, signal)
	await listing.promise
	const competing = { ...firstTurn, operationId: "other" }
	try {
		await expect(runtime.submit(competing, signal)).rejects.toThrow("not available")
	} finally {
		release.resolve()
		await admitted
	}
	expect(await runtime.settle(firstTurn, signal)).toMatchObject({ kind: "finished" })
	expect(await runtime.settle(competing, signal)).toBeNull()
	expect(requests).toHaveLength(1)
	expect(JSON.parse(requests[0]!)).toMatchObject({ tools: [{ name: firstTurn.operationId }] })
})

it.each(["before preparation", "during preparation"] as const)(
	"keeps a turn resumable if every parked tool returned %s",
	async (boundary) => {
		const cutoff = new AbortController()
		let failSync = false
		const storage = {
			...memoryStorage(),
			sync: async () => {
				if (failSync) throw new Error("Lost the log owner before continuation.")
			},
		}
		let allow = false
		let requests = 0
		let executions = 0
		const open = () =>
			openDeepSeekSession({
				storage,
				sessionId: "resumable",
				first: firstTurn,
				apiKey: "fixture",
				baseUrl: "https://provider.invalid",
				recoveryAlarm: false,
				fetchUpstream: async () => {
					requests++
					return scriptedMessage(
						requests,
						requests === 1 ? { tool: "confirm" } : { text: "Confirmed once." },
					)
				},
				tools: {
					list: async () => [
						{ name: "confirm", description: "Confirm.", parameters: { type: "object" } },
					],
					call: async () => {
						if (!allow) return { kind: "paused", action: { name: "confirm" } }
						executions++
						if (boundary === "before preparation") cutoff.abort()
						else failSync = true
						return { kind: "result", text: "Confirmed.", isError: false }
					},
				},
			})
		const signal = AbortSignal.timeout(10_000)
		const runtime = await open()
		await runtime.submit(firstTurn, signal)
		expect(await runtime.settle(firstTurn, signal)).toMatchObject({
			kind: "paused",
			calls: [{ name: "confirm" }],
		})
		allow = true
		await expect(runtime.submit(firstTurn, cutoff.signal)).rejects.toThrow()
		failSync = false
		expect(requests).toBe(1)
		const restarted = await open()
		expect(await restarted.settle(firstTurn, signal)).toMatchObject({
			kind: "paused",
			calls: [],
			usage: { input_tokens: 19, output_tokens: 7 },
		})
		await restarted.submit(firstTurn, signal)
		expect(await restarted.settle(firstTurn, signal)).toMatchObject({
			kind: "finished",
			text: "Confirmed once.",
		})
		expect(executions).toBe(1)
		expect(requests).toBe(2)
	},
)

it.each(["idle", "streaming", "resuming", "retrying cleanup"] as const)(
	"cancels a parked operation while %s",
	async (boundary) => {
		const stream = boundary === "streaming"
		const resume = boundary === "resuming"
		const interleaved = stream || resume
		let approveNext = false
		let failProjection = false
		const storage = memoryStorage()
		const guardedStorage = {
			...storage,
			kv: {
				...storage.kv,
				put: <Value>(key: string, value: Value) => {
					if (failProjection && key.startsWith("dsh-event:")) {
						failProjection = false
						throw new Error("Lost one history write.")
					}
					storage.kv.put(key, value)
				},
			},
		}
		const held = Promise.withResolvers<void>()
		const release = Promise.withResolvers<void>()
		const requests: unknown[] = []
		const first = { ...firstTurn, text: "A asks for confirmation." }
		const next = { ...firstTurn, operationId: "next", text: "B asks a new question." }
		const final = { ...firstTurn, operationId: "final", text: "C asks a final question." }
		const open = () =>
			openDeepSeekSession({
				storage: guardedStorage,
				sessionId: "cancel-parked",
				first,
				apiKey: "fixture",
				baseUrl: "https://provider.invalid",
				recoveryAlarm: false,
				fetchUpstream: async (_input, init) => {
					const body = JSON.parse(String(init?.body))
					requests.push(body)
					if (requests.length === 1) return scriptedMessage(1, { tool: "confirm" })
					if (stream && requests.length === 2) {
						held.resolve()
						await release.promise
						return scriptedMessage(2, { text: "B was answered." })
					}
					if (resume && requests.length === 2) {
						return scriptedMessage(2, { tools: [{ id: "toolu_second", name: "confirm" }] })
					}
					if (resume && requests.length === 3)
						return scriptedMessage(3, { text: "B was answered." })
					return scriptedMessage(requests.length, { text: "C was answered." })
				},
				tools: {
					list: async () => [
						{ name: "confirm", description: "Confirm.", parameters: { type: "object" } },
					],
					call: async (request) => {
						if (approveNext && request.operationId === next.operationId) {
							held.resolve()
							await release.promise
							return { kind: "result", text: "B confirmed.", isError: false }
						}
						return { kind: "paused", action: { name: "confirm" } }
					},
				},
			})
		const signal = AbortSignal.timeout(10_000)
		const runtime = await open()
		await runtime.submit(first, signal)
		expect(await runtime.settle(first, signal)).toMatchObject({
			kind: "paused",
			calls: [{ name: "confirm" }],
		})
		let advancing: Promise<void> | undefined
		try {
			if (interleaved) {
				await runtime.submit(next, signal)
				if (resume) {
					expect(await runtime.settle(next, signal)).toMatchObject({ kind: "paused" })
					approveNext = true
					advancing = runtime.submit(next, signal)
				}
				await held.promise
			}
			failProjection = boundary === "retrying cleanup"
			expect(await runtime.abort(first.operationId)).toBe(true)
			expect(await runtime.cancel(first.operationId)).toBe(false)
			expect(await runtime.cancel("unrecognized")).toBe(false)
			expect(requests).toHaveLength(interleaved ? 2 : 1)
		} finally {
			release.resolve()
			await advancing
		}
		if (boundary === "retrying cleanup") {
			expect(await runtime.settle(first, signal)).toEqual({
				kind: "interrupted",
				cause: "cancelled",
			})
		}
		if (interleaved) {
			expect(await runtime.settle(next, signal)).toMatchObject({
				kind: "finished",
				text: "B was answered.",
			})
		}
		if (resume) {
			const continued = JSON.stringify(requests[2])
			expect(continued).toContain("B confirmed.")
			expect(continued).not.toContain(first.text)
			expect(continued).not.toContain("toolu_confirmation")
		}
		const interrupted = { kind: "interrupted", cause: "cancelled" }
		const reopened = await open()
		expect(await reopened.settle(first, signal)).toEqual(interrupted)
		await reopened.submit(first, signal)
		await reopened.submit(final, signal)
		expect(await reopened.settle(final, signal)).toMatchObject({
			kind: "finished",
			text: "C was answered.",
		})
		expect(requests).toHaveLength(resume ? 4 : stream ? 3 : 2)
		const finalRequest = JSON.stringify(requests.at(-1))
		expect(finalRequest).toContain(final.text)
		expect(finalRequest).not.toContain(first.text)
		expect(finalRequest).not.toContain("toolu_confirmation")
		if (interleaved) {
			expect(finalRequest).toContain(next.text)
			expect(finalRequest).toContain("B was answered.")
		}
		expect(await (await open()).settle(first, signal)).toEqual(interrupted)
	},
)

it("can refuse new work while a visible tool call is parked", async () => {
	const storage = memoryStorage()
	let requests = 0
	const runtime = await openDeepSeekSession({
		storage,
		sessionId: "reject-while-parked",
		first: firstTurn,
		apiKey: "fixture",
		baseUrl: "https://provider.invalid",
		recoveryAlarm: false,
		whenParked: "reject",
		fetchUpstream: async () => {
			requests++
			return scriptedMessage(
				requests,
				requests === 1 ? { tool: "confirm" } : { text: "Second turn." },
			)
		},
		tools: {
			list: async () => [
				{ name: "confirm", description: "Confirm.", parameters: { type: "object" } },
			],
			call: async () => ({ kind: "paused", action: { name: "confirm" } }),
		},
	})
	const signal = AbortSignal.timeout(10_000)
	await runtime.submit(firstTurn, signal)
	expect(await runtime.settle(firstTurn, signal)).toMatchObject({ kind: "paused" })
	const next = { ...firstTurn, operationId: "next", text: "Another turn." }
	await expect(runtime.submit(next, signal)).rejects.toHaveProperty("name", "DeepSeekBusy")
	expect(await runtime.settle(next, signal)).toBeNull()
	expect(requests).toBe(1)
	const bypass = { ...next, unpublishedOperationIds: [firstTurn.operationId] }
	await runtime.submit(bypass, signal)
	expect(await runtime.settle(bypass, signal)).toMatchObject({
		kind: "finished",
		text: "Second turn.",
	})
	expect(requests).toBe(2)
})

it("applies updated per-turn system prompts when session system is not pinned", async () => {
	const storage = memoryStorage()
	const bodies: Array<string> = []
	const first: DeepSeekTurn = {
		...firstTurn,
		operationId: "turn-1",
		system: "First turn system policy.",
		text: "Hello first.",
	}
	const runtime = await openDeepSeekSession({
		storage,
		sessionId: "per-turn-system",
		first,
		apiKey: "fixture",
		baseUrl: "https://provider.invalid",
		recoveryAlarm: false,
		fetchUpstream: async (_input, init) => {
			bodies.push(
				typeof init?.body === "string" ? init.body : await new Response(init?.body).text(),
			)
			return scriptedMessage(bodies.length, { text: `Reply ${bodies.length}.` })
		},
		tools: noTools,
	})
	const signal = AbortSignal.timeout(10_000)
	await runtime.submit(first, signal)
	expect(await runtime.settle(first, signal)).toMatchObject({ kind: "finished", text: "Reply 1." })

	const second: DeepSeekTurn = {
		...first,
		operationId: "turn-2",
		system: "Second turn system policy.",
		text: "Hello second.",
	}
	await runtime.submit(second, signal)
	expect(await runtime.settle(second, signal)).toMatchObject({ kind: "finished", text: "Reply 2." })

	const third: DeepSeekTurn = {
		...first,
		operationId: "turn-3",
		system: null,
		text: "Hello third.",
	}
	await runtime.submit(third, signal)
	expect(await runtime.settle(third, signal)).toMatchObject({ kind: "finished", text: "Reply 3." })

	expect(bodies).toHaveLength(3)
	expect(bodies[0]).toContain("First turn system policy.")
	expect(bodies[1]).toContain("Second turn system policy.")
	expect(bodies[1]).not.toContain("First turn system policy.")
	expect(bodies[2]).not.toContain("First turn system policy.")
	expect(bodies[2]).not.toContain("Second turn system policy.")
})
