import { Context } from "@deepseek-ai/cordis"
import AgentRegistry from "@deepseek-ai/dsh-agent"
import type { AgentHandle } from "@deepseek-ai/dsh-agent"
import AgentLoop from "@deepseek-ai/dsh-agent-loop"
import LlmRuntime, {
	MessageId,
	createAssistantMessage,
	createUserMessage,
	freezeMessage,
	requiredImageOffload,
} from "@deepseek-ai/dsh-llm"
import type {
	ImageBlock,
	LlmFailure,
	RequestMessage,
	StreamChunk,
	TokenUsage,
	UserMessage,
} from "@deepseek-ai/dsh-llm"
import {
	DeepSeekAdapter,
	DeepSeekFileStore,
	PUBLIC_BASE_URL,
	resolveAdapterOptions,
} from "@deepseek-ai/dsh-llm-deepseek"
import SessionStore, { SessionId } from "@deepseek-ai/dsh-session"
import type { SessionEvent } from "@deepseek-ai/dsh-session"
import SessionProjection from "@deepseek-ai/dsh-session-projection"
import SystemPrompt from "@deepseek-ai/dsh-system-prompt"
import * as NativeToolExecutor from "@deepseek-ai/dsh-tool-executor-native"
import ToolRuntime from "@deepseek-ai/dsh-tools"
import { DurableImages } from "./Images.ts"
import { decodeJsonObject, isJsonObject, parseJsonObject } from "./Json.ts"
import {
	latestSegment,
	omitUnpublishedTurns,
	operationEvents,
	operationKey,
	operationStart,
	segmentEvents,
} from "./History.ts"
import type { DeepSeekOperation, DeepSeekSegment } from "./History.ts"
import { applyToolResult, interruptedModelCalls, parkedModelCalls } from "./ParkedTools.ts"
import type { ParkedToolResult, ParkedTools } from "./ParkedTools.ts"
import { durableSessionLog, readForkOmissions } from "./SessionLog.ts"
import { deepSeekDispatchScope } from "./DispatchScope.ts"
import type { DeepSeekDispatch } from "./WorkerdTransport.ts"
import { DeepSeekImageAdmissionError } from "./Types.ts"
import type {
	DeepSeekAlarmFreeSessionOptions,
	DeepSeekFailure,
	DeepSeekRequestObserver,
	DeepSeekSessionOptions,
	DeepSeekToolOutcome,
	DeepSeekTurn,
	DeepSeekTurnOutcome,
	Usage,
} from "./Types.ts"

import { scopedDeepSeekStorage } from "./Storage.ts"

export type { StreamChunk } from "./StreamChunk.ts"
export { DeepSeekImageAdmissionError }
export type { DeepSeekStorage } from "./Storage.ts"
export type {
	DeepSeekAlarmFreeSessionOptions,
	DeepSeekFailure,
	DeepSeekImageInput,
	DeepSeekImagesBinding,
	DeepSeekNativeToolEvent,
	DeepSeekNativeToolsPlugin,
	DeepSeekReasoningEffort,
	DeepSeekRequestObserver,
	DeepSeekSessionOptions,
	DeepSeekTool,
	DeepSeekToolCall,
	DeepSeekToolOutcome,
	DeepSeekTurn,
	DeepSeekTurnOutcome,
	Usage,
} from "./Types.ts"

const parkedPrefix = "dsh-parked:"
const parkedKey = (operationId: string) => parkedPrefix + operationId

export class DeepSeekBusy extends Error {
	override readonly name = "DeepSeekBusy"

	constructor() {
		super("This session is waiting for a parked tool.")
	}
}
type DeepSeekAnonymousId = ReturnType<
	ConstructorParameters<typeof DeepSeekAdapter>[0]["resolveUserId"]
>
const isDeepSeekAnonymousId = (value: unknown): value is DeepSeekAnonymousId =>
	typeof value === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(value)

const defaultProviderBaseUrl = (provider: string): string => {
	switch (provider) {
		case "deepseek":
			return PUBLIC_BASE_URL
		case "openrouter":
			return "https://openrouter.ai/api"
		default:
			throw new TypeError("A base URL is required for a custom DeepSeek provider.")
	}
}

const assistantParts = (events: ReadonlyArray<SessionEvent>) =>
	events.flatMap((event) => (event.type === "assistant/message" ? [event.data] : []))

const usageOf = (parts: ReadonlyArray<{ readonly usage?: TokenUsage }>) =>
	parts.reduce(
		(total, { usage }) => ({
			input_tokens: total.input_tokens + (usage?.inputTokens ?? 0),
			output_tokens: total.output_tokens + (usage?.outputTokens ?? 0),
			cache_read_input_tokens: total.cache_read_input_tokens + (usage?.cacheReadTokens ?? 0),
			cache_creation_input_tokens:
				total.cache_creation_input_tokens + (usage?.cacheWriteTokens ?? 0),
		}),
		{
			input_tokens: 0,
			output_tokens: 0,
			cache_read_input_tokens: 0,
			cache_creation_input_tokens: 0,
		},
	)

const addUsage = (a: Usage, b: Usage): Usage => ({
	input_tokens: a.input_tokens + b.input_tokens,
	output_tokens: a.output_tokens + b.output_tokens,
	cache_read_input_tokens: a.cache_read_input_tokens + b.cache_read_input_tokens,
	cache_creation_input_tokens: a.cache_creation_input_tokens + b.cache_creation_input_tokens,
})

