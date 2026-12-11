import { SessionId } from "@deepseek-ai/dsh-session"
import { Validator } from "@cfworker/json-schema"
import { isDurableObjectMemoryLimitReset } from "agents"
import { LifecycleCapability } from "agents/lifecycle"
import type {
	LifecycleJobContext,
	LifecycleJobOutcome,
	LifecycleServices,
	MemoryLimitContext,
} from "agents/lifecycle"
import type {
	AgentHarness,
	HarnessInput,
	OperationStatus,
	Receipt,
	SessionEvent,
	SessionWatch,
	SubmitOptions,
	ToolAnswer,
	TranscriptMessage,
} from "agents/experimental/channels"
import { forkSessionLog } from "./SessionLog.ts"
import { scopedDeepSeekStorage } from "./Storage.ts"
import { openDeepSeekSession } from "./DeepSeek.ts"
import { decodeJsonObject, isJsonObject } from "./Json.ts"
import type { JsonObject } from "./Json.ts"
import type {
	DeepSeekToolCall,
	DeepSeekToolOutcome,
	DeepSeekTurn,
	DeepSeekTurnOutcome,
} from "./Types.ts"
import type { DeepSeekStorage } from "./Storage.ts"
import { DeepSeekHarnessBusy, DeepSeekHarnessNotSupported } from "./HarnessTypes.ts"
import type {
	DeepSeekApproval,
	DeepSeekHarnessOptions,
	DeepSeekHarnessSession,
	DeepSeekHarnessTool,
	DeepSeekStandardToolSchema,
	DeepSeekOperationResult,
} from "./HarnessTypes.ts"

type PreparedTool = {
	readonly definition: DeepSeekHarnessTool
	readonly parameters: JsonObject
	readonly validator: Validator
}

const isStandardConverter = (
	value: unknown,
): value is DeepSeekStandardToolSchema["~standard"]["jsonSchema"] =>
	typeof value === "object" &&
	value !== null &&
	"input" in value &&
	typeof value.input === "function"

const standardConverter = (schema: DeepSeekHarnessTool["inputSchema"]) => {
	const standard = schema["~standard"]
	if (typeof standard !== "object" || standard === null || !("jsonSchema" in standard)) {
		return
	}
	const converter = standard.jsonSchema
	if (!isStandardConverter(converter)) {
		return
	}
	if (!("version" in standard) || standard.version !== 1) {
		throw new TypeError("Unsupported Standard JSON Schema version.")
	}
	return converter
}

const prepareTool = (tool: DeepSeekHarnessTool): PreparedTool => {
	const schema = tool.inputSchema
	const converter = standardConverter(schema)
	const parameters =
		converter === undefined
			? decodeJsonObject(schema)
			: decodeJsonObject(converter.input({ target: "draft-07" }))
	return {
		definition: tool,
		parameters,
		validator: new Validator(parameters, converter === undefined ? undefined : "7"),
	}
}

type Result =
	| Omit<Extract<DeepSeekOperationResult, { status: "done" }>, "operationId" | "session">
	| Omit<Extract<DeepSeekOperationResult, { status: "unanswered" }>, "operationId" | "session">
interface HarnessStorage extends DeepSeekStorage {
	readonly kv: DeepSeekStorage["kv"] & { delete: (key: string) => boolean }
	readonly sql: {
		exec<T extends Record<string, ArrayBuffer | string | number | null>>(
			query: string,
			...bindings: Array<string | number>
		): { toArray(): Array<T> }
	}
}
type Input =
	| { readonly kind: "prompt"; readonly text: string; readonly messageId?: string }
	| { readonly kind: "approval"; readonly decision: Extract<ToolAnswer, { type: "approval" }> }
type Operation = {
	readonly id: string
	readonly input: Input
	readonly status: "queued" | "placed"
	readonly placed?: Placement
	readonly result?: DeepSeekOperationResult
}
const isTranscriptMessage = (value: unknown): value is TranscriptMessage =>
	isJsonObject(value) &&
	typeof value.id === "string" &&
	(value.role === "system" || value.role === "user" || value.role === "assistant") &&
	Array.isArray(value.parts)
const readMessage = (body: string): TranscriptMessage => {
	const value: unknown = JSON.parse(body)
	if (!isTranscriptMessage(value)) {
		throw new TypeError("A stored DeepSeek harness message is not a transcript message.")
	}
	return value
}
type Placement = {
	readonly turn: DeepSeekTurn
	readonly inputId: string
	readonly resumeFrom?: ReadonlyArray<string>
}
type Parked = Placement & {
	readonly resumeFrom: ReadonlyArray<string>
	readonly approvals: ReadonlyArray<DeepSeekApproval>
}
type ToolResult = Extract<DeepSeekToolOutcome<DeepSeekApproval>, { kind: "result" }>
type ToolReceipt = {
	readonly attempts: number
	readonly replaySafe: boolean
	readonly result?: ToolResult
}
type SessionState = {
	readonly generation: number
	readonly handoff?: string
	readonly route?: { readonly provider: string; readonly model: string }
}
type Engine = Awaited<ReturnType<typeof openDeepSeekSession<DeepSeekTurn, DeepSeekApproval>>>
type WatchChunk = Extract<SessionEvent, { type: "chunk" }>["chunk"]
type PreviewText = { readonly id: string; text: string; closed: boolean }
type Drive = {
	readonly id: string
	readonly generation: number
	readonly controller: AbortController
	previews?: Array<PreviewText>
	engineId?: string
}

const rootPrefix = "deepseek-harness:"
const directoryPrefix = "deepseek-harness-directory:"
const namedPrefix = "deepseek-harness-named:"
const rootJobId = "deepseek-turns"
const namedJobPrefix = "deepseek-turns:"
const memberPrefix = directoryPrefix + "member:"
const generationKey = directoryPrefix + "generation"

type SessionMember = { readonly parent?: string }
const sessionPrefix = (id: string) => (id === root ? rootPrefix : namedPrefix + id + ":")
const engineSessionId = (generation: number) => SessionId("root-" + generation)

