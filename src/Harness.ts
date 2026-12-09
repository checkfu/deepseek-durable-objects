import { Validator } from "@cfworker/json-schema"
import { isDurableObjectMemoryLimitReset } from "agents"
import { LifecycleCapability } from "agents/lifecycle"
import type { LifecycleJobContext, LifecycleJobOutcome, MemoryLimitContext } from "agents/lifecycle"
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
import { openDeepSeekSession } from "./DeepSeek.ts"
import { decodeJsonObject } from "./Json.ts"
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

const standardConverter = (schema: DeepSeekHarnessTool["inputSchema"]) => {
	const standard = schema["~standard"]
	if (typeof standard !== "object" || standard === null || !("jsonSchema" in standard)) return
	const converter = standard.jsonSchema
	if (typeof converter !== "object" || converter === null || !("input" in converter)) return
	if (typeof converter.input !== "function") return
	if (!("version" in standard) || standard.version !== 1) {
		throw new TypeError("Unsupported Standard JSON Schema version.")
	}
	return converter as DeepSeekStandardToolSchema["~standard"]["jsonSchema"]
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
		exec<T>(query: string, ...bindings: (string | number)[]): { toArray(): T[] }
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
type Placement = {
	readonly turn: DeepSeekTurn
	readonly inputId: string
	readonly resumeFrom?: readonly string[]
}
type Parked = Placement & {
	readonly resumeFrom: readonly string[]
	readonly approvals: readonly DeepSeekApproval[]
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
	previews?: PreviewText[]
	engineId?: string
}

const prefix = "deepseek-harness:"
const operationKey = (id: string) => `${prefix}op:${id}`
const seenKey = (id: string) => `${prefix}seen:${id}`
const pendingKey = `${prefix}pending`
const settledKey = `${prefix}settled`
const parkedKey = `${prefix}parked`
const unpublishedKey = `${prefix}unpublished`
const sessionKey = `${prefix}session`
const jobId = "deepseek-turns"
const heartbeatMs = 30_000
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
		if (!input.trim()) throw new TypeError("Enter a prompt.")
		return { kind: "prompt", text: input }
	}
	if ("type" in input) {
		if (input.type === "approval") return { kind: "approval", decision: input }
		throw new DeepSeekHarnessNotSupported("This harness accepts approval answers.")
	}
	if (input.parts.some((part) => part.type !== "text")) {
		throw new DeepSeekHarnessNotSupported("This harness accepts text prompts.")
	}
	const text = input.parts.map((part) => (part.type === "text" ? part.text : "")).join("\n")
	if (!text.trim()) throw new TypeError("Enter a prompt.")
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