const refusalUsage = (events: ReadonlyArray<SessionEvent>): TokenUsage | undefined => {
	const attempt = events.findLast((event) => event.type === "assistant/attempt")
	return attempt?.data.stream
		.flatMap((frame) =>
			frame.type === "chunk" && frame.chunk.type === "usage" ? [frame.chunk.usage] : [],
		)
		.at(-1)
}

const failureMessages: ReadonlyMap<string, string> = new Map([
	["AUTH", "The provider rejected the credentials."],
	["CONTENT_REFUSED", "The model refused to complete the request."],
	["CONTEXT_WINDOW_EXCEEDED", "The request exceeded the model's context window."],
	["INVALID_REQUEST", "The provider rejected the model request."],
	["MALFORMED_RESPONSE", "The provider returned an invalid response."],
	["QUOTA", "The provider quota is exhausted."],
	["RATE_LIMIT", "The provider rate limit was reached."],
	["SERVER", "The provider could not complete the request."],
])

const publicFailure = ({ code, status }: LlmFailure): DeepSeekFailure => {
	const message = failureMessages.get(code)
	return {
		code: message === undefined ? "MODEL_ERROR" : code,
		message: message ?? "The model request failed.",
		...(status !== undefined && Number.isInteger(status) && status >= 400 && status <= 599
			? { status }
			: {}),
	}
}

const messageText = (part: ReturnType<typeof assistantParts>[number] | undefined): string =>
	part?.message.content
		.flatMap((block) => (block.type === "text" ? [block.text] : []))
		.join("\n") ?? ""

const resultOf = (
	events: ReadonlyArray<SessionEvent>,
	priorParts: ReturnType<typeof assistantParts>,
	includeReasoning: boolean,
): DeepSeekTurnOutcome<never> => {
	const ended = events.find((event) => event.type === "turn/end")
	const reason = ended?.data.reason
	if (reason === undefined || reason.kind === "interrupted") {
		return { kind: "interrupted", cause: "restarted" }
	}
	const parts = assistantParts(events)
	if (reason.kind === "aborted") {
		const partialText = messageText(parts.findLast((part) => part.interrupted === true))
		return { kind: "interrupted", cause: "aborted", ...(partialText === "" ? {} : { partialText }) }
	}
	const prior = usageOf(priorParts)
	if (reason.kind === "error") {
		const error = publicFailure(reason.error)
		if (reason.error.code === "CONTENT_REFUSED") {
			// Final refusal usage is retained in the attempt, not an assistant message.
			const frame = refusalUsage(events)
			if (frame !== undefined) {
				const usage = usageOf([...parts, { usage: frame }])
				return { kind: "refused", text: error.message, usage, totalUsage: addUsage(prior, usage) }
			}
		}
		const usage = usageOf(parts)
		return {
			kind: "failed",
			error,
			...(parts.some((part) => part.usage !== undefined) ? { usage } : {}),
			totalUsage: addUsage(prior, usage),
		}
	}
	const assistant = parts.at(-1)
	const firstChunk = assistant?.stream[0]
	const startedAt = firstChunk?.type === "chunk" ? firstChunk.time : firstChunk?.time0
	const usage = usageOf(parts)
	const reasoningText = includeReasoning
		? [...priorParts, ...parts]
				.flatMap(({ message }) =>
					message.content.flatMap((block) =>
						block.type === "reasoning" && block.text.length > 0 ? [block.text] : [],
					),
				)
				.join("\n")
		: ""
	return {
		kind: "finished",
		text: messageText(assistant),
		...(reasoningText === "" ? {} : { reasoningText }),
		...(startedAt === undefined ? {} : { startedAt }),
		outputLimited: reason.kind === "max-tokens",
		usage,
		totalUsage: addUsage(prior, usage),
	}
}

const imageToolFailure = (text: string, notice: string): ParkedToolResult => ({
	kind: "result",
	text: text === "" ? notice : `${text}\n${notice}`,
	isError: true,
})