const nativeLog = (storage: HarnessStorage, id: string, generation: number) => {
	const engineId = engineSessionId(generation)
	return {
		id: engineId,
		storage: id === root ? storage : scopedDeepSeekStorage(storage, id, engineId),
	}
}

const allocateGeneration = (storage: HarnessStorage) => {
	const generation = (storage.kv.get<number>(generationKey) ?? 0) - 1
	storage.kv.put(generationKey, generation)
	return generation
}

const heartbeatMs = 30_000
const runtimeCacheLimit = 32
const watchEventLimit = 512
const watchTextLimit = 1_000_000
const root = ""
const completedTool = (text: string, isError = false): ToolResult => ({
	kind: "result",
	text,
	isError,
})

function normalize(input: string | HarnessInput | ToolAnswer): Input {
	if (typeof input === "string") {
		if (!input.trim()) {
			throw new TypeError("Enter a prompt.")
		}
		return { kind: "prompt", text: input }
	}
	if ("type" in input) {
		if (input.type === "approval") {
			return { kind: "approval", decision: input }
		}
		throw new DeepSeekHarnessNotSupported("This harness accepts approval answers.")
	}
	if (input.parts.some((part) => part.type !== "text")) {
		throw new DeepSeekHarnessNotSupported("This harness accepts text prompts.")
	}
	const text = input.parts.map((part) => (part.type === "text" ? part.text : "")).join("\n")
	if (!text.trim()) {
		throw new TypeError("Enter a prompt.")
	}
	return {
		kind: "prompt",
		text,
		...(input.messageId === undefined ? {} : { messageId: input.messageId }),
	}
}

function resultOf(outcome: DeepSeekTurnOutcome<DeepSeekApproval>): Result {
	switch (outcome.kind) {
		case "finished":
			return { status: "done", text: outcome.text, usage: outcome.totalUsage }
		case "paused":
			return {
				status: "unanswered",
				reason: "awaiting_approval",
				approvals: outcome.calls,
				usage: outcome.totalUsage,
			}
		case "refused":
			return {
				status: "unanswered",
				reason: "refused",
				text: outcome.text,
				usage: outcome.totalUsage,
			}
		case "failed":
			return {
				status: "unanswered",
				reason: "model_error",
				error: outcome.error,
				usage: outcome.totalUsage,
			}
		case "interrupted":
			return { status: "unanswered", reason: "interrupted", cause: outcome.cause }
		case "missing-credentials":
			return { status: "unanswered", reason: "no_credentials" }
	}
}

class DeepSeekSessionRuntime implements DeepSeekHarnessSession {
	readonly id: string
	readonly #services: () => LifecycleServices
	readonly #options: DeepSeekHarnessOptions
	readonly #tools: ReadonlyMap<string, PreparedTool>
	readonly #prefix: string
	readonly #jobId: string
	readonly #onIdle: () => void
	readonly #waiters = new Map<string, Set<(result: DeepSeekOperationResult) => void>>()
	readonly #watchers = new Set<(event: SessionEvent) => void>()
	#engine: Promise<Engine> | undefined
	#drive: Drive | undefined
	#admissions = 0
	#leases = 0
	#cancelling = 0
	#resetting = false

	constructor(
		id: string,
		services: () => LifecycleServices,
		options: DeepSeekHarnessOptions,
		tools: ReadonlyMap<string, PreparedTool>,
		onIdle: () => void,
	) {
		this.id = id
		this.#services = services
		this.#options = options
		this.#tools = tools
		this.#onIdle = onIdle
		this.#prefix = sessionPrefix(id)
		this.#jobId = id === root ? rootJobId : namedJobPrefix + id
	}

	get idle() {
		return this.#leases === 0 && this.#drive === undefined && this.#watchers.size === 0
	}

	async use<Value>(run: (runtime: DeepSeekSessionRuntime) => Promise<Value>): Promise<Value> {
		this.#leases++
		try {
			return await run(this)
		} finally {
			this.#releaseLease()
		}
	}

