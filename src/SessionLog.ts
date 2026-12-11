import type { Context } from "@deepseek-ai/cordis"
import { buildForkSeed, SessionLogOffset } from "@deepseek-ai/dsh-session"
import type { SessionEvent, SessionHeader, SessionId } from "@deepseek-ai/dsh-session"
import {
	SessionAlreadyExistsError,
	SessionAlreadyOwnedError,
	SessionHandleClosedError,
	SessionPersistence,
	SessionPersistenceNotFoundError,
	SessionPersistenceRevision,
	SessionReadOnlyError,
	assertContiguous,
	materializeAppendBatch,
	materializeCreateHeader,
} from "@deepseek-ai/dsh-session-persistence"
import type { SessionAccess, SessionHandle } from "@deepseek-ai/dsh-session-persistence"

import { operationKey } from "./History.ts"
import type { DeepSeekOperation } from "./History.ts"
import type { DeepSeekStorage } from "./Storage.ts"

type LogStorage = Omit<DeepSeekStorage, "setAlarm">
type LogHead = {
	readonly header: SessionHeader
	readonly next: number
	readonly inheritedEventCount?: SessionLogOffset
	readonly forkOmissions?: ReadonlyArray<DeepSeekOperation>
}
type LogIdentity = { readonly storage: LogStorage; readonly id: SessionId }

const key = (id: SessionId) => `dsh-log:${id}`
const eventKey = (id: SessionId, index: number) => `dsh-event:${id}:${index}`
const stat = (head: LogHead) => ({
	header: head.header,
	revision: SessionPersistenceRevision(String(head.next)),
	eventCount: head.next,
})

const readEvents = (storage: LogStorage, id: SessionId, offset: number, end: number) => {
	const events: Array<SessionEvent> = []
	for (let index = offset; index < end; index++) {
		const event = storage.kv.get<SessionEvent>(eventKey(id, index))
		if (event === undefined) {
			throw new Error("DeepSeek session log has a gap.")
		}
		events.push(event)
	}
	return events
}

export const readForkOmissions = (storage: LogStorage, id: SessionId) =>
	storage.kv.get<LogHead>(key(id))?.forkOmissions ?? []

/** Called inside the host transaction that publishes the new session. */
export const forkSessionLog = (
	source: LogIdentity,
	target: LogIdentity,
	unpublishedOperationIds: ReadonlySet<string>,
) => {
	const head = source.storage.kv.get<LogHead>(key(source.id))
	if (head === undefined || head.next === 0) {
		return
	}
	if (target.storage.kv.get<LogHead>(key(target.id)) !== undefined) {
		throw new SessionAlreadyExistsError(target.id)
	}
	const history = readEvents(source.storage, source.id, 0, head.next)
	const last = history.at(-1)
	if (last === undefined) {
		return
	}
	const events = materializeAppendBatch(buildForkSeed(history, last.seq))
	assertContiguous(target.id, events, 0)
	const header = materializeCreateHeader({
		...head.header,
		id: target.id,
		createdAt: Date.now(),
		isSeeded: true,
	})
	const omissions = [...(head.forkOmissions ?? [])]
	for (const id of unpublishedOperationIds) {
		const operation = source.storage.kv.get<DeepSeekOperation>(operationKey(id))
		if (operation !== undefined) {
			omissions.push(operation)
		}
	}
	for (const event of events) {
		target.storage.kv.put(eventKey(target.id, event.seq), event)
	}
	target.storage.kv.put(key(target.id), {
		header,
		next: events.length,
		inheritedEventCount: SessionLogOffset(head.next),
		...(omissions.length === 0 ? {} : { forkOmissions: omissions }),
	} satisfies LogHead)
}