export const openDeepSeekSession = async <Request extends DeepSeekTurn, Action extends object>(
	options:
		| DeepSeekSessionOptions<Request, Action>
		| DeepSeekAlarmFreeSessionOptions<Request, Action>,
) => {
	const { operationNamespace } = options
	if (operationNamespace !== undefined && options.recoveryAlarm !== false) {
		throw new TypeError("A namespaced DeepSeek session requires host-owned alarm recovery.")
	}
	const storage =
		operationNamespace === undefined
			? options.storage
			: scopedDeepSeekStorage(options.storage, operationNamespace, options.sessionId)
	const provider = options.provider ?? options.first.provider
	const model = options.model ?? options.first.modelId
	const defaultSystem = options.system === undefined ? options.first.system : options.system
	const maxTokens = options.maxTokens ?? 8192
	const contextWindow = options.contextWindow ?? 1_000_000
	if (
		!Number.isSafeInteger(maxTokens) ||
		maxTokens <= 0 ||
		!Number.isSafeInteger(contextWindow) ||
		contextWindow <= 0
	) {
		throw new RangeError("DeepSeek model token settings must be positive safe integers.")
	}
	const baseUrl = options.baseUrl ?? defaultProviderBaseUrl(provider)
	const preparationCancellation = (operationId: string) =>
		`dsh-cancelled-preparation:${JSON.stringify([options.sessionId, operationId])}`
	const wasPreparationCancelled = (operationId: string) =>
		storage.kv.get<boolean>(preparationCancellation(operationId)) === true
	const readOperation = (operationId: string) =>
		storage.kv.get<DeepSeekOperation>(operationKey(operationId))
	const wasCancelled = (operation: DeepSeekOperation | undefined) =>
		typeof operation !== "number" && operation?.cancelledSession === options.sessionId
	const readParked = (operationId: string) => {
		const parked = storage.kv.get<ParkedTools<Action>>(parkedKey(operationId))
		return parked !== undefined && parked.tools.length > 0 ? parked : undefined
	}
	const id = SessionId(options.sessionId)
	const host = new Context()
	await host.plugin(LlmRuntime)
	await host.plugin(SessionStore)
	await host.plugin(SessionProjection)
	await host.plugin(SystemPrompt)
	await host.plugin(ToolRuntime)
	await host.plugin(NativeToolExecutor)
	await host.plugin(AgentRegistry)
	await host.plugin(durableSessionLog(storage))
	const images =
		options.imagesBinding === undefined
			? undefined
			: new DurableImages(
					host,
					storage,
					options.sessionId,
					options.imagesBinding,
					options.maxInputImages,
					options.maxRetainedImages,
				)
	const { nativeToolNames } =
		options.nativeTools === undefined
			? { nativeToolNames: new Set<string>() }
			: await options.nativeTools.mount(host, {
					hasAttachments: images !== undefined,
				})
	const connection = resolveAdapterOptions({
		baseURL: baseUrl,
		defaultContextWindow: contextWindow,
		...(options.reasoningEffort === undefined ? {} : { reasoningEffort: options.reasoningEffort }),
		maxTokens,
		...(options.maxRetainedImages === undefined
			? {}
			: { maxImagesPerRequest: options.maxRetainedImages }),
		...(images === undefined ? {} : { imageOffloadCountQuantum: 1 }),
		models: [
			{
				id: model,
				inputModalities: images === undefined ? ["text"] : ["text", "image"],
				contextWindow,
			},
		],
	})
	const saved = options.storage.kv.get<string>("dsh-anonymous")
	const anonymousId = isDeepSeekAnonymousId(saved) ? saved : crypto.randomUUID()
	if (!isDeepSeekAnonymousId(anonymousId)) {
		throw new Error("DeepSeek requires a valid anonymous client identifier.")
	}
	options.storage.kv.put("dsh-anonymous", anonymousId)
	type RecordNativeStream = (chunks: AsyncIterable<StreamChunk>) => AsyncIterable<StreamChunk>
	let current:
		| {
				readonly request: Request
				readonly handle: AgentHandle
				readonly start: number
				readonly toolSequences: Map<string, number>
				readonly recordStream: RecordNativeStream
		  }
		| undefined
	const nativeCalls = new Map<string, { readonly name: string; readonly arguments: string }>()
	const pendingNativeObservers = new Set<Promise<void>>()
	host.on("session/event", (session, event) => {
		if (current?.handle.agent.session !== session) {
			return
		}
		if (event.type === "tool/call") {
			current.toolSequences.set(event.data.callId, event.seq)
			if (nativeToolNames.has(event.data.name)) {
				nativeCalls.set(event.data.callId, {
					name: event.data.name,
					arguments: event.data.arguments,
				})
			}
			return
		}
		if (event.type === "tool/result" && options.nativeTools?.onNativeToolCall !== undefined) {
			const callId = event.data.message.toolCallId
			const call = nativeCalls.get(callId)
			if (call === undefined) {
				return
			}
			nativeCalls.delete(callId)
			const output = event.data.message.content
				.flatMap((block) => (block.type === "text" ? [block.text] : []))
				.join("\n")
			const task = Promise.resolve(
				options.nativeTools.onNativeToolCall({
					callId,
					name: call.name,
					arguments: call.arguments === "" ? {} : (parseJsonObject(call.arguments) ?? {}),
					output,
					isError: event.data.message.isError === true,
				}),
			).finally(() => {
				pendingNativeObservers.delete(task)
			})
			pendingNativeObservers.add(task)
		}
	})
	const scopedStream = async function* (
		source: AsyncIterable<StreamChunk>,
		observer: DeepSeekRequestObserver | undefined,
	) {
		const iterator = source[Symbol.asyncIterator]()
		const hostScope = deepSeekDispatchScope.getStore()
		// Older hosts supplied dispatch and fetch through /transport. An explicitly
		// configured engine owns those choices, even inside another host's scope.
		const legacyScope =
			hostScope?.source === "host" &&
			options.modelRequests === undefined &&
			options.fetchUpstream === undefined
				? hostScope
				: undefined
		const dispatch: DeepSeekDispatch =
			observer?.dispatch ?? legacyScope?.dispatch ?? ((send) => send())
		const fencedDispatch: DeepSeekDispatch =
			options.tools.recover === undefined
				? dispatch
				: async (send, signal) => {
						// Keep the next step's native start durable before an upstream request can escape.
						await log.flush()
						signal?.throwIfAborted()
						return dispatch(send, signal)
					}
		const scope = {
			source: "engine" as const,
			provider: legacyScope?.provider ?? provider,
			dispatch: fencedDispatch,
			fetchUpstream: options.fetchUpstream ?? legacyScope?.fetchUpstream ?? globalThis.fetch,
		}
		try {
			for (;;) {
				const next = await deepSeekDispatchScope.run(scope, () => iterator.next())
				if (next.done === true) {
					return
				}
				await observer?.onChunk(next.value)
				yield next.value
			}
		} finally {
			try {
				await observer?.close()
			} finally {
				await iterator.return?.()
			}
		}
	}
	const recordStream = (chunks: AsyncIterable<StreamChunk>) => {
		if (current === undefined) {
			throw new Error("No active turn owns the provider stream.")
		}
		return current.recordStream(chunks)
	}
	const boundedImageRequest = <Call extends { readonly messages: ReadonlyArray<RequestMessage> }>(
		call: Call,
	): Call => {
		if (images === undefined) {
			return call
		}
		let remove = requiredImageOffload(
			call.messages,
			{
				representation: "base64",
				maxBytes: connection.maxInlineRequestImageBytes,
				maxImages: connection.maxImagesPerRequest,
				byteQuantum: connection.inlineImageOffloadByteQuantum,
				countQuantum: connection.imageOffloadCountQuantum,
			},
			(block) => block.attachment.bytes,
		)
		if (remove === 0) {
			return call
		}
		// Bound the wire projection before loading JPEGs. Persist the original image references.
		const messages = call.messages.map((message) => ({
			...message,
			content: message.content.map((block) => {
				if (remove === 0 || block.type !== "image" || block.offloaded === true) {
					return block
				}
				remove--
				return { ...block, offloaded: true }
			}),
		}))
		return { ...call, messages }
	}
	class MeteredAdapter extends DeepSeekAdapter {
		override async prepareCall(...args: Parameters<DeepSeekAdapter["prepareCall"]>) {
			const call = await super.prepareCall(...args)
			return {
				...call,
				stream: (options: Parameters<typeof call.stream>[0]) =>
					recordStream(call.stream(boundedImageRequest(options))),
			}
		}
		override stream(options: Parameters<DeepSeekAdapter["stream"]>[0]) {
			return recordStream(super.stream(boundedImageRequest(options)))
		}
	}
	class InlineFiles extends DeepSeekFileStore {
		override async ensureUploaded(): Promise<never> {
			// Refuse even a pre-existing Files cache entry before any network dispatch.
			throw new Error("DeepSeek provider file uploads are disabled.")
		}
	}
	const adapter = new MeteredAdapter({
		options: () => {
			const reasoningEffort = current?.request.reasoningEffort
			// Resolve each turn's override as an adapter default. The native session
			// can then restore its ordinary default without carrying the override forward.
			return reasoningEffort === undefined
				? connection
				: { ...connection, defaults: { ...connection.defaults, reasoningEffort } }
		},
		resolveFiles: () =>
			new InlineFiles({
				fetch: async () => {
					// The adapter falls back to inline encoding before the first Messages request.
					throw new Error("DeepSeek image uploads are disabled in the Durable Object runtime.")
				},
			}),
		...(images === undefined ? {} : { resolveAttachments: () => images }),
		resolveAuth: async () => ({
			headers:
				provider === "openrouter"
					? { authorization: `Bearer ${options.apiKey ?? ""}` }
					: { "x-api-key": options.apiKey ?? "" },
		}),
		// The adapter only uses this stable random ID as an opaque request header.
		resolveUserId: () => anonymousId,
		prepareExtensions: async () => ({ fields: {}, accept: async () => {} }),
	})
	host.llm.registerAdapter([provider], adapter)
	await host.plugin(AgentLoop, { agents: [] })

	const agentOptions = { provider, model, maxTokens }
	const setup = (context: Context) => {
		let attempt: string | undefined
		let preview: ReturnType<NonNullable<typeof options.startPreview>>
		const seenText = new Set<number>()
		context.on("agent/assistant-stream", ({ agent, frame }) => {
			const live = current
			if (live?.handle.agent !== agent) {
				return
			}
			if (frame.type === "start") {
				attempt = frame.attemptId
				preview = undefined
				seenText.clear()
			}
			if (frame.type !== "chunk" || frame.attemptId !== attempt) {
				return
			}
			preview ??= options.startPreview?.(live.request.operationId, frame.time)
			const { chunk } = frame
			if (chunk.type === "block-start" && chunk.blockType === "reasoning") {
				preview?.thinking()
			}
			if (chunk.type === "text-delta") {
				if (!seenText.has(chunk.index) && seenText.size > 0) {
					preview?.text(chunk.index, "\n")
				}
				seenText.add(chunk.index)
				preview?.text(chunk.index, chunk.text)
			}
		})
		context.systemPrompt.section({
			name: options.sessionId,
			order: 0,
			interpolate: false,
			complete: true,
			text: () => {
				const turnSystem =
					options.system === undefined
						? current === undefined
							? defaultSystem
							: current.request.system
						: options.system
				return [
					turnSystem ?? "",
					current?.request.systemContext ?? "",
					options.systemInstructions ?? "",
				]
					.filter(Boolean)
					.join("\n\n")
			},
		})
	}
	const prepareToolResult = async (
		{ text, isError, images: input }: Extract<DeepSeekToolOutcome<Action>, { kind: "result" }>,
		signal: AbortSignal,
	): Promise<ParkedToolResult> => {
		if (input === undefined || input.length === 0) {
			return { kind: "result", text, isError }
		}
		if (images === undefined) {
			return imageToolFailure(
				text,
				"This tool result requires a vision model and an Images binding.",
			)
		}
		try {
			return { kind: "result", text, isError, imageBlocks: await images.admit(input, signal) }
		} catch (error) {
			signal.throwIfAborted()
			if (!(error instanceof DeepSeekImageAdmissionError)) {
				throw error
			}
			return imageToolFailure(text, error.message)
		}
	}
	const completedToolImages = new WeakMap<object, ReadonlyArray<ImageBlock>>()
	let registrations: Array<() => void> = []
	const registerTools = (
		context: Context,
		tools: Awaited<ReturnType<typeof options.tools.list>>,
	) => {
		for (const release of registrations) {
			release()
		}
		registrations = []
		for (const tool of tools) {
			if (nativeToolNames.has(tool.name)) {
				continue
			}
			registrations.push(
				context.tools.register({
					name: tool.name,
					description: tool.description,
					parameters: decodeJsonObject(tool.parameters),
					...(tool.parallel === true ? { isConcurrencySafe: isJsonObject } : {}),
					output: {
						schema: { type: "string" },
						render: (_, value) => [{ type: "text", text: String(value) }],
					},
					finalizeContent: (execution, result) => {
						const imageBlocks = completedToolImages.get(execution)
						return imageBlocks === undefined || execution.signal.aborted
							? undefined
							: [...result.content, ...imageBlocks]
					},
					execute: async (input, execution) => {
						const active = current
						if (active === undefined) {
							throw new Error("No DeepSeek turn owns this tool call.")
						}
						const { request, start } = active
						const call = {
							id: execution.callId,
							name: tool.name,
							arguments: decodeJsonObject(input),
						}
						const sequence = active.toolSequences.get(call.id)
						if (sequence === undefined) {
							throw new Error("A DeepSeek tool has no native call event.")
						}
						// Persist the native assistant and tool call before the host can act on it.
						await log.flush()
						const outcome = await options.tools.call(request, call, execution.signal, { sequence })
						if (outcome.kind === "paused") {
							const parked = readParked(request.operationId)
							storage.kv.put(parkedKey(request.operationId), {
								start,
								tools: [...(parked?.tools ?? []), { call, sequence, action: outcome.action }],
							} satisfies ParkedTools<Action>)
							execution.concludeTurn()
							return options.waitingForTool ?? "Waiting for the tool result."
						}
						const { text, isError, imageBlocks } = await prepareToolResult(
							outcome,
							execution.signal,
						)
						if (imageBlocks !== undefined) {
							completedToolImages.set(execution, imageBlocks)
						}
						if (isError) {
							throw new Error(text || "Workspace tool failed.")
						}
						return text
					},
				}),
			)
		}
	}

	const log = host.sessionPersistence
	let owner: Promise<AgentHandle> | undefined
	const openAgent = async () =>
		(await log.stat(id)) === undefined
			? host.agents.create({ sessionId: id, agentOptions, setup })
			: host.agents.resume({ resumeSessionId: id, agentOptions, setup })
	const getAgent = () => {
		owner ??= openAgent().catch((error: unknown) => {
			owner = undefined
			throw error
		})
		return owner
	}
	interface RecoveryAdmission {
		readonly controller: AbortController
		eligible: boolean
	}
	interface Submission {
		readonly operationId: string
		readonly completion: Promise<void>
		imageAdmission?: { readonly controller: AbortController; readonly initial: boolean }
		readonly recoveryAdmission?: RecoveryAdmission
	}
	let submitting: Submission | undefined
	let maintenance: Promise<void> | undefined
	let cancellationPending = true
	let finishing: Promise<void> | undefined
	const finish = (handle: AgentHandle) => {
		finishing ??= (async () => {
			try {
				await handle.agent.whenIdle()
				if (pendingNativeObservers.size > 0) {
					await Promise.all(pendingNativeObservers)
				}
				await log.flush()
			} catch (error) {
				try {
					await handle.dispose()
				} catch (disposalError) {
					throw new AggregateError(
						[error, disposalError],
						"DeepSeek could not release its agent.",
						{
							cause: disposalError,
						},
					)
				} finally {
					owner = undefined
					registrations = []
				}
				throw error
			} finally {
				current = undefined
				finishing = undefined
			}
		})()
		return finishing
	}
	const readLog = async (offset: number, signal: AbortSignal) => {
		await using reader = await log.open(id, "read", { signal })
		return (await reader.read(offset, -1, { signal })).events
	}
	const parkedOperations = () => storage.list<ParkedTools<Action>>({ prefix: parkedPrefix })
	const repairCancelled = async (handle: AgentHandle, signal: AbortSignal) => {
		if (!cancellationPending) {
			return
		}
		try {
			while (cancellationPending) {
				cancellationPending = false
				for (const [storedKey, parked] of await parkedOperations()) {
					if (parked.tools.length === 0) {
						continue
					}
					const operation = readOperation(storedKey.slice(parkedPrefix.length))
					if (operation === undefined || !wasCancelled(operation)) {
						continue
					}
					const offset = operationStart(operation)
					const history = await readLog(offset, signal)
					// Appending replacement results would put them after unrelated turns if
					// this turn was bypassed. Keep the original history and hide its projection.
					omitUnpublishedTurns(handle.agent.session, history, offset, [operation])
					await finish(handle)
					storage.kv.put(storedKey, {
						...parked,
						cancelledTools: parked.tools,
						tools: [],
					} satisfies ParkedTools<Action>)
				}
			}
		} catch (error) {
			cancellationPending = true
			throw error
		}
	}
	const repairWhenIdle = (signal: AbortSignal) => {
		if (maintenance !== undefined) {
			return maintenance
		}
		if (!cancellationPending || submitting !== undefined || current !== undefined) {
			return
		}
		maintenance = Promise.resolve().then(async () => {
			try {
				await repairCancelled(await getAgent(), signal)
			} finally {
				maintenance = undefined
			}
		})
		return maintenance
	}
	const checkParked = async (request: Request) => {
		const unpublished = new Set(request.unpublishedOperationIds)
		for (const [storedKey, parked] of await parkedOperations()) {
			const operationId = storedKey.slice(parkedPrefix.length)
			if (
				parked.tools.some(({ action }) => action !== null) &&
				!unpublished.has(operationId) &&
				!wasCancelled(readOperation(operationId))
			) {
				throw new DeepSeekBusy()
			}
		}
	}
	const seedPublishedHistory = async (handle: AgentHandle, signal: AbortSignal) => {
		const prefix = options.publishedSeed
		const receipt = "dsh-published-history-seeded"
		if (prefix === undefined || storage.kv.get(receipt) === true) {
			return
		}
		const existing = new Set(
			(await readLog(0, signal)).flatMap((event) => {
				if (event.type === "user/message") {
					return [event.data.id]
				}
				if (event.type === "assistant/message") {
					return [event.data.message.id]
				}
				return []
			}),
		)
		const { session } = handle.agent
		for (const { turn, user, assistant } of prefix) {
			const userId = MessageId(`${options.sessionId}-history-${turn}-user`)
			if (!existing.has(userId)) {
				const message = createUserMessage({
					content: [{ type: "text", text: user }],
					source: { kind: "user" },
				})
				session.append("user/message", freezeMessage({ ...message, id: userId }), {
					surfaceOp: "append",
				})
			}
			const assistantId = MessageId(`${options.sessionId}-history-${turn}-assistant`)
			if (!existing.has(assistantId)) {
				const message = createAssistantMessage({
					content: [{ type: "text", text: assistant }],
					source: { provider, model },
				})
				session.append(
					"assistant/message",
					{ turn: 0, step: 0, message: freezeMessage({ ...message, id: assistantId }), stream: [] },
					{ surfaceOp: "append" },
				)
			}
		}
		await log.flush()
		storage.kv.put(receipt, true)
	}
	const wake = async (
		handle: AgentHandle,
		request: Request,
		segment: DeepSeekSegment,
		message: UserMessage,
		beforeDispatch?: () => boolean,
	) => {
		const active = () => current?.request === request
		const openRequestObserver = options.modelRequests?.(request, active)
		if (beforeDispatch !== undefined && !beforeDispatch()) {
			return
		}
		current = {
			request,
			handle,
			start: segment.start,
			toolSequences: new Map(),
			recordStream: (chunks) => scopedStream(chunks, openRequestObserver?.()),
		}
		try {
			handle.agent.followup(message)
		} catch (error) {
			await finish(handle)
			throw error
		}
	}
	const resume = async (
		request: Request,
		operation: Exclude<DeepSeekOperation, number>,
		parked: ParkedTools<Action>,
		handle: AgentHandle,
		signal: AbortSignal,
	) => {
		const events = await readLog(parked.start, signal)
		if (wasCancelled(readOperation(request.operationId))) {
			return
		}
		const modelCalls = parkedModelCalls(events, parked)
		const results = await Promise.allSettled(
			parked.tools.map(async (tool, index) => {
				if (tool.outcome !== undefined) {
					return tool.outcome
				}
				const modelCall = modelCalls[index]
				if (modelCall === undefined) {
					throw new Error("A parked DeepSeek tool has no native call event.")
				}
				const save = (
					outcome: ParkedToolResult | { readonly kind: "paused"; readonly action: Action },
				) => {
					storage.transactionSync(() => {
						const latest = readParked(request.operationId)
						const retained = latest?.tools[index]
						if (
							latest === undefined ||
							retained?.call.id !== tool.call.id ||
							retained.call.name !== tool.call.name
						) {
							throw new Error("The parked DeepSeek tool changed while it was running.")
						}
						const tools = latest.tools.slice()
						tools[index] =
							outcome.kind === "paused"
								? { ...retained, action: outcome.action }
								: { ...retained, action: null, outcome }
						storage.kv.put(parkedKey(request.operationId), { ...latest, tools })
					})
					return outcome
				}
				const returned = await options.tools.call(request, tool.call, signal, {
					sequence: modelCall.seq,
				})
				if (returned.kind === "paused") {
					return save(returned)
				}
				const { kind, text, isError, images: input } = returned
				if (input === undefined || input.length === 0) {
					return save({ kind, text, isError })
				}
				// The host tool already returned. Claim its result before asynchronous image
				// preparation so a restart never repeats the host callback.
				save(
					imageToolFailure(
						text,
						"The tool's images were interrupted before they could be prepared.",
					),
				)
				const outcome = await prepareToolResult(returned, signal)
				signal.throwIfAborted()
				return save(outcome)
			}),
		)
		const outcomes = results.map((result) => {
			if (result.status === "rejected") {
				throw result.reason
			}
			return result.value
		})
		signal.throwIfAborted()
		if (wasCancelled(readOperation(request.operationId))) {
			return
		}
		if (outcomes.some((outcome) => outcome.kind === "paused")) {
			return
		}
		const previous = operation.continuations ?? []
		const prepared = previous.at(-1)
		const message =
			prepared?.preparing === true
				? freezeMessage({
						id: prepared.messageId,
						role: "user",
						content: [],
						source: { kind: "user" },
					})
				: createUserMessage({ content: [], source: { kind: "user" } })
		const segment = {
			start: prepared?.preparing === true ? prepared.start : handle.agent.session.seq,
			messageId: message.id,
		}
		const prefix = prepared?.preparing === true ? previous.slice(0, -1) : previous
		// Keep the same cursor and wake identity if a restart interrupts preparation.
		storage.kv.put(operationKey(request.operationId), {
			...operation,
			continuations: [...prefix, { ...segment, preparing: true }],
		} satisfies DeepSeekOperation)
		for (const [index, modelCall] of modelCalls.entries()) {
			const outcome = outcomes[index]
			if (outcome?.kind !== "result") {
				throw new Error("DeepSeek did not receive a result for a parked tool.")
			}
			applyToolResult(handle.agent.session, events, modelCall, outcome)
		}
		await finish(handle)
		if (cancellationPending) {
			await repairCancelled(handle, signal)
		}
		signal.throwIfAborted()
		if (wasCancelled(readOperation(request.operationId))) {
			return
		}
		// The next native request can start only after all tool results are durable.
		storage.transactionSync(() => {
			storage.kv.put(operationKey(request.operationId), {
				...operation,
				continuations: [...prefix, segment],
			} satisfies DeepSeekOperation)
			storage.kv.put(parkedKey(request.operationId), {
				...parked,
				tools: [],
			} satisfies ParkedTools<Action>)
		})
		// An empty user message wakes the native loop and has no blocks on the wire.
		await wake(
			handle,
			request,
			segment,
			message,
			() => !signal.aborted && !wasCancelled(readOperation(request.operationId)),
		)
	}
	const cancelOperation = (operationId: string) => {
		const operation = readOperation(operationId)
		if (operation === undefined || typeof operation === "number" || wasCancelled(operation)) {
			return false
		}
		storage.kv.put(operationKey(operationId), { ...operation, cancelledSession: options.sessionId })
		cancellationPending = true
		return true
	}
	const cancelParked = (operationId: string) =>
		readParked(operationId) !== undefined && cancelOperation(operationId)
	const cancel = async (operationId: string) => {
		const parked = cancelParked(operationId)
		const live = current
		const stopping = live?.request.operationId === operationId
		const submission = submitting?.operationId === operationId ? submitting : undefined
		if (submission?.recoveryAdmission !== undefined && !stopping) {
			const recovery = submission.recoveryAdmission
			recovery.controller.abort()
			if (recovery.eligible) {
				return cancelOperation(operationId) || parked
			}
			await submission.completion
			return wasCancelled(readOperation(operationId)) || parked
		}
		const admission = submission?.imageAdmission
		if (admission !== undefined && !stopping && !admission.controller.signal.aborted) {
			if (admission.initial) {
				storage.kv.put(preparationCancellation(operationId), true)
			}
			admission.controller.abort()
			return true
		}
		if (stopping) {
			live.handle.agent.cancel({ kind: "user" })
			await finish(live.handle)
			cancelParked(operationId)
		}
		if (stopping || parked) {
			// A failed cleanup is retried the next time the session is used.
			await repairWhenIdle(new AbortController().signal)?.catch(() => undefined)
		}
		return stopping || parked
	}
	const stageInterruptedTools = async (
		request: Request,
		operation: Exclude<DeepSeekOperation, number>,
		recovery: RecoveryAdmission,
		callerSignal: AbortSignal,
		signal: AbortSignal,
	) => {
		const recover = options.tools.recover
		if (recover === undefined) {
			return undefined
		}
		const segment = latestSegment(operation)
		const offset = operationStart(operation)
		const history = await readLog(offset, callerSignal)
		const events = segmentEvents(history, offset, segment)
		const end = events.at(-1)?.seq
		// DSH appends a session/end-seed boundary after repairing the interrupted turn.
		if (
			end === undefined ||
			history.slice(end - offset + 1).some((event) => event.type !== "session/end-seed")
		) {
			return undefined
		}
		const calls = interruptedModelCalls(events)
		if (calls.length === 0) {
			return undefined
		}
		recovery.eligible = true
		if (recovery.controller.signal.aborted) {
			cancelOperation(request.operationId)
			return undefined
		}
		signal.throwIfAborted()
		const tools: Array<ParkedTools<Action>["tools"][number]> = []
		for (const { data, seq } of calls) {
			const input = data.arguments === "" ? {} : parseJsonObject(data.arguments)
			if (input === undefined) {
				return undefined
			}
			const call = { id: data.callId, name: data.name, arguments: input }
			const result = await recover(request, call, signal, { sequence: seq })
			signal.throwIfAborted()
			if (result === undefined) {
				return undefined
			}
			tools.push({
				call,
				sequence: seq,
				action: null,
				outcome: await prepareToolResult(result, signal),
			})
		}
		signal.throwIfAborted()
		if (
			wasPreparationCancelled(request.operationId) ||
			wasCancelled(readOperation(request.operationId))
		) {
			return undefined
		}
		const parked: ParkedTools<Action> = { start: operationStart(segment), tools }
		storage.kv.put(parkedKey(request.operationId), parked)
		return parked
	}
	return {
		submit: async (request: Request, callerSignal: AbortSignal) => {
			callerSignal.throwIfAborted()
			const operation = readOperation(request.operationId)
			const parked = readParked(request.operationId)
			const preparingRecovery =
				typeof operation === "object" && parked === undefined && options.tools.recover !== undefined
			if (
				options.apiKey === null ||
				wasCancelled(operation) ||
				wasPreparationCancelled(request.operationId) ||
				(operation !== undefined && parked === undefined && !preparingRecovery)
			) {
				return
			}
			const activeOperationId = current?.request.operationId ?? submitting?.operationId
			if (activeOperationId === request.operationId) {
				return
			}
			if (activeOperationId !== undefined) {
				throw new Error("The DeepSeek agent is not available for submission.")
			}

			const inputImages = request.images ?? []
			const preparingInputImages = operation === undefined && inputImages.length > 0
			const recovery = preparingRecovery
				? { controller: new AbortController(), eligible: false }
				: undefined
			const imageAdmission =
				preparingInputImages || (parked !== undefined && images !== undefined)
					? { controller: new AbortController(), initial: preparingInputImages }
					: undefined
			const admission = recovery?.controller ?? imageAdmission?.controller
			const signal =
				admission === undefined ? callerSignal : AbortSignal.any([callerSignal, admission.signal])
			const openingSignal = recovery === undefined ? signal : callerSignal
			const completion = Promise.resolve()
				.then(async () => {
					if (maintenance !== undefined) {
						await maintenance
					}
					openingSignal.throwIfAborted()
					// Schedule recovery before publishing the start cursor or entering model code.
					if (!preparingInputImages && options.recoveryAlarm !== false) {
						await options.storage.setAlarm(Date.now() + 5000)
					}
					openingSignal.throwIfAborted()
					const handle = await getAgent()
					await repairCancelled(handle, openingSignal)
					if (operation === undefined && options.whenParked === "reject") {
						await checkParked(request)
					}
					openingSignal.throwIfAborted()
					const ready =
						parked ??
						(preparingRecovery && recovery !== undefined
							? await stageInterruptedTools(request, operation, recovery, callerSignal, signal)
							: undefined)
					if (operation !== undefined && ready === undefined) {
						return
					}
					const tools = await options.tools.list(request, signal)
					signal.throwIfAborted()
					if (wasCancelled(readOperation(request.operationId))) {
						return
					}
					registerTools(handle.agent.ctx, tools)
					if (operation !== undefined) {
						if (typeof operation !== "number" && ready !== undefined) {
							await resume(request, operation, ready, handle, signal)
						}
						return
					}
					const text = { type: "text" as const, text: request.text }
					let content: UserMessage["content"] = [text]
					if (inputImages.length > 0) {
						if (images === undefined) {
							throw new DeepSeekImageAdmissionError(
								"image_preparation_failed",
								"Configure an Images binding and a vision model to send images to DeepSeek.",
							)
						}
						const admitted = await images.admit(inputImages, signal)
						content = [...(request.text === "" ? [] : [text]), ...admitted]
					}
					const message = createUserMessage({ content, source: { kind: "user" } })
					const hiddenOperations = request.unpublishedOperationIds.flatMap((operationId) => {
						const old = readOperation(operationId)
						return old === undefined ? [] : [old]
					})
					const unpublished = [...readForkOmissions(storage, id), ...hiddenOperations]
					const offset = unpublished.reduce<number>((earliest, old) => {
						return Math.min(earliest, operationStart(old))
					}, handle.agent.session.seq)
					const history = unpublished.length === 0 ? [] : await readLog(offset, signal)
					signal.throwIfAborted()
					omitUnpublishedTurns(handle.agent.session, history, offset, unpublished)
					await seedPublishedHistory(handle, signal)
					if (cancellationPending) {
						await repairCancelled(handle, signal)
					}
					if (preparingInputImages && options.recoveryAlarm !== false) {
						await options.storage.setAlarm(Date.now() + 5000)
					}
					signal.throwIfAborted()
					const segment = { start: handle.agent.session.seq, messageId: message.id }
					storage.kv.put(operationKey(request.operationId), segment satisfies DeepSeekOperation)
					await wake(handle, request, segment, message, () => {
						delete submission.imageAdmission
						return !signal.aborted
					})
				})
				.catch((error: unknown) => {
					if (!admission?.signal.aborted) {
						throw error
					}
				})
			const submission: Submission = {
				operationId: request.operationId,
				completion,
				...(imageAdmission === undefined ? {} : { imageAdmission }),
				...(recovery === undefined ? {} : { recoveryAdmission: recovery }),
			}
			submitting = submission
			try {
				await completion
			} finally {
				submitting = undefined
			}
		},
		settle: async (
			request: Request,
			signal: AbortSignal,
		): Promise<DeepSeekTurnOutcome<Action> | null> => {
			if (options.apiKey === null) {
				return { kind: "missing-credentials" }
			}
			if (
				wasPreparationCancelled(request.operationId) ||
				wasCancelled(readOperation(request.operationId))
			) {
				await repairWhenIdle(signal)
				return { kind: "interrupted", cause: "cancelled" }
			}
			if (submitting?.operationId === request.operationId) {
				await submitting.completion
				signal.throwIfAborted()
			}
			const operation = readOperation(request.operationId)
			if (operation === undefined) {
				return wasPreparationCancelled(request.operationId)
					? { kind: "interrupted", cause: "cancelled" }
					: null
			}
			if (current?.request.operationId === request.operationId) {
				await finish(current.handle)
			} else {
				// Opening a fresh owner repairs an incomplete turn in the saved log.
				await getAgent()
			}
			if (
				wasPreparationCancelled(request.operationId) ||
				wasCancelled(readOperation(request.operationId))
			) {
				await repairWhenIdle(signal)
				return { kind: "interrupted", cause: "cancelled" }
			}
			const parked = readParked(request.operationId)
			// Preparing writes a recovery cursor before any native continuation exists.
			const settled =
				parked !== undefined &&
				typeof operation !== "number" &&
				operation.continuations?.at(-1)?.preparing === true
					? { ...operation, continuations: operation.continuations.slice(0, -1) }
					: operation
			const segment = latestSegment(settled)
			const offset = operationStart(settled)
			const events = await readLog(offset, signal)
			const latest = segmentEvents(events, offset, segment)
			const all = operationEvents(events, offset, settled)
			const priorParts = assistantParts(all.slice(0, all.length - latest.length))
			if (parked === undefined) {
				return resultOf(latest, priorParts, options.includeReasoning === true)
			}
			const calls = parked.tools.flatMap(({ action }) => (action === null ? [] : [action]))
			const usage = usageOf(assistantParts(latest))
			return { kind: "paused", calls, usage, totalUsage: addUsage(usageOf(priorParts), usage) }
		},
		cancel,
		abort: cancel,
	}
}