	#releaseLease() {
		this.#leases--
		if (this.id !== root && this.idle) {
			this.#onIdle()
		}
	}

	get #lifecycle() {
		return this.#services()
	}

	async #ready() {
		await this.#lifecycle.ready()
		if (
			this.id !== root &&
			this.#storage.kv.get<SessionMember>(memberPrefix + this.id) === undefined
		) {
			throw new DeepSeekHarnessNotSupported("Unknown DeepSeek session.")
		}
	}

	#key(key: string) {
		return this.#prefix + key
	}

	get #storage(): HarnessStorage {
		return this.#lifecycle.storage
	}
	get #kv() {
		return this.#storage.kv
	}
	#operation(id: string) {
		return this.#kv.get<Operation>(this.#key("op:" + id))
	}
	#parked() {
		return this.#kv.get<Parked>(this.#key("parked"))
	}
	#state(): SessionState {
		return this.#kv.get<SessionState>(this.#key("session")) ?? { generation: 0 }
	}
	#pending() {
		return (this.#kv.get<Array<string>>(this.#key("pending")) ?? []).flatMap((id) => {
			const op = this.#operation(id)
			return op === undefined || op.result !== undefined ? [] : [op]
		})
	}
	#decisionKey(approvalId: string) {
		return `${this.#prefix}approval:${approvalId}`
	}

	onStart() {
		this.#storage.sql.exec(
			`CREATE TABLE IF NOT EXISTS deepseek_harness_messages (
        sequence INTEGER PRIMARY KEY, generation INTEGER NOT NULL, id TEXT NOT NULL, body TEXT NOT NULL,
        UNIQUE(generation, id)
      )`,
		)
	}

	async #wake() {
		await this.#lifecycle.jobs.push({
			id: this.#jobId,
			fn: "drive",
			time: Date.now(),
			singleflight: true,
			recoveryLoop: true,
		})
	}

	async submit(
		input: string | HarnessInput | ToolAnswer,
		options: SubmitOptions = {},
	): Promise<Receipt> {
		await this.#ready()
		if (options.whenBusy === "steer") {
			throw new DeepSeekHarnessNotSupported("Submit a follow-up instead of steering.")
		}
		const id = options.operationId ?? crypto.randomUUID()
		if (!id || id.length > 512) {
			throw new TypeError("Enter an operation ID of at most 512 characters.")
		}
		if (this.#kv.get(this.#key("seen:" + id)) !== undefined) {
			return { operationId: id, session: this.id, accepted: false }
		}
		const normalized = normalize(input)
		const checkAdmission = () => {
			if (
				this.#resetting ||
				(normalized.kind === "prompt" &&
					this.#options.busy === "reject" &&
					(this.#drive !== undefined || this.#parked() !== undefined || this.#pending().length > 0))
			) {
				throw new DeepSeekHarnessBusy("The session has unfinished work.")
			}
			if (normalized.kind === "prompt") {
				const messageId = normalized.messageId ?? id
				if (
					this.#messageRole(messageId) !== undefined ||
					this.#pending().some(
						({ input, id }) => input.kind === "prompt" && (input.messageId ?? id) === messageId,
					)
				) {
					throw new TypeError("A transcript message already uses this ID.")
				}
			}
		}
		checkAdmission()
		this.#admissions++
		let accepted: boolean
		try {
			// Arm before publishing the operation. A crash after commit still has a wake.
			await this.#wake()
			accepted = this.#storage.transactionSync(() => {
				if (this.#kv.get(this.#key("seen:" + id)) !== undefined) {
					return false
				}
				checkAdmission()
				this.#kv.put(this.#key("seen:" + id), true)
				this.#kv.put(this.#key("op:" + id), {
					id,
					input: normalized,
					status: "queued",
				} satisfies Operation)
				this.#kv.put(this.#key("pending"), [
					...(this.#kv.get<Array<string>>(this.#key("pending")) ?? []),
					id,
				])
				return true
			})
		} finally {
			this.#admissions--
		}
		if (accepted) {
			this.#emit({ type: "operation", status: { operationId: id, status: "queued" } })
			// Advancing the Lifecycle job revision also fences a stale idle acknowledgement.
			await this.#wake()
		}
		return { operationId: id, session: this.id, accepted }
	}

	async wait(id: string, signal?: AbortSignal): Promise<DeepSeekOperationResult> {
		await this.#ready()
		signal?.throwIfAborted()
		const op = this.#operation(id)
		if (op === undefined) {
			return { operationId: id, session: this.id, status: "unanswered", reason: "not_found" }
		}
		if (op.result !== undefined) {
			return op.result
		}
		const { promise, resolve, reject } = Promise.withResolvers<DeepSeekOperationResult>()
		const waiters = this.#waiters.get(id) ?? new Set()
		waiters.add(resolve)
		this.#waiters.set(id, waiters)
		const abort = () => reject(signal?.reason)
		signal?.addEventListener("abort", abort, { once: true })
		try {
			return await promise
		} finally {
			signal?.removeEventListener("abort", abort)
			waiters.delete(resolve)
			if (waiters.size === 0) {
				this.#waiters.delete(id)
			}
		}
	}

	async prompt(input: string | HarnessInput, options?: SubmitOptions) {
		return this.wait((await this.submit(input, options)).operationId)
	}

	async pending() {
		await this.#ready()
		return this.#pending().map(({ id, status }): OperationStatus => ({ operationId: id, status }))
	}

	async pendingApprovals() {
		await this.#ready()
		return this.#parked()?.approvals ?? []
	}

	async busy() {
		await this.#ready()
		return this.#parked() !== undefined || this.#pending().length > 0
	}

	#next() {
		const ops = this.#pending()
		return (
			ops.find((op) => op.status === "placed") ??
			(this.#parked() === undefined ? ops[0] : ops.find((op) => op.input.kind === "approval"))
		)
	}

	onJob({ job }: LifecycleJobContext): LifecycleJobOutcome | void {
		if (job.fn !== "drive") {
			return
		}
		if (this.#drive !== undefined || this.#resetting || this.#cancelling > 0) {
			return { rescheduleAt: Date.now() + heartbeatMs }
		}
		const op = this.#next()
		if (op === undefined) {
			if (this.#admissions > 0) {
				return { rescheduleAt: Date.now() + heartbeatMs }
			}
			return
		}
		const drive: Drive = {
			id: op.id,
			generation: this.#state().generation,
			controller: new AbortController(),
		}
		this.#drive = drive
		this.#leases++
		let memoryReset = false
		const advanced = this.#advance(op, drive).catch(async (error: unknown) => {
			if (isDurableObjectMemoryLimitReset(error)) {
				memoryReset = true
				throw error
			}
			const engineId = drive.engineId
			if (engineId !== undefined) {
				await this.#engine?.then((engine) => engine.cancel(engineId)).catch(() => {})
			}
			if (drive.generation === this.#state().generation) {
				this.#interrupt(op.id, engineId, drive.controller.signal.aborted ? "aborted" : "restarted")
			}
		})
		const tracked = (async () => {
			try {
				await advanced
			} finally {
				this.#drive = undefined
				try {
					if (!memoryReset) {
						if (this.#next() !== undefined || this.#admissions > 0) {
							await this.#wake()
						} else {
							await this.#lifecycle.jobs.cancel(this.#jobId)
						}
					}
				} finally {
					this.#releaseLease()
				}
			}
		})()
		this.#lifecycle.trackAlarmWork(tracked)
		return { rescheduleAt: Date.now() + heartbeatMs }
	}

	onJobError({ job }: LifecycleJobContext): LifecycleJobOutcome | void {
		if (job.fn === "drive") {
			return { rescheduleAt: Date.now() + heartbeatMs }
		}
	}

	onMemoryLimit(context: MemoryLimitContext) {
		if (
			!context.sealed ||
			(context.executing?.id !== this.#jobId &&
				!context.purgedRecoveryLoopJobs?.some((job) => job.id === this.#jobId))
		) {
			return
		}
		this.#drive?.controller.abort(
			"DeepSeek stopped work after the isolate reached its memory limit.",
		)
		this.#lifecycle.events.emit("deepseek:memory-recovery-sealed", { sessionId: this.id })
		for (const op of this.#pending()) {
			this.#interrupt(op.id, op.placed?.turn.operationId, "restarted")
		}
	}

	#messageRole(id: string): TranscriptMessage["role"] | undefined {
		return this.#storage.sql
			.exec<{ role: TranscriptMessage["role"] }>(
				"SELECT json_extract(body, '$.role') AS role FROM deepseek_harness_messages WHERE generation = ? AND id = ?",
				this.#state().generation,
				id,
			)
			.toArray()[0]?.role
	}

	#newMessageId() {
		const id = crypto.randomUUID()
		if (this.#messageRole(id) !== undefined) {
			throw new Error("Could not allocate a transcript message ID.")
		}
		return id
	}

	#assistantMessageId(id: string) {
		if (this.#messageRole(id) !== "user") {
			return id
		}
		// A caller can claim a future assistant ID. Keep the replacement stable for approval updates.
		const key = `${this.#prefix}assistant-message:${id}`
		const saved = this.#kv.get<string>(key)
		if (saved !== undefined) {
			return saved
		}
		const replacement = this.#newMessageId()
		this.#kv.put(key, replacement)
		return replacement
	}

	#saveMessage(message: TranscriptMessage) {
		this.#storage.sql.exec(
			`INSERT INTO deepseek_harness_messages(generation, id, body) VALUES (?, ?, ?)
       ON CONFLICT(generation, id) DO UPDATE SET body = excluded.body`,
			this.#state().generation,
			message.id,
			JSON.stringify(message),
		)
	}

	#approvalMessage(
		call: DeepSeekApproval,
		decision?: Extract<ToolAnswer, { type: "approval" }>,
	): TranscriptMessage {
		return {
			id: this.#assistantMessageId(`approval:${call.approvalId}`),
			role: "assistant",
			parts: [
				{
					type: "tool",
					toolCallId: call.toolCallId,
					toolName: call.toolName,
					input: call.input,
					state: decision === undefined ? "approval-requested" : "approval-responded",
					approval:
						decision === undefined
							? { id: call.approvalId }
							: {
									id: call.approvalId,
									approved: decision.approved,
									...(decision.reason === undefined ? {} : { reason: decision.reason }),
								},
				},
			],
		}
	}

	#place(op: Operation): Placement | undefined {
		if (op.placed !== undefined) {
			return op.placed
		}
		const { input } = op
		if (input.kind === "approval") {
			const parked = this.#parked()
			const call = parked?.approvals.find(
				(approval) => approval.approvalId === input.decision.approvalId,
			)
			if (parked === undefined || call === undefined) {
				this.#complete(op.id, { status: "unanswered", reason: "no_pending_approval" })
				return
			}
			const remaining = parked.approvals.filter(
				(call) => call.approvalId !== input.decision.approvalId,
			)
			const placement = {
				turn: parked.turn,
				inputId: parked.inputId,
				resumeFrom: parked.resumeFrom,
			}
			const message = this.#approvalMessage(call, input.decision)
			const saveDecision = () => {
				this.#kv.put(this.#decisionKey(input.decision.approvalId), input.decision)
				this.#saveMessage(message)
			}
			if (remaining.length > 0) {
				this.#complete(
					op.id,
					{ status: "unanswered", reason: "awaiting_approval", approvals: remaining },
					() => {
						saveDecision()
						this.#kv.put(this.#key("parked"), { ...parked, approvals: remaining })
					},
				)
			} else {
				this.#storage.transactionSync(() => {
					saveDecision()
					this.#kv.put(this.#key("op:" + op.id), {
						...op,
						status: "placed",
						placed: placement,
					} satisfies Operation)
				})
			}
			this.#emit({ type: "message", message })
			if (remaining.length === 0) {
				return placement
			}
			return
		}
		const { generation, handoff, route } = this.#state()
		const provider = this.#options.provider ?? "deepseek"
		const model = this.#options.model
		if (route !== undefined && (route.provider !== provider || route.model !== model)) {
			this.#complete(op.id, { status: "unanswered", reason: "reset_required" })
			return
		}
		const placement: Placement = {
			inputId: op.id,
			turn: {
				operationId: (this.id === root ? "" : this.id + ":") + generation + ":" + op.id,
				text: input.text,
				provider,
				modelId: model,
				system: this.#options.system ?? null,
				unpublishedOperationIds: this.#kv.get<Array<string>>(this.#key("unpublished")) ?? [],
				...(handoff === undefined ? {} : { systemContext: handoff }),
			},
		}
		const requestedId = input.messageId ?? op.id
		const message: TranscriptMessage = {
			id: this.#messageRole(requestedId) === undefined ? requestedId : this.#newMessageId(),
			role: "user",
			parts: [{ type: "text", text: input.text }],
		}
		this.#storage.transactionSync(() => {
			this.#kv.put(this.#key("op:" + op.id), {
				...op,
				status: "placed",
				placed: placement,
			} satisfies Operation)
			this.#kv.put(this.#key("session"), { generation, route: { provider, model } })
			this.#saveMessage(message)
		})
		this.#emit({ type: "message", message })
		return placement
	}

	async #advance(op: Operation, drive: Drive) {
		const placement = this.#place(op)
		if (placement === undefined) {
			return
		}
		const { turn, resumeFrom } = placement
		drive.engineId = turn.operationId
		this.#emit({ type: "operation", status: { operationId: op.id, status: "placed" } })
		const engine = await this.#open(turn)
		if (drive.controller.signal.aborted) {
			return
		}
		drive.previews = []
		this.#emit({ type: "run-start", operations: [op.id] })
		const deadline = AbortSignal.timeout(this.#options.turnTimeoutMs ?? 120_000)
		const signal = AbortSignal.any([drive.controller.signal, deadline])
		const stop = () => {
			void engine.cancel(turn.operationId).catch(() => {})
		}
		signal.addEventListener("abort", stop, { once: true })
		try {
			let outcome = await engine.settle(turn, signal)
			const canResume =
				outcome?.kind === "paused" &&
				resumeFrom !== undefined &&
				outcome.calls.every(({ approvalId }) => resumeFrom.includes(approvalId))
			if (outcome === null || canResume) {
				if (outcome !== null) {
					this.#lifecycle.events.emit("deepseek:resume", { operationId: turn.operationId })
				}
				await engine.submit(turn, signal)
				outcome = await engine.settle(turn, signal)
			}
			this.#endPreviews(drive)
			if (
				drive.generation !== this.#state().generation ||
				this.#operation(op.id)?.result !== undefined
			) {
				return
			}
			if (outcome === null) {
				throw new Error("The DeepSeek operation has no outcome.")
			}
			if (outcome.kind === "missing-credentials" && resumeFrom !== undefined) {
				await engine.cancel(turn.operationId)
			}
			this.#complete(op.id, resultOf(outcome), () => {
				const messages: Array<TranscriptMessage> = []
				if (outcome.kind === "paused") {
					this.#kv.put(this.#key("parked"), {
						...placement,
						resumeFrom: outcome.calls.map(({ approvalId }) => approvalId),
						approvals: outcome.calls,
					} satisfies Parked)
					messages.push(...outcome.calls.map((call) => this.#approvalMessage(call)))
				} else {
					if (this.#parked()?.turn.operationId === turn.operationId) {
						this.#kv.delete(this.#key("parked"))
					}
					if (
						outcome.kind === "failed" ||
						outcome.kind === "interrupted" ||
						outcome.kind === "missing-credentials"
					) {
						this.#exclude(turn.operationId)
					}
					if (outcome.kind === "finished" || outcome.kind === "refused") {
						this.#kv.delete(this.#key("unpublished"))
						messages.push({
							id: this.#assistantMessageId(`reply:${turn.operationId}`),
							role: "assistant",
							parts: [{ type: "text", text: outcome.text }],
						})
					}
				}
				for (const message of messages) {
					this.#saveMessage(message)
				}
				return messages
			})
		} catch (error) {
			if (!signal.aborted || isDurableObjectMemoryLimitReset(error)) {
				throw error
			}
			this.#endPreviews(drive)
			if (drive.generation === this.#state().generation) {
				this.#interrupt(op.id, turn.operationId, "aborted")
			}
		} finally {
			signal.removeEventListener("abort", stop)
			this.#endPreviews(drive)
			this.#emit({ type: "run-end", operations: [op.id] })
		}
	}

	#exclude(engineId: string) {
		const ids = this.#kv.get<Array<string>>(this.#key("unpublished")) ?? []
		if (!ids.includes(engineId)) {
			this.#kv.put(this.#key("unpublished"), [...ids, engineId])
		}
	}

	#interrupt(id: string, engineId: string | undefined, cause: "aborted" | "restarted") {
		this.#complete(id, { status: "unanswered", reason: "interrupted", cause }, () => {
			if (engineId === undefined) {
				return
			}
			this.#exclude(engineId)
			if (this.#parked()?.turn.operationId === engineId) {
				this.#kv.delete(this.#key("parked"))
			}
		})
	}

	#writeResult(op: Operation, result: Result) {
		const { id } = op
		const completed = { ...result, operationId: id, session: this.id } as DeepSeekOperationResult
		this.#kv.put(this.#key("op:" + id), { ...op, result: completed })
		this.#kv.put(
			this.#key("pending"),
			(this.#kv.get<Array<string>>(this.#key("pending")) ?? []).filter((pending) => pending !== id),
		)
		const settled = [...(this.#kv.get<Array<string>>(this.#key("settled")) ?? []), id]
		const obsolete = settled.length > 1000 ? settled.shift() : undefined
		if (obsolete !== undefined) {
			this.#kv.delete(this.#key("op:" + obsolete))
		}
		this.#kv.put(this.#key("settled"), settled)
		return completed
	}

	#publishResult(completed: DeepSeekOperationResult) {
		for (const resolve of this.#waiters.get(completed.operationId) ?? []) {
			resolve(completed)
		}
		this.#emit({ type: "operation", status: completed })
	}

	#complete(id: string, result: Result, update?: () => ReadonlyArray<TranscriptMessage> | void) {
		const op = this.#operation(id)
		if (op === undefined || op.result !== undefined) {
			return
		}
		const { completed, messages } = this.#storage.transactionSync(() => {
			const messages = update?.()
			return { completed: this.#writeResult(op, result), messages }
		})
		// Channels associates the already delivered messages with the settled operation.
		for (const message of messages ?? []) {
			this.#emit({ type: "message", message })
		}
		this.#publishResult(completed)
	}

	#open(first: DeepSeekTurn) {
		const options = this.#options
		const open = (apiKey: string | null) =>
			openDeepSeekSession<DeepSeekTurn, DeepSeekApproval>({
				storage: this.#storage,
				sessionId: engineSessionId(this.#state().generation),
				...(this.id === root ? {} : { operationNamespace: this.id }),
				first,
				apiKey,
				baseUrl: options.baseUrl ?? null,
				recoveryAlarm: false,
				startPreview: (operationId) => this.#startPreview(operationId),
				...(options.reasoningEffort === undefined
					? {}
					: { reasoningEffort: options.reasoningEffort }),
				...(options.maxTokens === undefined ? {} : { maxTokens: options.maxTokens }),
				...(options.fetchUpstream === undefined ? {} : { fetchUpstream: options.fetchUpstream }),
				tools: {
					list: async () =>
						Array.from(this.#tools, ([name, { definition: tool, parameters }]) => ({
							name,
							description: tool.description,
							parameters,
							...(tool.parallel === true &&
							(tool.needsApproval === undefined || tool.needsApproval === false)
								? { parallel: true as const }
								: {}),
						})),
					call: (turn, call, signal, { sequence }) => this.#tool(turn, call, sequence, signal),
				},
			})
		// A durable approval may still name the provider from an older deployment.
		// Open it without credential authority so it can be cancelled. Do not cache it.
		if (first.provider !== (options.provider ?? "deepseek")) {
			return open(null)
		}
		this.#engine ??= open(options.apiKey?.trim() ? options.apiKey : null).catch(
			(error: unknown) => {
				this.#engine = undefined
				throw error
			},
		)
		return this.#engine
	}

	async #tool(turn: DeepSeekTurn, call: DeepSeekToolCall, sequence: number, signal: AbortSignal) {
		const approvalId = `${turn.operationId}/${sequence}`
		const key = `${this.#prefix}tool:${approvalId}`
		const receipt = this.#kv.get<ToolReceipt>(key)
		if (receipt?.result !== undefined) {
			return receipt.result
		}
		const prepared = this.#tools.get(call.name)
		if (
			receipt !== undefined &&
			(receipt.replaySafe !== true ||
				prepared?.definition.replay !== "safe" ||
				receipt.attempts >= 3)
		) {
			this.#lifecycle.events.emit("deepseek:tool-replay-prevented", { approvalId })
			return completedTool("The tool was interrupted and may have run.", true)
		}
		if (prepared === undefined) {
			return completedTool("Unknown tool.", true)
		}
		if (!prepared.validator.validate(call.arguments).valid) {
			return completedTool("Invalid tool input.", true)
		}
		const tool = prepared.definition
		const decision = this.#kv.get<Extract<ToolAnswer, { type: "approval" }>>(
			this.#decisionKey(approvalId),
		)
		const needs = tool.needsApproval
		const approvalNeeded =
			typeof needs === "function"
				? await this.#lifecycle.runInHostContext(() => needs(call.arguments))
				: needs
		if (approvalNeeded === true && decision === undefined) {
			return {
				kind: "paused" as const,
				action: {
					approvalId,
					toolCallId: call.id,
					toolName: call.name,
					input: call.arguments,
				},
			}
		}
		if (decision?.approved === false) {
			return completedTool(
				decision.reason
					? `The user denied this call: ${decision.reason}`
					: "The user denied this call.",
				true,
			)
		}
		const drive = this.#drive
		if (drive?.engineId !== turn.operationId || drive.generation !== this.#state().generation) {
			throw new Error("No DeepSeek operation owns this tool.")
		}
		const ownedSignal = AbortSignal.any([drive.controller.signal, signal])
		ownedSignal.throwIfAborted()
		const attempts = (receipt?.attempts ?? 0) + 1
		const replaySafe = tool.replay === "safe"
		this.#kv.put(key, { attempts, replaySafe } satisfies ToolReceipt)
		await this.#storage.sync()
		ownedSignal.throwIfAborted()
		let result: ToolResult
		try {
			const output = await this.#lifecycle.runInHostContext(() =>
				tool.execute(call.arguments, {
					toolCallId: call.id,
					signal: ownedSignal,
					...(this.id === root ? {} : { sessionId: this.id, invocationId: approvalId }),
				}),
			)
			result = completedTool(typeof output === "string" ? output : (JSON.stringify(output) ?? ""))
		} catch (error) {
			if (isDurableObjectMemoryLimitReset(error)) {
				throw error
			}
			result = completedTool("The tool failed.", true)
		}
		this.#kv.put(key, { attempts, replaySafe, result } satisfies ToolReceipt)
		await this.#storage.sync()
		return result
	}

	async abort(operationId?: string): Promise<boolean> {
		await this.#ready()
		const parked = this.#parked()
		const pending = this.#pending()
		const drive = this.#drive
		const target = pending.find((op) => op.id === operationId)
		const cancelParked =
			parked !== undefined &&
			(operationId === undefined ||
				parked.inputId === operationId ||
				target?.placed?.turn.operationId === parked.turn.operationId)
		const targets = pending.filter(
			(op) =>
				operationId === undefined ||
				op.id === operationId ||
				(cancelParked &&
					parked !== undefined &&
					op.input.kind === "approval" &&
					parked.resumeFrom.includes(op.input.decision.approvalId)),
		)
		if (targets.length === 0 && !cancelParked) {
			return false
		}
		this.#cancelling++
		try {
			const turns = new Map<string, DeepSeekTurn>()
			const results = this.#storage.transactionSync(() => {
				const completed = targets.map((op) => {
					const turn = op.placed?.turn
					if (turn === undefined) {
						return this.#writeResult(op, { status: "unanswered", reason: "aborted" })
					}
					turns.set(turn.operationId, turn)
					this.#exclude(turn.operationId)
					return this.#writeResult(op, {
						status: "unanswered",
						reason: "interrupted",
						cause: "aborted",
					})
				})
				if (cancelParked && parked !== undefined) {
					turns.set(parked.turn.operationId, parked.turn)
					this.#kv.delete(this.#key("parked"))
					this.#exclude(parked.turn.operationId)
					const result: DeepSeekOperationResult = {
						operationId: parked.inputId,
						session: this.id,
						status: "unanswered",
						reason: "interrupted",
						cause: "cancelled",
					}
					const op = this.#operation(parked.inputId)
					if (op !== undefined) {
						this.#kv.put(this.#key("op:" + parked.inputId), { ...op, result } satisfies Operation)
					}
					completed.push(result)
				}
				return completed
			})
			if (drive !== undefined && targets.some((op) => op.id === drive.id)) {
				drive.controller.abort()
				this.#endPreviews(drive)
			}
			for (const result of results) {
				this.#publishResult(result)
			}
			for (const turn of turns.values()) {
				await this.#open(turn)
					.then((engine) => engine.cancel(turn.operationId))
					.catch(() => {})
			}
		} finally {
			this.#cancelling--
			if (this.#next() !== undefined) {
				await this.#wake()
			}
		}
		return true
	}

	async reset(handoff?: string): Promise<void> {
		await this.#ready()
		if (this.#resetting) {
			throw new DeepSeekHarnessBusy("The session is resetting.")
		}
		this.#resetting = true
		try {
			await this.abort()
			this.#storage.transactionSync(() => {
				this.#kv.put(this.#key("session"), {
					generation:
						this.id === root ? this.#state().generation + 1 : allocateGeneration(this.#storage),
					handoff,
				})
				this.#kv.delete(this.#key("unpublished"))
			})
			this.#engine = undefined
			this.#emit({ type: "reset" })
		} finally {
			this.#resetting = false
		}
	}

	forkInto(child: string, generation: number): SessionState {
		const parentState = this.#state()
		const parentGeneration = parentState.generation
		const unpublished = new Set(this.#kv.get<Array<string>>(this.#key("unpublished")) ?? [])
		const parked = this.#parked()
		if (parked !== undefined) {
			unpublished.add(parked.turn.operationId)
		}
		for (const pending of this.#pending()) {
			if (pending.placed !== undefined) {
				unpublished.add(pending.placed.turn.operationId)
			}
		}
		forkSessionLog(
			nativeLog(this.#storage, this.id, parentGeneration),
			nativeLog(this.#storage, child, generation),
			unpublished,
		)
		let turn: Array<{ message: TranscriptMessage; body: string }> = []
		for (const { body } of this.#messageRows(parentGeneration)) {
			const message = readMessage(body)
			if (message.role === "user") {
				turn = []
			}
			turn.push({ message, body })
			if (message.role === "assistant" && message.parts.some((part) => part.type === "text")) {
				for (const entry of turn) {
					this.#storage.sql.exec(
						"INSERT INTO deepseek_harness_messages(generation, id, body) VALUES (?, ?, ?)",
						generation,
						entry.message.id,
						entry.body,
					)
				}
				turn = []
			}
		}
		return { ...parentState, generation }
	}

	#messageRows(generation: number) {
		return this.#storage.sql
			.exec<{ body: string }>(
				"SELECT body FROM deepseek_harness_messages WHERE generation = ? ORDER BY sequence",
				generation,
			)
			.toArray()
	}

	#closePreview(drive: Drive) {
		const preview = drive.previews?.at(-1)
		if (preview === undefined || preview.closed) {
			return
		}
		preview.closed = true
		this.#emit({ type: "chunk", chunk: { type: "text-end", id: preview.id } })
	}

	#endPreviews(drive: Drive) {
		this.#closePreview(drive)
		delete drive.previews
	}

	#startPreview(operationId: string) {
		const drive = this.#drive
		const previews = drive?.previews
		if (
			drive?.engineId !== operationId ||
			previews === undefined ||
			drive.controller.signal.aborted
		) {
			return
		}
		this.#closePreview(drive)
		const preview: PreviewText = { id: String(previews.length), text: "", closed: false }
		return {
			text: (_part: number, delta: string) => {
				if (
					drive.previews !== previews ||
					drive.controller.signal.aborted ||
					preview.closed ||
					!delta
				) {
					return
				}
				if (!preview.text) {
					previews.push(preview)
					this.#emit({ type: "chunk", chunk: { type: "text-start", id: preview.id } })
				}
				preview.text += delta
				this.#emit({ type: "chunk", chunk: { type: "text-delta", id: preview.id, delta } })
			},
			thinking: () => {},
		}
	}

	#emit(event: SessionEvent) {
		for (const watcher of this.#watchers) {
			watcher(event)
		}
	}

	async watch(): Promise<SessionWatch> {
		await this.#ready()
		const closed = Promise.withResolvers<void>()
		const queued: Array<SessionEvent> = []
		let listener: ((events: ReadonlyArray<SessionEvent>) => Promise<void>) | undefined
		let draining = false
		let stopped = false
		let queuedText = 0
		const stop = async () => {
			stopped = true
			listener = undefined
			queued.length = 0
			queuedText = 0
			this.#watchers.delete(receive)
			if (this.id !== root && this.idle) {
				this.#onIdle()
			}
			closed.resolve()
		}
		const send = async () => {
			if (draining || stopped) {
				return
			}
			draining = true
			try {
				// Finish emitting the current state transition before invoking the listener.
				await Promise.resolve()
				while (!stopped && listener !== undefined && queued.length > 0) {
					const batch = queued.splice(0)
					queuedText = 0
					await listener(batch)
				}
			} catch {
				await stop()
			} finally {
				draining = false
			}
		}
		const receive = (event: SessionEvent) => {
			if (event.type === "chunk" && event.chunk.type === "text-delta") {
				queuedText += event.chunk.delta.length
			}
			if (queued.length >= watchEventLimit || queuedText > watchTextLimit) {
				// A disconnected or stalled observer can reopen from the latest snapshot.
				void stop()
				return
			}
			queued.push(event)
			if (listener !== undefined) {
				void send()
			}
		}
		this.#watchers.add(receive)
		const run = this.#drive
		const partial = run?.previews?.flatMap(({ id, text, closed }): Array<WatchChunk> => [
			{ type: "text-start", id },
			{ type: "text-delta", id, delta: text },
			...(closed ? [{ type: "text-end", id } as const] : []),
		])
		return {
			state: {
				messages: this.#messageRows(this.#state().generation).map(({ body }) => readMessage(body)),
				pending: this.#pending().map(({ id, status }) => ({ operationId: id, status })),
				...(run === undefined || partial === undefined
					? {}
					: {
							run: { operations: [run.id], ...(partial.length > 0 ? { partial } : {}) },
						}),
			},
			start(next) {
				if (stopped) {
					return
				}
				listener = next
				void send()
			},
			stop,
			closed: closed.promise,
		}
	}
}