export const durableSessionLog = (
	storage: Omit<DeepSeekStorage, "setAlarm">,
): new (ctx: Context) => SessionPersistence => {
	const readHead = (id: SessionId) => storage.kv.get<LogHead>(key(id))
	const owners = new Set<SessionId>()
	const writeFailures = new Map<SessionId, unknown>()
	const store = (id: SessionId, events: ReadonlyArray<SessionEvent>) => {
		const batch = materializeAppendBatch(events)
		storage.transactionSync(() => {
			const head = readHead(id)
			if (head === undefined) {
				throw new SessionPersistenceNotFoundError(id)
			}
			assertContiguous(id, batch, head.next)
			for (const event of batch) {
				storage.kv.put(eventKey(id, event.seq), event)
			}
			storage.kv.put(key(id), { ...head, next: head.next + batch.length })
		})
	}
	const flush = async () => {
		if (writeFailures.size > 0) {
			throw new AggregateError([...writeFailures.values()], "DeepSeek session event write failed.")
		}
		await storage.sync()
	}
	const open = (head: LogHead, access: SessionAccess): SessionHandle => {
		const { header } = head
		const id = header.id
		if (access === "write") {
			if (owners.has(id)) {
				throw new SessionAlreadyOwnedError(id)
			}
			owners.add(id)
		}
		let closed = false
		const check = (operation: string, signal?: AbortSignal) => {
			signal?.throwIfAborted()
			if (closed) {
				throw new SessionHandleClosedError(id, operation)
			}
			if (operation !== "read" && access !== "write") {
				throw new SessionReadOnlyError(id, operation)
			}
		}
		const close = async () => {
			if (!closed && access === "write") {
				owners.delete(id)
				writeFailures.delete(id)
			}
			closed = true
		}
		return {
			id,
			header,
			access,
			inheritedEventCount: head.inheritedEventCount ?? SessionLogOffset(0),
			read: async (offset = 0, length = -1, options) => {
				check("read", options?.signal)
				const head = readHead(id)
				if (head === undefined) {
					throw new SessionPersistenceNotFoundError(id)
				}
				const end = length === -1 ? head.next : Math.min(head.next, offset + length)
				return { events: readEvents(storage, id, offset, end), eventState: "detached" }
			},
			append: async (events, options) => {
				check("append", options?.signal)
				store(id, events)
			},
			flush: async (options) => {
				check("flush", options?.signal)
				await flush()
			},
			close,
			[Symbol.asyncDispose]: close,
		}
	}
	return class DurableSessionLog extends SessionPersistence {
		static readonly inject = ["sessions"]

		constructor(ctx: Context) {
			super(ctx)
			ctx.on("session/event", (session, event) => {
				if (owners.has(session.id) && !writeFailures.has(session.id)) {
					try {
						store(session.id, [event])
					} catch (error) {
						writeFailures.set(session.id, error)
					}
				}
			})
			ctx.on("session/flush", () => flush())
		}
		async create(header: SessionHeader, options?: Parameters<SessionPersistence["create"]>[1]) {
			options?.signal?.throwIfAborted()
			if (header.isSeeded || (options?.inheritedEventCount ?? 0) !== 0) {
				throw new Error("The DeepSeek Durable Object runtime does not create forked sessions.")
			}
			if (readHead(header.id) !== undefined) {
				throw new SessionAlreadyExistsError(header.id)
			}
			const copy = materializeCreateHeader(header)
			const head = { header: copy, next: 0 }
			storage.kv.put(key(copy.id), head)
			return open(head, "write")
		}
		async open(
			id: SessionId,
			access: SessionAccess,
			options?: Parameters<SessionPersistence["open"]>[2],
		) {
			options?.signal?.throwIfAborted()
			const head = readHead(id)
			if (head === undefined) {
				throw new SessionPersistenceNotFoundError(id)
			}
			return open(head, access)
		}
		async flush() {
			await flush()
		}
		async stat(id: SessionId, options?: Parameters<SessionPersistence["stat"]>[1]) {
			options?.signal?.throwIfAborted()
			const head = readHead(id)
			return head === undefined ? undefined : stat(head)
		}
		async list(options?: Parameters<SessionPersistence["list"]>[0]) {
			options?.signal?.throwIfAborted()
			const rows = await storage.list<LogHead>({ prefix: "dsh-log:" })
			return [...rows.values()].map(stat)
		}
	}
}