export class DeepSeekHarness
	extends LifecycleCapability
	implements AgentHarness, DeepSeekHarnessSession
{
	readonly id = root
	readonly sessions = {
		create: async (): Promise<DeepSeekHarnessSession> => {
			throw new DeepSeekHarnessNotSupported("This harness has one session per Durable Object.")
		},
		fork: async (): Promise<DeepSeekHarnessSession> => {
			throw new DeepSeekHarnessNotSupported("This harness has one session per Durable Object.")
		},
		list: async () => [{ id: root, busy: await this.busy() }],
	}
	readonly #options: DeepSeekHarnessOptions
	readonly #tools: ReadonlyMap<string, PreparedTool>
	readonly #waiters = new Map<string, Set<(result: DeepSeekOperationResult) => void>>()
	readonly #watchers = new Set<(event: SessionEvent) => void>()
	#engine: Promise<Engine> | undefined
	#drive: Drive | undefined
	#admissions = 0
	#cancelling = 0
	#resetting = false

	constructor(options: DeepSeekHarnessOptions) {
		super("deepseek-harness")
		this.#options = options
		this.#tools = new Map(
			Object.entries(options.tools ?? {}).map(([name, tool]) => [name, prepareTool(tool)]),
		)
	}

	get #storage(): HarnessStorage {
		return this.lifecycle.storage
	}
	get #kv() {
		return this.#storage.kv
	}
	#operation(id: string) {
		return this.#kv.get<Operation>(operationKey(id))
	}
	#parked() {
		return this.#kv.get<Parked>(parkedKey)
	}
	#state(): SessionState {
		return this.#kv.get<SessionState>(sessionKey) ?? { generation: 0 }
	}
	#pending() {
		return (this.#kv.get<string[]>(pendingKey) ?? []).flatMap((id) => {
			const op = this.#operation(id)
			return op === undefined || op.result !== undefined ? [] : [op]
		})
	}
	#decisionKey(approvalId: string) {
		return `${prefix}approval:${approvalId}`
	}

	session(id = root): DeepSeekHarnessSession {
		if (id !== root)
			throw new DeepSeekHarnessNotSupported("This harness has one session per Durable Object.")
		return this
	}

	override onStart() {
		this.#storage.sql.exec(
			`CREATE TABLE IF NOT EXISTS deepseek_harness_messages (
        sequence INTEGER PRIMARY KEY, generation INTEGER NOT NULL, id TEXT NOT NULL, body TEXT NOT NULL,
        UNIQUE(generation, id)
      )`,
		)
	}

	async #wake() {
		await this.lifecycle.jobs.push({
			id: jobId,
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
		await this.lifecycle.ready()
		if (options.whenBusy === "steer")
			throw new DeepSeekHarnessNotSupported("Submit a follow-up instead of steering.")
		const id = options.operationId ?? crypto.randomUUID()
		if (!id || id.length > 512)
			throw new TypeError("Enter an operation ID of at most 512 characters.")
		if (this.#kv.get(seenKey(id)) !== undefined)
			return { operationId: id, session: root, accepted: false }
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
			if (
				normalized.kind === "prompt" &&
				this.#messageRole(normalized.messageId ?? id) !== undefined
			) {
				throw new TypeError("A transcript message already uses this ID.")
			}
		}
		checkAdmission()
		this.#admissions++
		let accepted: boolean
		try {
			// Arm before publishing the operation. A crash after commit still has a wake.
			await this.#wake()
			accepted = this.#storage.transactionSync(() => {
				if (this.#kv.get(seenKey(id)) !== undefined) return false
				checkAdmission()
				this.#kv.put(seenKey(id), true)
				this.#kv.put(operationKey(id), {
					id,
					input: normalized,
					status: "queued",
				} satisfies Operation)
				this.#kv.put(pendingKey, [...(this.#kv.get<string[]>(pendingKey) ?? []), id])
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
		return { operationId: id, session: root, accepted }
	}

	async wait(id: string, signal?: AbortSignal): Promise<DeepSeekOperationResult> {
		await this.lifecycle.ready()
		signal?.throwIfAborted()
		const op = this.#operation(id)
		if (op === undefined)
			return { operationId: id, session: root, status: "unanswered", reason: "not_found" }
		if (op.result !== undefined) return op.result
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
			if (waiters.size === 0) this.#waiters.delete(id)
		}
	}

	async prompt(input: string | HarnessInput, options?: SubmitOptions) {
		return this.wait((await this.submit(input, options)).operationId)
	}

	async pending() {
		await this.lifecycle.ready()
		return this.#pending().map(({ id, status }): OperationStatus => ({ operationId: id, status }))
	}

	async pendingApprovals() {
		await this.lifecycle.ready()
		return this.#parked()?.approvals ?? []
	}

	async busy() {
		await this.lifecycle.ready()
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
		if (job.fn !== "drive") return
		if (this.#drive !== undefined || this.#resetting || this.#cancelling > 0) {
			return { rescheduleAt: Date.now() + heartbeatMs }
		}
		const op = this.#next()
		if (op === undefined) {
			if (this.#admissions > 0) return { rescheduleAt: Date.now() + heartbeatMs }
			return
		}
		const drive: Drive = {
			id: op.id,
			generation: this.#state().generation,
			controller: new AbortController(),
		}
		this.#drive = drive
		let memoryReset = false
		const tracked = this.#advance(op, drive)
			.catch(async (error: unknown) => {
				if (isDurableObjectMemoryLimitReset(error)) {
					memoryReset = true
					throw error
				}
				const engineId = drive.engineId
				if (engineId !== undefined) {
					await this.#engine?.then((engine) => engine.cancel(engineId)).catch(() => {})
				}
				if (drive.generation === this.#state().generation) {
					this.#interrupt(
						op.id,
						engineId,
						drive.controller.signal.aborted ? "aborted" : "restarted",
					)
				}
			})
			.finally(async () => {
				this.#drive = undefined
				if (!memoryReset) {
					if (this.#next() !== undefined || this.#admissions > 0) await this.#wake()
					else await this.lifecycle.jobs.cancel(jobId)
				}
			})
		this.lifecycle.trackAlarmWork(tracked)
		return { rescheduleAt: Date.now() + heartbeatMs }
	}

	onJobError({ job }: LifecycleJobContext): LifecycleJobOutcome | void {
		if (job.fn === "drive") return { rescheduleAt: Date.now() + heartbeatMs }
	}

	onMemoryLimit(context: MemoryLimitContext) {
		if (
			!context.sealed ||
			(context.executing?.id !== jobId &&
				!context.purgedRecoveryLoopJobs?.some((job) => job.id === jobId))
		)
			return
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
		if (this.#messageRole(id) !== undefined)
			throw new Error("Could not allocate a transcript message ID.")
		return id
	}

	#assistantMessageId(id: string) {
		if (this.#messageRole(id) !== "user") return id
		// A caller can claim a future assistant ID. Keep the replacement stable for approval updates.
		const key = `${prefix}assistant-message:${id}`
		const saved = this.#kv.get<string>(key)
		if (saved !== undefined) return saved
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
		if (op.placed !== undefined) return op.placed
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
						this.#kv.put(parkedKey, { ...parked, approvals: remaining })
					},
				)
			} else {
				this.#storage.transactionSync(() => {
					saveDecision()
					this.#kv.put(operationKey(op.id), {
						...op,
						status: "placed",
						placed: placement,
					} satisfies Operation)
				})
			}
			this.#emit({ type: "message", message })
			if (remaining.length === 0) return placement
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
				operationId: `${generation}:${op.id}`,
				text: input.text,
				provider,
				modelId: model,
				system: this.#options.system ?? null,
				unpublishedOperationIds: this.#kv.get<string[]>(unpublishedKey) ?? [],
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
			this.#kv.put(operationKey(op.id), {
				...op,
				status: "placed",
				placed: placement,
			} satisfies Operation)
			this.#kv.put(sessionKey, { generation, route: { provider, model } })
			this.#saveMessage(message)
		})
		this.#emit({ type: "message", message })
		return placement
	}

	async #advance(op: Operation, drive: Drive) {
		const placement = this.#place(op)
		if (placement === undefined) return
		const { turn, resumeFrom } = placement
		drive.engineId = turn.operationId
		this.#emit({ type: "operation", status: { operationId: op.id, status: "placed" } })
		const engine = await this.#open(turn)
		if (drive.controller.signal.aborted) return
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
				if (outcome !== null)
					this.lifecycle.events.emit("deepseek:resume", { operationId: turn.operationId })
				await engine.submit(turn, signal)
				outcome = await engine.settle(turn, signal)
			}
			this.#endPreviews(drive)
			if (
				drive.generation !== this.#state().generation ||
				this.#operation(op.id)?.result !== undefined
			)
				return
			if (outcome === null) throw new Error("The DeepSeek operation has no outcome.")
			if (outcome.kind === "missing-credentials" && resumeFrom !== undefined) {
				await engine.cancel(turn.operationId)
			}
			this.#complete(op.id, resultOf(outcome), () => {
				const messages: TranscriptMessage[] = []
				if (outcome.kind === "paused") {
					this.#kv.put(parkedKey, {
						...placement,
						resumeFrom: outcome.calls.map(({ approvalId }) => approvalId),
						approvals: outcome.calls,
					} satisfies Parked)
					messages.push(...outcome.calls.map((call) => this.#approvalMessage(call)))
				} else {
					if (this.#parked()?.turn.operationId === turn.operationId) this.#kv.delete(parkedKey)
					if (
						outcome.kind === "failed" ||
						outcome.kind === "interrupted" ||
						outcome.kind === "missing-credentials"
					) {
						this.#exclude(turn.operationId)
					}
					if (outcome.kind === "finished" || outcome.kind === "refused") {
						this.#kv.delete(unpublishedKey)
						messages.push({
							id: this.#assistantMessageId(`reply:${turn.operationId}`),
							role: "assistant",
							parts: [{ type: "text", text: outcome.text }],
						})
					}
				}
				for (const message of messages) this.#saveMessage(message)
				return messages
			})
		} catch (error) {
			if (!signal.aborted || isDurableObjectMemoryLimitReset(error)) throw error
			this.#endPreviews(drive)
			if (drive.generation === this.#state().generation)
				this.#interrupt(op.id, turn.operationId, "aborted")
		} finally {
			signal.removeEventListener("abort", stop)
			this.#endPreviews(drive)
			this.#emit({ type: "run-end", operations: [op.id] })
		}
	}

	#exclude(engineId: string) {
		const ids = this.#kv.get<string[]>(unpublishedKey) ?? []
		if (!ids.includes(engineId)) this.#kv.put(unpublishedKey, [...ids, engineId])
	}

	#interrupt(id: string, engineId: string | undefined, cause: "aborted" | "restarted") {
		this.#complete(id, { status: "unanswered", reason: "interrupted", cause }, () => {
			if (engineId === undefined) return
			this.#exclude(engineId)
			if (this.#parked()?.turn.operationId === engineId) this.#kv.delete(parkedKey)
		})
	}

	#writeResult(op: Operation, result: Result) {
		const { id } = op
		const completed = { ...result, operationId: id, session: root } as DeepSeekOperationResult
		this.#kv.put(operationKey(id), { ...op, result: completed })
		this.#kv.put(
			pendingKey,
			(this.#kv.get<string[]>(pendingKey) ?? []).filter((pending) => pending !== id),
		)
		const settled = [...(this.#kv.get<string[]>(settledKey) ?? []), id]
		const obsolete = settled.length > 1000 ? settled.shift() : undefined
		if (obsolete !== undefined) this.#kv.delete(operationKey(obsolete))
		this.#kv.put(settledKey, settled)
		return completed
	}

	#publishResult(completed: DeepSeekOperationResult) {
		for (const resolve of this.#waiters.get(completed.operationId) ?? []) resolve(completed)
		this.#emit({ type: "operation", status: completed })
	}

	#complete(id: string, result: Result, update?: () => readonly TranscriptMessage[] | void) {
		const op = this.#operation(id)
		if (op === undefined || op.result !== undefined) return
		const { completed, messages } = this.#storage.transactionSync(() => {
			const messages = update?.()
			return { completed: this.#writeResult(op, result), messages }
		})
		// Channels associates the already delivered messages with the settled operation.
		for (const message of messages ?? []) this.#emit({ type: "message", message })
		this.#publishResult(completed)
	}

	#open(first: DeepSeekTurn) {
		const options = this.#options
		const open = (apiKey: string | null) =>
			openDeepSeekSession<DeepSeekTurn, DeepSeekApproval>({
				storage: this.#storage,
				sessionId: `root-${this.#state().generation}`,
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
		if (first.provider !== (options.provider ?? "deepseek")) return open(null)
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
		const key = `${prefix}tool:${approvalId}`
		const receipt = this.#kv.get<ToolReceipt>(key)
		if (receipt?.result !== undefined) return receipt.result
		const prepared = this.#tools.get(call.name)
		if (
			receipt !== undefined &&
			(receipt.replaySafe !== true ||
				prepared?.definition.replay !== "safe" ||
				receipt.attempts >= 3)
		) {
			this.lifecycle.events.emit("deepseek:tool-replay-prevented", { approvalId })
			return completedTool("The tool was interrupted and may have run.", true)
		}
		if (prepared === undefined) return completedTool("Unknown tool.", true)
		if (!prepared.validator.validate(call.arguments).valid)
			return completedTool("Invalid tool input.", true)
		const tool = prepared.definition
		const decision = this.#kv.get<Extract<ToolAnswer, { type: "approval" }>>(
			this.#decisionKey(approvalId),
		)
		const needs = tool.needsApproval
		const approvalNeeded =
			typeof needs === "function"
				? await this.lifecycle.runInHostContext(() => needs(call.arguments))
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
			const output = await this.lifecycle.runInHostContext(() =>
				tool.execute(call.arguments, { toolCallId: call.id, signal: ownedSignal }),
			)
			result = completedTool(typeof output === "string" ? output : (JSON.stringify(output) ?? ""))
		} catch (error) {
			if (isDurableObjectMemoryLimitReset(error)) throw error
			result = completedTool("The tool failed.", true)
		}
		this.#kv.put(key, { attempts, replaySafe, result } satisfies ToolReceipt)
		await this.#storage.sync()
		return result
	}

	async abort(operationId?: string): Promise<boolean> {
		await this.lifecycle.ready()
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
		if (targets.length === 0 && !cancelParked) return false
		this.#cancelling++
		try {
			const turns = new Map<string, DeepSeekTurn>()
			const results = this.#storage.transactionSync(() => {
				const completed = targets.map((op) => {
					const turn = op.placed?.turn
					if (turn === undefined)
						return this.#writeResult(op, { status: "unanswered", reason: "aborted" })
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
					this.#kv.delete(parkedKey)
					this.#exclude(parked.turn.operationId)
					const result: DeepSeekOperationResult = {
						operationId: parked.inputId,
						session: root,
						status: "unanswered",
						reason: "interrupted",
						cause: "cancelled",
					}
					const op = this.#operation(parked.inputId)
					if (op !== undefined)
						this.#kv.put(operationKey(parked.inputId), { ...op, result } satisfies Operation)
					completed.push(result)
				}
				return completed
			})
			if (drive !== undefined && targets.some((op) => op.id === drive.id)) {
				drive.controller.abort()
				this.#endPreviews(drive)
			}
			for (const result of results) this.#publishResult(result)
			for (const turn of turns.values()) {
				await this.#open(turn)
					.then((engine) => engine.cancel(turn.operationId))
					.catch(() => {})
			}
		} finally {
			this.#cancelling--
			if (this.#next() !== undefined) await this.#wake()
		}
		return true
	}

	async reset(handoff?: string): Promise<void> {
		await this.lifecycle.ready()
		if (this.#resetting) throw new DeepSeekHarnessBusy("The session is resetting.")
		this.#resetting = true
		try {
			await this.abort()
			this.#storage.transactionSync(() => {
				this.#kv.put(sessionKey, { generation: this.#state().generation + 1, handoff })
				this.#kv.delete(unpublishedKey)
			})
			this.#engine = undefined
			this.#emit({ type: "reset" })
		} finally {
			this.#resetting = false
		}
	}

	#closePreview(drive: Drive) {
		const preview = drive.previews?.at(-1)
		if (preview === undefined || preview.closed) return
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
		)
			return
		this.#closePreview(drive)
		const preview: PreviewText = { id: String(previews.length), text: "", closed: false }
		return {
			text: (_part: number, delta: string) => {
				if (
					drive.previews !== previews ||
					drive.controller.signal.aborted ||
					preview.closed ||
					!delta
				)
					return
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
		for (const watcher of this.#watchers) watcher(event)
	}

	async watch(): Promise<SessionWatch> {
		await this.lifecycle.ready()
		const closed = Promise.withResolvers<void>()
		const queued: SessionEvent[] = []
		let listener: ((events: readonly SessionEvent[]) => Promise<void>) | undefined
		let draining = false
		let stopped = false
		let queuedText = 0
		const stop = async () => {
			stopped = true
			listener = undefined
			queued.length = 0
			queuedText = 0
			this.#watchers.delete(receive)
			closed.resolve()
		}
		const send = async () => {
			if (draining || stopped) return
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
			if (listener !== undefined) void send()
		}
		this.#watchers.add(receive)
		const run = this.#drive
		const partial = run?.previews?.flatMap(({ id, text, closed }): WatchChunk[] => [
			{ type: "text-start", id },
			{ type: "text-delta", id, delta: text },
			...(closed ? [{ type: "text-end", id } as const] : []),
		])
		return {
			state: {
				messages: this.#storage.sql
					.exec<{ body: string }>(
						"SELECT body FROM deepseek_harness_messages WHERE generation = ? ORDER BY sequence",
						this.#state().generation,
					)
					.toArray()
					.map(({ body }) => JSON.parse(body) as TranscriptMessage),
				pending: this.#pending().map(({ id, status }) => ({ operationId: id, status })),
				...(run === undefined || partial === undefined
					? {}
					: {
							run: { operations: [run.id], ...(partial.length > 0 ? { partial } : {}) },
						}),
			},
			start(next) {
				if (stopped) return
				listener = next
				void send()
			},
			stop,
			closed: closed.promise,
		}
	}
}