/** One Lifecycle capability hosts the default and named sessions in this Durable Object. */
export class DeepSeekHarness
	extends LifecycleCapability
	implements AgentHarness, DeepSeekHarnessSession
{
	readonly id = root
	readonly #options: DeepSeekHarnessOptions
	readonly #tools: ReadonlyMap<string, PreparedTool>
	readonly #sessions = new Map<string, DeepSeekSessionRuntime>()
	readonly #root: DeepSeekSessionRuntime

	constructor(options: DeepSeekHarnessOptions) {
		super("deepseek-harness")
		this.#options = options
		this.#tools = new Map(
			Object.entries(options.tools ?? {}).map(([name, tool]) => [name, prepareTool(tool)]),
		)
		this.#root = this.#runtime(root)
	}

	#trimIdleRuntimes(limit = runtimeCacheLimit) {
		for (const [id, runtime] of this.#sessions) {
			if (this.#sessions.size <= limit) {
				break
			}
			if (id !== root && runtime.idle) {
				this.#sessions.delete(id)
			}
		}
	}

	#runtime(id: string) {
		let runtime = this.#sessions.get(id)
		if (runtime === undefined) {
			this.#trimIdleRuntimes(runtimeCacheLimit - 1)
			runtime = new DeepSeekSessionRuntime(
				id,
				() => this.lifecycle,
				this.#options,
				this.#tools,
				() => this.#trimIdleRuntimes(),
			)
		} else {
			this.#sessions.delete(id)
		}
		this.#sessions.set(id, runtime)
		return runtime
	}

	async #withRuntime<Value>(
		id: string,
		run: (runtime: DeepSeekSessionRuntime) => Promise<Value>,
	): Promise<Value> {
		await this.lifecycle.ready()
		if (this.#storage.kv.get<SessionMember>(memberPrefix + id) === undefined) {
			throw new DeepSeekHarnessNotSupported("Unknown DeepSeek session.")
		}
		return this.#runtime(id).use(run)
	}

	get #storage(): HarnessStorage {
		return this.lifecycle.storage
	}

	#registerSession(parent?: DeepSeekSessionRuntime): DeepSeekHarnessSession {
		const id = crypto.randomUUID()
		this.#storage.transactionSync(() => {
			const generation = allocateGeneration(this.#storage)
			this.#storage.kv.put(memberPrefix + id, parent === undefined ? {} : { parent: parent.id })
			const state = parent?.forkInto(id, generation) ?? { generation }
			this.#storage.kv.put(sessionPrefix(id) + "session", state)
		})
		return this.session(id)
	}

	readonly sessions = {
		create: async (): Promise<DeepSeekHarnessSession> => {
			await this.lifecycle.ready()
			return this.#registerSession()
		},
		fork: async (from: string): Promise<DeepSeekHarnessSession> => {
			await this.lifecycle.ready()
			if (from !== root && this.#storage.kv.get<SessionMember>(memberPrefix + from) === undefined) {
				throw new DeepSeekHarnessNotSupported("Unknown DeepSeek session.")
			}
			return this.#registerSession(this.#runtime(from))
		},
		list: async () => {
			await this.lifecycle.ready()
			const members = await this.#storage.list<SessionMember>({ prefix: memberPrefix })
			const summaries = [
				{ id: root, parent: undefined },
				...Array.from(members, ([key, entry]) => ({
					id: key.slice(memberPrefix.length),
					parent: entry.parent,
				})),
			]
			return summaries.map(({ id, parent }) => {
				const prefix = sessionPrefix(id)
				const busy =
					this.#storage.kv.get<Parked>(prefix + "parked") !== undefined ||
					(this.#storage.kv.get<ReadonlyArray<string>>(prefix + "pending")?.length ?? 0) > 0
				return { id, busy, ...(parent === undefined ? {} : { parent }) }
			})
		},
	}

	session(id = root): DeepSeekHarnessSession {
		if (id === root) {
			return this
		}
		return {
			id,
			submit: (input, options) =>
				this.#withRuntime(id, (runtime) => runtime.submit(input, options)),
			wait: (operationId, signal) =>
				this.#withRuntime(id, (runtime) => runtime.wait(operationId, signal)),
			abort: (operationId) => this.#withRuntime(id, (runtime) => runtime.abort(operationId)),
			reset: (handoff) => this.#withRuntime(id, (runtime) => runtime.reset(handoff)),
			watch: () => this.#withRuntime(id, (runtime) => runtime.watch()),
			pendingApprovals: () => this.#withRuntime(id, (runtime) => runtime.pendingApprovals()),
		}
	}

	override onStart() {
		this.#root.onStart()
	}

	#jobSession(id: string) {
		if (id === rootJobId) {
			return this.#root
		}
		if (!id.startsWith(namedJobPrefix)) {
			return
		}
		const session = id.slice(namedJobPrefix.length)
		if (this.#storage.kv.get<SessionMember>(memberPrefix + session) !== undefined) {
			return this.#runtime(session)
		}
	}

	onJob(context: LifecycleJobContext): LifecycleJobOutcome | void {
		return this.#jobSession(context.job.id)?.onJob(context)
	}

	onJobError(context: LifecycleJobContext): LifecycleJobOutcome | void {
		return this.#jobSession(context.job.id)?.onJobError(context)
	}

	onMemoryLimit(context: MemoryLimitContext) {
		if (!context.sealed) {
			return
		}
		const affected = new Set(context.purgedRecoveryLoopJobs?.map((job) => job.id))
		if (context.executing !== undefined) {
			affected.add(context.executing.id)
		}
		for (const job of affected) {
			this.#jobSession(job)?.onMemoryLimit(context)
		}
	}

	submit(input: string | HarnessInput | ToolAnswer, options?: SubmitOptions) {
		return this.#root.submit(input, options)
	}

	wait(operationId: string, signal?: AbortSignal) {
		return this.#root.wait(operationId, signal)
	}

	prompt(input: string | HarnessInput, options?: SubmitOptions) {
		return this.#root.prompt(input, options)
	}

	pending() {
		return this.#root.pending()
	}

	pendingApprovals() {
		return this.#root.pendingApprovals()
	}

	busy() {
		return this.#root.busy()
	}

	abort(operationId?: string) {
		return this.#root.abort(operationId)
	}

	reset(handoff?: string) {
		return this.#root.reset(handoff)
	}

	watch() {
		return this.#root.watch()
	}
}
