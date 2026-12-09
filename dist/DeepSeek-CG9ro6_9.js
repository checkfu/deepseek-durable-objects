import { $ as requestImageHandleText, A as LlmAttemptId, B as contentHasImage, C as ToolOutputError, Ct as scopeTarget, D as BlockAssembler, Dt as symbols, E as AssistantStreamAccumulator, Et as getTraceable, F as ReasoningEffortId$1, G as createUserMessage, H as createDeveloperMessage, I as RetryPolicySchema, J as isContextWindowExceededError, K as errorChain, L as ToolCallId, M as LlmRuntime, N as MessageId, O as IMAGE_OFFLOAD_REQUIRED_CODE, Ot as __commonJSMin, P as ProviderRequestId, Q as projectOffloadedImages, R as attributionHeaders, S as ToolNotFoundError, St as scopeOf, T as APP_IDENTITY, Tt as Service, U as createSystemMessage, V as createAssistantMessage, W as createToolResultMessage, X as markAgentLoopRequest, Y as isQuotaExceededError, Z as offloadedImageText, _ as TOOL_ABORTED, _t as AnonymousEntries, a as admitEncodedImages, at as deadline, b as ToolBatchExecutionError, bt as createScope, c as requestImageDimensions, ct as Schema, dt as deepFreeze, et as requiredImageOffload, f as projectToolSchema, ft as snapshotJsonValue, g as APPROVAL_UNAVAILABLE, gt as brandString, h as APPROVAL_REJECTED, ht as brandNumber, i as ImageVariantId, it as MAX_TIMER_DELAY_MS, j as LlmError, k as LlmAdapter, kt as __exportAll, lt as assertNever, m as APPROVAL_ERROR_NAME, n as AttachmentId, nt as textOnlyImageText, o as isImageAdmissionError, ot as idleWatchdog, p as APPROVAL_CANCELLED, q as freezeMessage, r as AttachmentStore, rt as HarnessError, s as longEdgeDimensions, st as timeoutOf, tt as resolveRetryPolicy, u as ToolsService, ut as deepEqualJson, v as TOOL_ABORTED_BEFORE_DISPATCH, vt as NamedEntries, w as validateJsonSchemaValue, wt as Context, y as ToolActivationError, yt as ScopedLayers, z as callConfigEquals } from "./lib-BO9a0Ui7.js";
import { a as decodeJsonObject, c as createParser, d as custom, f as literal, g as union, h as string$1, i as deepSeekDispatchScope, m as object$1, n as fetch, o as isJsonObject, p as number, s as parseJsonObject, u as array } from "./WorkerdTransport-BnKt2ApS.js";
import { AsyncLocalStorage } from "node:async_hooks";
import { isPromise } from "node:util/types";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { Buffer as Buffer$1 } from "node:buffer";
import { lstat, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { setTimeout as setTimeout$1 } from "node:timers/promises";
import { homedir } from "node:os";
import "node:fs";
// node_modules/@deepseek-ai/dsh-llm/lib/types/brand.js
/**
* dsh-llm's owned branded ids: tool-call correlation and provider request
* diagnostics.
*
* The `Branded<B>` primitive and stateless constructor live in
* `@deepseek-ai/dsh-brand` so every owner of a cross-boundary id can brand it
* without depending on dsh-llm; see that package's README for the
* nominal-typing policy.
*
* @module @deepseek-ai/dsh-llm/brand
*/
/**
* Brand an adapter-owned reasoning-effort identifier.
* @param id - the opaque identifier exposed by one model capability.
* @returns the same string, branded; no validation is performed.
*/
function ReasoningEffortId(id) {
	return brandString(id);
}
// node_modules/@deepseek-ai/dsh-agent/lib/index.js
/**
* The `turn` family of the Workspace registry's archive admission: whether a
* Session's own Agent is inside a turn, and its cancel when the Session is
* archived with its work. Installed by the registry's constructor, so it
* answers for every Agent the registry publishes.
*
* @module @deepseek-ai/dsh-agent
*/
/**
* Answer `workspace/session-activity` with the `turn` family while the
* Session's Agent is running (a turn waiting for an approval or an answer
* included), and `workspace/session-stop` by cancelling that turn the way
* the user's own stop does — `agent.cancel({ kind: 'user' })`, but without
* the stop button's `keepInbox`, so queued input is discarded with a logged
* inbox splice instead of waking the archived Session later. Nothing is
* awaited to settlement. Both listeners live as long as `ctx`'s fiber.
* @param ctx - the registry's registration context.
* @param lookup - the registry's live-Agent lookup by Session id.
*/
function installTurnArchiveAdmission(ctx, lookup) {
	ctx.on("workspace/session-activity", async ({ sessionId }, next) => {
		const running = lookup(sessionId)?.status === "running";
		const rest = await next();
		if (!running) return rest;
		return [{ kind: "turn" }, ...rest];
	});
	ctx.on("workspace/session-stop", ({ sessionId }) => {
		const agent = lookup(sessionId);
		if (agent?.status === "running") agent.cancel({ kind: "user" });
	});
}
const sessionSeqSchema = number().int().nonnegative().transform(brandNumber);
/** Host projection of agent turn and step boundaries. */
const turnBoundaryProjectionDefinition = {
	key: "turnBoundary",
	stateVersion: 2,
	stateSchema: object$1({
		openTurnStartSeq: sessionSeqSchema.nullable(),
		lastStepStartSeq: sessionSeqSchema.nullable(),
		lastStepBoundary: object$1({
			kind: union([literal("start"), literal("end")]),
			seq: sessionSeqSchema
		}).nullable(),
		lastTurn: number().int().nonnegative()
	}),
	init: () => ({
		openTurnStartSeq: null,
		lastStepStartSeq: null,
		lastStepBoundary: null,
		lastTurn: 0
	}),
	apply: (state, event) => {
		switch (event.type) {
			case "turn/start": return {
				...state,
				openTurnStartSeq: event.seq,
				lastTurn: event.data.turn
			};
			case "turn/end": return {
				...state,
				openTurnStartSeq: null
			};
			case "step/start": return {
				...state,
				lastStepStartSeq: event.seq,
				lastStepBoundary: {
					kind: "start",
					seq: event.seq
				}
			};
			case "step/end": return {
				...state,
				lastStepBoundary: {
					kind: "end",
					seq: event.seq
				}
			};
			default: return state;
		}
	}
};
/**
* Build a detached selection, omitting an absent effort.
* @param provider - provider route.
* @param model - provider-owned model id.
* @param reasoningEffort - explicit effort; omission follows adapter defaults.
* @returns a detached selection.
*/
function toSelection(provider, model, reasoningEffort) {
	return {
		provider,
		model,
		...reasoningEffort === void 0 ? {} : { reasoningEffort }
	};
}
/**
* Compare provider and model without comparing reasoning effort.
* @param left - first selection.
* @param right - second selection.
* @returns whether both selections name the same route.
*/
function sameRoute(left, right) {
	return left.provider === right.provider && left.model === right.model;
}
/**
* Compare complete selections, treating absent effort as its own value.
* @param left - first selection, or no recorded selection.
* @param right - second selection, or no recorded selection.
* @returns whether both selections agree.
*/
function sameModelSelection(left, right) {
	return left === right || left !== null && right !== null && sameRoute(left, right) && left.reasoningEffort === right.reasoningEffort;
}
/** Selection a recorded request used, omitting an effort the adapter defaulted. */
function selectionOfHeader({ config, adapterDefaults }) {
	return toSelection(config.provider, config.model, adapterDefaults?.reasoningEffort === true ? void 0 : config.reasoningEffort);
}
const selectionSchema = object$1({
	provider: string$1().min(1),
	model: string$1().min(1),
	reasoningEffort: string$1().min(1).transform(ReasoningEffortId).exactOptional()
}).nullable();
/**
* Session selection fold: recorded selections become
* the pending choice, and each request header retires a matching one.
*/
const modelSelectionProjectionDefinition = {
	key: "modelSelection",
	stateVersion: 3,
	stateSchema: object$1({
		lastUsed: selectionSchema,
		pending: selectionSchema
	}),
	init: () => ({
		lastUsed: null,
		pending: null
	}),
	apply: (state, event) => {
		if (event.type === "model/selection") return sameModelSelection(state.pending, event.data) ? state : {
			...state,
			pending: event.data
		};
		if (event.type !== "request/header") return state;
		const lastUsed = selectionOfHeader(event.data.header);
		const pending = sameModelSelection(state.pending, lastUsed) ? null : state.pending;
		return sameModelSelection(state.lastUsed, lastUsed) && pending === state.pending ? state : {
			lastUsed,
			pending
		};
	},
	wire: {
		viewSchema: object$1({
			lastUsed: selectionSchema,
			next: selectionSchema
		}),
		view: (state) => ({
			lastUsed: state.lastUsed,
			next: state.pending ?? state.lastUsed
		})
	}
};
/**
* Read and record one Agent's model choices without resolving adapter defaults.
* @param readState - driver-owned reader for this Session's selection projection.
* @param session - Session receiving durable model selections.
* @param options - live route fallback until a selection or request is recorded.
*/
var AgentModel = class {
	readState;
	session;
	options;
	constructor(readState, session, options) {
		this.readState = readState;
		this.session = session;
		this.options = options;
	}
	current() {
		const recorded = this.recordedSelection();
		if (recorded !== null) return { ...recorded };
		const { provider, model, reasoningEffort } = this.options;
		return provider && model ? toSelection(provider, model, reasoningEffort) : void 0;
	}
	select(selection) {
		if (sameModelSelection(this.recordedSelection(), selection)) return;
		this.session.append("model/selection", toSelection(selection.provider, selection.model, selection.reasoningEffort));
	}
	recordedSelection() {
		const state = this.readState();
		return state.pending ?? state.lastUsed;
	}
};
/**
* Agent-scoped dispatch and prompt assembly helpers. The fused dispatcher
* {@link agentEvents} couples the agent subject to its scope carrier, so the
* scope key and the payload's `agent` cannot diverge; repeat dispatchers (the
* loop driver) build it once in the agent's constructor and reuse it.
* @module @deepseek-ai/dsh-agent/dispatch
*/
/**
* Build the fused scope carrier for one agent subject.
*
* The carrier is a stateless routing object. {@link agentEvents} accepts an
* existing carrier, so callers that dispatch repeatedly for the same agent
* (the loop driver) build it once in the agent's constructor and reuse it,
* keeping hot-path dispatches allocation-free.
* @param agent - the subject agent and scope key.
* @returns the carrier passed as the event dispatcher `this` value.
*/
function agentCarrier(agent) {
	return scopeTarget(agent, agent);
}
/**
* Build a dispatcher that couples the agent subject to its scope carrier.
* @param ctx - the context to dispatch through (any context of the app).
* @param agent - the subject agent; also the scope-carrier key.
* @param carrier - the scope carrier to dispatch through; defaults to
* {@link agentCarrier} for the agent. Pass a constructor-built carrier to
* avoid rebuilding it for every dispatch.
* @returns the fused dispatcher.
*/
function agentEvents(ctx, agent, carrier = agentCarrier(agent)) {
	const fused = (payload) => ({
		...payload,
		agent
	});
	return {
		emit(name, payload) {
			const args = [
				carrier,
				name,
				fused(payload)
			];
			const callbacks = ctx.events.dispatch("emit", args);
			for (const callback of callbacks) try {
				const returned = callback(...args);
				Promise.resolve(returned).catch((error) => {
					ctx.logger.warn(`agent event "${name}" listener rejected: ${String(error)}`);
				});
			} catch (error) {
				ctx.logger.warn(`agent event "${name}" listener threw: ${String(error)}`);
			}
		},
		async serial(name, payload) {
			const serial = ctx.serial;
			return await serial(carrier, name, fused(payload));
		},
		waterfall(name, payload, ...rest) {
			const waterfall = ctx.waterfall;
			return waterfall(carrier, name, fused(payload), ...rest);
		}
	};
}
/**
* Build the prompt assembly context with agent and scope set together, so
* agent-scoped prompt and tool contributions cannot be silently omitted.
* @param agent - the agent the assembly is for.
* @param signal - the current turn's explicit control signal, when assembly belongs to a turn.
* @returns the context to pass to `assemble()`.
*/
function assembleContextFor(agent, signal) {
	return {
		agent,
		scope: agent,
		...signal === void 0 ? {} : { signal }
	};
}
/**
* Agent service: live registry, factory delegation, and process-local
* initiator scope. Concrete creation and driving belong to the loop.
*
* @module @deepseek-ai/dsh-agent
*/
/** Thrown when create/resume is called before an agent factory is registered. */
const NO_FACTORY_MESSAGE = "no agent factory registered (load an agent-loop plugin)";
const NO_INITIATOR_MESSAGE = "no initiating agent is active";
const DISPOSED_INITIATOR_MESSAGE = "agent initiator scope is disposed";
/**
* Agent service (`ctx.agents`): tracks live agents and carries the initiating
* Agent through one process-local asynchronous driver chain. Agent *creation*
* is provided by whichever plugin implements the {@link AgentFactory}
* (`@deepseek-ai/dsh-agent-loop`), registered via {@link setFactory}.
*
* Initiator methods provide same-process causal attribution only. Ambient
* presence is neither liveness proof nor authorization; subjects and owners
* remain explicit, as does identity at worker, process, persistence, and wire
* boundaries. Returned Promise boundaries drain during teardown, except a
* nested lineage that starts an owning-fiber unload is excluded from its own drain.
*/
var AgentRegistry = class extends Service {
	static inject = ["sessionProjections"];
	turnBoundaryProjectionHandle;
	store = /* @__PURE__ */ new Map();
	factory;
	initiators = new AsyncLocalStorage();
	initiatorRuns = new AsyncLocalStorage();
	initiatorState = "active";
	activeInitiatorRuns = 0;
	initiatorDrain;
	initiatorDisposal;
	constructor(ctx) {
		super(ctx, "agents");
		ctx.inject(["typert"], (typeCtx) => {
			typeCtx.typert.lookups.register("agent", {
				parameter: "agent",
				wire: "agentId",
				resource: "session",
				hostTypeSymbol: "@deepseek-ai/dsh-agent#Agent",
				wireTypeSymbol: "@deepseek-ai/dsh-session/types#SessionId",
				resolve: (sessionId) => this.get(sessionId)
			});
			typeCtx.typert.contexts.registerHost("agent", {
				wire: "agentId",
				wireTypeSymbol: "@deepseek-ai/dsh-session/types#SessionId",
				resource: "session",
				resolve: (sessionId) => this.get(sessionId)?.ctx
			});
		});
		ctx.on("internal/status", (fiber) => {
			if (fiber.state === 5 && this.hasLifecycleAncestor(fiber)) this.closeInitiators();
		});
		ctx.effect(function* () {
			yield () => this.disposeInitiators();
			yield () => {
				this.closeInitiators();
			};
		}.bind(this), "agents.initiatorLifecycle()");
		installTurnArchiveAdmission(ctx, (sessionId) => this.get(sessionId));
	}
	async [Service.init]() {
		this.turnBoundaryProjectionHandle = await this.ctx.sessionProjections.register(turnBoundaryProjectionDefinition);
	}
	/**
	* Read the turn and step positions recorded in a Session.
	* @param session - Session whose committed events are read.
	* @returns the current turn and step positions; do not mutate the returned value.
	*/
	turnBoundaryOf(session) {
		return this.turnBoundaryProjectionHandle.stateOf(session);
	}
	/**
	* Read the Agent that initiated the inherited asynchronous driver chain.
	* Use this optional form for logging, tracing, metrics, or host attribution
	* that also supports agentless calls. When a parent creates a child, setup
	* reports the causal parent while the setup callback's Agent parameter
	* identifies the child.
	* @returns the inherited Agent, or `undefined` outside an initiator boundary
	*   and inside an explicit clearing boundary.
	* @throws when this service instance has been disposed.
	*/
	currentInitiator() {
		this.assertInitiatorsReadable();
		return this.initiators.getStore();
	}
	/**
	* Read the initiating Agent and fail when no initiator boundary is active.
	* Use this for private helpers contractually below a driver, or for a
	* deployment-owned outbound request whose contract forbids agentless calls.
	* Generic or direct-call paths use optional lookup or explicit request fields.
	* @returns the inherited Agent.
	* @throws when no initiator is active or this service instance has been disposed.
	*/
	requireInitiator() {
		const agent = this.currentInitiator();
		if (agent === void 0) throw new Error(NO_INITIATOR_MESSAGE);
		return agent;
	}
	/**
	* Run an operation with one exact Agent as its process-local initiator. The
	* exact synchronous value or Promise returned by the operation is preserved.
	* Custom drivers and test harnesses wrap their complete returned foreground
	* lifetime.
	* A queue or wire receiver may establish this boundary only after validating
	* explicit identity and resolving the exact live Agent; this method does neither.
	* Detached work remains owned by the subsystem that starts it.
	* @param agent - initiating Agent to inherit; presence is neither liveness proof nor authorization.
	* @param operation - synchronous or asynchronous operation to invoke.
	* @returns the exact value returned by `operation`.
	* @throws when the initiator scope is closing/disposed, or when `operation` throws.
	*/
	withInitiator(agent, operation) {
		return this.runWithInitiator(agent, operation);
	}
	/**
	* Run an operation inside a boundary that hides any inherited initiating
	* Agent. The exact synchronous value or Promise is preserved.
	* Use this while creating lazy shared timers, queue pumps, pool maintenance,
	* watchers, or exporters so they do not inherit the first Agent that happens
	* to initialize them. It clears only initiator attribution, not explicit
	* fields, and does not own or drain detached resources.
	* @param operation - synchronous or asynchronous operation to invoke without an initiator.
	* @returns the exact value returned by `operation`.
	* @throws when the initiator scope is closing/disposed, or when `operation` throws.
	*/
	withoutInitiator(operation) {
		return this.runWithInitiator(void 0, operation);
	}
	/**
	* Register the agent-creation factory (the loop calls this on construction,
	* effect-scoped). A traced Cordis service is canonicalized to its concrete
	* target; each create/resume call is then traced through that caller's
	* context so ownership follows the caller without stacking proxy layers.
	* Throws if a factory is already registered. Returns the disposer; on
	* dispose the factory slot is cleared.
	* @param factory - the loop-owned factory {@link create}/{@link resume} delegate to.
	* @returns the disposer that clears the factory slot. The exact
	*   Cordis effect disposer (single-shot): composite (generator) effects may
	*   yield it directly — exact identity nests the teardown in order.
	*/
	setFactory(factory) {
		return this.ctx.effect(() => {
			if (this.factory !== void 0) throw new Error("an agent factory is already registered");
			const target = factory[symbols.original] ?? factory;
			this.factory = { target };
			return () => {
				this.factory = void 0;
			};
		}, "agents.setFactory()");
	}
	/** Return the active creation factory. */
	requireFactory() {
		if (this.factory === void 0) throw new Error(NO_FACTORY_MESSAGE);
		return this.factory;
	}
	/**
	* Create and publish a new agent through the registered factory.
	* Distinct from {@link register} (which records an already-constructed
	* agent): this constructs the agent and its session. Rejects if no factory is
	* registered or creation/setup fails. The resolved {@link AgentHandle} lets
	* the owner tear down exactly this agent.
	* @param options - shared identity, session seed/metadata, and agent options.
	* @returns the handle after setup, rollback-covered publication, and loop start complete.
	*/
	async create(options) {
		const ownerCtx = this.ctx;
		const { target } = this.requireFactory();
		const receiver = getTraceable(ownerCtx, target);
		return Reflect.apply(target.createAgent, receiver, [ownerCtx, options]);
	}
	/**
	* Load a persisted session and resume an agent on it through the registered
	* factory. Rejects if no factory is registered; the factory rejects if
	* session persistence is not configured or persistence/setup fails.
	* @param options - persisted identity, configuration, and setup.
	* @returns the handle after setup, rollback-covered publication, and loop start complete.
	*/
	async resume(options) {
		const ownerCtx = this.ctx;
		const { target } = this.requireFactory();
		const receiver = getTraceable(ownerCtx, target);
		return Reflect.apply(target.resume, receiver, [ownerCtx, options]);
	}
	/**
	* Register a live agent with source `startup`. Rejects if the id is already registered or a
	* serial `agent/created` listener fails. Emits `agent/disposed`
	* when the calling fiber is disposed — both with the agent's scope carrier
	* (`scopeTarget(agent, agent)`): the subject is the agent in hand, so the
	* emits are scope-filtered regardless of which context invoked `register`
	* (calling through `agent.ctx` scopes EFFECTS; dispatch scoping always
	* requires passing the carrier). Await registration before using the agent.
	* @param agent - the already-constructed agent to record in the store.
	* @returns the awaitable Cordis effect disposer (single-shot; a repeat call
	*   returns undefined without awaiting an in-flight teardown). Exact
	*   identity is load-bearing: a composite (generator) effect that owns a
	*   teardown ORDER — the agent factory's lifecycle chain — must yield THIS
	*   function so Cordis nests the unregistration at that yield position;
	*   yielding a wrapper would leave it disposing as a concurrent sibling on
	*   owner unload, unregistering the agent (and emitting `agent/disposed`)
	*   while its final turn is still draining.
	*/
	register(agent) {
		return this.ctx.effect(async function* () {
			yield this.enter(agent);
			await this.announce(agent, "startup");
		}.bind(this), "agents.register()");
	}
	/**
	* Insert an already-constructed agent without announcing it. This is the
	* advanced ordered-lifecycle primitive used by the async agent factory: it
	* first completes setup while the agent is unpublished, then assigns the
	* returned detach closure into its pre-installed composite teardown before
	* calling {@link announce}. Ordinary callers use {@link register}.
	* @param agent - the prepared, unpublished agent.
	* @returns an idempotent closure that removes this exact entry and emits
	*   `agent/disposed` with listener failures contained. When called from a
	*   `agent/created` listener, removal and disposal wait until the serial
	*   creation dispatch settles.
	*/
	enter(agent) {
		const id = agent.id;
		if (id !== agent.session.id) throw new Error(`agent id "${id}" does not match session id "${agent.session.id}"`);
		const carrier = scopeTarget(agent, agent);
		if (this.store.has(id)) throw new Error(`agent "${id}" is already registered`);
		const entry = {
			id,
			agent,
			carrier,
			announced: false,
			announcing: false,
			detachRequested: false
		};
		this.store.set(id, entry);
		let entered = true;
		const detach = () => {
			if (!entered) return;
			entered = false;
			if (entry.announcing) {
				entry.detachRequested = true;
				return;
			}
			this.detachEntered(entry);
		};
		return detach;
	}
	/** Remove one exact entered agent and emit its paired disposal when announced. */
	detachEntered(entry) {
		entry.detachRequested = false;
		/* v8 ignore next -- enter() rejects replacement while this single-shot detach capability is live. */
		if (this.store.get(entry.id) !== entry) return;
		this.store.delete(entry.id);
		if (!entry.announced) return;
		this.emitDisposed(entry);
	}
	/** Emit the paired disposal edge through the entry's stable carrier. */
	emitDisposed(entry) {
		const args = [
			entry.carrier,
			"agent/disposed",
			{ agent: entry.agent }
		];
		for (const callback of this.ctx.events.dispatch("emit", args)) try {
			const returned = callback(...args);
			Promise.resolve(returned).catch((error) => {
				this.ctx.logger.warn(`agent "${entry.id}": agent/disposed listener rejected: ${String(error)}`);
			});
		} catch (error) {
			this.ctx.logger.warn(`agent "${entry.id}": agent/disposed listener threw: ${String(error)}`);
		}
	}
	/**
	* Announce an agent previously inserted with {@link enter}.
	* @param agent - the live inserted agent to announce.
	* @param source - fresh creation, resume, clear, or compaction source.
	* @param signal - optional factory initialization cancellation signal passed to listeners.
	* @returns completion of the serial creation listeners; a listener failure rejects.
	* @throws if `agent` is not the exact live registry entry for its id, or its
	*   creation announcement already began (including a reentrant call from a
	*   creation listener).
	*/
	async announce(agent, source, signal) {
		const entry = this.store.get(agent.id);
		if (entry === void 0 || entry.agent !== agent) throw new Error(`agent "${agent.id}" is not live in this registry`);
		if (entry.announced || entry.announcing) throw new Error(`agent "${entry.id}" was already announced`);
		entry.announcing = true;
		entry.announced = true;
		try {
			await this.ctx.serial(entry.carrier, "agent/created", {
				agent: entry.agent,
				source,
				...signal === void 0 ? {} : { signal }
			});
		} finally {
			entry.announcing = false;
			if (entry.detachRequested) this.detachEntered(entry);
		}
	}
	/**
	* Look up a live agent.
	* @param id - the shared agent/session id to look up.
	* @returns the agent, or undefined when no live agent has that id.
	*/
	get(id) {
		return this.store.get(id)?.agent;
	}
	/**
	* All live agents, in registration order.
	* @returns a fresh array; mutating it does not affect the registry.
	*/
	list() {
		return [...this.store.values()].map((entry) => entry.agent);
	}
	/** Reject new initiator boundaries while inherited continuations drain. */
	closeInitiators() {
		if (this.initiatorState === "active") this.initiatorState = "closing";
	}
	/** Wait for returned-Promise boundaries, then invalidate retained references. */
	disposeInitiators() {
		return this.initiatorDisposal ??= (async () => {
			this.closeInitiators();
			this.releaseReentrantInitiatorRuns();
			if (this.activeInitiatorRuns !== 0) {
				this.initiatorDrain ??= Promise.withResolvers();
				await this.initiatorDrain.promise;
			}
			this.initiatorState = "disposed";
			this.initiators.disable();
			this.initiatorRuns.disable();
		})();
	}
	/** Establish one tracked initiator or clearing boundary. */
	runWithInitiator(agent, operation) {
		if (this.initiatorState !== "active") throw new Error(DISPOSED_INITIATOR_MESSAGE);
		const run = {
			active: true,
			parent: this.initiatorRuns.getStore()
		};
		this.activeInitiatorRuns += 1;
		let result;
		try {
			result = this.initiatorRuns.run(run, () => this.initiators.run(agent, operation));
		} catch (error) {
			this.releaseInitiatorRun(run);
			throw error;
		}
		if (isPromise(result)) try {
			Promise.prototype.then.call(result, () => {
				this.releaseInitiatorRun(run);
			}, () => {
				this.releaseInitiatorRun(run);
			});
		} catch {
			this.releaseInitiatorRun(run);
		}
		else this.releaseInitiatorRun(run);
		return result;
	}
	/** Whether one unloading fiber owns this service's lifecycle. */
	hasLifecycleAncestor(candidate) {
		let fiber = this.ctx.fiber;
		while (true) {
			if (fiber === candidate) return true;
			const parent = fiber.parent.fiber;
			if (parent === fiber) return false;
			fiber = parent;
		}
	}
	assertInitiatorsReadable() {
		if (this.initiatorState === "disposed") throw new Error(DISPOSED_INITIATOR_MESSAGE);
	}
	/** Exclude the boundary chain that initiated this teardown from its own drain. */
	releaseReentrantInitiatorRuns() {
		let run = this.initiatorRuns.getStore();
		while (run !== void 0) {
			this.releaseInitiatorRun(run);
			run = run.parent;
		}
	}
	releaseInitiatorRun(run) {
		if (!run.active) return;
		run.active = false;
		this.activeInitiatorRuns -= 1;
		if (this.activeInitiatorRuns !== 0) return;
		this.initiatorDrain?.resolve();
		this.initiatorDrain = void 0;
	}
};
// node_modules/@deepseek-ai/dsh-session/lib/index.js
/**
* Brand a string as a {@link SessionId}.
* @param id - the raw session id string.
* @returns the same string with the session-id brand.
*/
function SessionId(id) {
	return brandString(id);
}
/**
* Admit a numeric value as an existing Session event position.
* @param value - non-negative safe integer admitted by the owning log operation.
* @returns the same number with the Session-sequence brand.
*/
function SessionSeq(value) {
	if (!Number.isSafeInteger(value) || value < 0 || Object.is(value, -0)) throw new TypeError(`SessionSeq must be a non-negative safe integer, got ${String(value)}`);
	return brandNumber(value);
}
/**
* Admit a numeric value as a Session log offset.
* @param value - non-negative safe integer used as a gap or prefix length.
* @returns the same number with the Session-log-offset brand.
*/
function SessionLogOffset(value) {
	if (!Number.isSafeInteger(value) || value < 0 || Object.is(value, -0)) throw new TypeError(`SessionLogOffset must be a non-negative safe integer, got ${String(value)}`);
	return brandNumber(value);
}
/**
* GENERATED by `scripts/gen-persistence-catalog.ts` — do not edit by hand; run
* `pnpm run gen-persistence-catalog` to regenerate (verified fresh by
* `pnpm run verify-persistence-catalog`, part of `doc-sync`).
* @module @deepseek-ai/dsh-session/known-event-types
*/
/**
* Every `SessionEventMap` member declared in this repository — the event
* vocabulary this build understands. The persistence read path refuses to
* interpret a log containing a type outside this set unless the event
* carries the envelope's `ignorable` marker (see `SessionEvent.ignorable`
* in `./types.ts`): such a log was likely written by a newer harness, and
* silently skipping a required event would reconstruct a wrong session.
* Downstream (out-of-repo) plugin events are outside this list by
* construction. The persisted `SessionEvent.ignorable` marker is the
* compatibility mechanism; event-name registration was rejected because
* it does not classify omission safety and would make reads
* composition-dependent. The rationale is in
* `.agents/notes/implemented/architecture/2026-08-30-retain-ignorable-external-session-events.md`.
*/
const KNOWN_SESSION_EVENT_TYPES = /* @__PURE__ */ new Set([
	"agent-preset/selected",
	"agent/inbox/spliced",
	"approval/asked",
	"approval/decided",
	"approval/policy",
	"assistant/attempt",
	"assistant/message",
	"command/done",
	"command/run",
	"compaction/end",
	"compaction/prune",
	"compaction/start",
	"compaction/summary",
	"deliverables/presented",
	"developer/message",
	"feedback/message-delete",
	"feedback/message-put",
	"feedback/record",
	"goal/change",
	"hook/invoked",
	"hook/result",
	"image/offload",
	"job/registered",
	"job/settled",
	"llm/retry",
	"llm/retry-started",
	"model/selection",
	"permission/preset",
	"plan/mode",
	"request/context",
	"request/header",
	"sandbox/mode",
	"schedule/change",
	"session-log-deepseek/delivery-accepted",
	"session/end-seed",
	"session/title",
	"session/title-llm-request",
	"step/end",
	"step/start",
	"subagent/catalog",
	"subagent/descriptor",
	"subagent/model-selection-policy",
	"system/message",
	"team/member",
	"team/message/delivered",
	"team/message/queued",
	"team/mode",
	"team/task",
	"todo/write",
	"tool-workflow/agent-end",
	"tool-workflow/agent-start",
	"tool-workflow/run-end",
	"tool-workflow/run-start",
	"tool/call",
	"tool/ptc-dispatch",
	"tool/ptc-dispatch-start",
	"tool/result",
	"turn/end",
	"turn/start",
	"user/message",
	"web/deepseek-search-llm-request",
	"working-directory/change",
	"workspace/changes"
]);
/** Event types whose model-visible effects require an explicit pure interpreter. */
const MESSAGE_PROJECTION_EVENT_TYPES = /* @__PURE__ */ new Set(["image/offload"]);
/**
* Surface layer on top of the session event log: an ordered view of events
* that produce LLM messages. The append-only log remains the source of truth.
*
* Browser-safe: web clients consume this subpath export, so it must stay free
* of `node:` imports (they break the vite bundle).
*
* @module @deepseek-ai/dsh-session/surface
*/
/** Runtime counterpart of the message-producing event union. */
const SURFACE_EVENT_TYPES = /* @__PURE__ */ new Set([
	"system/message",
	"developer/message",
	"user/message",
	"assistant/message",
	"tool/result"
]);
/**
* Whether an event type can join the model-visible surface.
* @param type - event type to test.
* @returns true for one of the message-producing event types.
*/
function isSurfaceEligibleType(type) {
	return SURFACE_EVENT_TYPES.has(type);
}
/**
* Narrow an event to a surface-eligible event carrying its required marker.
* @param event - event to test.
* @returns true when both the type and marker identify a surface event.
*/
function isSurfaceEvent(event) {
	if (!SURFACE_EVENT_TYPES.has(event.type)) return false;
	return event.surfaceOp !== void 0;
}
/**
* Narrow an event to a surface replacement: a node that shadowed an existing
* surface range instead of appending to the tail. The counterpart of
* {@link isAppendSurfaceEvent} over the two {@link SurfaceOp} variants.
* @param event - event to test.
* @returns true when the event replaced a surface range.
*/
function isReplacementSurfaceEvent(event) {
	return isSurfaceEvent(event) && event.surfaceOp !== "append";
}
/**
* Project a single event into the LLM message it derives to, or null when it
* produces none — a non-surface event (attempt, boundary, log-only record) or an
* empty-content system, developer, or assistant message. A caller
* reconstructing model input supplies the same prefix's `projectedMessages`
* from {@link foldSurface}; without that map this function reads original
* event content. Session instance methods apply the live projection. Messages
* are immutable and unchanged content retains its durable identity.
* @param event - the event to project.
* @param projectedMessages - message projections from the same log prefix's surface fold.
* @returns the derived message, or null when the event produces none.
*/
function deriveEventMessage(event, projectedMessages) {
	const projected = projectedMessages?.get(event.seq);
	if (projected !== void 0) return projected;
	switch (event.type) {
		case "user/message": return event.data;
		case "system/message":
		case "developer/message":
		case "assistant/message":
			if (event.data.message.content.length === 0) return null;
			return event.data.message;
		case "tool/result": return event.data.message;
		default: return null;
	}
}
/** Whether a payload field is a JSON object rather than an array or scalar. */
function isRecord(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
/**
* Reject noncanonical request-header fields, developer roles/content, and contradictory tool failure metadata.
* This does not validate complete event payloads or embedded provider streams.
* @param event - event whose locally related payload fields are inspected.
* @param subject - event location to include in validation errors.
* @throws when request-header fields, developer roles/content, or tool failure metadata are invalid.
*/
function validateSessionEventData(event, subject) {
	const data = event.data;
	if (SURFACE_EVENT_TYPES.has(event.type) && isRecord(data)) {
		const message = event.type === "user/message" ? data : data["message"];
		if (isRecord(message)) {
			if (event.type === "developer/message" !== (message["role"] === "developer")) throw new Error(`${subject} developer/message and developer role must occur together`);
			if (message["role"] !== "developer" && Array.isArray(message["content"]) && message["content"].some((block) => isRecord(block) && (block["type"] === "tool-addition" || block["type"] === "tool-removal"))) throw new Error(`${subject} tool-change blocks require developer role`);
			if (event.type === "developer/message" && Array.isArray(message["content"])) {
				let hasAdditions = false;
				for (const block of message["content"]) {
					if (!isRecord(block) || block["type"] !== "tool-addition" && block["type"] !== "tool-removal") continue;
					if (typeof block["toolName"] !== "string" || block["toolName"].length === 0) throw new Error(`${subject} ${block["type"]} requires a nonempty toolName`);
					if (block["type"] === "tool-addition") {
						hasAdditions = true;
						if (Object.hasOwn(block, "tool")) throw new Error(`${subject} tool-addition must omit inline tool definitions`);
					}
				}
				if (hasAdditions ? !isEventSeq(data["headerSeq"]) : Object.hasOwn(data, "headerSeq")) throw new Error(`${subject} requires headerSeq exactly when tool additions are present`);
			}
		}
	}
	if (event.type === "request/header") {
		if (!isRecord(data)) throw new Error(`${subject} data must be an object`);
		const header = data["header"];
		if (!isRecord(header)) throw new Error(`${subject} header must be an object`);
		if (Object.hasOwn(header, "system")) throw new Error(`${subject} must omit header.system; use system/message`);
		if (Array.isArray(header["tools"]) && header["tools"].length === 0) throw new Error(`${subject} must omit empty tools`);
		const defaults = header["adapterDefaults"];
		if (isRecord(defaults) && Object.keys(defaults).length === 0) throw new Error(`${subject} must omit empty adapterDefaults`);
	} else if (event.type === "tool/result") {
		if (!isRecord(data)) throw new Error(`${subject} data must be an object`);
		if (data["error"] === void 0) return;
		const message = data["message"];
		if (!isRecord(message) || message["isError"] !== true) throw new Error(`${subject} error requires message.isError === true`);
	}
}
/** Create an empty surface fold state. */
function createFoldState() {
	return {
		nodes: [],
		replaceGeneration: 0,
		contentGeneration: 0,
		projectedMessages: /* @__PURE__ */ new Map(),
		projections: /* @__PURE__ */ new Set()
	};
}
/** Whether a runtime value is a non-negative safe event sequence. */
function isEventSeq(value) {
	return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && !Object.is(value, -0);
}
/** Whether a runtime value is the exact positional-replacement shape. */
function isReplaceOp(value) {
	const op = value;
	return Object.keys(op).length === 3 && Object.hasOwn(op, "op") && Object.hasOwn(op, "startSeq") && Object.hasOwn(op, "endSeq") && op["op"] === "replace" && isEventSeq(op["startSeq"]) && isEventSeq(op["endSeq"]);
}
/** Validate event-local surface eligibility and return its operation. */
function surfaceOpOf(event) {
	const raw = event;
	if (!isSurfaceEligibleType(event.type)) {
		if (!KNOWN_SESSION_EVENT_TYPES.has(event.type) && event.ignorable === true) return;
		if (raw.surfaceOp !== void 0) throw new Error(`session event "${event.type}" is not surface-eligible and cannot carry surfaceOp`);
		if (raw.sourceEventSeqs !== void 0) throw new Error(`session event "${event.type}" is not surface-eligible and cannot carry sourceEventSeqs`);
		return;
	}
	const op = raw.surfaceOp;
	if (op === void 0) throw new Error(`session event "${event.type}" is surface-eligible and requires a surfaceOp marker`);
	if (op === "append") return op;
	if (op === null || typeof op !== "object" || Array.isArray(op)) throw new Error(`session event "${event.type}" carries an invalid surfaceOp`);
	if (!isReplaceOp(op)) throw new Error(`session event "${event.type}" carries an invalid replace surfaceOp`);
	return op;
}
/** Validate cited source-event seqs against prior log entries and the replacement range. */
function assertSourceEventReferences(event, shadowedSeqs) {
	const raw = event.sourceEventSeqs;
	if (event.type === "assistant/message" && raw !== void 0) throw new Error("assistant/message embeds its source stream and cannot carry sourceEventSeqs");
	const sources = /* @__PURE__ */ new Set();
	if (raw !== void 0) {
		if (!Array.isArray(raw)) throw new Error(`sourceEventSeqs on event at seq ${event.seq} must be an array when present`);
		if (raw.length === 0) throw new Error("sourceEventSeqs must not be empty");
		let nonEarlierSource;
		for (const source of raw) {
			if (!isEventSeq(source)) throw new Error(`session event "${event.type}" sourceEventSeqs must densely contain non-negative safe integers`);
			sources.add(source);
			if (nonEarlierSource === void 0 && source >= event.seq) nonEarlierSource = source;
		}
		if (sources.size !== raw.length) throw new Error("sourceEventSeqs must not contain duplicates");
		if (nonEarlierSource !== void 0) throw new Error(`sourceEventSeqs must reference earlier events: ${nonEarlierSource} >= current seq ${event.seq}`);
	}
	const missing = shadowedSeqs.filter((seq) => !sources.has(seq));
	if (missing.length > 0) throw new Error(`surface replace: sourceEventSeqs must include every shadowed surface node; missing ${missing.join(", ")}`);
}
/** Resolve tool additions against their immutable historical request header. */
function assertDeveloperHeader(event, read) {
	if (event.type !== "developer/message") return;
	validateSessionEventData(event, `developer/message at seq ${event.seq}`);
	if (event.data.headerSeq === void 0) return;
	const headerSeq = event.data.headerSeq;
	const headerEvent = read(headerSeq);
	if (headerSeq >= event.seq || headerEvent?.type !== "request/header") throw new Error("developer/message headerSeq must reference an earlier request/header");
	for (const block of event.data.message.content) {
		if (block.type !== "tool-addition") continue;
		const definitions = headerEvent.data.header.tools?.filter((tool) => tool.name === block.toolName) ?? [];
		if (definitions.length !== 1) throw new Error(`developer/message tool-addition "${block.toolName}" must name exactly one tool in headerSeq ${headerSeq}`);
		const definition = definitions[0];
		if (typeof definition.description !== "string" || !isRecord(definition.parameters)) throw new Error(`developer/message tool-addition "${block.toolName}" requires a complete tool definition in headerSeq ${headerSeq}`);
		if (Object.hasOwn(definition, "deferLoading") && definition.deferLoading !== true) throw new Error("developer/message referenced tool deferLoading must be true when present");
	}
}
/**
* Validate one event's surface metadata without checking membership in a log or surface.
* @param event - event whose marker and source sequence values are inspected.
* Unknown ignorable records retain opaque metadata and never change the surface.
* @returns the validated operation, or undefined for a log-only or unknown ignorable event.
* @throws when metadata violates event-local eligibility, marker, or source-sequence rules.
*/
function validateSurfaceMetadata(event) {
	const op = surfaceOpOf(event);
	if (op !== void 0 && op !== "append" && (op.startSeq >= event.seq || op.endSeq >= event.seq)) throw new Error(`surface replace at seq ${event.seq}: startSeq and endSeq must reference earlier events`);
	if (op !== void 0) assertSourceEventReferences(event, []);
	return op;
}
/** Locate one replacement range without mutating the current fold state. */
function replacementRange(state, op) {
	const startIdx = state.nodes.indexOf(op.startSeq);
	if (startIdx === -1) throw new Error(`surface replace: start seq ${op.startSeq} not found in surface`);
	const endIdx = state.nodes.indexOf(op.endSeq);
	if (endIdx === -1) throw new Error(`surface replace: end seq ${op.endSeq} not found in surface`);
	if (startIdx > endIdx) throw new Error(`surface replace: start seq ${op.startSeq} (index ${startIdx}) is after end seq ${op.endSeq} (index ${endIdx})`);
	return {
		startIdx,
		endIdx,
		shadowedSeqs: state.nodes.slice(startIdx, endIdx + 1)
	};
}
/**
* Deep structural equality over the session-event JSON value domain
* (null/boolean/number/string, arrays, plain objects). Replaces
* `node:util`'s isDeepStrictEqual to keep this module browser-safe.
*/
function isDeepEqualJson(a, b) {
	if (a === b) return true;
	if (Array.isArray(a) || Array.isArray(b)) {
		if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
		return a.every((item, i) => isDeepEqualJson(item, b[i]));
	}
	if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
	const aKeys = Object.keys(a);
	const bRecord = b;
	if (aKeys.length !== Object.keys(b).length) return false;
	return aKeys.every((key) => Object.hasOwn(b, key) && isDeepEqualJson(a[key], bRecord[key]));
}
/** Restrict a tool-result replacement to one current result's content. */
function assertToolResultRewrite(event, shadowedSeqs, read) {
	if (event.type !== "tool/result") return;
	if (shadowedSeqs.length !== 1) throw new Error("tool/result surface replacement must rewrite exactly one current node");
	for (const originalSeq of shadowedSeqs) {
		const original = read(originalSeq);
		if (original?.type !== "tool/result") throw new Error("tool/result surface replacement must target a current tool/result");
		const originalRest = { ...original.data };
		const replacementRest = { ...event.data };
		originalRest["message"] = {
			...original.data.message,
			content: null
		};
		replacementRest["message"] = {
			...event.data.message,
			content: null
		};
		if (!isDeepEqualJson(originalRest, replacementRest)) throw new Error("tool/result surface replacement may change only content");
	}
}
/**
* Protect the system prompt at surface node 0. A replacement covering node 0
* while that node is a `system/message` must itself be a `system/message` over
* exactly that node; later system nodes carry no protection and a compaction
* range may shadow them.
*/
function assertSystemHeadRewrite(event, state, startIdx, shadowedSeqs, read) {
	if (startIdx !== 0) return;
	if (read(state.nodes[0])?.type !== "system/message") return;
	if (event.type !== "system/message" || shadowedSeqs.length !== 1) throw new Error("surface replace: node 0 holds the system prompt and may be rewritten only by a system/message over exactly that node");
}
/** Validate one event at its replay boundary and prepare its atomic fold transition. */
function planSurfaceEvent(state, event, expectedSeq, events, baseSeq, projections, candidates) {
	if (event.seq !== expectedSeq) throw new Error(`session event seq ${event.seq} is not contiguous; expected ${expectedSeq}`);
	const surfaceOp = validateSurfaceMetadata(event);
	const read = (seq) => {
		const index = seq - baseSeq;
		return index < events.length ? events[index] : candidates?.[index - events.length];
	};
	assertDeveloperHeader(event, read);
	const projection = projections.find((item) => item.type === event.type);
	if (projection !== void 0) {
		let projectionEvents;
		return {
			kind: "project",
			projection,
			messages: projection.project(event, {
				nodes: state.nodes,
				get events() {
					return candidates === void 0 ? events : projectionEvents ??= [...events, ...candidates];
				},
				baseSeq,
				messages: state.projectedMessages
			})
		};
	}
	if (MESSAGE_PROJECTION_EVENT_TYPES.has(event.type)) throw new Error(`session event "${event.type}" requires a message projection; load its owning plugin or supply its projection definition`);
	if (surfaceOp === void 0) return;
	if (surfaceOp === "append") return {
		kind: "append",
		seq: event.seq
	};
	const range = replacementRange(state, surfaceOp);
	assertSourceEventReferences(event, range.shadowedSeqs);
	assertToolResultRewrite(event, range.shadowedSeqs, read);
	assertSystemHeadRewrite(event, state, range.startIdx, range.shadowedSeqs, read);
	return {
		kind: "replace",
		seq: event.seq,
		start: surfaceOp.startSeq,
		end: surfaceOp.endSeq,
		...range
	};
}
/** Apply one event and return replacement metadata only when one occurred. */
function applySurfaceEvent(state, event, expectedSeq, events, baseSeq, projections) {
	return applySurfacePlan(state, planSurfaceEvent(state, event, expectedSeq, events, baseSeq, projections));
}
/** Commit one previously validated surface transition. */
function applySurfacePlan(state, plan) {
	if (plan?.kind === "append") state.nodes.push(plan.seq);
	else if (plan?.kind === "replace") {
		state.nodes.splice(plan.startIdx, plan.endIdx - plan.startIdx + 1, plan.seq);
		state.replaceGeneration += 1;
		state.contentGeneration += 1;
	} else if (plan?.kind === "project") {
		for (const [seq, message] of plan.messages) state.projectedMessages.set(seq, message);
		state.projections.add(plan.projection);
		state.contentGeneration += 1;
	}
	if (plan?.kind !== "replace") return;
	return {
		seq: plan.seq,
		start: plan.start,
		end: plan.end,
		shadowedSeqs: plan.shadowedSeqs
	};
}
/** Incremental ordered surface view and append-boundary validator. */
var SurfaceManager = class {
	log;
	baseSeq;
	projections;
	/** Shared transition state; replacement history is not retained. */
	_state = createFoldState();
	/** Last processed absolute seq. */
	_lastProcessedSeq;
	/** Candidate already validated by `validateNext`, pending exact log admission. */
	_pendingPlan;
	/**
	* @param log - Contiguous complete log or loaded event window.
	* @param baseSeq - Absolute sequence of the window's first event.
	* @param projections - live borrowed definitions; removing a used definition invalidates further reads.
	*/
	constructor(log, baseSeq = SessionLogOffset(0), projections = []) {
		this.log = log;
		this.baseSeq = baseSeq;
		this.projections = projections;
		this._lastProcessedSeq = baseSeq === 0 ? -1 : SessionSeq(baseSeq - 1);
	}
	/**
	* Validate the next candidate without mutating the committed surface.
	* @param event - candidate event that has not entered the log yet.
	*/
	validateNext(event) {
		this._assertProjections();
		if (this._lastProcessedSeq < this.baseSeq + this.log.length - 1) this._processDelta();
		const expectedSeq = SessionSeq(this.baseSeq + this.log.length);
		this._pendingPlan = {
			event,
			expectedSeq,
			plan: planSurfaceEvent(this._state, event, expectedSeq, this.log, this.baseSeq, this.projections)
		};
	}
	/**
	* Validate consecutive candidates against an isolated surface fold.
	* @param events - candidates immediately following the committed log.
	* @returns a callback adopting the validated fold after all candidates enter the log.
	*/
	prepareBatch(events) {
		this._assertProjections();
		if (this._lastProcessedSeq < this.baseSeq + this.log.length - 1) this._processDelta();
		const lastProcessedSeq = SessionSeq(this.baseSeq + this.log.length + events.length - 1);
		if (events.every((event) => (event.surfaceOp === void 0 || event.surfaceOp === "append") && !this.projections.some((projection) => projection.type === event.type))) {
			const plans = events.map((event, index) => planSurfaceEvent(this._state, event, SessionSeq(this.baseSeq + this.log.length + index), this.log, this.baseSeq, this.projections, events));
			return () => {
				for (const plan of plans) applySurfacePlan(this._state, plan);
				this._lastProcessedSeq = lastProcessedSeq;
				this._pendingPlan = void 0;
			};
		}
		const state = {
			...this._state,
			nodes: [...this._state.nodes],
			projectedMessages: new Map(this._state.projectedMessages),
			projections: new Set(this._state.projections)
		};
		const plans = events.map((event, index) => {
			const plan = planSurfaceEvent(state, event, SessionSeq(this.baseSeq + this.log.length + index), this.log, this.baseSeq, this.projections, events);
			applySurfacePlan(state, plan);
			return plan;
		});
		return () => {
			for (const plan of plans) applySurfacePlan(this._state, plan);
			this._lastProcessedSeq = lastProcessedSeq;
			this._pendingPlan = void 0;
		};
	}
	/** Monotonic count of folded positional replacements. */
	get replaceGeneration() {
		this._assertProjections();
		if (this._lastProcessedSeq < this.baseSeq + this.log.length - 1) this._processDelta();
		return this._state.replaceGeneration;
	}
	/** Monotonic count of committed changes to existing model-visible content. */
	get contentGeneration() {
		this._assertProjections();
		if (this._lastProcessedSeq < this.baseSeq + this.log.length - 1) this._processDelta();
		return this._state.contentGeneration;
	}
	/**
	* Project one message with every committed message projection applied.
	* @param event - message-producing or log-only event.
	* @returns its immutable projected message, or null when it produces none.
	*/
	deriveEventMessage(event) {
		this._assertProjections();
		if (this._lastProcessedSeq < this.baseSeq + this.log.length - 1) this._processDelta();
		return deriveEventMessage(event, this._state.projectedMessages);
	}
	/** Surface event sequences in model-visible order. */
	get nodes() {
		this._assertProjections();
		if (this._lastProcessedSeq < this.baseSeq + this.log.length - 1) this._processDelta();
		return this._state.nodes;
	}
	/** Fold events appended since the previous access. */
	_processDelta() {
		const tailSeq = this.baseSeq + this.log.length - 1;
		for (let seq = this._lastProcessedSeq + 1; seq <= tailSeq; seq++) {
			const index = seq - this.baseSeq;
			const event = this.log[index];
			const pending = this._pendingPlan;
			if (pending?.event === event && pending.expectedSeq === seq) applySurfacePlan(this._state, pending.plan);
			else applySurfaceEvent(this._state, event, SessionSeq(seq), this.log, this.baseSeq, this.projections);
			if (pending !== void 0 && pending.expectedSeq <= seq) this._pendingPlan = void 0;
			this._lastProcessedSeq = SessionSeq(seq);
		}
	}
	/** Cached messages cannot outlive the definitions that interpreted their log. */
	_assertProjections() {
		const candidate = this._pendingPlan;
		const pending = candidate !== void 0 && this.log[candidate.expectedSeq - this.baseSeq] === candidate.event ? candidate.plan : void 0;
		const required = pending?.kind === "project" ? [...this._state.projections, pending.projection] : this._state.projections;
		for (const projection of required) if (!this.projections.includes(projection)) throw new Error(`session message projection "${projection.type}" was removed or replaced; restore the session with its owning plugin`);
	}
};
/**
* Request-header reconstruction utilities over full `request/header` session
* events. Anyone holding a session log reconstructs the {@link EpochHeader}
* any request was built under by taking the latest canonical snapshot; the
* loop uses the same equality helper to avoid logging unchanged headers.
*
* @module dsh-session/request-header
*/
/**
* Normalize a header to canonical form: an empty tool list becomes an absent
* field, matching how requests are built. Logging, folding, and comparison use
* this one representation.
* @param header - the header to normalize (not mutated).
* @returns the canonical header.
*/
function canonicalHeader(header) {
	const adapterDefaults = header.adapterDefaults;
	return {
		config: header.config,
		...adapterDefaults?.reasoningEffort === true || adapterDefaults?.maxTokens === true ? { adapterDefaults } : {},
		...header.tools !== void 0 && header.tools.length > 0 ? { tools: header.tools } : {}
	};
}
/** Canonical JSON equality for tool schemas assembled through the same path. */
function sameSchema(a, b) {
	return JSON.stringify(a) === JSON.stringify(b);
}
/**
* Field-wise equality over canonical headers. Tool schemas compare in order.
* @param a - one canonical header.
* @param b - the other.
* @returns whether config, adapter defaults, and tools all match.
*/
function headerEquals(a, b) {
	if (!callConfigEquals(a.config, b.config) || a.adapterDefaults?.reasoningEffort !== b.adapterDefaults?.reasoningEffort || a.adapterDefaults?.maxTokens !== b.adapterDefaults?.maxTokens) return false;
	const at = a.tools ?? [];
	const bt = b.tools ?? [];
	return at.length === bt.length && at.every((tool, i) => sameSchema(tool, bt[i]));
}
/**
* Fold the header events of a log (or any prefix) into the
* {@link EpochHeader} in force after the last snapshot. Non-header events are
* skipped. This is the pure offline reconstruction path; the live session
* tracks the same fold incrementally.
* @param events - session events in log order.
* @param from - a previously folded state to continue from.
* @returns the latest canonical header, or undefined when none exists yet.
*/
function foldRequestHeader(events, from) {
	let state = from;
	for (const event of events) if (event.type === "request/header") state = canonicalHeader(event.data.header);
	return state;
}
/** Stateful reconstruction of historical tool definitions for request projection. */
/** Folds committed headers and developer messages independently of model capability. */
var ToolHistoryProjection = class {
	/** Historical declarations indexed by the header sequence referenced by additions. */
	headers = /* @__PURE__ */ new Map();
	/** Definitions retained in the current declaration series, including removed tools. */
	declared = /* @__PURE__ */ new Map();
	/** Active definitions from the latest request header. */
	active = [];
	/** Active names reconstructed from the baseline and recorded updates. */
	available = /* @__PURE__ */ new Set();
	/** Header that starts the current declaration series; absent before the first header. */
	baselineSeq;
	/** Immutable request snapshot of the current baseline and resolved updates. */
	history = deepFreeze({
		tools: [],
		updates: []
	});
	/**
	* Consume the next committed event in log order.
	* @param event - a session event, including inherited events during restoration.
	*/
	apply(event) {
		if (event.type === "request/header") {
			const tools = event.data.header.tools ?? [];
			this.headers.set(event.seq, tools);
			const redeclared = tools.some((tool) => {
				const before = this.declared.get(tool.name);
				return before !== void 0 && JSON.stringify(before) !== JSON.stringify(tool);
			});
			if (this.baselineSeq === void 0 || event.data.reason === "series" || event.data.startsSeries || redeclared) {
				this.baselineSeq = event.seq;
				this.declared = new Map(tools.map((tool) => [tool.name, tool]));
				this.history = deepFreeze({
					tools,
					updates: []
				});
				this.available = new Set(tools.map((tool) => tool.name));
			}
			this.active = tools;
		} else if (event.type === "developer/message") {
			const { message, headerSeq } = event.data;
			const definitions = headerSeq === void 0 ? [] : this.headers.get(headerSeq);
			const additions = message.content.flatMap((block) => {
				if (block.type !== "tool-addition") return [];
				const tool = definitions?.find((tool) => tool.name === block.toolName);
				if (tool === void 0) throw new Error(`tool history: missing definition for ${block.toolName}`);
				return [tool];
			});
			for (const tool of additions) this.declared.set(tool.name, tool);
			for (const block of message.content) if (block.type === "tool-addition") this.available.add(block.toolName);
			else if (block.type === "tool-removal") this.available.delete(block.toolName);
			this.history = deepFreeze({
				tools: this.history.tools,
				updates: [...this.history.updates, {
					messageId: message.id,
					additions
				}]
			});
		}
	}
	/**
	* Read an immutable snapshot; subsequent events do not mutate it.
	* @returns initial declarations and historically resolved additions for the current series.
	*/
	snapshot() {
		if (this.active.length !== this.available.size || this.active.some((tool) => !this.available.has(tool.name))) return deepFreeze({
			tools: this.active,
			updates: []
		});
		return this.history;
	}
};
/**
* Pending tool-result recovery shared by failed live steps, interrupted logs,
* and fork seeds. Tail repair preserves closed steps and supplies only missing
* tool results and lifecycle boundaries, with cause-specific retry guidance.
* @module @deepseek-ai/dsh-session/repair
*/
/** Recovery code for an assistant tool request that never reached a recorded call start. */
const TOOL_NOT_STARTED = "TOOL_NOT_STARTED";
/** Recovery code for a recorded tool call whose completed outcome was not durably recorded. */
const TOOL_OUTCOME_UNKNOWN = "TOOL_OUTCOME_UNKNOWN";
/** Model-visible wording of the synthetic error tool results, keyed by cause. */
const CLOSER_TEXT = {
	interrupted: {
		started: "The tool call was interrupted after it was recorded, but no result was durably recorded. Its outcome is unknown. Decide whether to retry from the tool semantics: retry only if the operation is read-only or idempotent; if it may have side effects, first verify external state or ask the user. Do not retry blindly.",
		notStarted: "The tool call was interrupted before the Harness recorded it as started. Retry it if it is still needed."
	},
	forked: {
		started: "The history inherited by this branch records this tool call starting but does not include its result. The parent session may have completed it after the fork point. Decide whether to retry from the tool semantics: retry only if the operation is read-only or idempotent; if it may have side effects, first verify external state or ask the user. Do not retry blindly.",
		notStarted: "The history inherited by this branch has no record of this tool call starting. The parent session may have executed it after the fork point. Decide whether to retry from the tool semantics: retry only if the operation is read-only or idempotent; if it may have side effects, first verify external state or ask the user. Do not retry blindly."
	}
};
/**
* Return deterministic synthetic events that close an open tail turn. Unmatched
* calls receive error results first, followed by an open `step/end` and a
* cause-specific `turn/end`; sequences continue the log and timestamps reuse the
* last real event. A balanced or empty log returns no events.
*
* @param events - the loaded durable log to scan (a valid committed prefix, possibly with a crash tail).
* @param cause - the owning close operation: selects result wording and the turn-ending reason.
* @returns the synthetic closer events to append after `events`, in order; empty when the log is already balanced.
*/
function openTurnClosers(events, cause) {
	let openTurn = null;
	let openStep = null;
	const recovery = new ToolCallRecovery(cause);
	for (const event of events) {
		recovery.observe(event);
		switch (event.type) {
			case "turn/start":
				openTurn = event.data.turn;
				openStep = null;
				break;
			case "turn/end":
				openTurn = null;
				openStep = null;
				break;
			case "step/start":
				openStep = event.data.step;
				break;
			case "step/end": openStep = null;
		}
	}
	const last = events.at(-1);
	if (openTurn === null || last === void 0) return [];
	const closers = recovery.results();
	let seq = last.seq + closers.length + 1;
	const time = last.time;
	if (openStep !== null) closers.push({
		type: "step/end",
		seq: SessionSeq(seq++),
		time,
		data: {
			turn: openTurn,
			step: openStep
		}
	});
	closers.push({
		type: "turn/end",
		seq: SessionSeq(seq++),
		time,
		data: {
			turn: openTurn,
			reason: { kind: cause.kind }
		}
	});
	return closers;
}
/**
* Track unanswered assistant tool requests from one Session's committed events.
* Observe from the start of the owned step or replay prefix, and recover before
* its step closes. This state retains pending identities, not event history.
*/
var ToolCallRecovery = class {
	cause;
	pendingCalls = /* @__PURE__ */ new Map();
	last;
	/** @param cause - defaults to interrupted live/crash recovery; fork-seed construction supplies its own cause. */
	constructor(cause = { kind: "interrupted" }) {
		this.cause = cause;
	}
	/**
	* Consume the next committed event; closed steps and turn boundaries discard pending requests.
	* @param event - the next event from the same Session, in sequence order.
	*/
	observe(event) {
		this.last = {
			seq: event.seq,
			time: event.time
		};
		switch (event.type) {
			case "turn/start":
			case "turn/end":
			case "step/end":
				this.pendingCalls.clear();
				break;
			case "assistant/message":
				for (const block of event.data.message.content) if (block.type === "tool-call") this.pendingCalls.set(block.id, {
					turn: event.data.turn,
					step: event.data.step
				});
				break;
			case "tool/call": {
				const entry = this.pendingCalls.get(event.data.callId);
				if (entry) entry.callSeq = event.seq;
				break;
			}
			case "tool/result": {
				const callId = event.data.message.source.callId;
				const entry = this.pendingCalls.get(callId);
				if (event.surfaceOp === "append" && entry !== void 0 && entry.turn === event.data.turn && entry.step === event.data.step) this.pendingCalls.delete(callId);
				break;
			}
		}
	}
	/**
	* Build conservative error results in assistant order without changing tracked state.
	* Sequences follow the latest observed event and timestamps reuse its time.
	* Callers commit the results and observe those commits before recovering again.
	* @returns pending tool-result events, empty when no request remains unanswered.
	*/
	results() {
		if (this.last === void 0) return [];
		let seq = this.last.seq + 1;
		const time = this.last.time;
		const results = [];
		const text = CLOSER_TEXT[this.cause.kind];
		for (const [callId, { turn, step, callSeq }] of this.pendingCalls) {
			const started = callSeq !== void 0;
			const message = deepFreeze({
				id: brandString(`${this.cause.kind}-tool-result-${callId}-${seq}`),
				role: "tool",
				toolCallId: callId,
				isError: true,
				source: {
					kind: "tool",
					callId
				},
				content: [{
					type: "text",
					text: started ? text.started : text.notStarted
				}]
			});
			results.push({
				type: "tool/result",
				seq: SessionSeq(seq++),
				time,
				data: {
					turn,
					step,
					message,
					error: started ? {
						name: "ToolOutcomeUnknownError",
						code: TOOL_OUTCOME_UNKNOWN
					} : {
						name: "ToolNotStartedError",
						code: TOOL_NOT_STARTED
					}
				},
				surfaceOp: "append",
				...started ? { sourceEventSeqs: [callSeq] } : {}
			});
		}
		return results;
	}
};
/**
* Crash-recovery entry point: synthetic closers that balance a persisted log
* whose tail turn was interrupted. Used by crash-recovery callers; fork
* seeds receive their `forked`-cause closers through `buildForkSeed` in
* `./fork.ts`.
*
* @param events - the persisted log to scan, possibly ending inside an open turn.
* @returns the synthetic `interrupted` closer events to append after `events`; empty when the log is already balanced.
*/
function interruptedTurnClosers(events) {
	return openTurnClosers(events, { kind: "interrupted" });
}
/**
* Fork seed construction over an exact source-event prefix.
* @module @deepseek-ai/dsh-session/fork
*/
/**
* Copy an inclusive event prefix, mark its inherited cut, and close its open tail with forked results
* and step/turn endings. Closed steps and turns are preserved unchanged.
* The caller validates that the boundary is an existing contiguous event seq;
* Session construction snapshots the borrowed events before publication.
*
* @param events - source log with contiguous seqs from zero.
* @param boundary - inclusive source event seq the child inherits through.
* @returns a new array retaining the source event objects, followed by synthetic
*   closers outside the inherited prefix counted by `inheritedEventCount`.
*/
function buildForkSeed(events, boundary) {
	const prefix = events.slice(0, boundary + 1);
	prefix.push({
		type: "session/end-seed",
		seq: SessionSeq(boundary + 1),
		time: events[boundary].time,
		data: { inherited: true }
	});
	return prefix.concat(openTurnClosers(prefix, { kind: "forked" }));
}
/**
* Ownership of one unpublished Session before registry publication.
* @module @deepseek-ai/dsh-session/preparation
*/
/**
* One exact unpublished Session and the provider state that keeps it usable.
* Disposal is synchronous and idempotent. Providers decide whether release
* returns the Session to a cache or discards it; publication may consume that
* state before disposal, making the callback a no-op.
*/
var SessionPreparation = class SessionPreparation {
	options;
	released = false;
	/** The exact Session to use for setup and publication. */
	session;
	constructor(session, options) {
		this.options = options;
		this.session = session;
	}
	/**
	* Wrap an unpublished Session in one preparation lifetime.
	* @param session - exact unpublished Session.
	* @param options - optional provider release behavior.
	* @returns a preparation disposed after publication or rollback.
	*/
	static create(session, options) {
		return new SessionPreparation(session, options ?? {});
	}
	/** Release provider state once when this preparation leaves its caller. */
	[Symbol.dispose]() {
		if (this.released) return;
		this.released = true;
		this.options.release?.();
	}
};
/**
* Event-sourced session service: append-only session log, in-memory store, and
* the derived LLM message history. Persistence is a plugin concern (subscribe
* to `session/event`, drain on `session/flush`).
*
* @module @deepseek-ai/dsh-session
*/
/** Validate and freeze one detached creation header in place. */
function validateSessionHeader(id, input) {
	if (input === null || typeof input !== "object" || Array.isArray(input)) throw new Error("session header is not a plain JSON record");
	const record = input;
	if (Object.hasOwn(record, "seedLength")) throw new Error("session header has invalid field \"seedLength\"");
	if (record.version !== 4) throw new Error(`session header version must be 4, got ${String(record.version)}`);
	if (record.id !== id) throw new Error(`session header id "${String(record.id)}" does not match session id "${id}"`);
	if (typeof record.createdAt !== "number" || !Number.isSafeInteger(record.createdAt) || record.createdAt < 0) throw new Error("session header createdAt must be a non-negative safe integer");
	if (record.cwd !== void 0) {
		if (typeof record.cwd !== "string") throw new Error("session header cwd must be a string");
		if (!isAbsolute(record.cwd)) throw new Error(`session header cwd must be an absolute path, got "${record.cwd}"`);
	}
	if (record.parentSession !== void 0 && typeof record.parentSession !== "string") throw new Error("session header parentSession must be a string");
	if (typeof record.isSeeded !== "boolean") throw new Error("session header isSeeded must be a boolean");
	if (record.origin !== void 0 && record.origin !== "subagent") throw new Error("session header origin must be \"subagent\"");
	if (record.delegationDepth !== void 0 && (typeof record.delegationDepth !== "number" || !Number.isSafeInteger(record.delegationDepth) || record.delegationDepth < 0)) throw new Error("session header delegationDepth must be a non-negative safe integer");
	if (record.agentPreset !== void 0 && typeof record.agentPreset !== "string") throw new Error("session header agentPreset must be a string");
	return deepFreeze(record);
}
/** Validate and freeze one exclusively owned persistence header in place. */
function validateRestoredSessionHeader(id, input) {
	if (input !== null && typeof input === "object" && !Array.isArray(input)) {
		const prototype = Reflect.getPrototypeOf(input);
		if (prototype !== Object.prototype && prototype !== null) throw new Error("session header is not a plain JSON record");
	}
	return validateSessionHeader(id, input);
}
/** Detach, validate, and freeze the creation metadata published by a session. */
function snapshotSessionHeader(id, source) {
	const snapshot = snapshotJsonValue(source === void 0 ? {
		version: 4,
		id,
		createdAt: Date.now(),
		isSeeded: false
	} : source);
	if (snapshot === void 0) throw new Error("session header is not losslessly JSON-serializable");
	return validateSessionHeader(id, snapshot);
}
/** Validate the fixed event envelope after one-pass JSON materialization. */
function assertSessionEventEnvelope(value, index) {
	if (value === null || typeof value !== "object" || Array.isArray(value)) throw new Error(`seed event at index ${index} has an invalid event envelope`);
	const event = value;
	for (const key in event) switch (key) {
		case "type":
		case "seq":
		case "time":
		case "data":
		case "surfaceOp":
		case "sourceEventSeqs":
		case "ignorable": break;
		default: throw new Error(`seed event at index ${index} has an invalid event envelope`);
	}
	const type = event["type"];
	const seq = event["seq"];
	const time = event["time"];
	if (typeof type !== "string" || typeof seq !== "number" || !Number.isSafeInteger(seq) || seq < 0 || Object.is(seq, -0) || typeof time !== "number" || !Number.isSafeInteger(time) || event["data"] === void 0 || event["ignorable"] !== void 0 && event["ignorable"] !== true) throw new Error(`seed event at index ${index} has an invalid event envelope`);
	validateSessionEventData(event, `seed ${type} at index ${index}`);
	switch (type) {
		case "request/header":
		case "developer/message":
		case "system/message":
		case "user/message":
		case "assistant/attempt":
		case "assistant/message":
		case "tool/result": assertCurrentLlmShape(event, index);
	}
}
/** Reject obsolete request headers and malformed messages at the seed/load boundary. */
function assertCurrentLlmShape(event, index) {
	const data = event["data"];
	const record = typeof data === "object" && data !== null ? data : void 0;
	if (event["type"] === "request/header") {
		const headerRecord = record?.["header"];
		const config = headerRecord["config"];
		if (!hasProviderModel(config)) throw new Error(`seed request/header at index ${index} lacks provider/model`);
		const configRecord = config;
		const reasoningEffort = configRecord["reasoningEffort"];
		if (reasoningEffort !== void 0 && (typeof reasoningEffort !== "string" || reasoningEffort.length === 0)) throw new Error(`seed request/header at index ${index} has an invalid reasoningEffort`);
		assertAdapterDefaults(headerRecord["adapterDefaults"], configRecord, index);
		const reason = record?.["reason"];
		if (reason !== "initial" && reason !== "resume" && reason !== "change" && reason !== "series") throw new Error(`seed request/header at index ${index} has an invalid reason`);
		if (record?.["startsSeries"] !== void 0 && record["startsSeries"] !== true) throw new Error(`seed request/header at index ${index} has an invalid startsSeries marker`);
	}
	const type = event["type"];
	if (type === "assistant/attempt") {
		assertAssistantSettlementShape(record, type, index);
		return;
	}
	if (!isMessageEventType(type)) return;
	assertMessageEventShape(event, `seed ${type} at index ${index}`);
	if (type === "assistant/message") assertAssistantSettlementShape(record, type, index);
}
/** Validate fields used directly by restored Session lifecycle logic without replaying the embedded stream. */
function assertAssistantSettlementShape(data, type, index) {
	const turn = data?.["turn"];
	const step = data?.["step"];
	if (typeof turn !== "number" || !Number.isSafeInteger(turn) || turn < 0 || Object.is(turn, -0) || typeof step !== "number" || !Number.isSafeInteger(step) || step < 0 || Object.is(step, -0) || !Array.isArray(data?.["stream"])) throw new Error(`seed ${type} at index ${index} has invalid settlement fields`);
}
const allowedAdapterKeys = /* @__PURE__ */ new Set(["reasoningEffort", "maxTokens"]);
/** Validate adapter-default markers imported from a durable request header. */
function assertAdapterDefaults(value, config, index) {
	if (value === void 0) return;
	if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error(`seed request/header at index ${index} has invalid adapterDefaults`);
	const defaults = value;
	if (Object.keys(defaults).some((key) => !allowedAdapterKeys.has(key)) || Object.values(defaults).some((marker) => marker !== true) || defaults["reasoningEffort"] === true && config["reasoningEffort"] === void 0 || defaults["maxTokens"] === true && config["maxTokens"] === void 0) throw new Error(`seed request/header at index ${index} has invalid adapterDefaults`);
}
/** The surface event types whose payload carries an identified message. */
function isMessageEventType(type) {
	return type === "developer/message" || type === "system/message" || type === "user/message" || type === "assistant/message" || type === "tool/result";
}
const MESSAGE_ROLE_BY_TYPE = {
	"system/message": "system",
	"developer/message": "developer",
	"user/message": "user",
	"assistant/message": "assistant",
	"tool/result": "tool"
};
/** Validate only the event-specific invariants needed to safely replay a message. */
function assertMessageEventShape(event, subject) {
	const type = event["type"];
	if (!isMessageEventType(type)) return;
	const data = event["data"];
	const record = typeof data === "object" && data !== null ? data : void 0;
	const message = type === "user/message" ? record : record?.["message"];
	if (typeof message !== "object" || message === null || typeof message["id"] !== "string" || message["id"] === "") throw new Error(`${subject} lacks an identified message`);
	const messageRecord = message;
	const expectedRole = MESSAGE_ROLE_BY_TYPE[type];
	if (messageRecord["role"] !== expectedRole) throw new Error(`${subject} message must have role "${expectedRole}"`);
	const source = messageRecord["source"];
	if (typeof source !== "object" || source === null || typeof source["kind"] !== "string" || source["kind"] === "") throw new Error(`${subject} message has invalid source`);
	if (!Array.isArray(messageRecord["content"])) throw new Error(`${subject} message has invalid content`);
	const sourceRecord = source;
	if (type === "system/message") {
		if (sourceRecord["kind"] !== "system-prompt") throw new Error(`${subject} message must have system-prompt source`);
		return;
	}
	if (type === "assistant/message") {
		if (sourceRecord["kind"] !== "model" || !hasProviderModel(sourceRecord)) throw new Error(`${subject} message must have model source`);
		return;
	}
	if (type !== "tool/result") return;
	if (sourceRecord["kind"] !== "tool" || typeof sourceRecord["callId"] !== "string" || sourceRecord["callId"] === "") throw new Error(`${subject} message must have tool source`);
	if (messageRecord["toolCallId"] !== sourceRecord["callId"]) throw new Error(`${subject} message has mismatched tool call ids`);
}
/** Whether an unknown value carries the current provider/model pair. */
function hasProviderModel(value) {
	if (typeof value !== "object" || value === null) return false;
	const pair = value;
	return typeof pair["provider"] === "string" && pair["provider"].length > 0 && typeof pair["model"] === "string" && pair["model"].length > 0;
}
/** Resolve one listener snapshot, including Cordis's internal dispatch checks. */
function collectSessionCallbacks(ctx, args) {
	return [...ctx.events.dispatch("emit", args)];
}
/** Invoke one resolved observe-only listener snapshot with per-listener containment. */
function invokeContainedSessionObservers(ctx, name, id, args, callbacks) {
	for (const callback of callbacks) try {
		const returned = callback(...args);
		Promise.resolve(returned).catch((error) => {
			ctx.logger.warn(`session "${id}": ${name} listener rejected: ${String(error)}`);
		});
	} catch (error) {
		ctx.logger.warn(`session "${id}": ${name} listener threw: ${String(error)}`);
	}
}
/** Store-owned Sessions retain a null entry while unentered; absent keys are independent. */
const attachments = /* @__PURE__ */ new WeakMap();
/**
* Grammar of a {@link PluginRecordType}: `plugin:` followed by
* slash-separated segments of lowercase letters, digits, `.`, `_`, and `-`,
* each segment starting with a letter or digit.
*/
const PLUGIN_RECORD_TYPE = /^plugin:[a-z0-9][a-z0-9._-]*(?:\/[a-z0-9][a-z0-9._-]*)*$/u;
/**
* Whether one event type name follows the plugin record grammar.
* @param type - an event type name.
* @returns whether the name is a {@link PluginRecordType}.
*/
function isPluginRecordType(type) {
	return PLUGIN_RECORD_TYPE.test(type);
}
/**
* Type one constructed plugin record as a log event after checking its type
* against the plugin record grammar. A restored Session already holds events
* whose types are outside `SessionEventMap` when they are marked ignorable;
* a plugin record is such an event.
* @param value - the frozen record envelope built by {@link Session}.
* @throws when the record type is outside the plugin record grammar.
*/
function assertPluginRecordEvent(value) {
	const { type } = value;
	if (!isPluginRecordType(type)) throw new Error(`plugin record type "${type}" must be "plugin:" followed by lowercase slash-separated segments`);
}
/** Copy live append inputs before sequence assignment. */
function snapshotAppend(type, data, opts, subject) {
	const surfaceOp = opts?.surfaceOp;
	const sourceEventSeqs = opts?.sourceEventSeqs;
	const dataSnapshot = snapshotJsonValue(data);
	if (dataSnapshot === void 0) throw new Error(`${subject} carries non-JSON-serializable data`);
	const surface = snapshotJsonValue({
		...sourceEventSeqs === void 0 ? {} : { sourceEventSeqs },
		...surfaceOp === void 0 ? {} : { surfaceOp }
	});
	if (surface === void 0) throw new Error(`${subject} carries non-JSON-serializable surface metadata`);
	return {
		type,
		data: dataSnapshot,
		surface
	};
}
/** Construct and validate one live event from detached inputs. */
function createAppendEvent(snapshot, seq) {
	const { type, data, surface } = snapshot;
	const event = deepFreeze({
		type,
		seq,
		time: Date.now(),
		data,
		...surface
	});
	validateSessionEventData(event, `session event "${type}" at seq ${seq}`);
	return event;
}
/**
* An event-sourced session: an append-only log of {@link SessionEvent}s.
*
* Plain class (not a Service) — create live instances via
* `ctx.sessions.create()` and detached instances via {@link create}.
* Seeding with an existing event log replays/forks a session.
* @typert object
*/
var Session = class Session {
	log = [];
	batchPublication;
	/** Single incremental owner of surface acceptance and projection state. */
	surfaceManager;
	/** The ordered surface over this session's event log. */
	get surface() {
		return this.surfaceManager;
	}
	/**
	* Detached, deep-frozen creation metadata (format version, cwd, lineage,
	* and whether fork history exists). Supplied by the store via `ctx.sessions.create()`. When a
	* `Session` is created without a store-owned header, a minimal header is
	* synthesized (stamped with the current {@link SESSION_FORMAT_VERSION}) so
	* `session.header` is always present. Kept out of the event log — it is a
	* storage concern, not replayable conversation state.
	*/
	header;
	/** Number of leading events inherited from this Session's fork parent. */
	inheritedEventCount;
	/** The session identity, derived from its durable header's single copy. */
	get id() {
		return this.header.id;
	}
	/**
	* The constructor seed length (0 without one), before any marker appended
	* during construction. Seed events never publish on `session/event`. A
	* marker appended before the store attaches occupies this seq without
	* publishing either; otherwise this seq is available for the next append.
	*
	* This in-process offset is not persisted. A fork seed can already contain
	* the child's inherited marker and synthetic closers, so its child-owned
	* history starts at {@link inheritedEventCount}, before this offset. A
	* resumed Session's seed contains its full stored log, while its inherited
	* count keeps the durable fork cut. Consumers needing complete canonical
	* history start at seq 0.
	*/
	firstLiveSeq;
	/**
	* First event produced for this object lifecycle. A new fork includes its
	* child-owned seed marker and closers; a restored Session starts after its
	* complete stored prefix. This in-process capture offset is not persisted.
	*/
	firstLifecycleSeq;
	/**
	* Create a detached session by validating and snapshotting borrowed seed
	* events and storage metadata.
	* @param id - session identity.
	* @param seed - optional borrowed replay or fork events.
	* @param header - optional borrowed storage metadata.
	* @param inheritedEventCount - exact fork-inherited prefix length for a seeded header.
	* @param projections - pure interpreters for plugin-owned message changes.
	* @returns a detached session.
	* @throws when a seed event requires a missing message interpreter or fails validation.
	*/
	static create(id, seed, header, inheritedEventCount, projections) {
		return new Session(id, seed, header, "snapshot", inheritedEventCount, projections);
	}
	/**
	* Restore a detached session by adopting an independently owned or deeply frozen seed.
	* Runtime-required event fields, event envelopes, sequence continuity, surface
	* transitions, and header fields are validated without copying or freezing events.
	* Embedded Assistant streams remain opaque until a stream consumer or storage
	* verifier reads them.
	* @param id - restored session identity.
	* @param seed - independently owned or deeply frozen events.
	* @param header - independently owned storage metadata.
	* @param inheritedEventCount - exact fork-inherited prefix length decoded from storage.
	* @param eventState - aliasing state carried from the operation that produced the seed.
	* @param projections - pure interpreters for plugin-owned message changes.
	* @returns a restored detached session.
	* @throws when a seed event requires a missing message interpreter or fails validation.
	*/
	static fromRestore(id, seed, header, inheritedEventCount, eventState, projections) {
		return new Session(id, seed, header, eventState, inheritedEventCount, projections);
	}
	constructor(id, seed, header, mode = "snapshot", suppliedInheritedEventCount, projections = []) {
		this.surfaceManager = new SurfaceManager(this.log, SessionLogOffset(0), projections);
		const restoredHeader = mode === "snapshot" ? void 0 : validateRestoredSessionHeader(id, header);
		if (seed !== void 0) for (const [index, source] of seed.entries()) {
			const snapshot = mode === "snapshot" ? snapshotJsonValue(source) : source;
			if (snapshot === void 0) throw new Error(`seed event at index ${index} is not losslessly JSON-serializable`);
			assertSessionEventEnvelope(snapshot, index);
			if (snapshot.seq !== index) throw new Error(`seed event at index ${index} has seq ${snapshot.seq} (expected ${index}); seed must be contiguous from 0`);
			try {
				this.surfaceManager.validateNext(snapshot);
			} catch (error) {
				throw new Error(`invalid seed event at index ${index}: ${error instanceof Error ? error.message : "invalid surface metadata"}`);
			}
			this.log.push(mode === "snapshot" ? deepFreeze(snapshot) : snapshot);
		}
		this.firstLiveSeq = SessionLogOffset(this.log.length);
		this.header = restoredHeader ?? snapshotSessionHeader(id, header);
		if (this.header.isSeeded && seed === void 0) throw new Error("seeded session requires an explicit constructor seed");
		if (this.header.isSeeded && suppliedInheritedEventCount === void 0) throw new Error("seeded session requires an inherited event count");
		const inheritedEventCount = SessionLogOffset(suppliedInheritedEventCount ?? 0);
		if (!this.header.isSeeded && inheritedEventCount !== 0) throw new Error("unseeded session inherited event count must be 0");
		if (inheritedEventCount > this.log.length) throw new Error("session inherited event count exceeds its event log");
		const seedMarker = this.log[inheritedEventCount];
		const markedSeed = seedMarker?.type === "session/end-seed" && seedMarker.data.inherited === true;
		if (mode === "snapshot" && this.header.isSeeded && inheritedEventCount !== this.log.length && !markedSeed) throw new Error("seeded session constructor seed must equal its inherited prefix or mark its inherited cut");
		if (markedSeed && this.log.slice(inheritedEventCount + 1).some((event) => event.type === "session/end-seed" && event.data.inherited === true)) throw new Error("session inherited event count must identify the final inherited marker");
		this.inheritedEventCount = inheritedEventCount;
		this.firstLifecycleSeq = mode === "snapshot" && this.header.isSeeded ? inheritedEventCount : this.firstLiveSeq;
		if (seed !== void 0 && mode === "snapshot" && this.header.isSeeded && !markedSeed) this.append("session/end-seed", { inherited: true });
		else if (seed !== void 0 && !(mode === "snapshot" && this.header.isSeeded) && this.log.at(-1)?.type !== "session/end-seed") this.append("session/end-seed", {});
	}
	/** Cached immutable full snapshot of the private append-only log. */
	eventsSnapshot;
	/**
	* Return the immutable event stored at one exact sequence number.
	* @deprecated Existing logic may remain unmigrated for now, but new calls are prohibited.
	* See the [Agent Note](../../../../.agents/notes/implemented/architecture/2026-09-09-deprecate-synchronous-session-event-reads.md).
	* @param seq - event sequence number.
	* @returns the accepted event, or undefined when the log does not contain it.
	*/
	eventAt(seq) {
		return this.log[seq];
	}
	/**
	* Materialize an immutable snapshot of a half-open event sequence range.
	* A full current snapshot is reused until the next append; every previously
	* returned snapshot remains stable after later appends.
	* @deprecated Existing logic may remain unmigrated for now, but new calls are prohibited.
	* See the [Agent Note](../../../../.agents/notes/implemented/architecture/2026-09-09-deprecate-synchronous-session-event-reads.md).
	* @param fromSeq - non-negative inclusive sequence number; defaults to the log start.
	* @param toSeqExclusive - non-negative exclusive sequence number; defaults to the current end.
	* @returns a frozen array of the selected deeply frozen events.
	*/
	snapshotEvents(fromSeq = SessionLogOffset(0), toSeqExclusive = this.seq) {
		if (fromSeq === 0 && toSeqExclusive === this.log.length) {
			this.eventsSnapshot ??= Object.freeze([...this.log]);
			return this.eventsSnapshot;
		}
		return Object.freeze(this.log.slice(fromSeq, toSeqExclusive));
	}
	/**
	* Return this Session's events after its fork-inherited prefix.
	* @deprecated Existing logic may remain unmigrated for now, but new calls are prohibited.
	* See the [Agent Note](../../../../.agents/notes/implemented/architecture/2026-09-09-deprecate-synchronous-session-event-reads.md).
	* @returns a fresh array containing child-owned events in log order.
	*/
	ownEvents() {
		return this.snapshotEvents(this.inheritedEventCount);
	}
	/**
	* Whether one existing event position is outside the fork-inherited prefix.
	* @param seq - event position in this Session.
	* @returns true when the event belongs to this Session rather than its parent.
	*/
	isOwnSeq(seq) {
		return seq >= this.inheritedEventCount && seq < this.seq;
	}
	/** The next event's sequence number — always the log length (the `seq = log.length` contiguity contract). */
	get seq() {
		return SessionLogOffset(this.log.length);
	}
	/** Current event while synchronously notifying a batch's observers. */
	get currentBatchPublication() {
		return this.batchPublication;
	}
	append(type, data, ...opts) {
		if (typeof type !== "string") return this.#appendEvents(type);
		this.publicationEntry();
		const snapshot = snapshotAppend(type, data, opts[0], `session event "${type}"`);
		const entry = this.publicationEntry();
		const event = createAppendEvent(snapshot, SessionSeq(this.log.length));
		this.commit(event, entry);
		return event;
	}
	/**
	* Validate and publish consecutive events together. Observers see the complete log.
	* @param inputs - event payloads and surface intents in commit order.
	* @returns immutable committed events in the same order.
	* @throws before changing the log if any candidate or synchronous dispatch validation fails.
	*/
	#appendEvents(inputs) {
		this.publicationEntry();
		if (inputs.length === 0) return [];
		const snapshots = Array.from({ length: inputs.length }, (_, index) => {
			const input = inputs.at(index);
			if (input === void 0) throw new Error(`session batch has an empty member at index ${index}`);
			const [type, data, surfaceOpts] = input;
			return snapshotAppend(type, data, surfaceOpts, `session batch member ${index} ("${type}")`);
		});
		const entry = this.publicationEntry();
		const startSeq = this.log.length;
		const events = snapshots.map((snapshot, index) => createAppendEvent(snapshot, SessionSeq(startSeq + index)));
		const acceptSurface = this.surfaceManager.prepareBatch(events);
		if (entry !== void 0) entry.appending = true;
		try {
			const publications = entry === void 0 ? [] : events.map((event) => {
				const args = [this, event];
				return {
					event,
					args,
					callbacks: collectSessionCallbacks(entry.emitCtx, [
						entry.carrier,
						"session/event",
						...args
					])
				};
			});
			for (const event of events) this.log.push(event);
			this.eventsSnapshot = void 0;
			acceptSurface();
			if (entry !== void 0) for (const { event, args, callbacks } of publications) {
				this.batchPublication = event;
				invokeContainedSessionObservers(entry.emitCtx, "session/event", entry.id, args, callbacks);
			}
		} finally {
			this.batchPublication = void 0;
			if (entry !== void 0) {
				entry.appending = false;
				if (entry.detachRequested) entry.detach();
			}
		}
		return events;
	}
	static {}
	/**
	* Commit one plugin record; {@link appendPluginRecord} is the only caller.
	* @param type - record type, checked against the plugin record grammar.
	* @param data - JSON payload, snapshotted before it enters the log.
	* @returns the record's sequence number.
	*/
	#appendRecord(type, data) {
		this.publicationEntry();
		const dataSnapshot = snapshotJsonValue(data);
		if (dataSnapshot === void 0) throw new Error(`plugin record "${type}" carries non-JSON-serializable data`);
		const entry = this.publicationEntry();
		const record = deepFreeze({
			type,
			seq: SessionSeq(this.log.length),
			time: Date.now(),
			data: dataSnapshot,
			ignorable: true
		});
		assertPluginRecordEvent(record);
		this.commit(record, entry);
		return record.seq;
	}
	/**
	* Require announced membership for store-owned Sessions and refuse reentrant publication.
	* @returns the current store attachment, or undefined for an independent Session.
	*/
	publicationEntry() {
		const entry = attachments.get(this);
		if (entry === null) throw new Error(`session "${this.id}" cannot append outside a SessionStore`);
		if (entry !== void 0 && entry.announcement !== "complete") throw new Error(`session "${this.id}" cannot append before session/created completes`);
		if (entry?.appending) throw new Error("session append cannot reenter while another append is being published");
		return entry;
	}
	/**
	* Accept one frozen candidate at the next sequence number, enter it into the
	* log, and notify `session/event` observers with per-listener containment.
	* @param event - the candidate built at the current log length.
	* @param entry - the attachment read before the candidate was built.
	*/
	commit(event, entry) {
		this.surfaceManager.validateNext(event);
		if (entry !== void 0) entry.appending = true;
		try {
			const callbackArgs = [this, event];
			const callbacks = entry === void 0 ? void 0 : collectSessionCallbacks(entry.emitCtx, [
				entry.carrier,
				"session/event",
				...callbackArgs
			]);
			this.log.push(event);
			this.eventsSnapshot = void 0;
			if (entry !== void 0 && callbacks !== void 0) invokeContainedSessionObservers(entry.emitCtx, "session/event", entry.id, callbackArgs, callbacks);
		} finally {
			if (entry !== void 0) {
				entry.appending = false;
				if (entry.detachRequested && entry.announcement !== "dispatching") entry.detach();
			}
		}
	}
	/** Cached fold of the request-header events — see {@link requestHeader}. */
	headerFold;
	/** Log position (events consumed) the header fold has reached. */
	headerFoldSeq = 0;
	/**
	* The {@link EpochHeader} in force after the log's last header event — the
	* header the NEXT request will be compared against — or undefined before
	* the first `request/header` snapshot. The live, incrementally-maintained
	* form of `foldRequestHeader(session.snapshotEvents())`: each header event is folded
	* once, when first seen, so a per-step read costs O(new events).
	* @returns the folded header, or undefined when no header event exists yet.
	*/
	requestHeader() {
		if (this.headerFoldSeq < this.log.length) {
			this.headerFold = deepFreeze(foldRequestHeader(this.log.slice(this.headerFoldSeq), this.headerFold));
			this.headerFoldSeq = this.log.length;
		}
		return this.headerFold;
	}
	/** Cached fold of `request/context` events. */
	contextFold;
	contextFoldSeq = 0;
	/**
	* Return the latest resolved route metadata, or `undefined` before the first
	* `request/context` event. Each event is folded once.
	* @returns the latest immutable route metadata.
	*/
	requestContext() {
		if (this.contextFoldSeq < this.log.length) {
			for (const event of this.log.slice(this.contextFoldSeq)) if (event.type === "request/context") this.contextFold = deepFreeze({ ...event.data });
			this.contextFoldSeq = this.log.length;
		}
		return this.contextFold;
	}
	/** Cached historical tool definitions and updates for request projection. */
	toolHistoryProjection = new ToolHistoryProjection();
	/** Index of the next committed event not yet consumed by the tool-history fold. */
	toolHistorySeq = 0;
	/**
	* Fold unseen committed events into capability-independent tool history.
	* Initial access reconstructs inherited history; later reads consume only new events.
	* @returns an immutable snapshot for LLM request projection, including historical addition definitions.
	*/
	toolHistory() {
		for (const event of this.log.slice(this.toolHistorySeq)) this.toolHistoryProjection.apply(event);
		this.toolHistorySeq = this.log.length;
		return this.toolHistoryProjection.snapshot();
	}
	/** The derived-message cache: frozen projections, extended per unseen node. */
	derived = [];
	/** Surface position (nodes projected) the cache has reached. */
	derivedNodes = 0;
	/** {@link SurfaceManager.contentGeneration} the cache was built under. */
	derivedGeneration = 0;
	/**
	* Derive the LLM message history by walking the ordered sequences of
	* message-producing events maintained by `surfaceOp` markers. The
	* surface is the single source of derived history: every message-producing
	* append records its `surfaceOp`, so a raw event with no marker (a chunk, a
	* turn boundary) is correctly absent, and a compaction `replace` deletes the
	* shadowed nodes from the derivation. The projection rules are
	* {@link deriveEventMessage}, with logged message projections applied
	* without changing node membership or message identity.
	*
	* CACHED: pure tail growth costs O(new nodes); a replacement or message projection
	* ({@link SessionSurface.contentGeneration}) rebuilds. The returned array is
	* a fresh snapshot per call (later appends never grow an array a caller
	* already holds); the `Message` objects in it are SHARED and **deep-frozen**.
	* Unchanged content reuses frozen event data; projected blocks are frozen
	* derived copies. Consumers cannot mutate the log through either form.
	* @returns a fresh array of the shared, frozen derived history.
	*/
	deriveMessages() {
		const surface = this.surface;
		const nodes = surface.nodes;
		const generation = surface.contentGeneration;
		if (generation !== this.derivedGeneration) {
			this.derived = [];
			this.derivedNodes = 0;
			this.derivedGeneration = generation;
		}
		for (const seq of nodes.slice(this.derivedNodes)) {
			const msg = this.deriveEventMessage(this.log[seq]);
			if (msg) this.derived.push(msg);
		}
		this.derivedNodes = nodes.length;
		return [...this.derived];
	}
	/**
	* Project one event with all committed message projections applied.
	* The original durable event remains unchanged.
	* @param event - the event to project.
	* @returns the derived message, or null when the event produces none.
	*/
	deriveEventMessage(event) {
		return this.surfaceManager.deriveEventMessage(event);
	}
};
/** Typed error for session fork rejections. */
var SessionForkError = class extends Error {
	code;
	constructor(message, code) {
		super(message);
		this.code = code;
		this.name = "SessionForkError";
	}
};
/**
* In-memory session store (`ctx.sessions`).
*
* Persistence is intentionally not implemented here — the agent lifecycle
* attaches a session-log writer to each published session's write handle;
* a session published outside that lifecycle persists nothing.
*/
var SessionStore = class extends Service {
	store = /* @__PURE__ */ new Map();
	counter = 0;
	projections = [];
	/** Borrowed definitions for detached replay; contributions live until their registering fibers unload. */
	get messageProjections() {
		return this.projections;
	}
	/**
	* Register one event interpreter for live creation, restore, and fork.
	* Disposing the contribution makes sessions that used it refuse further derivation.
	* @param projection - pure definition owned by the event's plugin.
	* @returns the fiber-owned disposer.
	* @throws when another definition already owns this event type.
	*/
	registerMessageProjection(projection) {
		if (this.projections.some((item) => item.type === projection.type)) throw new Error(`session message projection "${projection.type}" is already registered`);
		return this.ctx.effect(() => {
			this.projections.push(projection);
			return () => {
				this.projections.splice(this.projections.indexOf(projection), 1);
			};
		}, "sessions.registerMessageProjection()");
	}
	constructor(ctx) {
		super(ctx, "sessions");
		ctx.inject(["typert"], (typeCtx) => {
			typeCtx.typert.lookups.register("session", {
				parameter: "session",
				wire: "sessionId",
				resource: "session",
				hostTypeSymbol: "@deepseek-ai/dsh-session#Session",
				wireTypeSymbol: "@deepseek-ai/dsh-session/types#SessionId",
				resolve: (sessionId) => this.get(sessionId)
			});
		});
	}
	/**
	* Create a session owned by the calling fiber: disposing that fiber stops
	* event notification and removes the session from the store. `options.seed`
	* populates the session with a copy of those events (replay/fork);
	* `options.meta` attaches creation metadata (validated absolute `cwd`, seed
	* and parent lineage, and delegation depth) as the immutable
	* {@link SessionHeader} (the store fills `version`/`id`/`createdAt`).
	*
	* For an agent whose session must be torn down IN ORDER with its loop (so the
	* loop's final events are published before the store attachment ends), do NOT use this
	* — fold the session lifecycle into the agent's own effect via
	* {@link prepare} + {@link enter} + {@link announce} (see
	* `dsh-agent-loop`'s creation transaction).
	*
	* @param id - the session id; omitted, the store mints `session-<n>`.
	* @param options - seed events and/or creation metadata for the header.
	* @returns the live session, already entered and announced.
	* @throws if a session with `id` already exists, metadata is not a plain
	*   lossless-JSON record with valid scalar fields, or `meta.cwd` is a
	*   non-absolute path (storage backends key directories off it).
	*/
	create(id, options) {
		const session = this.prepare(id, options);
		this.ctx.effect(function* () {
			yield this.enter(session);
			this.announce(session);
		}.bind(this), "sessions.create()");
		return session;
	}
	/**
	* Build a session WITHOUT entering it into the store — validate the id/cwd and
	* construct the {@link Session} (with its immutable {@link SessionHeader}).
	* Pairs with {@link enter} + {@link announce}: a caller that owns a composite
	* `ctx.effect` (the agent factory) folds the session lifecycle into that ONE
	* effect so a fiber unload tears the session + agent down as a single ORDERED
	* chain rather than as racing sibling effects — which would remove the publication hooks
	* before the driver's closing events commit, dropping them.
	*
	* @param id - the session id; omitted, the store mints `session-<n>`.
	* @param options - seed events and/or creation metadata for the header. With
	*   `eventState`, every seed event is either independently owned or any
	*   shared value is deeply frozen; {@link Session.fromRestore} validates and
	*   adopts those values without copying or freezing them.
	* @returns the store-owned session, not yet entered and read-only until announced.
	* @throws if a session with `id` already exists, metadata is not a plain
	*   lossless-JSON record with valid scalar fields, or `meta.cwd` is a
	*   non-absolute path.
	*/
	prepare(id, options) {
		let sessionId;
		if (id === void 0) do
			sessionId = brandString(`session-${++this.counter}`);
		while (this.store.has(sessionId));
		else sessionId = brandString(id);
		if (this.store.has(sessionId)) throw new Error(`session "${sessionId}" already exists`);
		if (options !== void 0) {
			const { eventState } = options;
			switch (eventState) {
				case "detached":
				case "shared-frozen": {
					const session = Session.fromRestore(sessionId, options.seed, options.meta, options.inheritedEventCount, eventState, this.projections);
					attachments.set(session, null);
					return session;
				}
				case void 0: break;
				/* v8 ignore next -- closed-union exhaustiveness guard */
				default: assertNever(eventState, "SessionStore.prepare event state");
			}
		}
		const seed = options?.seed;
		const meta = options?.meta;
		const header = {
			version: 4,
			id: sessionId,
			createdAt: meta?.createdAt ?? Date.now(),
			...meta?.cwd === void 0 ? {} : { cwd: meta.cwd },
			...meta?.parentSession === void 0 ? {} : { parentSession: meta.parentSession },
			isSeeded: meta?.isSeeded ?? false,
			...meta?.origin === void 0 ? {} : { origin: meta.origin },
			...meta?.delegationDepth === void 0 ? {} : { delegationDepth: meta.delegationDepth },
			...meta?.agentPreset === void 0 ? {} : { agentPreset: meta.agentPreset }
		};
		const session = Session.create(sessionId, seed, header, options?.inheritedEventCount, this.projections);
		attachments.set(session, null);
		return session;
	}
	/**
	* Enter a session into the store: install the module-private
	* append publication hooks and add it to the store. Writes remain disabled
	* until {@link announce} completes successfully. Returns the DETACH
	* disposer (hooks + store removal). Does NOT emit `session/created` —
	* the caller yields this disposer inside its effect and THEN calls
	* {@link announce}, so a throwing `session/created` listener rolls the attach
	* back instead of leaking it.
	*
	* Re-checks the id for a duplicate: `prepare` and `enter` are public
	* cross-package primitives and a caller may interleave arbitrary work (or
	* another create) between them, so a stale prepared session must NOT overwrite
	* a live store entry of the same id — its detach disposer would later delete
	* the REAL session. The {@link create} convenience and the agent factory call
	* the two back-to-back so they never trip this, but the public API cannot
	* assume that.
	*
	* @param session - an unentered session; independent instances become store-owned.
	* @returns the detach disposer (publication hooks + store removal). When called from
	*   a synchronous `session/created` listener, removal and disposal wait until
	*   that creation dispatch unwinds.
	* @throws if a session with this id is already in the store.
	*/
	enter(session) {
		const id = session.id;
		const carrier = scopeTarget(session, scopeOf(this.ctx));
		if (this.store.has(id)) throw new Error(`session "${id}" already exists`);
		if (attachments.get(session) != null) throw new Error(`session "${id}" is already attached to a store`);
		const entry = {
			id,
			session,
			carrier,
			emitCtx: this.ctx,
			announcement: "pending",
			appending: false,
			detachRequested: false,
			detach: () => {
				this.detachEntered(entry);
			}
		};
		this.store.set(id, entry);
		attachments.set(session, entry);
		let entered = true;
		const detach = () => {
			if (!entered) return;
			entered = false;
			if (entry.announcement === "dispatching" || entry.appending) {
				entry.detachRequested = true;
				return;
			}
			entry.detach();
		};
		return detach;
	}
	/** Remove one exact entered session and emit its paired disposal when announced. */
	detachEntered(entry) {
		entry.detachRequested = false;
		/* v8 ignore next -- enter() rejects replacement while this single-shot detach capability is live. */
		if (this.store.get(entry.id) !== entry) return;
		this.store.delete(entry.id);
		attachments.set(entry.session, null);
		if (entry.announcement !== "pending") this.emitDisposed(entry);
	}
	/** Emit `session/created` exactly once for an {@link enter}ed session (with
	* the carrier {@link enter} captured). Separate from {@link enter} so the
	* caller can yield the detach disposer first (rollback safety — see
	* {@link enter}). The Session remains read-only throughout synchronous
	* dispatch; successful completion enables appends. A failed announcement
	* leaves it read-only and cannot be retried.
	* @param session - the entered session to announce to listeners.
	* @throws if the session is not live or its announcement already began,
	*   including a reentrant call from a creation listener. */
	announce(session) {
		const entry = this.liveEntryFor(session);
		if (entry.announcement !== "pending") throw new Error(`session "${entry.id}" was already announced`);
		const callbackArgs = [session];
		entry.announcement = "dispatching";
		try {
			const callbacks = collectSessionCallbacks(this.ctx, [
				entry.carrier,
				"session/created",
				session
			]);
			for (const callback of callbacks) {
				const returned = callback(...callbackArgs);
				Promise.resolve(returned).catch((error) => {
					this.ctx.logger.warn(`session "${entry.id}": session/created listener rejected: ${String(error)}`);
				});
			}
			entry.announcement = "complete";
		} catch (error) {
			entry.announcement = "failed";
			throw error;
		} finally {
			if (entry.detachRequested) entry.detach();
		}
	}
	/** Emit the paired teardown notification with per-listener containment. */
	emitDisposed(entry) {
		const callbackArgs = [entry.session];
		try {
			const callbacks = collectSessionCallbacks(this.ctx, [
				entry.carrier,
				"session/disposed",
				entry.session
			]);
			invokeContainedSessionObservers(this.ctx, "session/disposed", entry.id, callbackArgs, callbacks);
		} catch (error) {
			this.ctx.logger.warn(`session "${entry.id}": session/disposed dispatch threw: ${String(error)}`);
		}
	}
	/**
	* Dispatch the awaited `session/flush` durability checkpoint for `session`,
	* with the carrier captured at {@link enter}. THE flush entry point: the
	* store owns the carrier, so callers (the checkpoint policy's per-request
	* barrier, goal-round-driver's idle checkpoint, teardown drains, and consumers
	* that flush themselves before reading storage) must come through here
	* rather than dispatch a raw `ctx.parallel('session/flush', …)` — one owner
	* and one spelling.
	* @param session - the session whose buffered events must reach durable storage.
	* @returns whether at least one durability listener participated, after every
	*   listener has settled successfully.
	* @throws the first registered listener failure after every listener settles.
	*/
	async flush(session) {
		const { carrier } = this.liveEntryFor(session);
		const callbackArgs = [session];
		const callbacks = collectSessionCallbacks(this.ctx, [
			carrier,
			"session/flush",
			session
		]);
		const failure = (await Promise.allSettled(callbacks.map((callback) => {
			try {
				return callback(...callbackArgs);
			} catch (error) {
				return Promise.reject(error);
			}
		}))).find((result) => result.status === "rejected");
		if (failure !== void 0) throw failure.reason;
		return callbacks.length > 0;
	}
	/** Return the exact live entry; detached/prepared objects reject. */
	liveEntryFor(session) {
		const entry = attachments.get(session);
		if (entry == null || this.store.get(entry.id) !== entry) throw new Error(`session "${session.id}" is not live in this store`);
		return entry;
	}
	/**
	* Look up a live session.
	* @param id - the session id to look up.
	* @returns the session, or undefined when no live session has that id.
	*/
	get(id) {
		return this.store.get(id)?.session;
	}
	/**
	* All live sessions, in creation order.
	* @returns a fresh array; mutating it does not affect the store.
	*/
	list() {
		return [...this.store.values()].map((entry) => entry.session);
	}
	/**
	* Create an independent live session from an exact prefix of a live source.
	* `boundary` is an inclusive source event seq; omitted means the source's
	* current last event. An open tail receives synthetic tool results and
	* step/turn closers with the forked cause. Closed steps and turns remain
	* unchanged, including any failed tool calls already missing results.
	* `inheritedEventCount` counts only copied source events, excluding these closers.
	*
	* @param source - Live source session object or id.
	* @param boundary - Inclusive source event seq to fork through; omitted means
	*   the source's current last event, and omitted on an empty source forks an
	*   empty child.
	* @param childSessionId - Optional child session id; omitted delegates to
	*   `SessionStore`'s id policy.
	* @returns The created live child session.
	*/
	fork(source, boundary, childSessionId) {
		if (childSessionId !== void 0 && this.get(childSessionId) !== void 0) throw new SessionForkError(`session "${childSessionId}" already exists`, "SESSION_ALREADY_EXISTS");
		const liveSource = this._resolveForkSource(source);
		const events = liveSource.snapshotEvents();
		const resolved = this._forkBoundary(liveSource.id, events, boundary);
		const seed = resolved === void 0 ? [] : buildForkSeed(events, resolved);
		return this.create(childSessionId, {
			seed,
			inheritedEventCount: SessionLogOffset(resolved === void 0 ? 0 : resolved + 1),
			meta: {
				...liveSource.header.cwd !== void 0 ? { cwd: liveSource.header.cwd } : {},
				isSeeded: true
			}
		});
	}
	_forkBoundary(sessionId, events, requestedBoundary) {
		const lastEvent = events.at(-1);
		let boundary;
		if (requestedBoundary !== void 0) boundary = requestedBoundary;
		else {
			if (lastEvent === void 0) return void 0;
			boundary = lastEvent.seq;
		}
		if (!Number.isSafeInteger(boundary) || boundary < 0) throw new SessionForkError(`fork boundary for session "${sessionId}" must be a non-negative safe integer, got ${String(boundary)}`, "INVALID_BOUNDARY");
		if (boundary >= events.length) {
			const lastSeq = lastEvent?.seq;
			throw new SessionForkError(`fork boundary ${boundary} does not exist in session "${sessionId}" (last seq: ${lastSeq ?? "none"})`, "INVALID_BOUNDARY");
		}
		const boundaryEvent = events[boundary];
		if (boundaryEvent === void 0 || boundaryEvent.seq !== boundary) throw new SessionForkError(`fork boundary ${boundary} does not match a contiguous event seq in session "${sessionId}"`, "INVALID_BOUNDARY");
		return boundary;
	}
	_resolveForkSource(source) {
		if (typeof source === "string") {
			const session = this.get(source);
			if (session === void 0) throw new SessionForkError(`session "${source}" not found`, "SESSION_NOT_FOUND");
			return session;
		}
		const live = this.get(source.id);
		if (live === void 0) throw new SessionForkError(`session "${source.id}" not found`, "SESSION_NOT_FOUND");
		if (live !== source) throw new SessionForkError(`session "${source.id}" is not the live store instance`, "SESSION_NOT_LIVE");
		return source;
	}
};
// node_modules/@deepseek-ai/dsh-session-persistence/lib/index.js
/** Opaque revision identity for lightweight persistence observations. */
/**
* Brand a backend revision for the provider-neutral persistence contract.
* @param value - backend-owned opaque revision representation.
* @returns the same runtime string with persistence-revision identity.
*/
function SessionPersistenceRevision(value) {
	return value;
}
/**
* Stable failures exposed by the session-persistence service and its handles,
* including the format refusals shared by every backend: a stored log this
* build cannot faithfully interpret is refused, never misread, and the
* refusal points at the raw artifact when the backend keeps one per session.
* @module @deepseek-ai/dsh-session-persistence/errors
*/
/** The requested Session identity has no durable log visible to this caller. */
var SessionPersistenceNotFoundError = class extends Error {
	sessionId;
	/** @param sessionId - absent durable Session identity. */
	constructor(sessionId) {
		super(`session "${sessionId}" not found`);
		this.sessionId = sessionId;
		this.name = "SessionPersistenceNotFoundError";
	}
};
/** `create` targeted a Session identity that already exists in this backend. */
var SessionAlreadyExistsError = class extends Error {
	sessionId;
	/** @param sessionId - the occupied durable Session identity. */
	constructor(sessionId) {
		super(`session "${sessionId}" already exists`);
		this.sessionId = sessionId;
		this.name = "SessionAlreadyExistsError";
	}
};
/** A write open found the session already bound to an active write handle. */
var SessionAlreadyOwnedError = class extends Error {
	sessionId;
	/** @param sessionId - the session whose write ownership is taken. */
	constructor(sessionId) {
		super(`session "${sessionId}" is already owned by an active write handle`);
		this.sessionId = sessionId;
		this.name = "SessionAlreadyOwnedError";
	}
};
/** A mutation (`append`/`flush`) was called on a read handle. */
var SessionReadOnlyError = class extends Error {
	sessionId;
	/**
	* @param sessionId - the session the read handle observes.
	* @param operation - the refused mutating operation name.
	*/
	constructor(sessionId, operation) {
		super(`session "${sessionId}": ${operation} is not available on a read handle`);
		this.sessionId = sessionId;
		this.name = "SessionReadOnlyError";
	}
};
/** An operation was called on a handle after `close()` was called. */
var SessionHandleClosedError = class extends Error {
	sessionId;
	/**
	* @param sessionId - the session the closed handle addressed.
	* @param operation - the refused operation name.
	*/
	constructor(sessionId, operation) {
		super(`session "${sessionId}": ${operation} on a closed handle`);
		this.sessionId = sessionId;
		this.name = "SessionHandleClosedError";
	}
};
/**
* Validate and deep-snapshot a header passed to `create` in one traversal.
* @param header - the caller's header.
* @returns the detached lossless-JSON header.
* @throws {TypeError} for non-JSON metadata or an invalid `createdAt`.
*/
function materializeCreateHeader(header) {
	const snapshot = snapshotJsonValue(header);
	if (snapshot === void 0) throw new TypeError("session metadata must be losslessly JSON-serializable");
	if (!Number.isSafeInteger(snapshot.createdAt) || snapshot.createdAt < 0) throw new TypeError("session metadata createdAt must be a non-negative safe integer");
	return snapshot;
}
/**
* Validate and deep-snapshot one append batch in a single traversal, so the
* checked value is exactly the value persisted (a check followed by a copy
* could reread accessors into a different record).
* @param events - the caller's batch.
* @returns the detached lossless-JSON batch.
* @throws {TypeError} when any event data is not losslessly JSON-serializable.
*/
function materializeAppendBatch(events) {
	const batch = snapshotJsonValue(events);
	if (batch === void 0) throw new TypeError("session event batch is not losslessly JSON-serializable because it contains non-JSON-serializable data");
	return batch;
}
/**
* Refuse a batch that does not contiguously continue the stored log.
* @param id - the session the batch belongs to.
* @param events - the batch, in seq order.
* @param cursor - the stored next-seq.
*/
function assertContiguous(id, events, cursor) {
	for (const [index, event] of events.entries()) if (event.seq !== cursor + index) throw new Error(`append seq mismatch for "${id}": expected ${cursor + index} at index ${index}, got ${event.seq}`);
}
/**
* Durable session-persistence Service Definition (`ctx.sessionPersistence`). Backends store
* {@link SessionEvent}s as the event-sourced log and carry non-replayable
* {@link SessionHeader} metadata separately; callers address one stored
* session through a {@link SessionHandle} obtained from `create`/`open`.
* @module @deepseek-ai/dsh-session-persistence
*/
/**
* Durable append-only session storage addressed through per-session handles.
*
* Storage semantics shared by every backend: events are contiguous from seq 0
* and never rewritten; a torn physical tail is never returned to a reader and
* is truncated by the write path before its first append; reads validate
* current-format records only and refuse unknown vocabulary fail-closed.
* `append` persists best-effort; `flush` — per handle or service-wide — is
* the durability barrier.
*
* Visibility: a created session is observable through `stat`/`list`/`open`
* in this process from the moment `create` resolves, even while a backend
* defers physical materialization (a pure optimization); other processes see
* the session only once it materializes, and a session that never
* materialized before a crash never existed. `SessionHandle.flush` forces
* materialization.
*
* Freshness: once an `append` or `flush` resolves, reads started afterwards
* on this backend instance observe at least that prefix.
*/
var SessionPersistence = class extends Service {
	/** Process-local instance identity, stable through Context proxies and distinct after service replacement. */
	identity = Symbol("sessionPersistence");
	constructor(ctx) {
		super(ctx, "sessionPersistence");
	}
};
// node_modules/@deepseek-ai/dsh-system-prompt/lib/index.js
/**
* Registry for ordered system sections, dynamic context, tool schemas, and prompt variables.
*
* @module @deepseek-ai/dsh-system-prompt
*/
const SECTION_ORDERS = {
	HARNESS_IDENTITY: -1e3,
	DEPLOYMENT_PERSONA_PREFIX: 0,
	PLAN_POLICY: 500,
	TEAM_POLICY: 600,
	PTC_ONLY: 800,
	FILE_REFERENCE: 900,
	TOOL_BASH: 1e3,
	TOOL_PWSH: 1010,
	TOOL_READ: 1100,
	TOOL_WRITE: 1200,
	TOOL_EDIT: 1300,
	TOOL_APPLY_PATCH: 1350,
	TOOL_GLOB: 1400,
	TOOL_GREP: 1500,
	TOOL_JOBS: 1600,
	TOOL_PTY: 1700,
	TOOL_PTY_PANEL: 1710,
	TOOL_WEB_SEARCH: 2e3,
	TOOL_WEB_FETCH: 2100,
	TOOL_LSP: 2200,
	TOOL_SESSION_QUERY: 2300,
	TOOL_GOAL: 2400,
	TOOL_SCHEDULE: 2500,
	TOOL_WORKFLOW: 2600,
	TOOL_RALPH: 2700,
	TOOL_SUBAGENT: 2800,
	TOOL_REPORT: 2900,
	TOOL_COMPUTER_USE: 3e3,
	MCP_SERVERS: 3100,
	TOOLS_SDK: 5e3,
	DELIVERABLE_FILE_REFERENCES: 9e3,
	STRUCTURED_OUTPUT: 9900,
	HARNESS_SOURCE: 1e4,
	WEB_SURFACE: 10100,
	DEPLOYMENT_PERSONA_SUFFIX: 10200
};
const CONTEXT_ORDERS = {
	WORKING_DIRECTORY: 100,
	SANDBOX_POLICY: 110,
	APPROVAL_POLICY: 115,
	SUBAGENT_DELEGATION: 120,
	HARNESS_SOURCE: 200,
	WEB_SURFACE: 210
};
/**
* The deployment persona prefix's section name. Exported because a
* composition can replace this slot — an agent preset shadows the
* deployment's persona with its own — and both sides naming the same section
* is what makes the replacement work rather than duplicate.
*/
const PERSONA_PREFIX_SECTION = "deployment:persona-prefix";
/** Deployment persona suffix section name shared by global and scoped contributions. */
const PERSONA_SUFFIX_SECTION = "deployment:persona-suffix";
/** Valid variable names: how they are written between the braces. */
const VARIABLE_NAME = /^[a-z][a-z0-9_]*$/;
/** A complete `{{...}}` reference group at the scan position (validated after). */
const GROUP_AT = /^\{\{([^{}]*)\}\}/;
/** Reserved {@link Config.toolOrder} marker for unlisted tools. */
const TOOL_ORDER_REST = "<unlisted-tools>";
/**
* Validate duplicate names and the required {@link TOOL_ORDER_REST} marker.
* Registered names are checked later because plugins have not loaded yet.
*/
function validateToolOrder(toolOrder) {
	if (toolOrder === void 0) return void 0;
	const seen = /* @__PURE__ */ new Set();
	for (const name of toolOrder) {
		if (seen.has(name)) throw new Error(`toolOrder lists "${name}" more than once`);
		seen.add(name);
	}
	if (!seen.has("<unlisted-tools>")) throw new Error(`toolOrder must contain the "${TOOL_ORDER_REST}" rest entry (where unlisted tools are inserted)`);
	return toolOrder;
}
/**
* Apply configured tool order, inserting unlisted tools lexicographically at
* {@link TOOL_ORDER_REST}. Unknown configured names fail; known but restricted
* names may be absent.
*/
function orderTools(tools, toolOrder, knownNames) {
	if (tools.find((tool) => tool.name === "<unlisted-tools>") !== void 0) throw new Error(`tool provider returned reserved tool name "${TOOL_ORDER_REST}" (reserved for toolOrder's rest entry)`);
	if (toolOrder === void 0) return tools.sort(compareToolNames);
	const unknown = toolOrder.filter((name) => name !== "<unlisted-tools>" && !knownNames.has(name));
	if (unknown.length > 0) throw new Error(`toolOrder lists unregistered tool${unknown.length > 1 ? "s" : ""} ${unknown.map((name) => `"${name}"`).join(", ")}; known tools: ${[...knownNames].sort().join(", ") || "(none)"}`);
	const listed = new Set(toolOrder);
	const rest = tools.filter((tool) => !listed.has(tool.name)).sort(compareToolNames);
	return toolOrder.flatMap((name) => name === "<unlisted-tools>" ? rest : tools.filter((tool) => tool.name === name));
}
/** Code-unit name comparison — locale-independent, so the order is identical on every machine. */
function compareNames(a, b) {
	return a < b ? -1 : a > b ? 1 : 0;
}
/** Order prompt sections by their explicit placement, then deterministically by name. */
function comparePromptSections(a, b) {
	return a.order - b.order || compareNames(a.name, b.name);
}
/** Order tool schemas lexicographically by name. */
function compareToolNames(a, b) {
	return compareNames(a.name, b.name);
}
/**
* Interpolate strict `{{variable}}` references, drop empty sections, and join
* the rest with blank lines. Sections with `interpolate: false` retain literal
* text. Malformed, unknown, or undefined references in other sections throw;
* a lone `{{` without any later `}}` is literal prose, and substituted values
* are not scanned again.
* @param assembly - the assembly whose sections and variables to render.
* @returns the rendered prompt, or `''` when all sections are empty.
*/
function renderPrompt(assembly) {
	return assembly.sections.map((section) => section.interpolate === false ? section.text : interpolate(section, assembly.variables, "section")).filter((text) => text.length > 0).join("\n\n");
}
/**
* The same snapshot, kept as the named contributions it was assembled from.
*
* {@link renderContextSnapshot} joins these for the model; a consumer that
* presents the snapshot uses them to attribute each part to the subsystem that
* contributed it, without re-splitting the joined prose. Contributions with
* `interpolate: false` preserve literal text instead of resolving prompt variables.
* @param assembly - the assembly whose contexts and variables to render.
* @returns one entry per contributing context that rendered to non-empty text.
*/
function renderContextSections(assembly) {
	return assembly.contexts.map((context) => ({
		name: context.name,
		text: context.interpolate === false ? context.text : interpolate(context, assembly.variables, "context")
	})).filter((section) => section.text.length > 0);
}
/** Interpolate one section or context and attribute diagnostics to its owning input. */
function interpolate(input, variables, kind) {
	const text = input.text;
	let result = "";
	let last = 0;
	for (let open = text.indexOf("{{"); open >= 0; open = text.indexOf("{{", last)) {
		const group = GROUP_AT.exec(text.slice(open));
		if (group === null) {
			if (text.indexOf("}}", open + 2) >= 0) throw new Error(`malformed prompt variable reference at "${text.slice(open, open + 16)}…" in ${kind} "${input.name}" (references are complete simple {{name}} groups)`);
			result += text.slice(last, open + 2);
			last = open + 2;
			continue;
		}
		const name = group[0].slice(2, -2);
		if (!VARIABLE_NAME.test(name)) throw new Error(`malformed prompt variable reference "{{${name}}}" in ${kind} "${input.name}" (variable names match ${String(VARIABLE_NAME)})`);
		if (!Object.hasOwn(variables, name)) {
			const known = Object.keys(variables);
			throw new Error(`unknown prompt variable "{{${name}}}" in ${kind} "${input.name}"; registered variables: ${known.length > 0 ? known.join(", ") : "(none)"}`);
		}
		const value = variables[name];
		if (value === void 0) throw new Error(`prompt variable "{{${name}}}" has no value for this assembly (${kind} "${input.name}")`);
		result += text.slice(last, open) + value;
		last = open + group[0].length;
	}
	return result + text.slice(last);
}
/** Resolve one registered runtime fact without assembling sections or tools. */
function resolveContext(entry, context) {
	return {
		name: entry.name,
		text: typeof entry.text === "function" ? entry.text(context) : entry.text,
		...entry.interpolate !== void 0 ? { interpolate: entry.interpolate } : {}
	};
}
/** All prompt registrations owned by one global or scoped layer. */
var PromptLayer = class {
	sections;
	contexts;
	runtimeContextSuppressors = new AnonymousEntries();
	toolProviders = new AnonymousEntries();
	variables;
	/**
	* Create one prompt layer with diagnostics specific to its ownership scope.
	* @param scope - the scoped owner, or `undefined` for global registrations.
	*/
	constructor(scope) {
		this.sections = new NamedEntries((name) => /* @__PURE__ */ new Error(scope === void 0 ? `prompt section "${name}" is already registered (for a per-agent override, register through that agent's \`agent.ctx\` instead)` : `prompt section "${name}" is already registered in this scope`));
		this.contexts = new NamedEntries((name) => /* @__PURE__ */ new Error(scope === void 0 ? `prompt context "${name}" is already registered (for a per-agent override, register through that agent's \`agent.ctx\` instead)` : `prompt context "${name}" is already registered in this scope`));
		this.variables = new NamedEntries((name) => /* @__PURE__ */ new Error(scope === void 0 ? `prompt variable "${name}" is already registered (for a per-agent value, register through that agent's \`agent.ctx\` instead)` : `prompt variable "${name}" is already registered in this scope`));
	}
	/** @returns whether this layer owns no prompt registrations. */
	isEmpty() {
		return this.sections.isEmpty() && this.contexts.isEmpty() && this.runtimeContextSuppressors.isEmpty() && this.toolProviders.isEmpty() && this.variables.isEmpty();
	}
};
/** Registry service for the prompt inputs assembled before each model step. */
var SystemPrompt = class extends Service {
	static Config = Schema.object({
		includeHarnessIdentity: Schema.boolean().default(true),
		includeRuntimeContext: Schema.boolean().default(true),
		personaPrefix: Schema.string().default(""),
		personaSuffix: Schema.string().default(""),
		toolOrder: Schema.array(Schema.string()).default(void 0)
	});
	layers = new ScopedLayers((scope) => new PromptLayer(scope), () => {
		this.ctx.emit("system-prompt/change");
	});
	toolOrder;
	constructor(ctx, config) {
		super(ctx, "systemPrompt");
		this.toolOrder = validateToolOrder(config.toolOrder);
		if (config.includeHarnessIdentity ?? true) this.section({
			name: "harness:identity",
			order: this.getSectionOrder("HARNESS_IDENTITY"),
			text: "You are an AI agent powered by DeepSeek Harness."
		});
		this.section({
			name: PERSONA_PREFIX_SECTION,
			order: this.getSectionOrder("DEPLOYMENT_PERSONA_PREFIX"),
			text: config.personaPrefix ?? ""
		});
		this.section({
			name: PERSONA_SUFFIX_SECTION,
			order: this.getSectionOrder("DEPLOYMENT_PERSONA_SUFFIX"),
			text: config.personaSuffix ?? ""
		});
		if (!(config.includeRuntimeContext ?? true)) this.suppressRuntimeContext();
	}
	/**
	* Register an ordered prompt section in the calling context's scope. A scoped
	* section shadows a global section with the same name; duplicates within one
	* layer and non-finite orders throw. Registration and disposal emit
	* `system-prompt/change`.
	* @param section - the section to register.
	* @returns the exact Cordis effect disposer.
	*/
	section(section) {
		if (!Number.isFinite(section.order)) throw new TypeError(`prompt section "${section.name}" order must be a finite number`);
		return this.layers.effect(this.ctx, (layer) => layer.sections.insert(section.name, section), { label: "systemPrompt.section()" });
	}
	/**
	* Resolve the centrally owned placement of a repository prompt section.
	* @param name - stable section placement name.
	* @returns the section's numeric sort order.
	*/
	getSectionOrder(name) {
		return SECTION_ORDERS[name];
	}
	/**
	* Resolve the centrally owned placement of a repository runtime context.
	* @param name - stable context placement name.
	* @returns the context's numeric sort order.
	*/
	getContextOrder(name) {
		return CONTEXT_ORDERS[name];
	}
	/**
	* Register ordered dynamic context in the calling context's scope. Scoped
	* entries shadow global entries with the same name.
	* @param context - the context contribution to register.
	* @returns the exact Cordis effect disposer.
	*/
	context(context) {
		if (!Number.isFinite(context.order)) throw new TypeError(`prompt context "${context.name}" order must be a finite number`);
		return this.layers.effect(this.ctx, (layer) => layer.contexts.insert(context.name, context), { label: "systemPrompt.context()" });
	}
	/**
	* Suppress optional dynamic runtime-context contributions in the calling
	* context's scope without changing the services that own or enforce those
	* facts. Multiple suppressors remain independently disposable.
	* @returns the exact Cordis effect disposer.
	*/
	suppressRuntimeContext() {
		return this.layers.effect(this.ctx, (layer) => layer.runtimeContextSuppressors.append(true), { label: "systemPrompt.suppressRuntimeContext()" });
	}
	/**
	* Register a tool-schema provider in the calling context's scope. Global and
	* matching scoped providers both contribute; returning the reserved
	* {@link TOOL_ORDER_REST} name makes assembly fail.
	* @param provider - evaluated for each assembly with its context.
	* @returns the exact Cordis effect disposer.
	*/
	tools(provider) {
		return this.layers.effect(this.ctx, (layer) => layer.toolProviders.append(provider), { label: "systemPrompt.tools()" });
	}
	/**
	* Register a prompt variable in the calling context's scope. Scoped values
	* shadow globals; invalid or duplicate names throw. A provider may return
	* `undefined`, but rendering a section that references that value then fails.
	* @param name - the `[a-z][a-z0-9_]*` reference name.
	* @param provider - evaluated for each assembly.
	* @returns the exact Cordis effect disposer.
	*/
	variable(name, provider) {
		if (!VARIABLE_NAME.test(name)) throw new Error(`invalid prompt variable name "${name}" (must match ${String(VARIABLE_NAME)})`);
		return this.layers.effect(this.ctx, (layer) => layer.variables.insert(name, provider), { label: "systemPrompt.variable()" });
	}
	/**
	* Refresh accepted registered runtime facts for request admission. Contexts
	* added only by the assembly waterfall retain their accepted values. Current
	* suppression removes optional contexts, and missing required registrations
	* are restored in registry order. Sections, tools, and interpolation variables
	* retain the accepted assembly; their providers and waterfall do not rerun.
	* @param assembly - accepted assembly for this scope and step.
	* @param context - the same scope and current plugin-defined assembly fields.
	* @returns the accepted assembly with current runtime-context provider text.
	*/
	refreshContext(assembly, context = {}) {
		const providers = this.layers.merge(context.scope, (layer) => layer.contexts);
		const suppressed = !this.layers.global.runtimeContextSuppressors.isEmpty() || this.layers.chainLayers(context.scope).some((layer) => !layer.runtimeContextSuppressors.isEmpty());
		const required = new Map([...providers].filter(([, entry]) => entry.required === true));
		const contexts = [];
		for (const accepted of assembly.contexts) {
			const provider = providers.get(accepted.name);
			required.delete(accepted.name);
			if (suppressed && provider?.required !== true) continue;
			contexts.push(provider === void 0 ? accepted : resolveContext(provider, context));
		}
		for (const provider of required.values()) {
			const index = contexts.findIndex((entry) => {
				const next = providers.get(entry.name);
				return next !== void 0 && next.order > provider.order;
			});
			contexts.splice(index < 0 ? contexts.length : index, 0, resolveContext(provider, context));
		}
		return {
			...assembly,
			contexts
		};
	}
	/**
	* Assemble global and scoped providers, detach tool parameters, apply
	* canonical ordering, then run the presentation waterfall. Scoped sections
	* and variables shadow globals. The waterfall's text is authoritative except
	* that an effective complete section is restored afterwards as the sole
	* prompt section; tool declarations stay provider-owned.
	* @param context - the optional scope, step tool set, and plugin-defined assembly fields.
	* @returns the post-waterfall assembly with ordered tool declarations and any complete prompt enforced.
	*/
	async assemble(context = {}) {
		const scope = context.scope;
		const scopeLayers = this.layers.chainLayers(scope);
		const runtimeContextSuppressed = !this.layers.global.runtimeContextSuppressors.isEmpty() || scopeLayers.some((layer) => !layer.runtimeContextSuppressors.isEmpty());
		const variables = {};
		for (const [name, provider] of this.layers.global.variables.entries()) variables[name] = provider(context);
		for (const layer of scopeLayers) for (const [name, provider] of layer.variables.entries()) variables[name] = provider(context);
		const sectionByName = this.layers.merge(scope, (layer) => layer.sections);
		const contextByName = this.layers.merge(scope, (layer) => layer.contexts);
		const providers = [...this.layers.global.toolProviders.values(), ...scopeLayers.flatMap((layer) => [...layer.toolProviders.values()])];
		const collected = [];
		const knownNames = /* @__PURE__ */ new Set();
		for (const provider of providers) {
			const result = provider(context);
			const schemas = result.schemas.map(({ name, description, parameters, deferLoading }) => ({
				name,
				description,
				parameters: structuredClone(parameters),
				...deferLoading === true ? { deferLoading } : {}
			}));
			const acceptedKnownNames = result.knownNames ?? schemas.map((tool) => tool.name);
			collected.push(...schemas);
			for (const name of acceptedKnownNames) knownNames.add(name);
		}
		const sectionDefinitions = [...sectionByName.values()].sort(comparePromptSections);
		const completeSections = sectionDefinitions.filter((section) => section.complete === true);
		if (completeSections.length > 1) throw new Error(`multiple complete prompt sections are active: ${completeSections.map((section) => JSON.stringify(section.name)).join(", ")}`);
		let completeSection;
		const sections = sectionDefinitions.map((section) => {
			const assembled = {
				name: section.name,
				text: typeof section.text === "function" ? section.text(context) : section.text,
				...section.interpolate !== void 0 ? { interpolate: section.interpolate } : {}
			};
			if (section.complete === true) completeSection = { ...assembled };
			return assembled;
		});
		const tools = orderTools(collected, this.toolOrder, knownNames);
		const assembly = {
			sections,
			contexts: [...contextByName.values()].filter((entry) => !runtimeContextSuppressed || entry.required === true).sort((a, b) => a.order - b.order).map((entry) => resolveContext(entry, context)),
			variables
		};
		const transformed = await this.ctx.waterfall(scopeTarget(this, scope), "system-prompt/assemble", assembly, context, () => Promise.resolve(assembly));
		if (completeSection === void 0 && !runtimeContextSuppressed) return {
			...transformed,
			tools
		};
		const requiredContexts = new Set([...contextByName.values()].filter((entry) => entry.required === true).map((entry) => entry.name));
		return {
			...transformed,
			tools,
			sections: completeSection === void 0 ? transformed.sections : [completeSection],
			contexts: runtimeContextSuppressed ? transformed.contexts.filter((entry) => requiredContexts.has(entry.name)) : transformed.contexts
		};
	}
};
// node_modules/@deepseek-ai/dsh-agent-loop/lib/index.js
/**
* Driver-owned durable agent inbox projection and command facade.
*
* @module @deepseek-ai/dsh-agent-loop/inbox
*/
/** Wire validation for pending agent input reconstructed from durable inbox splices. */
const inboxProjectionSchema = object$1({
	"next-turn": array(custom()).readonly(),
	"next-step": array(custom()).readonly()
}).readonly();
/** Standard fold that reconstructs pending input and rejects invalid durable splice history. */
const inboxProjectionDefinition = {
	key: "inbox",
	stateSchema: inboxProjectionSchema,
	init: () => ({
		"next-turn": [],
		"next-step": []
	}),
	apply(state, event) {
		if (event.type !== "agent/inbox/spliced") return state;
		const splice = event.data;
		try {
			const inbox = state[splice.target];
			const removedCount = splice.removedCount ?? 0;
			if (!Number.isSafeInteger(splice.start) || splice.start < 0 || splice.start > inbox.length || !Number.isSafeInteger(removedCount) || removedCount < 0 || splice.start + removedCount > inbox.length) throw new Error("invalid inbox splice");
			const next = inbox.toSpliced(splice.start, removedCount, ...splice.inserted);
			const ids = /* @__PURE__ */ new Set();
			for (const message of splice.target === "next-turn" ? [...next, ...state["next-step"]] : [...state["next-turn"], ...next]) {
				if (ids.has(message.id)) throw new Error(`message "${message.id}" is already pending`);
				ids.add(message.id);
			}
			return splice.target === "next-turn" ? {
				"next-turn": next,
				"next-step": state["next-step"]
			} : {
				"next-turn": state["next-turn"],
				"next-step": next
			};
		} catch (error) {
			throw new Error(`invalid persisted inbox splice at session seq ${event.seq}`, { cause: error });
		}
	},
	wire: {
		viewSchema: inboxProjectionSchema,
		view: (state) => state
	},
	stateVersion: 1
};
/**
* Driver-owned durable Inbox implementation used by ReactLoopAgent and focused
* provider tests.
* @param readState - reader for the live Inbox projection state.
* @param session - session whose durable events store pending input.
* @param dispatch - agent-scoped notifications for Inbox lifecycle events.
*/
var ReactLoopInbox = class {
	readState;
	session;
	dispatch;
	constructor(readState, session, dispatch) {
		this.readState = readState;
		this.session = session;
		this.dispatch = dispatch;
	}
	/** Prompts awaiting individual turns. */
	get nextTurn() {
		return this.readState()["next-turn"];
	}
	/** Input awaiting the next step boundary. */
	get nextStep() {
		return this.readState()["next-step"];
	}
	/** Whether either pending-message list contains work. */
	get hasPending() {
		const state = this.readState();
		return state["next-turn"].length > 0 || state["next-step"].length > 0;
	}
	/** Durably cancel all pending input, clearing next-step before next-turn. */
	clear() {
		this.splice("next-step", 0, this.nextStep.length, []);
		this.splice("next-turn", 0, this.nextTurn.length, []);
	}
	/**
	* Remove and return the complete batch proposed for one step.
	* @param target - whether this boundary also consumes one queued turn.
	* @param turn - turn that will own the claimed batch.
	* @returns next-step input followed by the queued turn, when requested.
	*/
	claim(target, turn) {
		const claimed = this.mutate("next-step", 0, this.nextStep.length, [], false);
		if (target === "next-turn") claimed.push(...this.mutate("next-turn", 0, 1, [], false));
		for (const message of claimed) this.dispatch.emit("agent/inbox/claimed", {
			message,
			turn
		});
		return claimed;
	}
	/**
	* Append one message to a pending list.
	* @param target - pending list to extend.
	* @param message - message to append.
	*/
	append(target, message) {
		this.splice(target, this.readState()[target].length, 0, [message]);
	}
	/**
	* Prepend one message to a pending list.
	* @param target - pending list to extend.
	* @param message - message to prepend.
	*/
	prepend(target, message) {
		this.splice(target, 0, 0, [message]);
	}
	/**
	* Replace one pending message in place.
	* @param messageId - identity of the pending message to replace.
	* @param newMessage - replacement message.
	* @returns whether the message was still pending.
	*/
	replace(messageId, newMessage) {
		const location = this.locate(messageId);
		if (location === void 0) return false;
		this.splice(location.target, location.index, 1, [newMessage]);
		return true;
	}
	/**
	* Remove one pending message.
	* @param messageId - identity of the pending message to remove.
	* @returns whether the message was still pending.
	*/
	remove(messageId) {
		const location = this.locate(messageId);
		if (location === void 0) return false;
		this.splice(location.target, location.index, 1, []);
		return true;
	}
	/**
	* Apply standard splice semantics and durably record the normalized result.
	* @param target - pending list to mutate.
	* @param start - splice position.
	* @param deleteCount - maximum number of messages to remove.
	* @param inserted - messages to insert at the resolved position.
	* @returns messages removed by the splice.
	*/
	splice(target, start, deleteCount, inserted) {
		return this.mutate(target, start, deleteCount, inserted, true);
	}
	/** Locate one pending identity across both owned lists. */
	locate(messageId) {
		const state = this.readState();
		for (const target of ["next-turn", "next-step"]) {
			const index = state[target].findIndex((message) => message.id === messageId);
			if (index >= 0) return {
				target,
				index
			};
		}
	}
	/** Commit one normalized mutation and publish its live events. */
	mutate(target, start, deleteCount, inserted, discardRemoved) {
		const state = this.readState();
		const inbox = state[target];
		const truncatedStart = Math.trunc(start);
		const offset = Number.isNaN(truncatedStart) ? 0 : truncatedStart;
		const actualStart = offset < 0 ? Math.max(inbox.length + offset, 0) : Math.min(offset, inbox.length);
		const truncatedDeleteCount = Math.trunc(deleteCount);
		const actualDeleteCount = Math.min(Math.max(Number.isNaN(truncatedDeleteCount) ? 0 : truncatedDeleteCount, 0), inbox.length - actualStart);
		if (actualDeleteCount === 0 && inserted.length === 0) return [];
		const candidate = inbox.toSpliced(actualStart, actualDeleteCount, ...inserted);
		const ids = /* @__PURE__ */ new Set();
		for (const message of target === "next-turn" ? [...candidate, ...state["next-step"]] : [...state["next-turn"], ...candidate]) {
			if (ids.has(message.id)) throw new Error(`message "${message.id}" is already pending`);
			ids.add(message.id);
		}
		const outcome = discardRemoved && actualDeleteCount > 0 ? "canceled" : void 0;
		const splice = {
			target,
			start: actualStart,
			...actualDeleteCount === 0 ? {} : { removedCount: actualDeleteCount },
			inserted,
			...outcome === void 0 ? {} : { outcome }
		};
		const removed = inbox.slice(actualStart, actualStart + actualDeleteCount);
		const event = this.session.append("agent/inbox/spliced", splice);
		if (discardRemoved) for (const message of removed) this.dispatch.emit("agent/inbox/discarded", { message });
		for (const message of event.data.inserted) this.dispatch.emit("agent/inbox/inserted", { message });
		return removed;
	}
};
/**
* Durable admission state for the loop-owned system prompt (surface node 0 and
* in-history updates) and runtime context. The prompt registry supplies named
* contributions; this module owns runtime reminder framing and supersession.
* @module @deepseek-ai/dsh-agent-loop/runtime-context
*/
const SOURCE = "runtime-context";
const CLEARED = "<system-reminder>\nCurrent runtime context: none. Earlier runtime-context snapshots no longer apply.\n</system-reminder>";
function isOwned(message) {
	return message.source.kind === SOURCE;
}
/** Older runtime-context messages may omit the structured snapshot contributions. */
function sectionsOf(message) {
	return message.source.kind === SOURCE && message.source.form === "snapshot" ? message.source.sections : void 0;
}
function textOf(message) {
	const [block] = message.content;
	return message.content.length === 1 && block?.type === "text" ? block.text : void 0;
}
/** Committed events from the newest backward; the restore scans stop at the first match. */
function eventsNewestFirst(session) {
	return session.snapshotEvents().toReversed();
}
/**
* Decides how a rendered system prompt reaches the surface without owning the
* commit. The first prompt, even empty, reserves surface node 0.
* A capable continuing series appends changed nonempty text after the
* cached history. An incapable route, a cleared prompt, or a new series whose
* effective text differs instead normalizes the first system node and empties
* later active nodes. A series start whose latest surviving node already holds
* the rendering emits nothing: moving the same text to node 0 would change the
* request prefix without changing the prompt. Dormant empty tails do not supply
* effective text or require repeated replacements.
*/
var SystemPromptProjection = class {
	session;
	constructor(session) {
		this.session = session;
	}
	/** The surviving `system/message` nodes in surface order. */
	systemNodes() {
		const nodes = [];
		for (const seq of this.session.surface.nodes) {
			const event = this.session.eventAt(seq);
			if (event?.type !== "system/message") continue;
			const text = event.data.message.content.length === 0 ? "" : textOf(event.data.message);
			nodes.push({
				seq,
				text
			});
		}
		return nodes;
	}
	/**
	* Reconcile effective text and retained nodes with the prepared route and series.
	* A series start re-baselines node 0 only when the effective text differs; a
	* capable continuing series keeps appended nodes in place to preserve the prefix.
	* @param rendered - the fully rendered system prompt; `''` when none is active.
	* @param input - the route capability and series facts for this step.
	* @returns ordered per-node updates; an empty list means no update is needed.
	*/
	project(rendered, input) {
		const nodes = this.systemNodes();
		const head = nodes[0];
		if (head === void 0) return [{
			message: createSystemMessage(rendered),
			intent: { surfaceOp: "append" }
		}];
		const latest = nodes.findLast((node) => node.text !== "") ?? head;
		if (!input.inHistory || rendered.length === 0 || input.startsSeries && latest.text !== rendered) {
			const updates = nodes.slice(1).filter((node) => node.text !== "").map((node) => this.replace(node.seq, ""));
			if (head.text !== rendered) updates.push(this.replace(head.seq, rendered));
			return updates;
		}
		if (latest.text === rendered) return [];
		return [{
			message: createSystemMessage(rendered),
			intent: { surfaceOp: "append" }
		}];
	}
	replace(seq, text) {
		return {
			message: createSystemMessage(text),
			intent: {
				surfaceOp: {
					op: "replace",
					startSeq: seq,
					endSeq: seq
				},
				sourceEventSeqs: [seq]
			}
		};
	}
};
/** Tracks the last retained runtime-context snapshot without owning its commit. */
var RuntimeContextProjection = class {
	/** `undefined` means no snapshot ever existed; `null` means none is retained. */
	retained;
	/**
	* Restore projection state once, then follow authoritative session events.
	* @param ctx - agent-scoped event context.
	* @param session - session receiving projected messages.
	*/
	constructor(ctx, session) {
		const surface = new Set(session.surface.nodes);
		for (const event of eventsNewestFirst(session)) {
			if (event.type !== "user/message" || !isOwned(event.data)) continue;
			this.retained ??= null;
			if (surface.has(event.seq)) {
				this.retained = {
					seq: event.seq,
					sections: sectionsOf(event.data)
				};
				break;
			}
		}
		ctx.on("session/event", (subject, event) => {
			if (subject !== session) return;
			if (event.type === "user/message" && isOwned(event.data)) this.retained = {
				seq: event.seq,
				sections: sectionsOf(event.data)
			};
			else if (this.retained && isReplacementSurfaceEvent(event) && event.sourceEventSeqs?.includes(this.retained.seq) === true) this.retained = null;
		});
	}
	/**
	* Create an uncommitted reminder only when the retained value differs.
	* The first snapshot omits supersession; later snapshots also override facts
	* retained in compaction summaries. Proposals do not advance committed state.
	* @param sections - named contributions that formed the current snapshot.
	* @returns a candidate user message, or `undefined` when no update is needed.
	*/
	project(sections) {
		const previous = this.retained?.sections;
		if (this.retained === void 0 && sections.length === 0) return;
		if (previous !== void 0 && deepEqualJson(previous, sections)) return;
		const intro = this.retained === void 0 ? "The following information describes your current session:" : "The following information describes your current session. It replaces earlier versions of this context, including any retained in conversation summaries.";
		const body = sections.map((section) => section.text).join("\n\n").replace(/<\/system-reminder\s*>/gi, (tag) => `<\\${tag.slice(1)}`);
		return createUserMessage({
			content: [{
				type: "text",
				text: sections.length === 0 ? CLEARED : `<system-reminder>\n${intro}\n\n${body}\n</system-reminder>`
			}],
			source: {
				kind: SOURCE,
				form: "snapshot",
				sections
			}
		});
	}
};
/** Process-local assistant attempt framing and durable stream accumulation. */
/** Folds one model attempt into one compact stream plus ordered transient frames. */
var AssistantStreamAttempt = class {
	nextRevision;
	turn;
	step;
	emit;
	accumulator = new AssistantStreamAccumulator();
	assembler = new BlockAssembler();
	index = 0;
	terminal = false;
	/** Attempt identity unique within this Agent lifecycle. */
	attemptId;
	/** Whether this started attempt has emitted its terminal frame. */
	get ended() {
		return this.terminal;
	}
	/**
	* @param sessionId - identity embedded only in the Agent-lifecycle-local attempt id.
	* @param attempt - attached-Session-local attempt counter.
	* @param nextRevision - allocates the next emitted frame revision.
	* @param turn - durable turn owning the request.
	* @param step - durable step owning the request.
	* @param emit - agent-scoped notification publisher.
	*/
	constructor(sessionId, attempt, nextRevision, turn, step, emit) {
		this.nextRevision = nextRevision;
		this.turn = turn;
		this.step = step;
		this.emit = emit;
		this.attemptId = LlmAttemptId(`${sessionId}:${attempt}`);
	}
	/** Publish the opening marker before the first delivered chunk. */
	start() {
		this.emit({
			type: "start",
			attemptId: this.attemptId,
			revision: this.nextRevision(),
			turn: this.turn,
			step: this.step
		});
	}
	/** Snapshot one chunk once, then feed durable compaction, assembly, and live publication. */
	push(chunk) {
		const timed = this.accumulator.push({
			time: Date.now(),
			chunk
		});
		this.assembler.push(timed.chunk);
		this.emit({
			type: "chunk",
			attemptId: this.attemptId,
			revision: this.nextRevision(),
			index: this.index++,
			time: timed.time,
			chunk: timed.chunk
		});
	}
	/**
	* Publish terminal settlement after the matching durable event commits.
	* @param eventType - durable settlement type.
	* @param append - synchronous durable append returning its committed seq.
	*/
	settle(eventType, append) {
		let seq;
		try {
			seq = append();
		} catch (error) {
			this.abandon();
			throw error;
		}
		this.terminal = true;
		this.emit({
			type: "end",
			attemptId: this.attemptId,
			revision: this.nextRevision(),
			index: this.index,
			outcome: {
				kind: "committed",
				eventType,
				seq
			}
		});
	}
	/** Publish abandonment when no durable attempt event can be committed. */
	abandon() {
		this.terminal = true;
		this.emit({
			type: "end",
			attemptId: this.attemptId,
			revision: this.nextRevision(),
			index: this.index,
			outcome: { kind: "abandoned" }
		});
	}
	/** Exact compact stream for the final durable event. */
	get stream() {
		return [...this.accumulator.snapshot()];
	}
	/** Canonical completed-message blocks from the same chunks. */
	blocks() {
		return this.assembler.blocks();
	}
	/** Safe visible prefix when cancellation interrupts the attempt. */
	interruptedBlocks() {
		return this.assembler.interruptedBlocks();
	}
	/** Latest adapter-reported usage in the stream. */
	get usage() {
		return this.assembler.usage;
	}
	/** Terminal reason, defaulting to stop when the stream omitted one. */
	get finish() {
		return this.assembler.finish;
	}
	/** Replay state carried by the terminal finish record. */
	get replayState() {
		return this.assembler.replayState;
	}
};
/**
* Default Agent driver over queued turns and step-boundary input. Every request
* is derived from the session log.
* @module dsh-agent-loop/agent
*/
/** Remove adapter-derived values before plugins propose the next request config. */
function requestProposal(header) {
	if (header.adapterDefaults === void 0) return header.config;
	const proposal = { ...header.config };
	if (header.adapterDefaults.reasoningEffort === true) delete proposal.reasoningEffort;
	if (header.adapterDefaults.maxTokens === true) delete proposal.maxTokens;
	return proposal;
}
/**
* Read the cause `cancel()` passed when aborting a loop-owned signal, copying
* only the fields `turn/end` records. The live reason stays the caller's
* object, and Node's fetch assigns a `stack` onto it that `Session.append`
* would either log or reject as data JSON cannot hold.
* @param signal - a turn or maintenance signal this loop owns.
* @returns the copied cause, or undefined while the signal is still live.
*/
function abortedCancelCause(signal) {
	if (!signal.aborted) return void 0;
	const cause = signal.reason;
	switch (cause.kind) {
		case "user":
		case "parent":
		case "disposed": return { kind: cause.kind };
		case "hook": return {
			kind: "hook",
			reason: cause.reason
		};
		/* v8 ignore next -- cancel accepts the closed AgentCancelCause union */
		default: return assertNever(cause);
	}
}
/** Drives one session through turn and step boundaries. */
var ReactLoopAgent = class {
	loopCtx;
	id;
	options;
	session;
	lifetimeSignal;
	model;
	inbox;
	phase;
	activityDone = Promise.resolve();
	/** The agent-scoped registration boundary; the lifecycle owner unwinds it after the driver exits. */
	scope;
	ctx;
	/** Fused dispatcher, built once in the constructor so hot-path dispatches never allocate. */
	dispatch;
	/** Whether this loop instance has appended its initial/resume request anchor. */
	requestHeaderLogged = false;
	/** Surface generation at attachment or the preceding built request. */
	requestSurfaceGeneration;
	runtimeContext;
	/** Process-local revision of assistant frames for this attached Session. */
	assistantStreamRevision = 0;
	assistantAttemptCounter = 0;
	systemPrompt;
	/** Identities fully frozen by this loop; weak references do not retain replaced history. */
	frozenMessages = /* @__PURE__ */ new WeakSet();
	constructor(loopCtx, id, options, session, projections, lastTurn, lifetimeSignal) {
		this.loopCtx = loopCtx;
		this.id = id;
		this.options = options;
		this.session = session;
		this.lifetimeSignal = lifetimeSignal;
		this.requestSurfaceGeneration = session.surface.contentGeneration;
		this.dispatch = agentEvents(loopCtx, this);
		this.scope = createScope(loopCtx, this);
		this.ctx = this.scope.ctx;
		this.model = new AgentModel(projections.modelSelection, session, options);
		this.inbox = new ReactLoopInbox(projections.inbox, session, this.dispatch);
		this.phase = {
			kind: "idle",
			lastTurn
		};
		this.runtimeContext = new RuntimeContextProjection(this.ctx, session);
		this.systemPrompt = new SystemPromptProjection(session);
	}
	get status() {
		return this.phase.kind === "idle" || this.phase.kind === "maintenance" ? "idle" : "running";
	}
	/** Commit a phase and publish its externally visible status transition. */
	setPhase(next) {
		const previousStatus = this.status;
		this.phase = next;
		const status = this.status;
		if (status !== previousStatus) this.dispatch.emit("agent/status", { status });
	}
	send(message, target, wakeup) {
		const wakingAfterAbort = wakeup && this.phase.kind !== "idle" && this.phase.abort.signal.aborted;
		const resolvedTarget = wakingAfterAbort ? "next-turn" : target;
		this.inbox.splice(resolvedTarget, Infinity, 0, [message]);
		if (wakeup) this.wakeDriver(wakingAfterAbort);
	}
	followup(input) {
		this.send(input, "next-turn", true);
	}
	steer(input) {
		this.send(input, "next-step", true);
	}
	inject(input) {
		this.send(input, "next-step", false);
	}
	cancel(cause, options = {}) {
		try {
			if (!options.keepInbox) this.inbox.clear();
		} finally {
			if (this.phase.kind !== "idle") {
				if (!options.keepInbox) this.phase.wakeRequested = false;
				this.phase.abort.abort(cause);
			}
		}
	}
	runMaintenance(job) {
		if (this.phase.kind !== "idle") throw new Error(`agent "${this.id}" already has active work`);
		const done = Promise.withResolvers();
		const maintenance = {
			kind: "maintenance",
			abort: new AbortController(),
			lastTurn: this.phase.lastTurn,
			wakeRequested: false
		};
		this.setPhase(maintenance);
		this.activityDone = done.promise;
		return (async () => {
			try {
				return await job(maintenance.abort.signal);
			} finally {
				this.setPhase({
					kind: "idle",
					lastTurn: maintenance.lastTurn
				});
				if (abortedCancelCause(maintenance.abort.signal)?.kind !== "disposed" && maintenance.wakeRequested && this.inbox.hasPending) this.wakeDriver();
				done.resolve();
			}
		})();
	}
	/**
	* Start one driver, or latch its wake behind maintenance or an aborted
	* activity. A wake sent while idle always opens its turn boundary, even
	* when its message was cleared; only a latched replay is suppressed when
	* the queue no longer holds the wake.
	* @param wakeAfterAbort - the {@link send} classification, captured before
	*   the inbox insertion so a reentrant cancel cannot reclassify it.
	*/
	wakeDriver(wakeAfterAbort = false) {
		if (this.lifetimeSignal.aborted) return;
		if (this.phase.kind !== "idle") {
			if (abortedCancelCause(this.phase.abort.signal)?.kind !== "disposed" && (this.phase.kind === "maintenance" || wakeAfterAbort)) this.phase.wakeRequested = true;
			return;
		}
		const driver = Promise.withResolvers();
		this.activityDone = driver.promise;
		this.setPhase({
			kind: "running",
			abort: new AbortController(),
			turn: this.phase.lastTurn,
			step: 0,
			wakeRequested: false
		});
		this.loopCtx.agents.withInitiator(this, () => this.kick()).then(driver.resolve, driver.reject);
	}
	async whenIdle() {
		let activity;
		do
			await (activity = this.activityDone);
		while (activity !== this.activityDone);
	}
	/** Report one failure at its live boundary, then preserve it for driver containment. */
	throwError(error) {
		const turn = this.phase.kind === "running" ? this.phase.turn : this.phase.lastTurn;
		const step = this.phase.kind === "running" ? this.phase.step : 0;
		this.dispatch.emit("agent/error", {
			turn,
			step,
			error
		});
		throw error;
	}
	async kick() {
		try {
			while (await this.turn());
		} catch (_error) {} finally {
			/* v8 ignore next -- kick owns a running phase until this driver boundary */
			if (this.phase.kind === "running") {
				const { turn, wakeRequested } = this.phase;
				this.setPhase({
					kind: "idle",
					lastTurn: turn
				});
				if (wakeRequested && this.inbox.hasPending) this.wakeDriver();
			}
		}
	}
	async preStep(target, position) {
		/* v8 ignore next -- private callers establish the running phase before proposing a step */
		if (this.phase.kind !== "running") throw new Error(`agent "${this.id}": pre-step outside running phase`);
		const signal = this.phase.abort.signal;
		const claimed = this.inbox.claim(target, position.turn);
		const selection = this.model.current();
		if (selection === void 0) throw new Error(`agent "${this.id}" has no provider/model: set AgentOptions.provider and AgentOptions.model or record a model selection`);
		const toolSet = await this.loopCtx.tools.resolve({
			agent: this,
			modelSelection: selection,
			signal
		});
		try {
			const assembly = await this.loopCtx.systemPrompt.assemble({
				...assembleContextFor(this, signal),
				modelSelection: selection,
				toolSet
			});
			signal.throwIfAborted();
			const decision = await this.dispatch.waterfall("agent/pre-step", {
				messages: claimed,
				...position,
				signal,
				modelSelection: selection
			}, () => {
				const sections = renderContextSections(assembly);
				const context = this.runtimeContext.project(sections);
				return Promise.resolve({
					kind: "enter",
					messages: context === void 0 ? claimed : [...claimed, context]
				});
			});
			signal.throwIfAborted();
			if (decision.kind === "reject") {
				toolSet.dispose();
				return decision;
			}
			return {
				...decision,
				assembly,
				selection,
				toolSet
			};
		} catch (error) {
			toolSet.dispose();
			throw error;
		}
	}
	/** Whether the assembled tool schemas differ from the logged request header's. */
	toolsChanged(tools) {
		const baseline = this.session.requestHeader();
		if (baseline === void 0) return false;
		return !headerEquals(baseline, canonicalHeader({
			...baseline,
			tools: [...tools]
		}));
	}
	/** Open one turn before claiming its first proposed step. */
	async turn() {
		if (this.phase.kind !== "running") this.throwError(/* @__PURE__ */ new Error(`agent "${this.id}": turn without driver reservation`));
		const phase = this.phase;
		const { signal } = phase.abort;
		signal.throwIfAborted();
		const turn = phase.turn + 1;
		try {
			this.session.append("turn/start", { turn });
		} catch (error) {
			this.throwError(error);
		}
		phase.turn = turn;
		let turnEnds = null;
		let target = "next-turn";
		try {
			while (true) {
				signal.throwIfAborted();
				const step = phase.step + 1;
				const decision = await this.preStep(target, {
					turn,
					step
				});
				if (decision.kind === "reject") {
					turnEnds = { kind: "blocked" };
					return false;
				}
				try {
					if (turnEnds && decision.messages.length === 0) break;
					if (phase.step === 0 && decision.messages.length === 0) {
						turnEnds = { kind: "completed" };
						return false;
					}
					signal.throwIfAborted();
					this.session.append("step/start", {
						turn,
						step
					});
					phase.step = step;
					const toolRecovery = new ToolCallRecovery();
					const stopRecovery = this.ctx.on("session/event", (session, event) => {
						if (session === this.session) toolRecovery.observe(event);
					});
					try {
						const stepEnd = await this.step(decision);
						if (turnEnds === null || turnEnds.kind !== "max-tokens") turnEnds = stepEnd;
					} catch (error) {
						try {
							for (const event of toolRecovery.results()) this.session.append("tool/result", event.data, {
								surfaceOp: "append",
								...event.sourceEventSeqs === void 0 ? {} : { sourceEventSeqs: event.sourceEventSeqs }
							});
						} catch (recoveryError) {
							throw new AggregateError([error, recoveryError], "Step failed and its pending tool results could not be recorded", { cause: error });
						}
						throw error;
					} finally {
						stopRecovery();
						this.session.append("step/end", {
							turn,
							step
						});
					}
				} finally {
					decision.toolSet.dispose();
				}
				signal.throwIfAborted();
				if (turnEnds && this.inbox.nextStep.length === 0) {
					await this.dispatch.serial("agent/turn-stopping", {
						turn,
						signal
					});
					signal.throwIfAborted();
				}
				if (turnEnds && this.inbox.nextStep.length === 0) break;
				target = "next-step";
			}
		} catch (error) {
			const cause = abortedCancelCause(signal);
			if (cause !== void 0) {
				turnEnds = {
					kind: "aborted",
					reason: cause
				};
				throw error;
			}
			turnEnds = {
				kind: "error",
				error: error instanceof LlmError ? error.failure : {
					message: errorChain(error),
					code: error instanceof ToolActivationError ? error.code : "UNKNOWN"
				}
			};
			this.throwError(error);
		} finally {
			try {
				this.session.append("turn/end", {
					turn,
					reason: turnEnds
				});
			} catch (error) {
				this.throwError(error);
			}
		}
		if (!this.inbox.hasPending) return false;
		phase.abort = new AbortController();
		phase.wakeRequested = false;
		phase.step = 0;
		return true;
	}
	async step(decision) {
		/* v8 ignore next -- private callers establish the running phase before executing a step */
		if (this.phase.kind !== "running") throw new Error(`agent "${this.id}": step outside running phase`);
		const { turn, step, abort: { signal } } = this.phase;
		signal.throwIfAborted();
		const { assembly } = decision;
		const renderedPrompt = renderPrompt(assembly);
		let firstAttempt = true;
		while (true) {
			const { config, preparedCall } = await this.prepareRequest(turn, step, decision.selection, signal);
			const sections = renderContextSections(this.loopCtx.systemPrompt.refreshContext(assembly, {
				...assembleContextFor(this, signal),
				modelSelection: decision.selection
			}));
			const context = this.runtimeContext.project(sections);
			signal.throwIfAborted();
			const startsRequestSeries = firstAttempt && decision.startsRequestSeries === true;
			const commits = this.systemPrompt.project(renderedPrompt, {
				inHistory: preparedCall?.systemPromptUpdate === "in-history",
				startsSeries: startsRequestSeries || this.requestSurfaceGeneration !== this.session.surface.contentGeneration || preparedCall?.toolUpdate === void 0 && this.toolsChanged(assembly.tools)
			});
			for (const { message, intent } of commits) this.session.append("system/message", {
				turn,
				step,
				message
			}, intent);
			let contextAdmitted = false;
			if (firstAttempt) for (const message of decision.messages) if (message.source.kind === "runtime-context") {
				if (context !== void 0 && !contextAdmitted) {
					this.session.append("user/message", context, { surfaceOp: "append" });
					contextAdmitted = true;
				}
			} else this.session.append("user/message", message, { surfaceOp: "append" });
			if (context !== void 0 && !contextAdmitted) this.session.append("user/message", context, { surfaceOp: "append" });
			firstAttempt = false;
			const request = this.buildRequest(config, preparedCall, assembly.tools, {
				turn,
				step
			}, startsRequestSeries, signal);
			const live = new AssistantStreamAttempt(this.session.id, ++this.assistantAttemptCounter, () => ++this.assistantStreamRevision, turn, step, (frame) => {
				this.dispatch.emit("agent/assistant-stream", { frame });
			});
			let started = false;
			try {
				const stream = preparedCall?.stream(request) ?? this.loopCtx.llm.stream(request);
				signal.throwIfAborted();
				live.start();
				started = true;
				for await (const chunk of stream) {
					signal.throwIfAborted();
					live.push(chunk);
				}
				signal.throwIfAborted();
			} catch (error) {
				if (!started) throw error;
				try {
					if (signal.aborted) {
						const content = live.interruptedBlocks();
						if (content.length > 0) live.settle("assistant/message", () => this.session.append("assistant/message", {
							turn,
							step,
							message: createAssistantMessage({
								content,
								source: {
									provider: request.provider,
									model: request.model,
									...live.replayState === void 0 ? {} : { replayState: live.replayState }
								}
							}),
							interrupted: true,
							...live.usage === void 0 ? {} : { usage: live.usage },
							stream: live.stream
						}, { surfaceOp: "append" }).seq);
						else live.settle("assistant/attempt", () => this.session.append("assistant/attempt", {
							turn,
							step,
							stream: live.stream
						}).seq);
					} else live.settle("assistant/attempt", () => this.session.append("assistant/attempt", {
						turn,
						step,
						stream: live.stream
					}).seq);
				} catch (settlementError) {
					throw new AggregateError([error, settlementError], "Assistant stream failed and its durable settlement was rejected", { cause: error });
				}
				throw error;
			}
			try {
				const finish = live.finish;
				if (finish.kind === "error" || finish.kind === "aborted") {
					live.settle("assistant/attempt", () => this.session.append("assistant/attempt", {
						turn,
						step,
						stream: live.stream
					}).seq);
					const action = await this.dispatch.waterfall("agent/request-error", {
						turn,
						step,
						provider: request.provider,
						failure: finish.failure,
						retryPolicy: preparedCall?.retryPolicy,
						signal
					}, () => Promise.resolve(void 0));
					signal.throwIfAborted();
					if (action?.kind !== "retry") throw LlmError.fromFailure(finish.failure);
					continue;
				}
				const message = createAssistantMessage({
					content: live.blocks(),
					source: {
						provider: request.provider,
						model: request.model,
						...live.replayState !== void 0 ? { replayState: live.replayState } : {}
					}
				});
				live.settle("assistant/message", () => this.session.append("assistant/message", {
					turn,
					step,
					message,
					...live.usage === void 0 ? {} : { usage: live.usage },
					stream: live.stream
				}, { surfaceOp: "append" }).seq);
				if (finish.kind === "max-tokens") return { kind: "max-tokens" };
				const toolCalls = message.content.filter((block) => block.type === "tool-call");
				if (toolCalls.length === 0) return { kind: "completed" };
				const maxParallelToolCalls = this.loopCtx.agentLoop.config.maxParallelToolCalls.get();
				try {
					const result = await this.loopCtx.tools.execute({
						calls: toolCalls,
						signal,
						agent: this,
						log: {
							turn,
							step
						},
						maxParallelToolCalls,
						toolSet: decision.toolSet
					});
					for (const context of result.additionalContexts) this.inbox.splice("next-step", this.inbox.nextStep.length, 0, [context]);
					return result.concluded ? { kind: "completed" } : null;
				} catch (error) {
					if (!(error instanceof ToolBatchExecutionError)) throw error;
					for (const context of error.partial.additionalContexts) this.inbox.splice("next-step", this.inbox.nextStep.length, 0, [context]);
					throw error.cause;
				}
			} catch (error) {
				if (!live.ended) live.abandon();
				throw error;
			}
		}
	}
	/** Resolve request config for the step's selection and bind its adapter before admitting model-visible input. */
	async prepareRequest(turn, step, selection, signal) {
		const { session } = this;
		const maxTokens = this.options.maxTokens;
		const { provider: _provider, model: _model, reasoningEffort: _effort, ...controls } = this.requestHeaderLogged ? requestProposal(session.requestHeader()) : maxTokens === void 0 ? {} : { maxTokens };
		const seedConfig = deepFreeze(structuredClone({
			...controls,
			...selection
		}));
		const proposedConfig = await this.dispatch.waterfall("agent/request", {
			turn,
			step,
			signal
		}, () => Promise.resolve(seedConfig));
		signal.throwIfAborted();
		if (proposedConfig.provider !== selection.provider || proposedConfig.model !== selection.model) throw new Error(`agent "${this.id}": agent/request proposed "${proposedConfig.provider}/${proposedConfig.model}" after step preparation fixed "${selection.provider}/${selection.model}"; use agent.model.select() before step preparation`);
		if (proposedConfig.reasoningEffort !== selection.reasoningEffort) throw new Error(`agent "${this.id}": agent/request proposed reasoning effort "${proposedConfig.reasoningEffort ?? "adapter default"}" after step preparation fixed "${selection.reasoningEffort ?? "adapter default"}"; use agent.model.select() before step preparation`);
		let config;
		let preparedCall;
		try {
			preparedCall = await this.loopCtx.llm.prepareCall(proposedConfig, signal);
			config = preparedCall.config;
		} catch (error) {
			if (!(error instanceof LlmError) || error.code !== "NO_ADAPTER") throw error;
			config = proposedConfig;
		}
		signal.throwIfAborted();
		return {
			config,
			...preparedCall === void 0 ? {} : { preparedCall }
		};
	}
	/** Log the resolved envelope and derive a frozen request from the admitted surface. */
	buildRequest(config, preparedCall, tools, position, startsRequestSeries, signal) {
		const { session } = this;
		const surfaceGeneration = session.surface.contentGeneration;
		const header = canonicalHeader({
			config,
			...preparedCall === void 0 ? {} : { adapterDefaults: preparedCall.adapterDefaults },
			...tools.length > 0 ? { tools } : {}
		});
		const baseline = this.session.requestHeader();
		const startsSeries = startsRequestSeries || this.requestSurfaceGeneration !== surfaceGeneration;
		let headerSeq;
		if (!this.requestHeaderLogged) {
			headerSeq = this.session.append("request/header", {
				header,
				reason: baseline === void 0 ? "initial" : "resume",
				...startsSeries ? { startsSeries: true } : {}
			}).seq;
			this.requestHeaderLogged = true;
		} else if (baseline === void 0 || !headerEquals(baseline, header)) headerSeq = this.session.append("request/header", {
			header,
			reason: "change",
			...startsSeries ? { startsSeries: true } : {}
		}).seq;
		else if (startsSeries) this.session.append("request/header", {
			header,
			reason: "series"
		});
		if (baseline !== void 0 && headerSeq !== void 0) {
			const previousNames = new Set(baseline.tools?.map((tool) => tool.name));
			const currentNames = new Set(tools.map((tool) => tool.name));
			const additions = tools.filter((tool) => !previousNames.has(tool.name)).map((tool) => ({
				type: "tool-addition",
				toolName: tool.name
			}));
			const removals = (baseline.tools ?? []).filter((tool) => !currentNames.has(tool.name)).map((tool) => ({
				type: "tool-removal",
				toolName: tool.name
			}));
			if (additions.length > 0 || removals.length > 0) session.append("developer/message", {
				...position,
				message: createDeveloperMessage({
					source: { kind: "tool-registry" },
					content: [...additions, ...removals]
				}),
				...additions.length > 0 ? { headerSeq } : {}
			}, { surfaceOp: "append" });
		}
		this.requestSurfaceGeneration = surfaceGeneration;
		const contextWindow = preparedCall?.context?.contextWindow;
		const systemPromptUpdate = preparedCall?.systemPromptUpdate;
		const requestContext = {
			provider: config.provider,
			model: config.model,
			...contextWindow === void 0 ? {} : { contextWindow },
			...systemPromptUpdate === void 0 ? {} : { systemPromptUpdate }
		};
		const previousContext = session.requestContext();
		if (previousContext?.provider !== requestContext.provider || previousContext.model !== requestContext.model || previousContext.contextWindow !== requestContext.contextWindow || previousContext.systemPromptUpdate !== requestContext.systemPromptUpdate) session.append("request/context", requestContext);
		signal.throwIfAborted();
		deepFreeze(header);
		const boundaryMessages = session.deriveMessages();
		for (const message of boundaryMessages) {
			if (this.frozenMessages.has(message)) continue;
			deepFreeze(message);
			this.frozenMessages.add(message);
		}
		Object.freeze(boundaryMessages);
		return markAgentLoopRequest(Object.freeze({
			...header.config,
			messages: boundaryMessages,
			toolHistory: session.toolHistory(),
			...header.tools !== void 0 ? { tools: header.tools } : {},
			sessionId: this.session.id,
			signal
		}));
	}
};
var __addDisposableResource$2 = function(env, value, async) {
	if (value !== null && value !== void 0) {
		if (typeof value !== "object" && typeof value !== "function") throw new TypeError("Object expected.");
		var dispose, inner;
		if (async) {
			if (!Symbol.asyncDispose) throw new TypeError("Symbol.asyncDispose is not defined.");
			dispose = value[Symbol.asyncDispose];
		}
		if (dispose === void 0) {
			if (!Symbol.dispose) throw new TypeError("Symbol.dispose is not defined.");
			dispose = value[Symbol.dispose];
			if (async) inner = dispose;
		}
		if (typeof dispose !== "function") throw new TypeError("Object not disposable.");
		if (inner) dispose = function() {
			try {
				inner.call(this);
			} catch (e) {
				return Promise.reject(e);
			}
		};
		env.stack.push({
			value,
			dispose,
			async
		});
	} else if (async) env.stack.push({ async: true });
	return value;
};
var __disposeResources$2 = (function(SuppressedError) {
	return function(env) {
		function fail(e) {
			env.error = env.hasError ? new SuppressedError(e, env.error, "An error was suppressed during disposal.") : e;
			env.hasError = true;
		}
		var r, s = 0;
		function next() {
			while (r = env.stack.pop()) try {
				if (!r.async && s === 1) return s = 0, env.stack.push(r), Promise.resolve().then(next);
				if (r.dispose) {
					var result = r.dispose.call(r.value);
					if (r.async) return s |= 2, Promise.resolve(result).then(next, function(e) {
						fail(e);
						return next();
					});
				} else s |= 1;
			} catch (e) {
				fail(e);
			}
			if (s === 1) return env.hasError ? Promise.reject(env.error) : Promise.resolve();
			if (env.hasError) throw env.error;
		}
		return next();
	};
})(typeof SuppressedError === "function" ? SuppressedError : function(error, suppressed, message) {
	var e = new Error(message);
	return e.name = "SuppressedError", e.error = error, e.suppressed = suppressed, e;
});
/** Fiber states that cannot own or serve a new lifecycle. */
const INACTIVE_STATES = /* @__PURE__ */ new Set([
	5,
	4,
	3
]);
/** Re-throw one collected failure as itself, or several as one `AggregateError`. */
function throwCollectedFailures(failures, message) {
	if (failures.length === 1) throw failures[0];
	if (failures.length > 1) throw new AggregateError(failures, message);
}
/** Factory-level ownership: live agent teardowns plus config startup work. */
var FactoryOwnership = class {
	fiber;
	accepting = true;
	teardown = new AbortController();
	inactive = Promise.withResolvers();
	liveAgents = /* @__PURE__ */ new Set();
	startupTasks = /* @__PURE__ */ new Set();
	constructor(fiber) {
		this.fiber = fiber;
	}
	/** Aborts (reason: `agent loop is not active` error) when factory teardown begins. */
	get signal() {
		return this.teardown.signal;
	}
	isActive() {
		return this.accepting && !INACTIVE_STATES.has(this.fiber.state);
	}
	/** Track one live agent's shared teardown until it has run. */
	track(dispose) {
		this.liveAgents.add(dispose);
		return () => {
			this.liveAgents.delete(dispose);
		};
	}
	/** Join config startup work that begins before an agent exists. */
	trackStartup(job) {
		this.startupTasks.add(job);
		const forget = () => {
			this.startupTasks.delete(job);
		};
		job.then(forget, forget);
	}
	/** Join one public create/resume continuation; factory dispose awaits its settlement. */
	trackWrapper(job) {
		this.trackStartup(job.then(() => void 0, () => void 0));
	}
	/** Resolve `task`, or stop waiting when factory teardown begins. */
	async waitWhileActive(job) {
		await Promise.race([job, this.inactive.promise]);
	}
	async dispose() {
		this.accepting = false;
		this.teardown.abort(/* @__PURE__ */ new Error("agent loop is not active"));
		this.inactive.resolve();
		const settlements = await Promise.allSettled([...[...this.liveAgents].map((dispose) => dispose()), ...this.startupTasks]);
		const failures = [];
		for (const result of settlements) if (result.status === "rejected") failures.push(result.reason);
		throwCollectedFailures(failures, "agent loop disposal failed");
	}
};
/** Await `operation`, or throw the signal's reason as soon as it aborts. */
async function raceAbort(operation, signal, id) {
	const toAbortError = () => signal.reason instanceof Error ? signal.reason : new Error(`agent "${id}" creation aborted`, { cause: signal.reason });
	if (signal.aborted) throw toAbortError();
	const aborted = Promise.withResolvers();
	const listener = () => {
		aborted.reject(toAbortError());
	};
	signal.addEventListener("abort", listener, { once: true });
	try {
		return await Promise.race([Promise.resolve(operation), aborted.promise]);
	} finally {
		signal.removeEventListener("abort", listener);
	}
}
/** Start an abortable operation and release a value that arrives after cancellation. */
async function raceAbortCall(operation, signal, id, releaseAbandoned) {
	if (signal.aborted) throw signal.reason instanceof Error ? signal.reason : new Error(`agent "${id}" creation aborted`, { cause: signal.reason });
	const pending = Promise.resolve().then(operation);
	try {
		return await raceAbort(pending, signal, id);
	} catch (error) {
		if (signal.aborted && releaseAbandoned !== void 0) pending.then(releaseAbandoned, () => void 0);
		throw error;
	}
}
/** Reject an output-token cap that cannot be represented exactly on the request wire. */
function assertAgentOptions(options) {
	if (options.maxTokens !== void 0 && (!Number.isSafeInteger(options.maxTokens) || options.maxTokens <= 0)) throw new TypeError("agent maxTokens must be a positive safe integer");
}
/**
* Context key a launcher sets before any Loader entry mounts
* (`ctx.provide(CONFIGURED_AGENT_IDENTITIES_KEY, identities)`) to fix
* configured agents' session identities without a config key, so an overlay
* repointing the row's model route cannot drop them.
*/
const CONFIGURED_AGENT_IDENTITIES_KEY = "configuredAgentIdentities";
/**
* Apply launcher-owned identities over the configured agents, replacing both
* identity keys for every entry the launcher named so a config-supplied
* identity can never survive alongside a launcher-supplied one.
* @param agents - the configured agent entries.
* @param identities - launcher identities keyed by configured agent `id`, or `undefined`.
* @returns the entries with launcher-owned identities applied.
*/
function applyLauncherIdentities(agents, identities) {
	if (identities === void 0) return agents;
	return agents.map((agent) => {
		const identity = identities[agent.id];
		if (identity === void 0) return agent;
		const { sessionId: _sessionId, resumeSessionId: _resumeSessionId, ...rest } = agent;
		return identity.resume ? {
			...rest,
			resumeSessionId: identity.id
		} : {
			...rest,
			sessionId: identity.id
		};
	});
}
/** Reject self-contained identity conflicts before any configured agent starts. */
function validateConfiguredAgents(agents) {
	const exactIdentities = /* @__PURE__ */ new Map();
	for (const { id, sessionId, resumeSessionId } of agents) {
		const hasResumeId = resumeSessionId !== void 0 && resumeSessionId !== "";
		if (sessionId !== void 0 && hasResumeId) throw new Error(`agent "${id}": sessionId and resumeSessionId are mutually exclusive`);
		const exactIdentity = hasResumeId ? resumeSessionId : sessionId;
		if (exactIdentity === void 0) continue;
		const firstId = exactIdentities.get(exactIdentity);
		if (firstId !== void 0) throw new Error(`agents "${firstId}" and "${id}" use duplicate exact session identity "${exactIdentity}"`);
		exactIdentities.set(exactIdentity, id);
	}
}
/** Concrete agent factory and driver service. */
var AgentLoop = class extends Service {
	static inject = [
		"agents",
		"sessions",
		"llm",
		"tools",
		"systemPrompt",
		"sessionProjections"
	];
	/** Runtime schema for declarative agents. */
	static Config = Schema.object({
		maxParallelToolCalls: Schema.number().step(1).min(1).default(10).volatile(),
		agents: Schema.array(Schema.object({
			id: Schema.string().required(),
			sessionId: Schema.string().min(1),
			provider: Schema.string(),
			model: Schema.string(),
			reasoningEffort: Schema.string().min(1),
			maxTokens: Schema.number().step(1).min(1).max(Number.MAX_SAFE_INTEGER),
			cwd: Schema.string(),
			resumeSessionId: Schema.string()
		})).default([])
	});
	/** Validated configuration owned by the agent-loop service. */
	config;
	ownership;
	/** Plain holder prevents Cordis from re-tracing the factory's dependency context through a caller shadow. */
	runtime;
	modelProjectionHandle;
	inboxProjectionHandle;
	constructor(ctx, config) {
		super(ctx, "agentLoop");
		this.config = {
			agents: applyLauncherIdentities(config.agents, ctx.get(CONFIGURED_AGENT_IDENTITIES_KEY)),
			maxParallelToolCalls: config.maxParallelToolCalls
		};
		validateConfiguredAgents(this.config.agents);
		this.ownership = new FactoryOwnership(ctx.fiber);
		this.runtime = { ctx };
	}
	async [Service.init]() {
		const ctx = this.runtime.ctx;
		const ownership = this.ownership;
		ctx.effect(() => () => ownership.dispose(), "agentLoop.transactions()");
		this.modelProjectionHandle = await ctx.sessionProjections.register(modelSelectionProjectionDefinition);
		this.inboxProjectionHandle = await ctx.sessionProjections.register(inboxProjectionDefinition);
		ctx.effect(() => ctx.agents.setFactory(this), "agentLoop.setFactory()");
		ctx.systemPrompt.variable("provider", (context) => context.modelSelection?.provider ?? context.agent?.options.provider);
		ctx.systemPrompt.variable("model", (context) => context.modelSelection?.model ?? context.agent?.options.model);
		for (const { id, sessionId, cwd, resumeSessionId, ...options } of this.config.agents) {
			const meta = cwd === void 0 ? {} : { cwd };
			if (resumeSessionId === void 0 || resumeSessionId === "") {
				const configuredId = sessionId ?? brandString(`${id}-session-${randomUUID()}`);
				const persistence = sessionId === void 0 ? void 0 : ctx.get("sessionPersistence");
				if (persistence === void 0) {
					const startup = this.create(configuredId, options, meta).then(() => void 0, (error) => {
						this.reportConfiguredStartupFailure(id, "restore", configuredId, error);
					});
					this.ownership.trackStartup(startup);
				} else {
					const startup = this.restoreOrCreateConfigured(ctx, persistence, configuredId, options, meta).catch((error) => {
						this.reportConfiguredStartupFailure(id, "restore", configuredId, error);
					});
					this.ownership.trackStartup(startup);
				}
				continue;
			}
			ctx.effect(() => {
				return ctx.inject(["sessionPersistence"], (childCtx) => {
					this.resumeWith(ctx, childCtx.sessionPersistence, {
						resumeSessionId,
						agentOptions: options,
						setup: (_agentCtx, agent) => {
							this.applyConfiguredRoute(agent, options);
						}
					}).catch((error) => {
						this.reportConfiguredStartupFailure(id, "resume", resumeSessionId, error);
					});
				}).dispose;
			}, `agentLoop.resume(${id})`);
		}
	}
	applyConfiguredRoute(agent, options) {
		const { provider, model, reasoningEffort } = options;
		if (!provider || !model) return;
		const previous = agent.model.current();
		const selection = {
			provider,
			model,
			...reasoningEffort === void 0 ? {} : { reasoningEffort }
		};
		if (selection.reasoningEffort === void 0 && previous !== void 0 && previous.provider === selection.provider && previous.model === selection.model && previous.reasoningEffort !== void 0) selection.reasoningEffort = previous.reasoningEffort;
		agent.model.select(selection);
	}
	/** Report a contained declarative-start failure to identity-bound consumers. */
	reportConfiguredStartupFailure(configId, action, sessionId, error) {
		if (!this.ownership.isActive()) return;
		this.ctx.logger.warn(`agent "${configId}": config-driven ${action} of "${sessionId}" failed: ${errorChain(error)}`);
		const args = ["agent-loop/config-start-failed", {
			sessionId,
			error
		}];
		for (const callback of this.ctx.events.dispatch("emit", args)) try {
			const returned = callback(...args);
			Promise.resolve(returned).catch((listenerError) => {
				this.ctx.logger.warn(`agent "${configId}": config-start-failed listener rejected: ${errorChain(listenerError)}`);
			});
		} catch (listenerError) {
			this.ctx.logger.warn(`agent "${configId}": config-start-failed listener threw: ${errorChain(listenerError)}`);
		}
	}
	/** Restore a materialized exact config identity on remount, or create it on first use. */
	async restoreOrCreateConfigured(ownerCtx, persistence, sessionId, agentOptions, meta) {
		await this.waitForDrainingConfiguredIdentity(ownerCtx, sessionId);
		if (!this.ownership.isActive()) return;
		try {
			await this.resumeWith(ownerCtx, persistence, {
				resumeSessionId: sessionId,
				agentOptions,
				setup: (_agentCtx, agent) => {
					this.applyConfiguredRoute(agent, agentOptions);
				}
			});
			return;
		} catch (error) {
			if (!this.ownership.isActive()) return;
			if (!(error instanceof SessionPersistenceNotFoundError)) throw error;
		}
		await this.create(sessionId, agentOptions, meta);
	}
	/** Wait for a draining same-id lifecycle to finish registry teardown. */
	async waitForDrainingConfiguredIdentity(ownerCtx, sessionId) {
		if (ownerCtx.agents.get(sessionId) === void 0 && ownerCtx.sessions.get(sessionId) === void 0) return;
		const released = Promise.withResolvers();
		const checkReleased = () => {
			if (ownerCtx.agents.get(sessionId) === void 0 && ownerCtx.sessions.get(sessionId) === void 0) released.resolve();
		};
		const disposeAgentListener = ownerCtx.on("agent/disposed", () => {
			checkReleased();
		});
		const disposeSessionListener = ownerCtx.on("session/disposed", checkReleased);
		try {
			checkReleased();
			await this.ownership.waitWhileActive(released.promise);
		} finally {
			disposeAgentListener();
			disposeSessionListener();
		}
	}
	/**
	* Own initialization and teardown from an acquired Session to a published Agent.
	* Registers factory teardown and caller cancellation before constructing the scope.
	* Failed initialization drains cleanup while retaining stored events and inbox input.
	* @param ownerCtx - caller context that owns the Agent lifecycle.
	* @param options - acquired Session/write handle, loop options, start source, setup, and cancellation.
	* @returns the initialized Agent and its shared disposer.
	*/
	async initializeAgent(ownerCtx, options) {
		const { session, agentOptions, source, stored, setup, signal: callerSignal } = options;
		const id = session.id;
		const loopCtx = this.runtime.ctx;
		const abort = new AbortController();
		const onCallerAbort = () => {
			abort.abort(callerSignal?.reason instanceof Error ? callerSignal.reason : new Error(`agent "${id}" creation aborted`, { cause: callerSignal?.reason }));
		};
		const onFactoryTeardown = () => {
			abort.abort(this.ownership.signal.reason);
		};
		callerSignal?.addEventListener("abort", onCallerAbort, { once: true });
		this.ownership.signal.addEventListener("abort", onFactoryTeardown, { once: true });
		let machine;
		let detachSession;
		let detachAgent;
		let disposing;
		let publication;
		let ready = false;
		const machineReady = Promise.withResolvers();
		const teardown = () => disposing ??= (async () => {
			abort.abort(/* @__PURE__ */ new Error(this.ownership.isActive() ? `agent "${id}" lifecycle disposed` : "agent loop is not active"));
			callerSignal?.removeEventListener("abort", onCallerAbort);
			this.ownership.signal.removeEventListener("abort", onFactoryTeardown);
			const failures = [];
			try {
				if (publication !== void 0) await publication.promise;
				/* v8 ignore next -- Cordis effect teardown waits for synchronous setup before observing the machine slot. */
				if (machine === void 0) await machineReady.promise;
				/* v8 ignore next -- setup failure untracks this disposer before resolving without a machine. */
				if (machine !== void 0) {
					try {
						machine.cancel({ kind: "disposed" }, { keepInbox: !ready });
					} catch (error) {
						failures.push(error);
					}
					await machine.whenIdle();
				}
			} catch (error) {
				failures.push(error);
			}
			try {
				await machine?.scope.dispose();
			} catch (error) {
				failures.push(error);
			}
			try {
				await stored?.handle.close();
			} catch (error) {
				failures.push(error);
			}
			try {
				detachAgent?.();
				detachSession?.();
			} finally {
				untrack();
			}
			throwCollectedFailures(failures, `agent "${id}" disposal failed`);
		})();
		let unfollowScope;
		let unfollowOwner;
		const dispose = async () => {
			try {
				await teardown();
			} finally {
				await Promise.all([unfollowOwner(), unfollowScope?.()]);
			}
		};
		const untrack = this.ownership.track(dispose);
		try {
			assertAgentOptions(agentOptions);
			ownerCtx.fiber.assertActive();
			/* v8 ignore next -- unreachable backstop for factory ownership */
			if (!this.ownership.isActive()) throw new Error("agent loop is not active");
			if (callerSignal?.aborted) throw callerSignal.reason instanceof Error ? callerSignal.reason : new Error(`agent "${id}" creation aborted`, { cause: callerSignal.reason });
			const lastTurn = loopCtx.agents.turnBoundaryOf(session).lastTurn;
			const projections = {
				modelSelection: this.modelProjectionHandle.readerFor(session),
				inbox: this.inboxProjectionHandle.readerFor(session)
			};
			unfollowOwner = ownerCtx.effect(function* () {
				const created = machine = new ReactLoopAgent(loopCtx, id, agentOptions, session, projections, lastTurn, abort.signal);
				machineReady.resolve();
				if (!INACTIVE_STATES.has(loopCtx.fiber.state)) unfollowScope = loopCtx.effect(function* () {
					yield created.scope.rawDispose;
					yield () => teardown();
				}, `agentLoop.scope(${id})`);
				yield async () => {
					abort.abort(/* @__PURE__ */ new Error(`agent "${id}" setup aborted: owner disposed during setup`));
					try {
						await teardown();
					} finally {
						await unfollowScope?.();
					}
				};
			}, `agentLoop.lifecycle(${id})`);
		} catch (error) {
			machineReady.resolve();
			untrack();
			callerSignal?.removeEventListener("abort", onCallerAbort);
			this.ownership.signal.removeEventListener("abort", onFactoryTeardown);
			await stored?.handle.close().catch((_closeError) => {});
			throw error;
		}
		const assertLive = () => {
			if (!abort.signal.aborted) return;
			/* v8 ignore next -- unreachable String() arm, see above */
			throw abort.signal.reason instanceof Error ? abort.signal.reason : new Error(String(abort.signal.reason));
		};
		try {
			/* v8 ignore next -- a synchronous effect exhausts the generator before returning */
			if (machine === void 0) throw new Error(`agent "${id}" lifecycle did not construct its driver`);
			const agent = machine;
			assertLive();
			return await agent.runMaintenance(async () => {
				publication = Promise.withResolvers();
				try {
					assertLive();
					await this.appendUnstoredSuffix(stored, session);
					assertLive();
					detachSession = agent.ctx.sessions.enter(session);
					agent.ctx.sessions.announce(session);
					assertLive();
					const setupCommit = await raceAbort(setup?.(agent.ctx, agent), abort.signal, id);
					assertLive();
					setupCommit?.commit();
					assertLive();
					detachAgent = loopCtx.agents.enter(agent);
					await loopCtx.agents.announce(agent, source, abort.signal);
					assertLive();
					ready = true;
					callerSignal?.removeEventListener("abort", onCallerAbort);
					return {
						agent,
						dispose
					};
				} catch (error) {
					agent.cancel({ kind: "disposed" }, { keepInbox: true });
					throw error;
				} finally {
					publication.resolve();
					publication = void 0;
				}
			});
		} catch (error) {
			await dispose().catch((_disposeError) => {});
			throw error;
		}
	}
	/**
	* Create an agent and session under one caller-supplied identity, owned by
	* the accessing fiber. Constructor-driven config calls mint a fresh combined
	* id before entering this boundary. When a persistence backend is mounted,
	* the session's durable identity and any seed are stored before publication.
	* @param id - shared agent/session identity.
	* @param options - concrete loop options.
	* @param meta - optional fresh-session workspace metadata.
	* @returns the published running agent.
	*/
	async create(id, options = {}, meta = {}) {
		const env_1 = {
			stack: [],
			error: void 0,
			hasError: false
		};
		try {
			const preparation = __addDisposableResource$2(env_1, SessionPreparation.create(this.runtime.ctx.sessions.prepare(id, { meta })), false);
			const stored = await this.createStoredSession(preparation.session);
			return (await this.initializeAgent(this.ctx, {
				session: preparation.session,
				stored,
				agentOptions: options,
				source: "startup"
			})).agent;
		} catch (e_1) {
			env_1.error = e_1;
			env_1.hasError = true;
		} finally {
			__disposeResources$2(env_1);
		}
	}
	/**
	* Take a fresh session's write ownership when persistence is mounted.
	* The constructor seed is stored before Session store entry. Setup then
	* appends through the live event feed; creation failure retains any events
	* already written to the handle.
	* @param session - the unpublished session to store.
	* @param signal - optional cancellation forwarded to the backend create.
	* @returns the owned handle and stored cursor, or `undefined` without a backend.
	*/
	async createStoredSession(session, signal) {
		const persistence = this.runtime.ctx.get("sessionPersistence");
		if (persistence === void 0) return void 0;
		return {
			handle: await persistence.create(session.header, {
				inheritedEventCount: session.inheritedEventCount,
				...signal === void 0 ? {} : { signal }
			}),
			storedCount: 0
		};
	}
	/**
	* Durably store the session events appended since the last stored cursor.
	* @param stored - the session's owned handle and stored cursor, if any.
	* @param session - the unpublished session whose suffix is stored.
	*/
	async appendUnstoredSuffix(stored, session) {
		if (stored === void 0) return;
		const suffix = session.snapshotEvents(SessionLogOffset(stored.storedCount));
		if (suffix.length > 0) await stored.handle.append(suffix);
		stored.storedCount += suffix.length;
	}
	/**
	* Create an owned agent on a caller-supplied session id.
	* @param ownerCtx - caller context that structurally owns the lifecycle.
	* @param options - identities, optional live parent, session seed/metadata, loop options, setup, and cancellation.
	* @returns the published handle.
	*/
	async createAgent(ownerCtx, options) {
		const preparation = SessionPreparation.create(this.runtime.ctx.sessions.prepare(options.sessionId, {
			...options.seed === void 0 ? {} : { seed: options.seed },
			...options.meta === void 0 ? {} : { meta: options.meta },
			...options.inheritedEventCount === void 0 ? {} : { inheritedEventCount: options.inheritedEventCount }
		}));
		const published = (async () => {
			const env_2 = {
				stack: [],
				error: void 0,
				hasError: false
			};
			try {
				const ownedPreparation = __addDisposableResource$2(env_2, preparation, false);
				const stored = options.signal === void 0 ? await this.createStoredSession(ownedPreparation.session) : await raceAbortCall(() => this.createStoredSession(ownedPreparation.session, options.signal), options.signal, options.sessionId, (abandoned) => {
					abandoned?.handle.close().catch(() => {});
				});
				return await this.initializeAgent(ownerCtx, {
					session: ownedPreparation.session,
					stored,
					agentOptions: options.agentOptions ?? {},
					setup: options.setup,
					signal: options.signal,
					source: "startup"
				});
			} catch (e_2) {
				env_2.error = e_2;
				env_2.hasError = true;
			} finally {
				__disposeResources$2(env_2);
			}
		})();
		this.ownership.trackWrapper(published);
		return published;
	}
	/**
	* Resume an owned agent from the configured persistence service.
	* @param ownerCtx - caller context that owns load, setup, and the live lifecycle.
	* @param options - persisted identity, optional live parent, loop options, setup, and cancellation.
	* @returns the published handle.
	*/
	async resume(ownerCtx, options) {
		const persistence = this.runtime.ctx.get("sessionPersistence");
		if (persistence === void 0) throw new Error("cannot resume: session persistence is not configured (load a dsh-session-persistence backend)");
		return this.resumeWith(ownerCtx, persistence, options);
	}
	/** Resume through an explicit persistence handle used by the deferred config path. */
	resumeWith(ownerCtx, persistence, options) {
		const id = options.resumeSessionId;
		const published = (async () => {
			const ownerAbort = new AbortController();
			const unfollowOwner = ownerCtx.effect(() => () => {
				ownerAbort.abort(/* @__PURE__ */ new Error(`agent "${id}" setup aborted: owner disposed during setup`));
			}, `agentLoop.resume-load(${id})`);
			const fused = AbortSignal.any([
				...options.signal === void 0 ? [] : [options.signal],
				ownerAbort.signal,
				this.ownership.signal
			]);
			let handle;
			let stored;
			let preparation;
			try {
				try {
					handle = await raceAbortCall(() => persistence.open(id, "write", { signal: fused }), fused, id, (abandoned) => {
						abandoned.close();
					});
					const coldRead = await handle.read(0, void 0, { signal: fused });
					fused.throwIfAborted();
					const persisted = coldRead.events;
					const closers = interruptedTurnClosers(persisted);
					if (closers.length > 0) await handle.append(closers);
					preparation = SessionPreparation.create(this.runtime.ctx.sessions.prepare(id, {
						seed: [...persisted, ...closers],
						meta: structuredClone(handle.header),
						inheritedEventCount: handle.inheritedEventCount,
						eventState: coldRead.eventState
					}));
					stored = {
						handle,
						storedCount: persisted.length + closers.length
					};
					await this.appendUnstoredSuffix(stored, preparation.session);
				} finally {
					await unfollowOwner();
				}
				ownerCtx.fiber.assertActive();
				if (!this.ownership.isActive()) throw new Error("agent loop is not active");
				const owned = stored;
				handle = void 0;
				return await this.initializeAgent(ownerCtx, {
					session: preparation.session,
					stored: owned,
					agentOptions: options.agentOptions ?? {},
					setup: options.setup,
					signal: options.signal,
					source: "resume"
				});
			} finally {
				preparation?.[Symbol.dispose]();
				await handle?.close().catch(() => {});
			}
		})();
		this.ownership.trackWrapper(published);
		return published;
	}
};
// node_modules/@deepseek-ai/dsh-atomic-write/lib/index.js
/**
* Zero-dependency atomic file replacement and writer coordination.
* `writeFileAtomic` writes a random-suffix sibling with exclusive create and
* the caller's permission bits, then renames it over the target, so readers
* observe either the old or the new complete content and a replaced file ends
* up with exactly the stated mode. `withFileLock` serializes cross-process
* writers of one file through a `wx`-created `<file>.lock` sibling, so a
* read-modify-write cycle can never resurrect a state another writer just
* replaced; readers stay lock-free because the rename commit is atomic. A lock
* whose recorded holder process no longer exists is taken over.
* @module @deepseek-ai/dsh-atomic-write
*/
const WINDOWS_TRANSIENT_RENAME_ERRORS = /* @__PURE__ */ new Set([
	"EACCES",
	"EBUSY",
	"EPERM"
]);
const WINDOWS_RENAME_RETRY_INITIAL_MS = 20;
const WINDOWS_RENAME_RETRY_MAX_MS = 200;
const WINDOWS_RENAME_RETRY_LIMIT = 8;
/** Whether Windows reported temporary interference with an atomic replacement. */
function isTransientWindowsRenameError(error) {
	if (process.platform !== "win32") return false;
	return WINDOWS_TRANSIENT_RENAME_ERRORS.has(error?.code ?? "");
}
/** Replace the target after bounded retries for transient Windows interference. */
async function renameAtomicTemp(temp, filename) {
	let delay = WINDOWS_RENAME_RETRY_INITIAL_MS;
	for (let retries = 0;; retries += 1) {
		try {
			await rename(temp, filename);
			return;
		} catch (error) {
			if (!isTransientWindowsRenameError(error)) throw error;
			if (retries >= WINDOWS_RENAME_RETRY_LIMIT) throw error;
		}
		await new Promise((resolve) => setTimeout(resolve, delay));
		delay = Math.min(delay * 2, WINDOWS_RENAME_RETRY_MAX_MS);
	}
}
/**
* Replace `filename` with `content` in one atomic step, creating parent
* directories. The content is first written to a random-suffix sibling opened
* with exclusive create (`wx`): the open refuses to follow a symlink planted
* at the temp path, and the fresh inode carries `options.mode` through the
* rename, so replacing a wider-permission file narrows it without a chmod
* race. The rename also replaces a symlinked target itself instead of writing
* through to its referent, and the same-directory sibling keeps the rename on
* one filesystem. Windows replacement retries transient `EACCES`, `EBUSY`,
* and `EPERM` failures for a bounded interval while the complete temp file
* remains the rename source. On any remaining failure the temp file is
* removed and the failure rethrown. Crash durability (fsync) is out of scope.
* @param filename - final path receiving the content.
* @param content - complete next file content.
* @param options - permission bits for the replacement inode.
*/
async function writeFileAtomic(filename, content, options) {
	await mkdir(dirname(filename), {
		recursive: true,
		...options.dirMode === void 0 ? {} : { mode: options.dirMode }
	});
	const temp = `${filename}.${randomBytes(6).toString("hex")}.tmp`;
	try {
		await writeFile(temp, content, {
			mode: options.mode,
			flag: "wx"
		});
		await renameAtomicTemp(temp, filename);
	} catch (error) {
		await rm(temp, { force: true });
		throw error;
	}
}
/** Whether an exclusive create found an existing lock. */
async function isLockContention(error, lockPath) {
	const code = error?.code;
	if (code === "EEXIST") return true;
	if (code !== "EPERM") return false;
	try {
		await lstat(lockPath);
		return true;
	} catch {
		return false;
	}
}
/** Whether the holder a `<pid>\n` record names is proven gone: a signal probe finds no such process. */
function holderExited(record) {
	if (!/^\d+\n$/.test(record)) return false;
	const pid = Number(record.trim());
	if (pid === 0 || pid > 2147483647) return false;
	if (pid === process.pid) return false;
	try {
		process.kill(pid, 0);
		return false;
	} catch (error) {
		return error.code === "ESRCH";
	}
}
/** The lock file's content, or undefined when it cannot be read. */
async function readLockRecord(lockPath) {
	try {
		return await readFile(lockPath, "utf8");
	} catch (error) {
		return;
	}
}
/**
* Remove the lock when its recorded holder exited. Contenders that read the
* same record serialize on a claim file named after it. Under the claim, the
* claimant re-reads the lock and probes its PID again, and removes it only
* when it still holds that record and that PID is still gone: the record's
* holder can no longer release it, and no other contender can remove it
* without the claim, so a removal never deletes a lock another contender
* acquired after the dead holder's, including one whose holder reused the PID.
* @returns Whether this call removed the dead holder's lock.
*/
async function takeOverExitedLock(lockPath) {
	const record = await readLockRecord(lockPath);
	if (record === void 0 || !holderExited(record)) return false;
	const claim = `${lockPath}.takeover-${createHash("sha256").update(record).digest("hex").slice(0, 16)}`;
	try {
		await writeFile(claim, `${process.pid}\n`, {
			mode: 384,
			flag: "wx"
		});
	} catch (error) {
		const code = error.code;
		if (code === "EEXIST" || code === "EPERM") return false;
		throw error;
	}
	try {
		if (await readLockRecord(lockPath) !== record || !holderExited(record)) return false;
		try {
			await rm(lockPath, { force: true });
		} catch (error) {
			return false;
		}
		return true;
	} finally {
		await rm(claim, { force: true }).catch((error) => {});
	}
}
/**
* Retry cadence for a contended lock. These stay robustness invariants of the
* cross-process write protocol rather than deployment tunables: they govern how
* often a contender asks, which no caller has a reason to vary.
*/
const LOCK_RETRY_INITIAL_MS = 20;
const LOCK_RETRY_MAX_MS = 200;
/**
* How long a contender waits when the caller states no limit — sized for the
* render-and-rename cycle every call site had when this package was written.
* Expiry fails the contender rather than guessing whether the existing lock
* still has an owner. How long is *worth* waiting is a property of the
* operation the lock holder runs, which is why {@link FileLockOptions.waitMs}
* exists; the value here is the floor for an operation that does file work
* alone.
*/
const DEFAULT_LOCK_WAIT_MS = 2e3;
/**
* Hold the cross-process writer lock for `filename` around one operation. The
* lock is a `wx`-created sibling (`<filename>.lock`); paired with the
* rename-based commit of {@link writeFileAtomic}, readers stay lock-free and
* only writers contend. `EEXIST` is contention directly; an `EPERM` is
* contention only when a fresh `lstat` confirms the lock path exists, covering
* Windows exclusive-create behavior. Windows retries one unconfirmed EPERM
* because the holder can release before the probe; a repeated unconfirmed
* permission error is rethrown. The lock records its holder's PID. A contender
* removes the lock and retries at once when no process with that PID exists
* (`ESRCH`); any other lock, including one whose holder exists under another
* user (`EPERM`) or whose record is incomplete, is waited for. Contention backs
* off exponentially and times out after the deadline. A holder whose PID a
* live process reused keeps its lock until an operator removes it. Takeover
* proves only that the recorded process exited: an operation that starts other
* writers must stop them with it or leave its successor a way to find them.
* PIDs are compared on the contender's host, so writers on other hosts or in
* other PID namespaces sharing the file are unsupported and could both hold
* the lock. The parent directory must exist.
* @param filename - the file whose writers this lock serializes.
* @param operation - the read-render-commit cycle to run while holding the lock.
* @param options - acquisition options; omitted waits {@link DEFAULT_LOCK_WAIT_MS}.
* @returns the operation's result; the lock releases on both outcomes.
*/
async function withFileLock(filename, operation, options) {
	const lockPath = `${filename}.lock`;
	const deadline = Date.now() + (options?.waitMs ?? DEFAULT_LOCK_WAIT_MS);
	let delay = LOCK_RETRY_INITIAL_MS;
	let retriedUnconfirmedPermissionError = false;
	for (;;) {
		options?.signal?.throwIfAborted();
		try {
			await writeFile(lockPath, `${process.pid}\n`, {
				mode: 384,
				flag: "wx"
			});
			break;
		} catch (error) {
			if (!await isLockContention(error, lockPath)) {
				if (process.platform !== "win32" || error?.code !== "EPERM" || retriedUnconfirmedPermissionError) throw error;
				retriedUnconfirmedPermissionError = true;
			} else if (await takeOverExitedLock(lockPath)) continue;
		}
		if (Date.now() >= deadline) throw new Error(`atomic-write: timed out waiting for the writer lock at ${lockPath}`);
		await setTimeout$1(delay, void 0, { signal: options?.signal });
		delay = Math.min(delay * 2, LOCK_RETRY_MAX_MS);
	}
	try {
		options?.signal?.throwIfAborted();
		return await operation();
	} finally {
		await rm(lockPath, { force: true });
	}
}
// node_modules/@deepseek-ai/dsh-home-paths/lib/index.js
/**
* Shared filesystem path helpers for DeepSeek Harness user data.
*
* @module @deepseek-ai/dsh-home-paths
*/
/** Directory name for the default DeepSeek Harness home under the OS home. */
const DSH_HOME_DIR_NAME = ".dsh";
/** Environment variable that overrides the default DeepSeek Harness home. */
const DSH_HOME_ENV = "DSH_HOME";
/**
* Resolve the default DeepSeek Harness home using Node's platform path rules.
* @returns the absolute default harness home path.
*/
function defaultDshHome() {
	return join(homedir(), DSH_HOME_DIR_NAME);
}
/**
* Expand supported tilde prefixes against the operating-system home.
* @param path - configured path that may begin with `~`, `~/`, or `~\`.
* @returns the expanded path, or the original value when no supported prefix is present.
*/
function expandHomePath(path) {
	if (path === "~") return homedir();
	if (path.startsWith("~/") || path.startsWith("~\\")) return join(homedir(), path.slice(2));
	return path;
}
/**
* Resolve one user-data root from an explicit path, an environment override, and a default.
* @param configured - explicit path, which has highest precedence.
* @param env - environment mapping to read.
* @param envName - environment variable that overrides the default.
* @param fallback - default root, used when neither the explicit path nor the environment provides one.
* @returns the normalized absolute root.
*/
function resolveRoot(configured, env, envName, fallback) {
	const fromEnv = env[envName];
	return resolve(expandHomePath(configured ?? (fromEnv !== void 0 && fromEnv.trim().length > 0 ? fromEnv : fallback())));
}
/**
* Resolve the single-root DeepSeek Harness home.
*
* Precedence, highest first: an explicit configured path, `$DSH_HOME`, then
* `~/.dsh`. The harness keeps all user data under one root. An empty or
* whitespace-only `$DSH_HOME` is treated as unset, so a blank override never
* resolves the home to the current working directory.
* @param configured - explicit harness-home override, which has highest precedence.
* @param env - environment mapping used to read `DSH_HOME`.
* @returns the normalized absolute harness home path.
*/
function resolveDshHome(configured, env = process.env) {
	return resolveRoot(configured, env, DSH_HOME_ENV, defaultDshHome);
}
// node_modules/eventsource-parser/dist/stream.js
var EventSourceParserStream = class extends TransformStream {
	constructor({ onError, onRetry, onComment, maxBufferSize } = {}) {
		let parser;
		super({
			start(controller) {
				parser = createParser({
					onEvent: (event) => {
						controller.enqueue(event);
					},
					onError(error) {
						typeof onError == "function" && onError(error), (onError === "terminate" || error.type === "max-buffer-size-exceeded") && controller.error(error);
					},
					onRetry,
					onComment,
					maxBufferSize
				});
			},
			transform(chunk) {
				parser.feed(chunk);
			}
		});
	}
};
// node_modules/semver/internal/constants.js
var require_constants = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	module.exports = {
		MAX_LENGTH: 256,
		MAX_SAFE_COMPONENT_LENGTH: 16,
		MAX_SAFE_BUILD_LENGTH: 250,
		MAX_SAFE_INTEGER: Number.MAX_SAFE_INTEGER || 
		/* istanbul ignore next */ 9007199254740991,
		WHITESPACE_CHARACTERS: [
			"	",
			"\n",
			"\v",
			"\f",
			"\r",
			" ",
			"\xA0",
			" ",
			" ",
			" ",
			" ",
			" ",
			" ",
			" ",
			" ",
			" ",
			" ",
			" ",
			" ",
			"\u2028",
			"\u2029",
			" ",
			" ",
			"　",
			"﻿"
		],
		RELEASE_TYPES: [
			"major",
			"premajor",
			"minor",
			"preminor",
			"patch",
			"prepatch",
			"prerelease"
		],
		SEMVER_SPEC_VERSION: "2.0.0",
		FLAG_INCLUDE_PRERELEASE: 1,
		FLAG_LOOSE: 2
	};
}));
// node_modules/semver/internal/debug.js
var require_debug = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	module.exports = typeof process === "object" && process.env && process.env.NODE_DEBUG && /\bsemver\b/i.test(process.env.NODE_DEBUG) ? (...args) => console.error("SEMVER", ...args) : () => {};
}));
// node_modules/semver/internal/re.js
var require_re = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const { MAX_SAFE_COMPONENT_LENGTH, MAX_SAFE_BUILD_LENGTH, MAX_LENGTH } = require_constants();
	const debug = require_debug();
	exports = module.exports = {};
	const re = exports.re = [];
	const safeRe = exports.safeRe = [];
	const src = exports.src = [];
	const safeSrc = exports.safeSrc = [];
	const t = exports.t = {};
	let R = 0;
	const LETTERDASHNUMBER = "[a-zA-Z0-9-]";
	const safeRegexReplacements = [
		["\\s", 1],
		["\\d", MAX_LENGTH],
		[LETTERDASHNUMBER, MAX_SAFE_BUILD_LENGTH]
	];
	const makeSafeRegex = (value) => {
		for (const [token, max] of safeRegexReplacements) value = value.split(`${token}*`).join(`${token}{0,${max}}`).split(`${token}+`).join(`${token}{1,${max}}`);
		return value;
	};
	const createToken = (name, value, isGlobal) => {
		const safe = makeSafeRegex(value);
		const index = R++;
		debug(name, index, value);
		t[name] = index;
		src[index] = value;
		safeSrc[index] = safe;
		re[index] = new RegExp(value, isGlobal ? "g" : void 0);
		safeRe[index] = new RegExp(safe, isGlobal ? "g" : void 0);
	};
	createToken("NUMERICIDENTIFIER", "0|[1-9]\\d*");
	createToken("NUMERICIDENTIFIERLOOSE", "\\d+");
	createToken("NONNUMERICIDENTIFIER", `\\d*[a-zA-Z-]${LETTERDASHNUMBER}*`);
	createToken("MAINVERSION", `(${src[t.NUMERICIDENTIFIER]})\\.(${src[t.NUMERICIDENTIFIER]})\\.(${src[t.NUMERICIDENTIFIER]})`);
	createToken("MAINVERSIONLOOSE", `(${src[t.NUMERICIDENTIFIERLOOSE]})\\.(${src[t.NUMERICIDENTIFIERLOOSE]})\\.(${src[t.NUMERICIDENTIFIERLOOSE]})`);
	createToken("PRERELEASEIDENTIFIER", `(?:${src[t.NONNUMERICIDENTIFIER]}|${src[t.NUMERICIDENTIFIER]})`);
	createToken("PRERELEASEIDENTIFIERLOOSE", `(?:${src[t.NONNUMERICIDENTIFIER]}|${src[t.NUMERICIDENTIFIERLOOSE]})`);
	createToken("PRERELEASE", `(?:-(${src[t.PRERELEASEIDENTIFIER]}(?:\\.${src[t.PRERELEASEIDENTIFIER]})*))`);
	createToken("PRERELEASELOOSE", `(?:-?(${src[t.PRERELEASEIDENTIFIERLOOSE]}(?:\\.${src[t.PRERELEASEIDENTIFIERLOOSE]})*))`);
	createToken("BUILDIDENTIFIER", `${LETTERDASHNUMBER}+`);
	createToken("BUILD", `(?:\\+(${src[t.BUILDIDENTIFIER]}(?:\\.${src[t.BUILDIDENTIFIER]})*))`);
	createToken("FULLPLAIN", `v?${src[t.MAINVERSION]}${src[t.PRERELEASE]}?${src[t.BUILD]}?`);
	createToken("FULL", `^${src[t.FULLPLAIN]}$`);
	createToken("LOOSEPLAIN", `[v=\\s]*${src[t.MAINVERSIONLOOSE]}${src[t.PRERELEASELOOSE]}?${src[t.BUILD]}?`);
	createToken("LOOSE", `^${src[t.LOOSEPLAIN]}$`);
	createToken("GTLT", "((?:<|>)?=?)");
	createToken("XRANGEIDENTIFIERLOOSE", `${src[t.NUMERICIDENTIFIERLOOSE]}|x|X|\\*`);
	createToken("XRANGEIDENTIFIER", `${src[t.NUMERICIDENTIFIER]}|x|X|\\*`);
	createToken("XRANGEPLAIN", `[v=\\s]*(${src[t.XRANGEIDENTIFIER]})(?:\\.(${src[t.XRANGEIDENTIFIER]})(?:\\.(${src[t.XRANGEIDENTIFIER]})(?:${src[t.PRERELEASE]})?${src[t.BUILD]}?)?)?`);
	createToken("XRANGEPLAINLOOSE", `[v=\\s]*(${src[t.XRANGEIDENTIFIERLOOSE]})(?:\\.(${src[t.XRANGEIDENTIFIERLOOSE]})(?:\\.(${src[t.XRANGEIDENTIFIERLOOSE]})(?:${src[t.PRERELEASELOOSE]})?${src[t.BUILD]}?)?)?`);
	createToken("XRANGE", `^${src[t.GTLT]}\\s*${src[t.XRANGEPLAIN]}$`);
	createToken("XRANGELOOSE", `^${src[t.GTLT]}\\s*${src[t.XRANGEPLAINLOOSE]}$`);
	createToken("COERCEPLAIN", `(^|[^\\d])(\\d{1,${MAX_SAFE_COMPONENT_LENGTH}})(?:\\.(\\d{1,${MAX_SAFE_COMPONENT_LENGTH}}))?(?:\\.(\\d{1,${MAX_SAFE_COMPONENT_LENGTH}}))?`);
	createToken("COERCE", `${src[t.COERCEPLAIN]}(?:$|[^\\d])`);
	createToken("COERCEFULL", src[t.COERCEPLAIN] + `(?:${src[t.PRERELEASE]})?(?:${src[t.BUILD]})?(?:$|[^\\d])`);
	createToken("COERCERTL", src[t.COERCE], true);
	createToken("COERCERTLFULL", src[t.COERCEFULL], true);
	createToken("LONETILDE", "(?:~>?)");
	createToken("TILDETRIM", `(\\s*)${src[t.LONETILDE]}\\s+`, true);
	exports.tildeTrimReplace = "$1~";
	createToken("TILDE", `^${src[t.LONETILDE]}${src[t.XRANGEPLAIN]}$`);
	createToken("TILDELOOSE", `^${src[t.LONETILDE]}${src[t.XRANGEPLAINLOOSE]}$`);
	createToken("LONECARET", "(?:\\^)");
	createToken("CARETTRIM", `(\\s*)${src[t.LONECARET]}\\s+`, true);
	exports.caretTrimReplace = "$1^";
	createToken("CARET", `^${src[t.LONECARET]}${src[t.XRANGEPLAIN]}$`);
	createToken("CARETLOOSE", `^${src[t.LONECARET]}${src[t.XRANGEPLAINLOOSE]}$`);
	createToken("COMPARATORLOOSE", `^${src[t.GTLT]}\\s*(${src[t.LOOSEPLAIN]})$|^$`);
	createToken("COMPARATOR", `^${src[t.GTLT]}\\s*(${src[t.FULLPLAIN]})$|^$`);
	createToken("COMPARATORTRIM", `(\\s*)${src[t.GTLT]}\\s*(${src[t.LOOSEPLAIN]}|${src[t.XRANGEPLAIN]})`, true);
	exports.comparatorTrimReplace = "$1$2$3";
	createToken("HYPHENRANGE", `^\\s*(${src[t.XRANGEPLAIN]})\\s+-\\s+(${src[t.XRANGEPLAIN]})\\s*$`);
	createToken("HYPHENRANGELOOSE", `^\\s*(${src[t.XRANGEPLAINLOOSE]})\\s+-\\s+(${src[t.XRANGEPLAINLOOSE]})\\s*$`);
	createToken("STAR", "(<|>)?=?\\s*\\*");
	createToken("GTE0", "^\\s*>=\\s*0\\.0\\.0\\s*$");
	createToken("GTE0PRE", "^\\s*>=\\s*0\\.0\\.0-0\\s*$");
}));
// node_modules/semver/internal/parse-options.js
var require_parse_options = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const looseOption = Object.freeze({ loose: true });
	const emptyOpts = Object.freeze({});
	const parseOptions = (options) => {
		if (!options) return emptyOpts;
		if (typeof options !== "object") return looseOption;
		return options;
	};
	module.exports = parseOptions;
}));
// node_modules/semver/internal/identifiers.js
var require_identifiers = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const numeric = /^[0-9]+$/;
	const compareIdentifiers = (a, b) => {
		if (typeof a === "number" && typeof b === "number") return a === b ? 0 : a < b ? -1 : 1;
		const anum = numeric.test(a);
		const bnum = numeric.test(b);
		if (anum && bnum) {
			a = +a;
			b = +b;
		}
		return a === b ? 0 : anum && !bnum ? -1 : bnum && !anum ? 1 : a < b ? -1 : 1;
	};
	const rcompareIdentifiers = (a, b) => compareIdentifiers(b, a);
	module.exports = {
		compareIdentifiers,
		rcompareIdentifiers
	};
}));
// node_modules/semver/classes/semver.js
var require_semver$1 = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const debug = require_debug();
	const { MAX_LENGTH, MAX_SAFE_INTEGER } = require_constants();
	const { safeRe: re, t } = require_re();
	const parseOptions = require_parse_options();
	const { compareIdentifiers } = require_identifiers();
	const isPrereleaseIdentifier = (prerelease, identifier) => {
		const identifiers = identifier.split(".");
		if (identifiers.length > prerelease.length) return false;
		for (let i = 0; i < identifiers.length; i++) if (compareIdentifiers(prerelease[i], identifiers[i]) !== 0) return false;
		return true;
	};
	module.exports = class SemVer {
		constructor(version, options) {
			options = parseOptions(options);
			if (version instanceof SemVer) {
				if (version.loose === !!options.loose && version.includePrerelease === !!options.includePrerelease) return version;
				else version = version.version;
			} else if (typeof version !== "string") throw new TypeError(`Invalid version. Must be a string. Got type "${typeof version}".`);
			if (version.length > MAX_LENGTH) throw new TypeError(`version is longer than ${MAX_LENGTH} characters`);
			debug("SemVer", version, options);
			this.options = options;
			this.loose = !!options.loose;
			this.includePrerelease = !!options.includePrerelease;
			const m = version.trim().match(options.loose ? re[t.LOOSE] : re[t.FULL]);
			if (!m) throw new TypeError(`Invalid Version: ${version}`);
			this.raw = version;
			this.major = +m[1];
			this.minor = +m[2];
			this.patch = +m[3];
			if (this.major > MAX_SAFE_INTEGER || this.major < 0) throw new TypeError("Invalid major version");
			if (this.minor > MAX_SAFE_INTEGER || this.minor < 0) throw new TypeError("Invalid minor version");
			if (this.patch > MAX_SAFE_INTEGER || this.patch < 0) throw new TypeError("Invalid patch version");
			if (!m[4]) this.prerelease = [];
			else this.prerelease = m[4].split(".").map((id) => {
				if (/^[0-9]+$/.test(id)) {
					const num = +id;
					if (num >= 0 && num < MAX_SAFE_INTEGER) return num;
				}
				return id;
			});
			this.build = m[5] ? m[5].split(".") : [];
			this.format();
		}
		format() {
			this.version = `${this.major}.${this.minor}.${this.patch}`;
			if (this.prerelease.length) this.version += `-${this.prerelease.join(".")}`;
			return this.version;
		}
		toString() {
			return this.version;
		}
		compare(other) {
			debug("SemVer.compare", this.version, this.options, other);
			if (!(other instanceof SemVer)) {
				if (typeof other === "string" && other === this.version) return 0;
				other = new SemVer(other, this.options);
			}
			if (other.version === this.version) return 0;
			return this.compareMain(other) || this.comparePre(other);
		}
		compareMain(other) {
			if (!(other instanceof SemVer)) other = new SemVer(other, this.options);
			if (this.major < other.major) return -1;
			if (this.major > other.major) return 1;
			if (this.minor < other.minor) return -1;
			if (this.minor > other.minor) return 1;
			if (this.patch < other.patch) return -1;
			if (this.patch > other.patch) return 1;
			return 0;
		}
		comparePre(other) {
			if (!(other instanceof SemVer)) other = new SemVer(other, this.options);
			if (this.prerelease.length && !other.prerelease.length) return -1;
			else if (!this.prerelease.length && other.prerelease.length) return 1;
			else if (!this.prerelease.length && !other.prerelease.length) return 0;
			let i = 0;
			do {
				const a = this.prerelease[i];
				const b = other.prerelease[i];
				debug("prerelease compare", i, a, b);
				if (a === void 0 && b === void 0) return 0;
				else if (b === void 0) return 1;
				else if (a === void 0) return -1;
				else if (a === b) continue;
				else return compareIdentifiers(a, b);
			} while (++i);
		}
		compareBuild(other) {
			if (!(other instanceof SemVer)) other = new SemVer(other, this.options);
			let i = 0;
			do {
				const a = this.build[i];
				const b = other.build[i];
				debug("build compare", i, a, b);
				if (a === void 0 && b === void 0) return 0;
				else if (b === void 0) return 1;
				else if (a === void 0) return -1;
				else if (a === b) continue;
				else return compareIdentifiers(a, b);
			} while (++i);
		}
		inc(release, identifier, identifierBase) {
			if (release.startsWith("pre")) {
				if (!identifier && identifierBase === false) throw new Error("invalid increment argument: identifier is empty");
				if (identifier) {
					const match = `-${identifier}`.match(this.options.loose ? re[t.PRERELEASELOOSE] : re[t.PRERELEASE]);
					if (!match || match[1] !== identifier) throw new Error(`invalid identifier: ${identifier}`);
				}
			}
			switch (release) {
				case "premajor":
					this.prerelease.length = 0;
					this.patch = 0;
					this.minor = 0;
					this.major++;
					this.inc("pre", identifier, identifierBase);
					break;
				case "preminor":
					this.prerelease.length = 0;
					this.patch = 0;
					this.minor++;
					this.inc("pre", identifier, identifierBase);
					break;
				case "prepatch":
					this.prerelease.length = 0;
					this.inc("patch", identifier, identifierBase);
					this.inc("pre", identifier, identifierBase);
					break;
				case "prerelease":
					if (this.prerelease.length === 0) this.inc("patch", identifier, identifierBase);
					this.inc("pre", identifier, identifierBase);
					break;
				case "release":
					if (this.prerelease.length === 0) throw new Error(`version ${this.raw} is not a prerelease`);
					this.prerelease.length = 0;
					break;
				case "major":
					if (this.minor !== 0 || this.patch !== 0 || this.prerelease.length === 0) this.major++;
					this.minor = 0;
					this.patch = 0;
					this.prerelease = [];
					break;
				case "minor":
					if (this.patch !== 0 || this.prerelease.length === 0) this.minor++;
					this.patch = 0;
					this.prerelease = [];
					break;
				case "patch":
					if (this.prerelease.length === 0) this.patch++;
					this.prerelease = [];
					break;
				case "pre": {
					const base = Number(identifierBase) ? 1 : 0;
					if (this.prerelease.length === 0) this.prerelease = [base];
					else {
						let i = this.prerelease.length;
						while (--i >= 0) if (typeof this.prerelease[i] === "number") {
							this.prerelease[i]++;
							i = -2;
						}
						if (i === -1) {
							if (identifier === this.prerelease.join(".") && identifierBase === false) throw new Error("invalid increment argument: identifier already exists");
							this.prerelease.push(base);
						}
					}
					if (identifier) {
						let prerelease = [identifier, base];
						if (identifierBase === false) prerelease = [identifier];
						if (isPrereleaseIdentifier(this.prerelease, identifier)) {
							const prereleaseBase = this.prerelease[identifier.split(".").length];
							if (isNaN(prereleaseBase)) this.prerelease = prerelease;
						} else this.prerelease = prerelease;
					}
					break;
				}
				default: throw new Error(`invalid increment argument: ${release}`);
			}
			this.raw = this.format();
			if (this.build.length) this.raw += `+${this.build.join(".")}`;
			return this;
		}
	};
}));
// node_modules/semver/functions/parse.js
var require_parse = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const SemVer = require_semver$1();
	const parse = (version, options, throwErrors = false) => {
		if (version instanceof SemVer) return version;
		try {
			return new SemVer(version, options);
		} catch (er) {
			if (!throwErrors) return null;
			throw er;
		}
	};
	module.exports = parse;
}));
// node_modules/semver/functions/valid.js
var require_valid$1 = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const parse = require_parse();
	const valid = (version, options) => {
		const v = parse(version, options);
		return v ? v.version : null;
	};
	module.exports = valid;
}));
// node_modules/semver/functions/clean.js
var require_clean = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const parse = require_parse();
	const clean = (version, options) => {
		const s = parse(version.trim().replace(/^[=v]+/, ""), options);
		return s ? s.version : null;
	};
	module.exports = clean;
}));
// node_modules/semver/functions/inc.js
var require_inc = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const SemVer = require_semver$1();
	const inc = (version, release, options, identifier, identifierBase) => {
		if (typeof options === "string") {
			identifierBase = identifier;
			identifier = options;
			options = void 0;
		}
		try {
			return new SemVer(version instanceof SemVer ? version.version : version, options).inc(release, identifier, identifierBase).version;
		} catch (er) {
			return null;
		}
	};
	module.exports = inc;
}));
// node_modules/semver/functions/diff.js
var require_diff = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const parse = require_parse();
	const diff = (version1, version2) => {
		const v1 = parse(version1, null, true);
		const v2 = parse(version2, null, true);
		const comparison = v1.compare(v2);
		if (comparison === 0) return null;
		const v1Higher = comparison > 0;
		const highVersion = v1Higher ? v1 : v2;
		const lowVersion = v1Higher ? v2 : v1;
		const highHasPre = !!highVersion.prerelease.length;
		if (!!lowVersion.prerelease.length && !highHasPre) {
			if (!lowVersion.patch && !lowVersion.minor) return "major";
			if (lowVersion.compareMain(highVersion) === 0) {
				if (lowVersion.minor && !lowVersion.patch) return "minor";
				return "patch";
			}
		}
		const prefix = highHasPre ? "pre" : "";
		if (v1.major !== v2.major) return prefix + "major";
		if (v1.minor !== v2.minor) return prefix + "minor";
		if (v1.patch !== v2.patch) return prefix + "patch";
		return "prerelease";
	};
	module.exports = diff;
}));
// node_modules/semver/functions/major.js
var require_major = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const SemVer = require_semver$1();
	const major = (a, loose) => new SemVer(a, loose).major;
	module.exports = major;
}));
// node_modules/semver/functions/minor.js
var require_minor = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const SemVer = require_semver$1();
	const minor = (a, loose) => new SemVer(a, loose).minor;
	module.exports = minor;
}));
// node_modules/semver/functions/patch.js
var require_patch = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const SemVer = require_semver$1();
	const patch = (a, loose) => new SemVer(a, loose).patch;
	module.exports = patch;
}));
// node_modules/semver/functions/prerelease.js
var require_prerelease = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const parse = require_parse();
	const prerelease = (version, options) => {
		const parsed = parse(version, options);
		return parsed && parsed.prerelease.length ? parsed.prerelease : null;
	};
	module.exports = prerelease;
}));
// node_modules/semver/functions/compare.js
var require_compare = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const SemVer = require_semver$1();
	const compare = (a, b, loose) => new SemVer(a, loose).compare(new SemVer(b, loose));
	module.exports = compare;
}));
// node_modules/semver/functions/rcompare.js
var require_rcompare = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const compare = require_compare();
	const rcompare = (a, b, loose) => compare(b, a, loose);
	module.exports = rcompare;
}));
// node_modules/semver/functions/compare-loose.js
var require_compare_loose = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const compare = require_compare();
	const compareLoose = (a, b) => compare(a, b, true);
	module.exports = compareLoose;
}));
// node_modules/semver/functions/compare-build.js
var require_compare_build = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const SemVer = require_semver$1();
	const compareBuild = (a, b, loose) => {
		const versionA = new SemVer(a, loose);
		const versionB = new SemVer(b, loose);
		return versionA.compare(versionB) || versionA.compareBuild(versionB);
	};
	module.exports = compareBuild;
}));
// node_modules/semver/functions/sort.js
var require_sort = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const compareBuild = require_compare_build();
	const sort = (list, loose) => list.sort((a, b) => compareBuild(a, b, loose));
	module.exports = sort;
}));
// node_modules/semver/functions/rsort.js
var require_rsort = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const compareBuild = require_compare_build();
	const rsort = (list, loose) => list.sort((a, b) => compareBuild(b, a, loose));
	module.exports = rsort;
}));
// node_modules/semver/functions/gt.js
var require_gt = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const compare = require_compare();
	const gt = (a, b, loose) => compare(a, b, loose) > 0;
	module.exports = gt;
}));
// node_modules/semver/functions/lt.js
var require_lt = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const compare = require_compare();
	const lt = (a, b, loose) => compare(a, b, loose) < 0;
	module.exports = lt;
}));
// node_modules/semver/functions/eq.js
var require_eq = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const compare = require_compare();
	const eq = (a, b, loose) => compare(a, b, loose) === 0;
	module.exports = eq;
}));
// node_modules/semver/functions/neq.js
var require_neq = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const compare = require_compare();
	const neq = (a, b, loose) => compare(a, b, loose) !== 0;
	module.exports = neq;
}));
// node_modules/semver/functions/gte.js
var require_gte = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const compare = require_compare();
	const gte = (a, b, loose) => compare(a, b, loose) >= 0;
	module.exports = gte;
}));
// node_modules/semver/functions/lte.js
var require_lte = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const compare = require_compare();
	const lte = (a, b, loose) => compare(a, b, loose) <= 0;
	module.exports = lte;
}));
// node_modules/semver/functions/cmp.js
var require_cmp = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const eq = require_eq();
	const neq = require_neq();
	const gt = require_gt();
	const gte = require_gte();
	const lt = require_lt();
	const lte = require_lte();
	const cmp = (a, op, b, loose) => {
		switch (op) {
			case "===":
				if (typeof a === "object") a = a.version;
				if (typeof b === "object") b = b.version;
				return a === b;
			case "!==":
				if (typeof a === "object") a = a.version;
				if (typeof b === "object") b = b.version;
				return a !== b;
			case "":
			case "=":
			case "==": return eq(a, b, loose);
			case "!=": return neq(a, b, loose);
			case ">": return gt(a, b, loose);
			case ">=": return gte(a, b, loose);
			case "<": return lt(a, b, loose);
			case "<=": return lte(a, b, loose);
			default: throw new TypeError(`Invalid operator: ${op}`);
		}
	};
	module.exports = cmp;
}));
// node_modules/semver/functions/coerce.js
var require_coerce = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const SemVer = require_semver$1();
	const parse = require_parse();
	const { safeRe: re, t } = require_re();
	const coerce = (version, options) => {
		if (version instanceof SemVer) return version;
		if (typeof version === "number") version = String(version);
		if (typeof version !== "string") return null;
		options = options || {};
		let match = null;
		if (!options.rtl) match = version.match(options.includePrerelease ? re[t.COERCEFULL] : re[t.COERCE]);
		else {
			const coerceRtlRegex = options.includePrerelease ? re[t.COERCERTLFULL] : re[t.COERCERTL];
			let next;
			while ((next = coerceRtlRegex.exec(version)) && (!match || match.index + match[0].length !== version.length)) {
				if (!match || next.index + next[0].length !== match.index + match[0].length) match = next;
				coerceRtlRegex.lastIndex = next.index + next[1].length + next[2].length;
			}
			coerceRtlRegex.lastIndex = -1;
		}
		if (match === null) return null;
		const major = match[2];
		const minor = match[3] || "0";
		const patch = match[4] || "0";
		const prerelease = options.includePrerelease && match[5] ? `-${match[5]}` : "";
		const build = options.includePrerelease && match[6] ? `+${match[6]}` : "";
		return parse(`${major}.${minor}.${patch}${prerelease}${build}`, options);
	};
	module.exports = coerce;
}));
// node_modules/semver/functions/truncate.js
var require_truncate = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const parse = require_parse();
	const constants = require_constants();
	const SemVer = require_semver$1();
	const truncate = (version, truncation, options) => {
		if (!constants.RELEASE_TYPES.includes(truncation)) return null;
		const clonedVersion = cloneInputVersion(version, options);
		return clonedVersion && doTruncation(clonedVersion, truncation);
	};
	const cloneInputVersion = (version, options) => {
		const versionStringToParse = version instanceof SemVer ? version.version : version;
		return parse(versionStringToParse, options);
	};
	const doTruncation = (version, truncation) => {
		if (isPrerelease(truncation)) return version.version;
		version.prerelease = [];
		switch (truncation) {
			case "major":
				version.minor = 0;
				version.patch = 0;
				break;
			case "minor": version.patch = 0;
		}
		return version.format();
	};
	const isPrerelease = (type) => {
		return type.startsWith("pre");
	};
	module.exports = truncate;
}));
// node_modules/semver/internal/lrucache.js
var require_lrucache = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	var LRUCache = class {
		constructor() {
			this.max = 1e3;
			this.map = /* @__PURE__ */ new Map();
		}
		get(key) {
			const value = this.map.get(key);
			if (value === void 0) return;
			else {
				this.map.delete(key);
				this.map.set(key, value);
				return value;
			}
		}
		delete(key) {
			return this.map.delete(key);
		}
		set(key, value) {
			if (!this.delete(key) && value !== void 0) {
				if (this.map.size >= this.max) {
					const firstKey = this.map.keys().next().value;
					this.delete(firstKey);
				}
				this.map.set(key, value);
			}
			return this;
		}
	};
	module.exports = LRUCache;
}));
// node_modules/semver/internal/trim-comparator-whitespace.js
var require_trim_comparator_whitespace = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const { MAX_LENGTH, MAX_SAFE_BUILD_LENGTH, WHITESPACE_CHARACTERS } = require_constants();
	/**
	* Remembers the last two rows of digits so their characters need not be reread.
	* Positions start at -1 until a row has been found.
	*
	* @typedef {object} DigitRunCache
	* @property {number} start The first character of the most recently found row.
	* @property {number} end The position after that row's last character.
	* @property {number} previousStart The first character of the previous row.
	* @property {number} previousEnd The position after the previous row.
	*/
	const whitespace = /* @__PURE__ */ new Uint8Array(65536);
	for (const char of WHITESPACE_CHARACTERS) whitespace[char.charCodeAt(0)] = 1;
	/**
	* Checks whether a character is whitespace, like a space, tab, or newline.
	* Looking past the end of the string returns false.
	*
	* @param {string|undefined} char One character, or undefined past the string's end.
	* @returns {boolean} Whether the character is whitespace.
	* @example isWhitespace(' ') // true
	* @example isWhitespace('1') // false
	*/
	const isWhitespace = (char) => char !== void 0 && whitespace[char.charCodeAt(0)] === 1;
	/**
	* Checks for v, =, or whitespace before the version number.
	* These are historical version prefixes, not range operators:
	* < and > are handled separately, as are tilde and caret ranges.
	*
	* @param {string|undefined} char One character to check.
	* @returns {boolean} Whether the character can belong to a version prefix.
	* @example isVersionPrefix('=') // true
	* @example isVersionPrefix('>') // false
	*/
	const isVersionPrefix = (char) => char === "v" || char === "=" || isWhitespace(char);
	/**
	* Checks whether a character is one of the digits 0 through 9.
	*
	* @param {string|undefined} char One character to check.
	* @returns {boolean} Whether the character is an ASCII digit.
	* @example isDigit('7') // true
	* @example isDigit('.') // false
	*/
	const isDigit = (char) => char !== void 0 && char >= "0" && char <= "9";
	/**
	* Checks whether a character is an English letter, uppercase or lowercase.
	*
	* @param {string|undefined} char One character to check.
	* @returns {boolean} Whether the character is an ASCII letter.
	* @example isLetter('b') // true
	* @example isLetter('7') // false
	*/
	const isLetter = (char) => char !== void 0 && (char >= "a" && char <= "z" || char >= "A" && char <= "Z");
	/**
	* Checks for a letter, digit, or hyphen: the characters allowed inside
	* prerelease and build names such as beta-1.
	*
	* @param {string|undefined} char One character to check.
	* @returns {boolean} Whether the character can be part of an identifier.
	* @example isIdentifierCharacter('-') // true
	* @example isIdentifierCharacter('.') // false; dots separate identifiers
	*/
	const isIdentifierCharacter = (char) => isDigit(char) || isLetter(char) || char === "-";
	/**
	* Checks whether a version component can begin here: with a digit or
	* a wildcard such as x, X, or *.
	*
	* @param {string|undefined} char One character to check.
	* @returns {boolean} Whether a number or wildcard can start with this character.
	* @example isVersionStart('x') // true
	* @example isVersionStart('v') // false; v belongs to the prefix
	*/
	const isVersionStart = (char) => isDigit(char) || char === "x" || char === "X" || char === "*";
	/**
	* Finds the end of a row of digits, but returns no more than limit digits.
	* Remembers the last two rows so looking at them again does not reread them.
	*
	* @param {string} range The text to read; it is not changed.
	* @param {number} start The position of the first character to check.
	* @param {number} limit The most digit characters the returned match can include.
	* @param {DigitRunCache} digitRuns Shared cache of digit-run positions, updated in place.
	* @returns {number} The position after the matched digits, or start if none match.
	* @example findDigitsEndIndex('123abc', 0, 10, digitRuns) // 3, pointing at a
	* @example findDigitsEndIndex('123abc', 0, 2, digitRuns) // 2, pointing at the unread 3
	*/
	const findDigitsEndIndex = (range, start, limit, digitRuns) => {
		if (!isDigit(range[start])) return start;
		if (start >= digitRuns.start && start < digitRuns.end) return Math.min(start + limit, digitRuns.end);
		if (start >= digitRuns.previousStart && start < digitRuns.previousEnd) return Math.min(start + limit, digitRuns.previousEnd);
		let end = start + 1;
		while (isDigit(range[end])) end++;
		digitRuns.previousStart = digitRuns.start;
		digitRuns.previousEnd = digitRuns.end;
		digitRuns.start = start;
		digitRuns.end = end;
		return Math.min(start + limit, end);
	};
	/**
	* Reads a number using the old regex's length and leading-zero rules.
	* Strict mode reads just the first zero in 012; loose mode can read all three.
	*
	* @param {string} range The text to read; it is not changed.
	* @param {number} start The position where the number should begin.
	* @param {boolean} loose Whether to allow leading zeros.
	* @param {DigitRunCache} digitRuns Shared digit-run cache, updated as needed.
	* @returns {number} The position after the matched digits, not their numeric value.
	* @example findVersionNumberEndIndex('012', 0, false, digitRuns) // 1
	* @example findVersionNumberEndIndex('012', 0, true, digitRuns) // 3
	*/
	const findVersionNumberEndIndex = (range, start, loose, digitRuns) => {
		if (!loose && range[start] === "0") return start + 1;
		return findDigitsEndIndex(range, start, loose ? MAX_LENGTH : MAX_LENGTH + 1, digitRuns);
	};
	/**
	* Reads one piece of a prerelease name, such as beta or 1 in beta.1.
	* Tries the letter-or-hyphen form first, then the number-only form.
	*
	* @param {string} range The text to read; it is not changed.
	* @param {number} start The position where the identifier should begin.
	* @param {boolean} loose Whether numeric identifiers may have leading zeros.
	* @param {DigitRunCache} digitRuns Shared digit-run cache, updated as needed.
	* @returns {number} The position after the identifier, or start if none matches.
	* @example findPrereleaseIdentifierEndIndex('beta.1', 0, false, digitRuns) // 4, at the dot
	* @example findPrereleaseIdentifierEndIndex('001beta', 0, false, digitRuns) // 7
	*/
	const findPrereleaseIdentifierEndIndex = (range, start, loose, digitRuns) => {
		const digitsEnd = findDigitsEndIndex(range, start, MAX_LENGTH, digitRuns);
		if (isLetter(range[digitsEnd]) || range[digitsEnd] === "-") {
			let end = digitsEnd + 1;
			const limit = end + MAX_SAFE_BUILD_LENGTH;
			while (end < limit && isIdentifierCharacter(range[end])) end++;
			return end;
		}
		return findVersionNumberEndIndex(range, start, loose, digitRuns);
	};
	/**
	* Reads a prerelease suffix such as -beta.1, one dot-separated piece at a time.
	* Loose mode also allows the name without its opening hyphen.
	*
	* @param {string} range The text to read; it is not changed.
	* @param {number} start The position where the suffix should begin, including -.
	* @param {boolean} loose Whether the opening hyphen is optional and zeros allowed.
	* @param {DigitRunCache} digitRuns Shared digit-run cache, updated as needed.
	* @returns {number} The position after the matched suffix, or start if absent.
	* @example findPrereleaseEndIndex('-beta.1+sha', 0, false, digitRuns) // 7, at the plus
	* @example findPrereleaseEndIndex('beta', 0, false, digitRuns) // 0; no opening hyphen
	*/
	const findPrereleaseEndIndex = (range, start, loose, digitRuns) => {
		const hyphen = range[start] === "-";
		if (!loose && !hyphen) return start;
		const identifierStart = start + (hyphen ? 1 : 0);
		let end = findPrereleaseIdentifierEndIndex(range, identifierStart, loose, digitRuns);
		if (end === identifierStart) {
			if (!loose || !hyphen) return start;
			end = findPrereleaseIdentifierEndIndex(range, start, loose, digitRuns);
		}
		while (range[end] === ".") {
			const next = findPrereleaseIdentifierEndIndex(range, end + 1, loose, digitRuns);
			if (next === end + 1) break;
			end = next;
		}
		return end;
	};
	/**
	* Reads one build-name piece, such as sha or 123 in +sha.123.
	* Stops at a disallowed character or the old regex's length limit.
	*
	* @param {string} range The text to read; it is not changed.
	* @param {number} start The position where the identifier should begin.
	* @returns {number} The position after the identifier, or start if none matches.
	* @example findBuildIdentifierEndIndex('sha.123', 0) // 3, at the dot
	* @example findBuildIdentifierEndIndex('001', 0) // 3; leading zeros are allowed
	*/
	const findBuildIdentifierEndIndex = (range, start) => {
		let end = start;
		while (end - start < MAX_SAFE_BUILD_LENGTH && isIdentifierCharacter(range[end])) end++;
		return end;
	};
	/**
	* Reads optional build metadata such as +sha.123.
	* Leaves the position unchanged if there is no plus sign followed by a name.
	*
	* @param {string} range The text to read; it is not changed.
	* @param {number} start The position where the opening + should be.
	* @returns {number} The position after the matched metadata, or start if absent.
	* @example findBuildEndIndex('+sha.123 <2', 0) // 8, at the space
	* @example findBuildEndIndex('+', 0) // 0; a plus sign alone is not a match
	*/
	const findBuildEndIndex = (range, start) => {
		if (range[start] !== "+") return start;
		let end = findBuildIdentifierEndIndex(range, start + 1);
		if (end === start + 1) return start;
		while (range[end] === ".") {
			const next = findBuildIdentifierEndIndex(range, end + 1);
			if (next === end + 1) break;
			end = next;
		}
		return end;
	};
	/**
	* Reads three numbers separated by dots, then any prerelease and build suffixes.
	* Uses loose rules, so forms such as 01.02.03beta can match here.
	*
	* @param {string} range The text to read; it is not changed.
	* @param {number} start The position of the first number, after any prefix.
	* @param {DigitRunCache} digitRuns Shared digit-run cache, updated as needed.
	* @returns {number} The position after the version match, or start if none matches.
	* @example findLooseFullVersionEndIndex('1.2.3-beta+sha <2', 0, digitRuns) // 14
	* @example findLooseFullVersionEndIndex('1.2', 0, digitRuns) // 0; needs three numbers
	*/
	const findLooseFullVersionEndIndex = (range, start, digitRuns) => {
		let end = start;
		for (let component = 0; component < 3; component++) {
			const next = findVersionNumberEndIndex(range, end, true, digitRuns);
			if (next === end) return start;
			end = next;
			if (component < 2) {
				if (range[end] !== ".") return start;
				end++;
			}
		}
		const prereleaseEnd = findPrereleaseEndIndex(range, end, true, digitRuns);
		return findBuildEndIndex(range, prereleaseEnd);
	};
	/**
	* Reads one component of a partial or wildcard version, such as 2 or x in 2.x.
	* Numbers use strict leading-zero rules; wildcards take up one character.
	*
	* @param {string} range The text to read; it is not changed.
	* @param {number} start The position where the component should begin.
	* @param {DigitRunCache} digitRuns Shared digit-run cache, updated as needed.
	* @returns {number} The position after the component, or start if none matches.
	* @example findPartialVersionComponentEndIndex('2.x', 0, digitRuns) // 1, at the dot
	* @example findPartialVersionComponentEndIndex('2.x', 2, digitRuns) // 3, after x
	*/
	const findPartialVersionComponentEndIndex = (range, start, digitRuns) => {
		if (isDigit(range[start])) return findVersionNumberEndIndex(range, start, false, digitRuns);
		return isVersionStart(range[start]) ? start + 1 : start;
	};
	/**
	* Reads up to three components, allowing forms such as 1, 1.2, or 1.x.
	* After the third component, also reads any strict prerelease and build suffixes.
	*
	* @param {string} range The text to read; it is not changed.
	* @param {number} start The position of a number or wildcard, after any prefix.
	* @param {DigitRunCache} digitRuns Shared digit-run cache, updated as needed.
	* @returns {number} The position after the matched version text.
	* @example findPartialVersionEndIndex('1.x <2', 0, digitRuns) // 3, at the space
	* @example findPartialVersionEndIndex('1.', 0, digitRuns) // 1; the trailing dot is unread
	*/
	const findPartialVersionEndIndex = (range, start, digitRuns) => {
		let end = findPartialVersionComponentEndIndex(range, start, digitRuns);
		for (let component = 0; component < 2; component++) {
			if (range[end] !== ".") return end;
			const next = findPartialVersionComponentEndIndex(range, end + 1, digitRuns);
			if (next === end + 1) return end;
			end = next;
		}
		const prereleaseEnd = findPrereleaseEndIndex(range, end, false, digitRuns);
		return findBuildEndIndex(range, prereleaseEnd);
	};
	/**
	* Finds where a version match ends, without deciding whether the range is valid.
	* Tries a loose full version first, then a partial or wildcard version, just
	* like the old regex's LOOSEPLAIN and XRANGEPLAIN alternatives.
	*
	* @param {string} range The text to read; it is not changed.
	* @param {number} start The position of a number or wildcard, after any prefix.
	* @param {DigitRunCache} digitRuns Shared digit-run cache, updated as needed.
	* @returns {number} The position where scanning the next candidate can resume.
	* @example findVersionEndIndex('1.2.3 <2', 0, digitRuns) // 5, at the space
	* @example findVersionEndIndex('1.x <2', 0, digitRuns) // 3, at the space
	*/
	const findVersionEndIndex = (range, start, digitRuns) => {
		const fullVersionEnd = findLooseFullVersionEndIndex(range, start, digitRuns);
		return fullVersionEnd !== start ? fullVersionEnd : findPartialVersionEndIndex(range, start, digitRuns);
	};
	/**
	* Finds the one whitespace character the old replacement would remove.
	* Keeps leading whitespace, skips an optional operator, and checks immediately
	* after it. Returns -1 if there is nothing to remove.
	*
	* @param {string} range The text containing a candidate already found by the caller.
	* @param {number} matchStart The candidate's position, including leading whitespace.
	* @returns {number} The position of the removable whitespace, or -1 if absent.
	* @example findRemovableWhitespaceIndex(' > 1', 0) // 2; keep the space at position 0
	* @example findRemovableWhitespaceIndex('>1', 0) // -1
	*/
	const findRemovableWhitespaceIndex = (range, matchStart) => {
		let position = matchStart;
		if (isWhitespace(range[position])) position++;
		if (range[position] === "<" || range[position] === ">") position++;
		if (range[position] === "=") position++;
		return isWhitespace(range[position]) ? position : -1;
	};
	/**
	* Joins an operator to its version, turning > 1.2.3 into >1.2.3.
	* Copies everything else according to the old regex's matching rules.
	* Moves forward through prefixes and whole versions to avoid repeatedly
	* searching the same characters on long inputs.
	*
	* @param {string} range The range text to process; the original string is unchanged.
	* @returns {string} The range with matched operator whitespace removed.
	* @example trimComparatorWhitespace('> 1.2.3 < 2') // '>1.2.3 <2'
	* @example trimComparatorWhitespace('> invalid') // '> invalid'
	*/
	const trimComparatorWhitespace = (range) => {
		let result = "";
		let copyFrom = 0;
		let cursor = 0;
		const digitRuns = {
			start: -1,
			end: -1,
			previousStart: -1,
			previousEnd: -1
		};
		while (cursor < range.length) {
			const matchStart = cursor;
			if (range[cursor] === "<" || range[cursor] === ">") cursor++;
			else if (!isVersionPrefix(range[cursor]) && !isVersionStart(range[cursor])) {
				cursor++;
				continue;
			}
			while (cursor < range.length && isVersionPrefix(range[cursor])) cursor++;
			if (!isVersionStart(range[cursor])) continue;
			const whitespacePosition = findRemovableWhitespaceIndex(range, matchStart);
			if (whitespacePosition !== -1) {
				result += range.slice(copyFrom, whitespacePosition);
				copyFrom = whitespacePosition + 1;
			}
			cursor = findVersionEndIndex(range, cursor, digitRuns);
		}
		return result + range.slice(copyFrom);
	};
	module.exports = trimComparatorWhitespace;
}));
// node_modules/semver/classes/range.js
var require_range = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const SPACE_CHARACTERS = /\s+/g;
	module.exports = class Range {
		constructor(range, options) {
			options = parseOptions(options);
			if (range instanceof Range) {
				if (range.loose === !!options.loose && range.includePrerelease === !!options.includePrerelease) return range;
				else return new Range(range.raw, options);
			}
			if (range instanceof Comparator) {
				this.raw = range.value;
				this.set = [[range]];
				this.formatted = void 0;
				return this;
			}
			this.options = options;
			this.loose = !!options.loose;
			this.includePrerelease = !!options.includePrerelease;
			this.raw = range.trim().replace(SPACE_CHARACTERS, " ");
			this.set = this.raw.split("||").map((r) => this.parseRange(r.trim())).filter((c) => c.length);
			if (!this.set.length) throw new TypeError(`Invalid SemVer Range: ${this.raw}`);
			if (this.set.length > 1) {
				const first = this.set[0];
				this.set = this.set.filter((c) => !isNullSet(c[0]));
				if (this.set.length === 0) this.set = [first];
				else if (this.set.length > 1) {
					for (const c of this.set) if (c.length === 1 && isAny(c[0])) {
						this.set = [c];
						break;
					}
				}
			}
			this.formatted = void 0;
		}
		get range() {
			if (this.formatted === void 0) {
				this.formatted = "";
				for (let i = 0; i < this.set.length; i++) {
					if (i > 0) this.formatted += "||";
					const comps = this.set[i];
					for (let k = 0; k < comps.length; k++) {
						if (k > 0) this.formatted += " ";
						this.formatted += comps[k].toString().trim();
					}
				}
			}
			return this.formatted;
		}
		format() {
			return this.range;
		}
		toString() {
			return this.range;
		}
		parseRange(range) {
			range = range.replace(BUILDSTRIPRE, "");
			const memoKey = ((this.options.includePrerelease && FLAG_INCLUDE_PRERELEASE) | (this.options.loose && FLAG_LOOSE)) + ":" + range;
			const cached = cache.get(memoKey);
			if (cached) return cached;
			const loose = this.options.loose;
			const hr = loose ? re[t.HYPHENRANGELOOSE] : re[t.HYPHENRANGE];
			range = range.replace(hr, hyphenReplace(this.options.includePrerelease));
			debug("hyphen replace", range);
			range = trimComparatorWhitespace(range);
			debug("comparator trim", range);
			range = range.replace(re[t.TILDETRIM], tildeTrimReplace);
			debug("tilde trim", range);
			range = range.replace(re[t.CARETTRIM], caretTrimReplace);
			debug("caret trim", range);
			let rangeList = range.split(" ").map((comp) => parseComparator(comp, this.options)).join(" ").split(/\s+/).map((comp) => replaceGTE0(comp, this.options));
			if (loose) rangeList = rangeList.filter((comp) => {
				debug("loose invalid filter", comp, this.options);
				return !!comp.match(re[t.COMPARATORLOOSE]);
			});
			debug("range list", rangeList);
			const rangeMap = /* @__PURE__ */ new Map();
			const comparators = rangeList.map((comp) => new Comparator(comp, this.options));
			for (const comp of comparators) {
				if (isNullSet(comp)) return [comp];
				rangeMap.set(comp.value, comp);
			}
			if (rangeMap.size > 1 && rangeMap.has("")) rangeMap.delete("");
			const result = [...rangeMap.values()];
			cache.set(memoKey, result);
			return result;
		}
		intersects(range, options) {
			if (!(range instanceof Range)) throw new TypeError("a Range is required");
			return this.set.some((thisComparators) => {
				return isSatisfiable(thisComparators, options) && range.set.some((rangeComparators) => {
					return isSatisfiable(rangeComparators, options) && thisComparators.every((thisComparator) => {
						return rangeComparators.every((rangeComparator) => {
							return thisComparator.intersects(rangeComparator, options);
						});
					});
				});
			});
		}
		test(version) {
			if (!version) return false;
			if (typeof version === "string") try {
				version = new SemVer(version, this.options);
			} catch (er) {
				return false;
			}
			for (let i = 0; i < this.set.length; i++) if (testSet(this.set[i], version, this.options)) return true;
			return false;
		}
	};
	const cache = new (require_lrucache())();
	const parseOptions = require_parse_options();
	const Comparator = require_comparator();
	const debug = require_debug();
	const SemVer = require_semver$1();
	const trimComparatorWhitespace = require_trim_comparator_whitespace();
	const { safeRe: re, src, t, tildeTrimReplace, caretTrimReplace } = require_re();
	const { FLAG_INCLUDE_PRERELEASE, FLAG_LOOSE } = require_constants();
	const BUILDSTRIPRE = new RegExp(src[t.BUILD], "g");
	const isNullSet = (c) => c.value === "<0.0.0-0";
	const isAny = (c) => c.value === "";
	const isSatisfiable = (comparators, options) => {
		let result = true;
		const remainingComparators = comparators.slice();
		let testComparator = remainingComparators.pop();
		while (result && remainingComparators.length) {
			result = remainingComparators.every((otherComparator) => {
				return testComparator.intersects(otherComparator, options);
			});
			testComparator = remainingComparators.pop();
		}
		return result;
	};
	const parseComparator = (comp, options) => {
		comp = comp.replace(re[t.BUILD], "");
		debug("comp", comp, options);
		comp = replaceCarets(comp, options);
		debug("caret", comp);
		comp = replaceTildes(comp, options);
		debug("tildes", comp);
		comp = replaceXRanges(comp, options);
		debug("xrange", comp);
		comp = replaceStars(comp, options);
		debug("stars", comp);
		return comp;
	};
	const isX = (id) => !id || id.toLowerCase() === "x" || id === "*";
	const invalidXRangeOrder = (M, m, p) => isX(M) && !isX(m) || isX(m) && p && !isX(p);
	const replaceTildes = (comp, options) => {
		return comp.trim().split(/\s+/).map((c) => replaceTilde(c, options)).join(" ");
	};
	const replaceTilde = (comp, options) => {
		const r = options.loose ? re[t.TILDELOOSE] : re[t.TILDE];
		const z = options.includePrerelease ? "-0" : "";
		return comp.replace(r, (_, M, m, p, pr) => {
			debug("tilde", comp, _, M, m, p, pr);
			let ret;
			if (isX(M)) ret = "";
			else if (isX(m)) ret = `>=${M}.0.0${z} <${+M + 1}.0.0-0`;
			else if (isX(p)) ret = `>=${M}.${m}.0${z} <${M}.${+m + 1}.0-0`;
			else if (pr) {
				debug("replaceTilde pr", pr);
				ret = `>=${M}.${m}.${p}-${pr} <${M}.${+m + 1}.0-0`;
			} else ret = `>=${M}.${m}.${p} <${M}.${+m + 1}.0-0`;
			debug("tilde return", ret);
			return ret;
		});
	};
	const replaceCarets = (comp, options) => {
		return comp.trim().split(/\s+/).map((c) => replaceCaret(c, options)).join(" ");
	};
	const replaceCaret = (comp, options) => {
		debug("caret", comp, options);
		const r = options.loose ? re[t.CARETLOOSE] : re[t.CARET];
		const z = options.includePrerelease ? "-0" : "";
		return comp.replace(r, (_, M, m, p, pr) => {
			debug("caret", comp, _, M, m, p, pr);
			let ret;
			if (isX(M)) ret = "";
			else if (isX(m)) ret = `>=${M}.0.0${z} <${+M + 1}.0.0-0`;
			else if (isX(p)) {
				if (M === "0") ret = `>=${M}.${m}.0${z} <${M}.${+m + 1}.0-0`;
				else ret = `>=${M}.${m}.0${z} <${+M + 1}.0.0-0`;
			} else if (pr) {
				debug("replaceCaret pr", pr);
				if (M === "0") {
					if (m === "0") ret = `>=${M}.${m}.${p}-${pr} <${M}.${m}.${+p + 1}-0`;
					else ret = `>=${M}.${m}.${p}-${pr} <${M}.${+m + 1}.0-0`;
				} else ret = `>=${M}.${m}.${p}-${pr} <${+M + 1}.0.0-0`;
			} else {
				debug("no pr");
				if (M === "0") {
					if (m === "0") ret = `>=${M}.${m}.${p} <${M}.${m}.${+p + 1}-0`;
					else ret = `>=${M}.${m}.${p} <${M}.${+m + 1}.0-0`;
				} else ret = `>=${M}.${m}.${p} <${+M + 1}.0.0-0`;
			}
			debug("caret return", ret);
			return ret;
		});
	};
	const replaceXRanges = (comp, options) => {
		debug("replaceXRanges", comp, options);
		return comp.split(/\s+/).map((c) => replaceXRange(c, options)).join(" ");
	};
	const replaceXRange = (comp, options) => {
		comp = comp.trim();
		const r = options.loose ? re[t.XRANGELOOSE] : re[t.XRANGE];
		return comp.replace(r, (ret, gtlt, M, m, p, pr) => {
			debug("xRange", comp, ret, gtlt, M, m, p, pr);
			if (invalidXRangeOrder(M, m, p)) return comp;
			const xM = isX(M);
			const xm = xM || isX(m);
			const xp = xm || isX(p);
			const anyX = xp;
			if (gtlt === "=" && anyX) gtlt = "";
			pr = options.includePrerelease ? "-0" : "";
			if (xM) {
				if (gtlt === ">" || gtlt === "<") ret = "<0.0.0-0";
				else ret = "*";
			} else if (gtlt && anyX) {
				if (xm) m = 0;
				p = 0;
				if (gtlt === ">") {
					gtlt = ">=";
					if (xm) {
						M = +M + 1;
						m = 0;
						p = 0;
					} else {
						m = +m + 1;
						p = 0;
					}
				} else if (gtlt === "<=") {
					gtlt = "<";
					if (xm) M = +M + 1;
					else m = +m + 1;
				}
				if (gtlt === "<") pr = "-0";
				ret = `${gtlt + M}.${m}.${p}${pr}`;
			} else if (xm) ret = `>=${M}.0.0${pr} <${+M + 1}.0.0-0`;
			else if (xp) ret = `>=${M}.${m}.0${pr} <${M}.${+m + 1}.0-0`;
			debug("xRange return", ret);
			return ret;
		});
	};
	const replaceStars = (comp, options) => {
		debug("replaceStars", comp, options);
		return comp.trim().replace(re[t.STAR], "");
	};
	const replaceGTE0 = (comp, options) => {
		debug("replaceGTE0", comp, options);
		return comp.trim().replace(re[options.includePrerelease ? t.GTE0PRE : t.GTE0], "");
	};
	const hyphenReplace = (incPr) => ($0, from, fM, fm, fp, fpr, fb, to, tM, tm, tp, tpr) => {
		if (isX(fM)) from = "";
		else if (isX(fm)) from = `>=${fM}.0.0${incPr ? "-0" : ""}`;
		else if (isX(fp)) from = `>=${fM}.${fm}.0${incPr ? "-0" : ""}`;
		else if (fpr) from = `>=${from}`;
		else from = `>=${from}${incPr ? "-0" : ""}`;
		if (isX(tM)) to = "";
		else if (isX(tm)) to = `<${+tM + 1}.0.0-0`;
		else if (isX(tp)) to = `<${tM}.${+tm + 1}.0-0`;
		else if (tpr) to = `<=${tM}.${tm}.${tp}-${tpr}`;
		else if (incPr) to = `<${tM}.${tm}.${+tp + 1}-0`;
		else to = `<=${to}`;
		return `${from} ${to}`.trim();
	};
	const testSet = (set, version, options) => {
		for (let i = 0; i < set.length; i++) if (!set[i].test(version)) return false;
		if (version.prerelease.length && !options.includePrerelease) {
			for (let i = 0; i < set.length; i++) {
				debug(set[i].semver);
				if (set[i].semver === Comparator.ANY) continue;
				if (set[i].semver.prerelease.length > 0) {
					const allowed = set[i].semver;
					if (allowed.major === version.major && allowed.minor === version.minor && allowed.patch === version.patch) return true;
				}
			}
			return false;
		}
		return true;
	};
}));
// node_modules/semver/classes/comparator.js
var require_comparator = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const ANY = Symbol("SemVer ANY");
	module.exports = class Comparator {
		static get ANY() {
			return ANY;
		}
		constructor(comp, options) {
			options = parseOptions(options);
			if (comp instanceof Comparator) {
				if (comp.loose === !!options.loose) return comp;
				else comp = comp.value;
			}
			comp = comp.trim().split(/\s+/).join(" ");
			debug("comparator", comp, options);
			this.options = options;
			this.loose = !!options.loose;
			this.parse(comp);
			if (this.semver === ANY) this.value = "";
			else this.value = this.operator + this.semver.version;
			debug("comp", this);
		}
		parse(comp) {
			const r = this.options.loose ? re[t.COMPARATORLOOSE] : re[t.COMPARATOR];
			const m = comp.match(r);
			if (!m) throw new TypeError(`Invalid comparator: ${comp}`);
			this.operator = m[1] !== void 0 ? m[1] : "";
			if (this.operator === "=") this.operator = "";
			if (!m[2]) this.semver = ANY;
			else this.semver = new SemVer(m[2], this.options.loose);
		}
		toString() {
			return this.value;
		}
		test(version) {
			debug("Comparator.test", version, this.options.loose);
			if (this.semver === ANY || version === ANY) return true;
			if (typeof version === "string") try {
				version = new SemVer(version, this.options);
			} catch (er) {
				return false;
			}
			return cmp(version, this.operator, this.semver, this.options);
		}
		intersects(comp, options) {
			if (!(comp instanceof Comparator)) throw new TypeError("a Comparator is required");
			if (this.operator === "") {
				if (this.value === "") return true;
				return new Range(comp.value, options).test(this.value);
			} else if (comp.operator === "") {
				if (comp.value === "") return true;
				return new Range(this.value, options).test(comp.semver);
			}
			options = parseOptions(options);
			if (options.includePrerelease && (this.value === "<0.0.0-0" || comp.value === "<0.0.0-0")) return false;
			if (!options.includePrerelease && (this.value.startsWith("<0.0.0") || comp.value.startsWith("<0.0.0"))) return false;
			if (this.operator.startsWith(">") && comp.operator.startsWith(">")) return true;
			if (this.operator.startsWith("<") && comp.operator.startsWith("<")) return true;
			if (this.semver.version === comp.semver.version && this.operator.includes("=") && comp.operator.includes("=")) return true;
			if (cmp(this.semver, "<", comp.semver, options) && this.operator.startsWith(">") && comp.operator.startsWith("<")) return true;
			if (cmp(this.semver, ">", comp.semver, options) && this.operator.startsWith("<") && comp.operator.startsWith(">")) return true;
			return false;
		}
	};
	const parseOptions = require_parse_options();
	const { safeRe: re, t } = require_re();
	const cmp = require_cmp();
	const debug = require_debug();
	const SemVer = require_semver$1();
	const Range = require_range();
}));
// node_modules/semver/functions/satisfies.js
var require_satisfies = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const Range = require_range();
	const satisfies = (version, range, options) => {
		try {
			range = new Range(range, options);
		} catch (er) {
			return false;
		}
		return range.test(version);
	};
	module.exports = satisfies;
}));
// node_modules/semver/ranges/to-comparators.js
var require_to_comparators = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const Range = require_range();
	const toComparators = (range, options) => new Range(range, options).set.map((comp) => comp.map((c) => c.value).join(" ").trim().split(" "));
	module.exports = toComparators;
}));
// node_modules/semver/ranges/max-satisfying.js
var require_max_satisfying = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const SemVer = require_semver$1();
	const Range = require_range();
	const maxSatisfying = (versions, range, options) => {
		let max = null;
		let maxSV = null;
		let rangeObj = null;
		try {
			rangeObj = new Range(range, options);
		} catch (er) {
			return null;
		}
		versions.forEach((v) => {
			if (rangeObj.test(v)) {
				if (!max || maxSV.compare(v) === -1) {
					max = v;
					maxSV = new SemVer(max, options);
				}
			}
		});
		return max;
	};
	module.exports = maxSatisfying;
}));
// node_modules/semver/ranges/min-satisfying.js
var require_min_satisfying = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const SemVer = require_semver$1();
	const Range = require_range();
	const minSatisfying = (versions, range, options) => {
		let min = null;
		let minSV = null;
		let rangeObj = null;
		try {
			rangeObj = new Range(range, options);
		} catch (er) {
			return null;
		}
		versions.forEach((v) => {
			if (rangeObj.test(v)) {
				if (!min || minSV.compare(v) === 1) {
					min = v;
					minSV = new SemVer(min, options);
				}
			}
		});
		return min;
	};
	module.exports = minSatisfying;
}));
// node_modules/semver/ranges/min-version.js
var require_min_version = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const SemVer = require_semver$1();
	const Range = require_range();
	const gt = require_gt();
	const minVersion = (range, loose) => {
		range = new Range(range, loose);
		let minver = new SemVer("0.0.0");
		if (range.test(minver)) return minver;
		minver = new SemVer("0.0.0-0");
		if (range.test(minver)) return minver;
		minver = null;
		for (let i = 0; i < range.set.length; ++i) {
			const comparators = range.set[i];
			let setMin = null;
			comparators.forEach((comparator) => {
				const compver = new SemVer(comparator.semver.version);
				switch (comparator.operator) {
					case ">":
						if (compver.prerelease.length === 0) compver.patch++;
						else compver.prerelease.push(0);
						compver.raw = compver.format();
					case "":
					case ">=":
						if (!setMin || gt(compver, setMin)) setMin = compver;
						break;
					case "<":
					case "<=": break;
					/* istanbul ignore next */
					default: throw new Error(`Unexpected operation: ${comparator.operator}`);
				}
			});
			if (setMin && (!minver || gt(minver, setMin))) minver = setMin;
		}
		if (minver && range.test(minver)) return minver;
		return null;
	};
	module.exports = minVersion;
}));
// node_modules/semver/ranges/valid.js
var require_valid = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const Range = require_range();
	const validRange = (range, options) => {
		try {
			return new Range(range, options).range || "*";
		} catch (er) {
			return null;
		}
	};
	module.exports = validRange;
}));
// node_modules/semver/ranges/outside.js
var require_outside = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const SemVer = require_semver$1();
	const Comparator = require_comparator();
	const { ANY } = Comparator;
	const Range = require_range();
	const satisfies = require_satisfies();
	const gt = require_gt();
	const lt = require_lt();
	const lte = require_lte();
	const gte = require_gte();
	const outside = (version, range, hilo, options) => {
		version = new SemVer(version, options);
		range = new Range(range, options);
		let gtfn, ltefn, ltfn, comp, ecomp;
		switch (hilo) {
			case ">":
				gtfn = gt;
				ltefn = lte;
				ltfn = lt;
				comp = ">";
				ecomp = ">=";
				break;
			case "<":
				gtfn = lt;
				ltefn = gte;
				ltfn = gt;
				comp = "<";
				ecomp = "<=";
				break;
			default: throw new TypeError("Must provide a hilo val of \"<\" or \">\"");
		}
		if (satisfies(version, range, options)) return false;
		for (let i = 0; i < range.set.length; ++i) {
			const comparators = range.set[i];
			let high = null;
			let low = null;
			comparators.forEach((comparator) => {
				if (comparator.semver === ANY) comparator = new Comparator(">=0.0.0");
				high = high || comparator;
				low = low || comparator;
				if (gtfn(comparator.semver, high.semver, options)) high = comparator;
				else if (ltfn(comparator.semver, low.semver, options)) low = comparator;
			});
			if (high.operator === comp || high.operator === ecomp) return false;
			if ((!low.operator || low.operator === comp) && ltefn(version, low.semver)) return false;
			else if (low.operator === ecomp && ltfn(version, low.semver)) return false;
		}
		return true;
	};
	module.exports = outside;
}));
// node_modules/semver/ranges/gtr.js
var require_gtr = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const outside = require_outside();
	const gtr = (version, range, options) => outside(version, range, ">", options);
	module.exports = gtr;
}));
// node_modules/semver/ranges/ltr.js
var require_ltr = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const outside = require_outside();
	const ltr = (version, range, options) => outside(version, range, "<", options);
	module.exports = ltr;
}));
// node_modules/semver/ranges/intersects.js
var require_intersects = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const Range = require_range();
	const intersects = (r1, r2, options) => {
		r1 = new Range(r1, options);
		r2 = new Range(r2, options);
		return r1.intersects(r2, options);
	};
	module.exports = intersects;
}));
// node_modules/semver/ranges/simplify.js
var require_simplify = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const satisfies = require_satisfies();
	const compare = require_compare();
	module.exports = (versions, range, options) => {
		const set = [];
		let first = null;
		let prev = null;
		const v = versions.sort((a, b) => compare(a, b, options));
		for (const version of v) if (satisfies(version, range, options)) {
			prev = version;
			if (!first) first = version;
		} else {
			if (prev) set.push([first, prev]);
			prev = null;
			first = null;
		}
		if (first) set.push([first, null]);
		const ranges = [];
		for (const [min, max] of set) if (min === max) ranges.push(min);
		else if (!max && min === v[0]) ranges.push("*");
		else if (!max) ranges.push(`>=${min}`);
		else if (min === v[0]) ranges.push(`<=${max}`);
		else ranges.push(`${min} - ${max}`);
		const simplified = ranges.join(" || ");
		const original = typeof range.raw === "string" ? range.raw : String(range);
		return simplified.length < original.length ? simplified : range;
	};
}));
// node_modules/semver/ranges/subset.js
var require_subset = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const Range = require_range();
	const Comparator = require_comparator();
	const { ANY } = Comparator;
	const satisfies = require_satisfies();
	const compare = require_compare();
	const subset = (sub, dom, options = {}) => {
		if (sub === dom) return true;
		sub = new Range(sub, options);
		dom = new Range(dom, options);
		let sawNonNull = false;
		OUTER: for (const simpleSub of sub.set) {
			for (const simpleDom of dom.set) {
				const isSub = simpleSubset(simpleSub, simpleDom, options);
				sawNonNull = sawNonNull || isSub !== null;
				if (isSub) continue OUTER;
			}
			if (sawNonNull) return false;
		}
		return true;
	};
	const minimumVersionWithPreRelease = [new Comparator(">=0.0.0-0")];
	const minimumVersion = [new Comparator(">=0.0.0")];
	const simpleSubset = (sub, dom, options) => {
		if (sub === dom) return true;
		if (sub.length === 1 && sub[0].semver === ANY) {
			if (dom.length === 1 && dom[0].semver === ANY) return true;
			else if (options.includePrerelease) sub = minimumVersionWithPreRelease;
			else sub = minimumVersion;
		}
		if (dom.length === 1 && dom[0].semver === ANY) {
			if (options.includePrerelease) return true;
			else dom = minimumVersion;
		}
		const eqSet = /* @__PURE__ */ new Set();
		let gt, lt;
		for (const c of sub) if (c.operator === ">" || c.operator === ">=") gt = higherGT(gt, c, options);
		else if (c.operator === "<" || c.operator === "<=") lt = lowerLT(lt, c, options);
		else eqSet.add(c.semver);
		if (eqSet.size > 1) return null;
		let gtltComp;
		if (gt && lt) {
			gtltComp = compare(gt.semver, lt.semver, options);
			if (gtltComp > 0) return null;
			else if (gtltComp === 0 && (gt.operator !== ">=" || lt.operator !== "<=")) return null;
		}
		for (const eq of eqSet) {
			if (gt && !satisfies(eq, String(gt), options)) return null;
			if (lt && !satisfies(eq, String(lt), options)) return null;
			for (const c of dom) if (!satisfies(eq, String(c), options)) return false;
			return true;
		}
		let higher, lower;
		let hasDomLT, hasDomGT;
		let needDomLTPre = lt && !options.includePrerelease && lt.semver.prerelease.length ? lt.semver : false;
		let needDomGTPre = gt && !options.includePrerelease && gt.semver.prerelease.length ? gt.semver : false;
		if (needDomLTPre && needDomLTPre.prerelease.length === 1 && lt.operator === "<" && needDomLTPre.prerelease[0] === 0) needDomLTPre = false;
		for (const c of dom) {
			hasDomGT = hasDomGT || c.operator === ">" || c.operator === ">=";
			hasDomLT = hasDomLT || c.operator === "<" || c.operator === "<=";
			if (gt) {
				if (needDomGTPre) {
					if (c.semver.prerelease && c.semver.prerelease.length && c.semver.major === needDomGTPre.major && c.semver.minor === needDomGTPre.minor && c.semver.patch === needDomGTPre.patch) needDomGTPre = false;
				}
				if (c.operator === ">" || c.operator === ">=") {
					higher = higherGT(gt, c, options);
					if (higher === c && higher !== gt) return false;
				} else if (gt.operator === ">=" && !c.test(gt.semver)) return false;
			}
			if (lt) {
				if (needDomLTPre) {
					if (c.semver.prerelease && c.semver.prerelease.length && c.semver.major === needDomLTPre.major && c.semver.minor === needDomLTPre.minor && c.semver.patch === needDomLTPre.patch) needDomLTPre = false;
				}
				if (c.operator === "<" || c.operator === "<=") {
					lower = lowerLT(lt, c, options);
					if (lower === c && lower !== lt) return false;
				} else if (lt.operator === "<=" && !c.test(lt.semver)) return false;
			}
			if (!c.operator && (lt || gt) && gtltComp !== 0) return false;
		}
		if (gt && hasDomLT && !lt && gtltComp !== 0) return false;
		if (lt && hasDomGT && !gt && gtltComp !== 0) return false;
		if (needDomGTPre || needDomLTPre) return false;
		return true;
	};
	const higherGT = (a, b, options) => {
		if (!a) return b;
		const comp = compare(a.semver, b.semver, options);
		return comp > 0 ? a : comp < 0 ? b : b.operator === ">" && a.operator === ">=" ? b : a;
	};
	const lowerLT = (a, b, options) => {
		if (!a) return b;
		const comp = compare(a.semver, b.semver, options);
		return comp < 0 ? a : comp > 0 ? b : b.operator === "<" && a.operator === "<=" ? b : a;
	};
	module.exports = subset;
}));
(/* @__PURE__ */ __commonJSMin(((exports, module) => {
	const internalRe = require_re();
	const constants = require_constants();
	const SemVer = require_semver$1();
	const identifiers = require_identifiers();
	module.exports = {
		parse: require_parse(),
		valid: require_valid$1(),
		clean: require_clean(),
		inc: require_inc(),
		diff: require_diff(),
		major: require_major(),
		minor: require_minor(),
		patch: require_patch(),
		prerelease: require_prerelease(),
		compare: require_compare(),
		rcompare: require_rcompare(),
		compareLoose: require_compare_loose(),
		compareBuild: require_compare_build(),
		sort: require_sort(),
		rsort: require_rsort(),
		gt: require_gt(),
		lt: require_lt(),
		eq: require_eq(),
		neq: require_neq(),
		gte: require_gte(),
		lte: require_lte(),
		cmp: require_cmp(),
		coerce: require_coerce(),
		truncate: require_truncate(),
		Comparator: require_comparator(),
		Range: require_range(),
		satisfies: require_satisfies(),
		toComparators: require_to_comparators(),
		maxSatisfying: require_max_satisfying(),
		minSatisfying: require_min_satisfying(),
		minVersion: require_min_version(),
		validRange: require_valid(),
		outside: require_outside(),
		gtr: require_gtr(),
		ltr: require_ltr(),
		intersects: require_intersects(),
		simplifyRange: require_simplify(),
		subset: require_subset(),
		SemVer,
		re: internalRe.re,
		src: internalRe.src,
		tokens: internalRe.t,
		SEMVER_SPEC_VERSION: constants.SEMVER_SPEC_VERSION,
		RELEASE_TYPES: constants.RELEASE_TYPES,
		compareIdentifiers: identifiers.compareIdentifiers,
		rcompareIdentifiers: identifiers.rcompareIdentifiers
	};
})))();
/** Context window of both official models, as the official `/models` listing declares it. */
const OFFICIAL_CONTEXT_WINDOW = 1048576;
/** Advisory official model entries; deployments may replace the catalog. */
const DEFAULT_MODELS = [{
	id: "deepseek-flash",
	name: "DeepSeek-V4.1-Flash",
	contextWindow: OFFICIAL_CONTEXT_WINDOW,
	inputModalities: ["text", "image"],
	systemPromptUpdate: "in-history",
	toolUpdate: "addition-only"
}, {
	id: "deepseek-v4-pro",
	name: "DeepSeek-V4-Pro",
	description: "Stronger agentic coding, knowledge, and difficult reasoning; suited to complex or quality-critical tasks at higher cost.",
	contextWindow: OFFICIAL_CONTEXT_WINDOW
}];
/** Shared provider limits and Chat Files API defaults. */
/** Default maximum idle interval while an adapter stream read is outstanding. */
const DEFAULT_STREAM_IDLE_TIMEOUT_MS = 3e5;
/** Default combined request/response context capacity. */
const DEFAULT_CONTEXT_WINDOW = 1e6;
/** Default per-request output-token cap. */
const DEFAULT_MAX_TOKENS = 256e3;
/** Default bound on accumulated base64 image payload after Files API fallback. */
const DEFAULT_MAX_INLINE_REQUEST_IMAGE_BYTES = 20971520;
/** Deterministic raw-byte removal step. */
const DEFAULT_IMAGE_OFFLOAD_BYTE_QUANTUM = 67108864;
/** Deterministic base64-byte removal step after Files API fallback. */
const DEFAULT_INLINE_IMAGE_OFFLOAD_BYTE_QUANTUM = 10485760;
/** Default explicit lifetime for uploaded images. */
const DEFAULT_FILE_EXPIRY_SECONDS = 604800;
/** Default proactive refresh window for indexed file ids. */
const DEFAULT_FILE_REFRESH_MARGIN_SECONDS = 3600;
/** Default deadline for resolving one request image through the Files API. */
const DEFAULT_FILES_API_TIMEOUT_MS = 6e4;
/**
* DeepSeek vision-token accounting: the provider's published image-token
* calculator (api-docs.deepseek.com, Token & Token Usage) ported verbatim in
* its current `v41` configuration. The provider scales an image below
* 544×544 total pixels up, aligns it to a 14px-patch grid, downsamples 3:1
* per axis into token cells, and caps one image at 1024 tokens by solving the
* largest aspect-preserving grid inside that budget. The count is exact: this
* configuration has no alignment pad and no aspect-ratio clamp. Actual usage
* remains authoritative.
*
* @module dsh-llm-deepseek/image-tokens
*/
/** Vision patch edge in pixels. */
const PATCH_SIZE = 14;
/** Per-axis patch-to-token downsampling ratio. */
const DOWNSAMPLE_RATIO = 3;
/** Provider cap on tokens for one request image. */
const MAX_IMAGE_TOKENS = 1024;
/** Total-pixel floor; smaller images are scaled up before grid projection. */
const MIN_PIXELS = 295936;
/** Pixels covered by one token cell along either axis. */
const CELL_SIZE = 42;
const intDiv = (value, divisor) => Math.floor(value / divisor);
const ceilDiv = (value, divisor) => Math.floor((value + divisor - 1) / divisor);
/** Token count of one grid: every row carries a separator, plus two framing tokens. */
function gridTokens(gridHeight, gridWidth) {
	return gridHeight * (gridWidth + 1) + 2;
}
/** Token-cell count along one padded pixel axis. */
function gridCells(paddedLength) {
	return ceilDiv(intDiv(paddedLength, PATCH_SIZE), DOWNSAMPLE_RATIO);
}
/** Solve the largest grid within `budget` tokens preserving the aspect ratio. */
function solveResizeRatio(height, width, budget) {
	const aspect = height / width;
	const idealGridWidth = Math.sqrt((budget - 2) / aspect + .25) - .5;
	const idealGridHeight = idealGridWidth * aspect;
	let bestHeight;
	let bestWidth;
	if (idealGridWidth < 1) {
		const solvedGridHeight = intDiv(budget - 2, 2);
		bestWidth = 42;
		bestHeight = solvedGridHeight * CELL_SIZE;
	} else if (idealGridHeight < 1) {
		bestWidth = (intDiv(budget - 2, 1) - 1) * CELL_SIZE;
		bestHeight = 42;
	} else {
		const solvedGridWidth = Math.trunc(idealGridWidth);
		const solvedGridHeight = Math.trunc(idealGridHeight);
		const scale = Math.min(solvedGridWidth * CELL_SIZE / width, solvedGridHeight * CELL_SIZE / height);
		bestWidth = Math.trunc(width * scale / PATCH_SIZE) * PATCH_SIZE;
		bestHeight = Math.trunc(height * scale / PATCH_SIZE) * PATCH_SIZE;
	}
	const gridHeight = gridCells(bestHeight);
	const gridWidth = gridCells(bestWidth);
	return {
		gridHeight,
		gridWidth,
		bestHeight,
		bestWidth,
		numTokens: gridTokens(gridHeight, gridWidth)
	};
}
/** Project padded pixel dimensions onto the largest in-budget token grid. */
function safeResize(height, width, paddedHeight, paddedWidth) {
	const gridHeight = gridCells(paddedHeight);
	const gridWidth = gridCells(paddedWidth);
	const direct = {
		gridHeight,
		gridWidth,
		bestHeight: paddedHeight,
		bestWidth: paddedWidth,
		numTokens: gridTokens(gridHeight, gridWidth)
	};
	if (direct.numTokens <= MAX_IMAGE_TOKENS) return direct;
	const solved = solveResizeRatio(height, width, MAX_IMAGE_TOKENS);
	/* v8 ignore next 3 -- the published solver's assertion; the closed-form
	solve stays within the budget for every positive geometry. */
	if (solved.numTokens > MAX_IMAGE_TOKENS) throw new Error(`deepseek image tokens: no grid fits the token budget for ${width}x${height}`);
	return solved;
}
/** One scale-pad-project pass; the caller iterates it to a fixpoint. */
function resizeOnce(width, height) {
	let scaledWidth = width;
	let scaledHeight = height;
	const pixels = scaledWidth * scaledHeight;
	if (pixels < MIN_PIXELS && pixels > 0) {
		const scale = Math.sqrt(MIN_PIXELS / pixels);
		scaledWidth = Math.trunc(scaledWidth * scale);
		scaledHeight = Math.trunc(scaledHeight * scale);
	}
	const paddedWidth = ceilDiv(scaledWidth, PATCH_SIZE) * PATCH_SIZE;
	const paddedHeight = ceilDiv(scaledHeight, PATCH_SIZE) * PATCH_SIZE;
	return safeResize(scaledHeight, scaledWidth, paddedHeight, paddedWidth);
}
function sameResize(a, b) {
	return a.gridHeight === b.gridHeight && a.gridWidth === b.gridWidth && a.bestHeight === b.bestHeight && a.bestWidth === b.bestWidth && a.numTokens === b.numTokens;
}
/**
* Dimensions the harness sends so the provider keeps the whole image: the
* source itself when its patch-padded grid fits the token cap, otherwise the
* source aspect ratio at the solved grid's long edge. The provider pads the
* short edge to whole patches on its side. Rounding the aspect-preserving
* short edge can change the token count from the source's solved grid;
* request pricing uses the sent dimensions. Small images are never enlarged.
* @param width - positive integer source width in pixels.
* @param height - positive integer source height in pixels.
* @returns the request dimensions to encode.
*/
function deepSeekRequestImageDimensions(width, height) {
	const paddedWidth = ceilDiv(width, PATCH_SIZE) * PATCH_SIZE;
	if (gridTokens(gridCells(ceilDiv(height, PATCH_SIZE) * PATCH_SIZE), gridCells(paddedWidth)) <= MAX_IMAGE_TOKENS) return {
		width,
		height
	};
	const solved = solveResizeRatio(height, width, MAX_IMAGE_TOKENS);
	return longEdgeDimensions(width, height, width >= height ? solved.bestWidth : solved.bestHeight);
}
/**
* Vision tokens DeepSeek charges for one request image of the given
* dimensions.
* @param width - positive integer request-image width in pixels.
* @param height - positive integer request-image height in pixels.
* @returns the provider vision-token price, at most 1024.
*/
function deepSeekImageTokens(width, height) {
	let result = resizeOnce(width, height);
	for (let iteration = 1; iteration < 10; iteration += 1) {
		const next = resizeOnce(result.bestWidth, result.bestHeight);
		if (sameResize(next, result)) return result.numTokens;
		result = next;
	}
	/* v8 ignore next 2 -- the published solver's non-convergence guard; every
	pass is a projection, so a second identical pass is a fixpoint. */
	throw new Error(`deepseek image tokens: resize did not converge for ${width}x${height}`);
}
/**
* Provider-side request-image pricing for DeepSeek routes: prices every
* retained surface occurrence at its per-model request target with
* the published vision-token accounting, and every occurrence the surface
* marks offloaded as its placeholder text. Consumed synchronously by the
* token meter through `LlmAdapter.imageRequestPricing`; provider usage
* remains the authoritative anchor for completed requests.
*
* @module dsh-llm-deepseek/request-pricing
*/
/** Default bound on accumulated file-referenced image bytes per request. */
const DEFAULT_MAX_REQUEST_FILES_BYTES = 134217728;
/** Total-pixel budget matching provider low-detail image input. */
const DEFAULT_LOW_DETAIL_IMAGE_PIXEL_BUDGET = 262144;
/**
* Provider per-side limit for a request carrying 15 or more images, applied
* to every request image so the image count never changes a projection.
*/
const REQUEST_IMAGE_MAX_DIMENSION = 4096;
/**
* Resolve the encoded-byte target one DeepSeek model route applies to every request image.
* @param model - Advertised model route and its optional image overrides.
* @returns the route's encoded-byte target.
* @internal
*/
function resolveRequestImageMaxBytes(model) {
	return model.imageMaxBytes ?? 2097152;
}
/**
* Resolve the deterministic request target one DeepSeek model route chooses
* for one source image: the published token grid unless the model overrides
* it with a pixel budget, then the provider per-side limit, then the route's
* encoded-byte target. Small images are never enlarged.
* @param model - Advertised model route and its optional image overrides.
* @param source - intrinsic dimensions of the normalized attachment.
* @returns Complete request dimensions and encoded-byte target.
* @internal
*/
function resolveRequestImageTarget(model, source) {
	const budget = model.imagePixelBudget === "low" ? DEFAULT_LOW_DETAIL_IMAGE_PIXEL_BUDGET : model.imagePixelBudget;
	const projected = budget === void 0 ? deepSeekRequestImageDimensions(source.width, source.height) : requestImageDimensions(source.width, source.height, budget);
	return {
		...Math.max(projected.width, projected.height) > 4096 ? longEdgeDimensions(source.width, source.height, REQUEST_IMAGE_MAX_DIMENSION) : projected,
		maxBytes: resolveRequestImageMaxBytes(model)
	};
}
/**
* Price one occurrence a text-only route substitutes with deterministic text,
* reproducing the `projectImagesForTextModel` substitution `LlmRuntime`
* applies before dispatching to a route without the `image` modality.
*/
function textOnlyPrice(block) {
	return {
		visualTokens: 0,
		text: textOnlyImageText(block.attachment)
	};
}
/**
* Build the request-image pricing for one DeepSeek route from a validated
* connection snapshot. Uncatalogued and text-only models price every
* occurrence as its deterministic text substitution; image-capable models
* price an offloaded occurrence as its placeholder text and a retained one by
* its projected request dimensions, with each occurrence's handle or
* placeholder text built through the same access resolution the serializer
* uses. Access paths resolve at pricing time, so a path that changes before
* the request only shifts the text price by its own length.
* @param connection - validated connection facts of the pricing resolution.
* @param model - exact model id named by the request header.
* @param resolveAccess - current execution-world access resolution shared with request serialization.
* @returns synchronous per-occurrence pricing for the route.
*/
function deepSeekImageRequestPricing(connection, model, resolveAccess) {
	const catalogModel = connection.models.find((entry) => entry.id === model);
	if (catalogModel?.inputModalities?.includes("image") !== true) return { priceImages: (images) => images.map(textOnlyPrice) };
	return { priceImages: (images) => images.map(({ attachment: ref, offloaded }) => {
		if (offloaded === true) return {
			visualTokens: 0,
			text: offloadedImageText(ref, resolveAccess?.(ref))
		};
		const target = resolveRequestImageTarget(catalogModel, ref);
		return {
			visualTokens: deepSeekImageTokens(target.width, target.height),
			text: requestImageHandleText(ref, target, resolveAccess?.(ref))
		};
	}) };
}
const MODEL_MODALITIES = ["text", "image"];
/**
* Schemas of the catalog-entry fields other than `id` and `inputModalities`,
* whose requiredness and defaults differ between a `models` entry and a
* provider's per-model overrides.
*/
const catalogModelFields = {
	name: Schema.string(),
	description: Schema.string(),
	contextWindow: Schema.number().step(1).min(1),
	maxTokens: Schema.number().step(1).min(1),
	imagePixelBudget: Schema.union([Schema.number().step(1).min(1), "low"]),
	imageMaxBytes: Schema.number().step(1).min(1),
	systemPromptUpdate: Schema.const("in-history"),
	toolUpdate: Schema.union(["in-history", "addition-only"])
};
const catalogModel = Schema.object({
	id: Schema.string().required(),
	...catalogModelFields,
	inputModalities: Schema.array(Schema.union(MODEL_MODALITIES)).min(1).default(["text"])
});
/** Shared schema fields for Messages protocol options. */
const deepSeekConfigFields = {
	baseURL: Schema.string().volatile(),
	thinking: Schema.union(["enabled", "disabled"]).volatile(),
	reasoningEffort: Schema.union([
		"off",
		"low",
		"high",
		"max"
	]).volatile(),
	maxTokens: Schema.number().step(1).min(1).max(Number.MAX_SAFE_INTEGER).default(DEFAULT_MAX_TOKENS).volatile(),
	defaultContextWindow: Schema.number().step(1).min(1).default(DEFAULT_CONTEXT_WINDOW).volatile(),
	models: Schema.array(catalogModel).default(DEFAULT_MODELS).volatile(),
	streamIdleTimeoutMs: Schema.number().min(Number.MIN_VALUE).max(MAX_TIMER_DELAY_MS).default(DEFAULT_STREAM_IDLE_TIMEOUT_MS).volatile(),
	maxRequestFilesBytes: Schema.number().step(1).min(1).default(DEFAULT_MAX_REQUEST_FILES_BYTES).volatile(),
	maxInlineRequestImageBytes: Schema.number().step(1).min(1).default(DEFAULT_MAX_INLINE_REQUEST_IMAGE_BYTES).volatile(),
	maxImagesPerRequest: Schema.number().step(1).min(1).default(600).volatile(),
	imageOffloadByteQuantum: Schema.number().step(1).min(1).default(DEFAULT_IMAGE_OFFLOAD_BYTE_QUANTUM).volatile(),
	inlineImageOffloadByteQuantum: Schema.number().step(1).min(1).default(DEFAULT_INLINE_IMAGE_OFFLOAD_BYTE_QUANTUM).volatile(),
	imageOffloadCountQuantum: Schema.number().step(1).min(1).default(20).volatile(),
	filesApiTimeoutMs: Schema.number().min(Number.MIN_VALUE).max(MAX_TIMER_DELAY_MS).default(DEFAULT_FILES_API_TIMEOUT_MS).volatile(),
	fileExpiresAfterSeconds: Schema.number().step(1).min(3600).max(2592e3).default(DEFAULT_FILE_EXPIRY_SECONDS).volatile(),
	fileRefreshMarginSeconds: Schema.number().step(1).min(0).default(DEFAULT_FILE_REFRESH_MARGIN_SECONDS).volatile(),
	fileQuotaCleanupBatch: Schema.number().step(1).min(1).max(1e3).default(100).volatile(),
	retryPolicy: RetryPolicySchema.volatile()
};
Schema.object(deepSeekConfigFields);
/** Public API default; the internal endpoint comes from $DEEPSEEK_BASE_URL. */
const PUBLIC_BASE_URL = "https://api.deepseek.com/anthropic";
/** Environment variable naming this provider's endpoint, honored only from trusted layers. */
const BASE_URL_ENV = "DEEPSEEK_BASE_URL";
/** Resolve, validate, and detach the advisory model catalog. */
function resolveModels(models) {
	const seen = /* @__PURE__ */ new Set();
	return (models ?? DEFAULT_MODELS).map((model) => {
		if (Object.hasOwn(model, "imageDetail")) throw new Error("llm-deepseek: catalog model imageDetail is no longer supported; use imagePixelBudget");
		if (model.id.length === 0) throw new Error("llm-deepseek: catalog model ids must be non-empty");
		if (model.name !== void 0 && model.name.length === 0) throw new Error(`llm-deepseek: catalog model "${model.id}" has an empty name`);
		if (model.contextWindow !== void 0 && (!Number.isInteger(model.contextWindow) || model.contextWindow <= 0)) throw new Error(`llm-deepseek: catalog model "${model.id}" contextWindow must be a positive integer`);
		if (model.maxTokens !== void 0 && (!Number.isInteger(model.maxTokens) || model.maxTokens <= 0)) throw new Error(`llm-deepseek: catalog model "${model.id}" maxTokens must be a positive integer`);
		const inputModalities = model.inputModalities ?? ["text"];
		if (inputModalities.length === 0) throw new Error(`llm-deepseek: catalog model "${model.id}" inputModalities must not be empty`);
		if (inputModalities.some((modality) => !MODEL_MODALITIES.includes(modality))) throw new Error(`llm-deepseek: catalog model "${model.id}" inputModalities must contain only "text" and "image"`);
		if (new Set(inputModalities).size !== inputModalities.length) throw new Error(`llm-deepseek: catalog model "${model.id}" inputModalities must not contain duplicates`);
		const hasImage = inputModalities.includes("image");
		if (!hasImage && (model.imagePixelBudget !== void 0 || model.imageMaxBytes !== void 0)) throw new Error(`llm-deepseek: text-only catalog model "${model.id}" cannot declare image request limits`);
		if (model.imagePixelBudget !== void 0 && model.imagePixelBudget !== "low" && (!Number.isSafeInteger(model.imagePixelBudget) || model.imagePixelBudget <= 0)) throw new Error(`llm-deepseek: catalog model "${model.id}" imagePixelBudget must be "low" or a positive safe integer`);
		if (model.imageMaxBytes !== void 0 && (!Number.isSafeInteger(model.imageMaxBytes) || model.imageMaxBytes <= 0)) throw new Error(`llm-deepseek: catalog model "${model.id}" imageMaxBytes must be a positive safe integer`);
		const systemPromptUpdate = model.systemPromptUpdate;
		if (systemPromptUpdate !== void 0 && systemPromptUpdate !== "in-history") throw new Error(`llm-deepseek: catalog model "${model.id}" systemPromptUpdate must be "in-history" when present`);
		const toolUpdate = model.toolUpdate;
		if (toolUpdate !== void 0 && toolUpdate !== "in-history" && toolUpdate !== "addition-only") throw new Error(`llm-deepseek: catalog model "${model.id}" toolUpdate must be "in-history" or "addition-only" when present`);
		if (seen.has(model.id)) throw new Error(`llm-deepseek: duplicate catalog model "${model.id}"`);
		seen.add(model.id);
		return {
			id: model.id,
			...model.name === void 0 ? {} : { name: model.name },
			...model.description === void 0 ? {} : { description: model.description },
			...model.contextWindow === void 0 ? {} : { contextWindow: model.contextWindow },
			...model.maxTokens === void 0 ? {} : { maxTokens: model.maxTokens },
			...model.systemPromptUpdate === void 0 ? {} : { systemPromptUpdate: model.systemPromptUpdate },
			...model.toolUpdate === void 0 ? {} : { toolUpdate: model.toolUpdate },
			inputModalities: [...inputModalities],
			...hasImage ? {
				...model.imagePixelBudget === void 0 ? {} : { imagePixelBudget: model.imagePixelBudget },
				imageMaxBytes: model.imageMaxBytes ?? 2097152
			} : {}
		};
	});
}
/**
* The one explicit resolve step from raw config to validated protocol
* settings. Programmatic construction may bypass Schemastery normalization, so
* every default and bound is re-judged here — for the composition entry at
* load (fail loud) and for each settings snapshot at its first use.
* @param config - raw plugin config or resolved settings snapshot.
* @param environment - this run's environment layers, or `undefined` outside
* the product CLI. Every layer may supply an endpoint: the product trusts the
* project it is launched in, so a checkout can point its own agent at the
* gateway that checkout is meant to use.
* @returns validated protocol settings; `models` holds one resolved entry per
* input model in input order, or the built-in catalog when `models` is absent.
*/
function resolveAdapterOptions(config, environment) {
	if (Object.hasOwn(config, "protocol")) throw new Error("llm-deepseek: protocol is not configurable; remove it and use a Messages-compatible baseURL");
	if (config.thinking === "disabled" && config.reasoningEffort !== void 0 && config.reasoningEffort !== "off") throw new Error("llm-deepseek: only reasoningEffort \"off\" can be configured when thinking is disabled");
	if (config.defaultContextWindow !== void 0 && (!Number.isInteger(config.defaultContextWindow) || config.defaultContextWindow <= 0)) throw new Error("llm-deepseek: defaultContextWindow must be a positive integer");
	if (config.maxTokens !== void 0 && (!Number.isSafeInteger(config.maxTokens) || config.maxTokens <= 0)) throw new Error("llm-deepseek: maxTokens must be a positive safe integer");
	const streamIdleTimeoutMs = config.streamIdleTimeoutMs ?? 3e5;
	if (!Number.isFinite(streamIdleTimeoutMs) || streamIdleTimeoutMs <= 0 || streamIdleTimeoutMs > 2147483647) throw new Error(`llm-deepseek: streamIdleTimeoutMs must be a positive finite number no greater than ${MAX_TIMER_DELAY_MS}`);
	const maxRequestFilesBytes = config.maxRequestFilesBytes ?? 134217728;
	if (!Number.isSafeInteger(maxRequestFilesBytes) || maxRequestFilesBytes <= 0) throw new Error("llm-deepseek: maxRequestFilesBytes must be a positive safe integer");
	const maxInlineRequestImageBytes = config.maxInlineRequestImageBytes ?? 20971520;
	if (!Number.isSafeInteger(maxInlineRequestImageBytes) || maxInlineRequestImageBytes <= 0) throw new Error("llm-deepseek: maxInlineRequestImageBytes must be a positive safe integer");
	const maxImagesPerRequest = config.maxImagesPerRequest ?? 600;
	if (!Number.isSafeInteger(maxImagesPerRequest) || maxImagesPerRequest <= 0) throw new Error("llm-deepseek: maxImagesPerRequest must be a positive safe integer");
	const imageOffloadByteQuantum = config.imageOffloadByteQuantum ?? 67108864;
	if (!Number.isSafeInteger(imageOffloadByteQuantum) || imageOffloadByteQuantum <= 0) throw new Error("llm-deepseek: imageOffloadByteQuantum must be a positive safe integer");
	if (imageOffloadByteQuantum > maxRequestFilesBytes) throw new Error("llm-deepseek: imageOffloadByteQuantum must not exceed maxRequestFilesBytes");
	const inlineImageOffloadByteQuantum = config.inlineImageOffloadByteQuantum ?? 10485760;
	if (!Number.isSafeInteger(inlineImageOffloadByteQuantum) || inlineImageOffloadByteQuantum <= 0) throw new Error("llm-deepseek: inlineImageOffloadByteQuantum must be a positive safe integer");
	if (inlineImageOffloadByteQuantum > maxInlineRequestImageBytes) throw new Error("llm-deepseek: inlineImageOffloadByteQuantum must not exceed maxInlineRequestImageBytes");
	const imageOffloadCountQuantum = config.imageOffloadCountQuantum ?? 20;
	if (!Number.isSafeInteger(imageOffloadCountQuantum) || imageOffloadCountQuantum <= 0) throw new Error("llm-deepseek: imageOffloadCountQuantum must be a positive safe integer");
	if (imageOffloadCountQuantum > maxImagesPerRequest) throw new Error("llm-deepseek: imageOffloadCountQuantum must not exceed maxImagesPerRequest");
	const filesApiTimeoutMs = config.filesApiTimeoutMs ?? 6e4;
	if (!Number.isFinite(filesApiTimeoutMs) || filesApiTimeoutMs <= 0 || filesApiTimeoutMs > 2147483647) throw new Error(`llm-deepseek: filesApiTimeoutMs must be a positive finite number no greater than ${MAX_TIMER_DELAY_MS}`);
	const fileExpiresAfterSeconds = config.fileExpiresAfterSeconds ?? 604800;
	if (!Number.isSafeInteger(fileExpiresAfterSeconds) || fileExpiresAfterSeconds < 3600 || fileExpiresAfterSeconds > 2592e3) throw new Error("llm-deepseek: fileExpiresAfterSeconds must be an integer from 3600 through 2592000");
	const fileRefreshMarginSeconds = config.fileRefreshMarginSeconds ?? 3600;
	if (!Number.isSafeInteger(fileRefreshMarginSeconds) || fileRefreshMarginSeconds < 0 || fileRefreshMarginSeconds >= fileExpiresAfterSeconds) throw new Error("llm-deepseek: fileRefreshMarginSeconds must be a non-negative integer below fileExpiresAfterSeconds");
	const fileQuotaCleanupBatch = config.fileQuotaCleanupBatch ?? 100;
	if (!Number.isSafeInteger(fileQuotaCleanupBatch) || fileQuotaCleanupBatch < 1 || fileQuotaCleanupBatch > 1e3) throw new Error("llm-deepseek: fileQuotaCleanupBatch must be an integer from 1 through 1000");
	const baseURL = config.baseURL ?? environment?.get(BASE_URL_ENV)?.value ?? "https://api.deepseek.com/anthropic";
	const parsed = new URL(baseURL);
	if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password || parsed.search || parsed.hash) throw new Error("llm-deepseek: Messages baseURL must be an HTTP(S) root without credentials, query, or fragment");
	return {
		baseURL,
		defaults: {
			thinking: config.thinking,
			reasoningEffort: config.reasoningEffort
		},
		maxTokens: config.maxTokens ?? 256e3,
		defaultContextWindow: config.defaultContextWindow ?? 1e6,
		models: resolveModels(config.models),
		streamIdleTimeoutMs,
		maxRequestFilesBytes,
		maxInlineRequestImageBytes,
		maxImagesPerRequest,
		imageOffloadByteQuantum,
		inlineImageOffloadByteQuantum,
		imageOffloadCountQuantum,
		filesApiTimeoutMs,
		filePolicy: {
			expiresAfterSeconds: fileExpiresAfterSeconds,
			refreshMarginSeconds: fileRefreshMarginSeconds,
			quotaCleanupBatch: fileQuotaCleanupBatch
		},
		retryPolicy: resolveRetryPolicy(config.retryPolicy, "llm-deepseek: retryPolicy")
	};
}
/** Protocol-independent model capabilities and reasoning choices. */
const OFF_REASONING_EFFORT = ReasoningEffortId$1("off");
const LOW_REASONING_EFFORT = ReasoningEffortId$1("low");
const HIGH_REASONING_EFFORT = ReasoningEffortId$1("high");
const MAX_REASONING_EFFORT = ReasoningEffortId$1("max");
const REASONING_EFFORTS = [
	{
		id: OFF_REASONING_EFFORT,
		name: "Off",
		description: "Use for simple tasks that do not need reasoning."
	},
	{
		id: LOW_REASONING_EFFORT,
		name: "Low",
		description: "Prefer for routine or latency-sensitive tasks."
	},
	{
		id: HIGH_REASONING_EFFORT,
		name: "High",
		description: "The default balance for most tasks."
	},
	{
		id: MAX_REASONING_EFFORT,
		name: "Max",
		description: "Reserve for the hardest quality-first tasks."
	}
];
const OFF_ONLY_REASONING_EFFORTS = [{
	id: OFF_REASONING_EFFORT,
	name: "Off",
	description: "Use for simple tasks that do not need reasoning."
}];
/** Advertise one catalog entry.
* @param provider - registered provider id.
* @param model - advisory catalog entry.
* @param badge - selector badge a model listing declares for the entry.
* @returns selector metadata.
*/
function catalogModelInfo(provider, model, badge) {
	return {
		provider,
		id: model.id,
		name: model.name ?? model.id,
		...model.description === void 0 ? {} : { description: model.description },
		inputModalities: model.inputModalities ?? ["text"],
		...badge === void 0 ? {} : { badge }
	};
}
/** Resolve model capabilities against one configuration generation.
* @param connection - validated connection facts.
* @param provider - registered provider id.
* @param model - requested wire model id.
* @returns effective model metadata for this operation.
*/
function modelInfo(connection, provider, model) {
	const configured = connection.models.find((entry) => entry.id === model);
	const contextWindow = configured?.contextWindow ?? connection.defaultContextWindow;
	return {
		...configured === void 0 ? {
			provider,
			id: model,
			name: model,
			inputModalities: ["text"]
		} : catalogModelInfo(provider, configured),
		context: { contextWindow },
		defaultMaxTokens: configured?.maxTokens ?? connection.maxTokens,
		...configured?.systemPromptUpdate === void 0 ? {} : { systemPromptUpdate: configured.systemPromptUpdate },
		...configured?.toolUpdate === void 0 ? {} : { toolUpdate: configured.toolUpdate },
		...connection.defaults.thinking === "disabled" ? { reasoning: {
			efforts: OFF_ONLY_REASONING_EFFORTS,
			defaultEffort: OFF_REASONING_EFFORT
		} } : { reasoning: {
			efforts: REASONING_EFFORTS,
			defaultEffort: connection.defaults.reasoningEffort === "off" ? OFF_REASONING_EFFORT : connection.defaults.reasoningEffort === "low" ? LOW_REASONING_EFFORT : connection.defaults.reasoningEffort === "max" ? MAX_REASONING_EFFORT : HIGH_REASONING_EFFORT
		} }
	};
}
/** DeepSeek Files API identifiers. @module dsh-llm-deepseek/file-id */
/**
* Brand a provider-returned file identifier after wire validation.
* @param id - non-empty Files API identifier.
* @returns the same string with its provider identity attached at type level.
*/
function DeepSeekFileId(id) {
	return id;
}
/**
* Brand a locally derived namespace digest.
* @param scope - SHA-256 digest of endpoint and API key.
* @returns the same string with namespace identity attached at type level.
*/
function DeepSeekFileScope(scope) {
	return scope;
}
/** Shared DeepSeek Messages API endpoint and header policy. @module dsh-llm-deepseek/messages-api */
/** Required opt-in for Messages file operations and file-referenced image requests. */
const MESSAGES_FILES_BETA = "files-api-2025-04-14";
/** Required opt-in for mid-conversation `tool_addition` and `tool_removal` blocks. */
const MESSAGES_TOOL_CHANGES_BETA = "mid-conversation-tool-changes-2026-07-01";
/**
* Resolve the API root without duplicating an explicit provider version path.
* @param baseURL - validated configured endpoint root.
* @returns the root beneath which Messages resources are exposed.
*/
function messagesApiRoot(baseURL) {
	const base = baseURL.replace(/\/+$/u, "");
	return new URL(base).pathname.endsWith("/v1") ? base : `${base}/v1`;
}
/** Files API operation failure with its HTTP status retained for recovery policy. */
var DeepSeekFilesError = class extends LlmError {
	/** Parsed provider detail used only for error classification. */
	detail;
	/**
	* @param message - user-readable provider failure.
	* @param status - HTTP status returned by the Files API.
	* @param detail - provider error fields joined for classification.
	*/
	constructor(message, status, detail) {
		super(message, status === 401 || status === 403 ? "AUTH" : status === 429 ? "RATE_LIMIT" : status >= 500 ? "SERVER" : "FILES_API", { status });
		this.name = "DeepSeekFilesError";
		this.detail = detail;
	}
};
/**
* Whether an upload failure reports a provider storage or file-count quota.
* @param error - Files API operation failure.
* @returns whether one bounded remote cleanup and upload retry may recover.
*/
function isFilesQuotaError(error) {
	return error instanceof DeepSeekFilesError && /(?:quota|storage|stored files|file count|too many files)/iu.test(error.detail);
}
function invalidResponse(operation) {
	return new LlmError(`DeepSeek Files API returned an invalid ${operation} response.`, "INVALID_RESPONSE");
}
/** Decode successful Files JSON with operation context; body transport and abort failures retain their identity. */
async function responseJson(response, operation) {
	try {
		return await response.json();
	} catch (error) {
		if (!(error instanceof SyntaxError)) throw error;
		throw new LlmError(`DeepSeek Files API returned invalid JSON for ${operation} (HTTP ${response.status}).`, "INVALID_RESPONSE", {
			status: response.status,
			cause: error
		});
	}
}
function parseFileObject(value, operation) {
	if (value === null || typeof value !== "object" || Array.isArray(value)) throw invalidResponse(operation);
	const wire = value;
	const createdAt = typeof wire.created_at === "string" ? Math.floor(Date.parse(wire.created_at) / 1e3) : NaN;
	if (typeof wire.id !== "string" || wire.id.length === 0 || wire.type !== "file" || typeof wire.mime_type !== "string" || typeof wire.size_bytes !== "number" || !Number.isSafeInteger(wire.size_bytes) || wire.size_bytes < 0 || !Number.isSafeInteger(createdAt) || createdAt < 0 || typeof wire.filename !== "string" || wire.filename.length === 0) throw invalidResponse(operation);
	return {
		id: DeepSeekFileId(wire.id),
		bytes: wire.size_bytes,
		createdAt,
		filename: wire.filename
	};
}
function providerErrorDetail$1(value) {
	if (value === null || typeof value !== "object" || Array.isArray(value)) return { detail: "" };
	const error = value.error;
	if (error === null || typeof error !== "object" || Array.isArray(error)) return { detail: "" };
	const fields = error;
	const message = typeof fields.message === "string" ? fields.message : void 0;
	return {
		...message === void 0 ? {} : { message },
		detail: [
			fields.code,
			fields.type,
			fields.message
		].filter((field) => typeof field === "string").join(" ")
	};
}
/** Direct Files client retaining the configured URL root and refusing redirects before credentials can leave its origin. */
var DeepSeekFilesClient = class {
	baseURL;
	authHeaders;
	fetchImpl;
	/**
	* @param options - endpoint, authentication headers, and optional test transport.
	*/
	constructor(options) {
		this.authHeaders = options.headers;
		this.fetchImpl = options.fetch ?? globalThis.fetch;
		this.baseURL = messagesApiRoot(options.baseURL);
	}
	async request(path, init, signal) {
		let response;
		try {
			const headers = new Headers(attributionHeaders());
			for (const [name, value] of Object.entries(this.authHeaders)) headers.set(name, value);
			headers.set("anthropic-version", "2023-06-01");
			headers.set("anthropic-beta", MESSAGES_FILES_BETA);
			response = await this.fetchImpl(`${this.baseURL}${path}`, {
				...init,
				redirect: "error",
				headers,
				...signal === void 0 ? {} : { signal }
			});
		} catch (error) {
			if (signal?.aborted) throw error;
			throw new LlmError(`DeepSeek Files API request to ${this.baseURL} failed`, "TRANSPORT", { cause: error });
		}
		if (response.ok) return response;
		let parsed;
		try {
			parsed = await response.json();
		} catch {}
		const { message, detail } = providerErrorDetail$1(parsed);
		throw new DeepSeekFilesError(message ?? `DeepSeek Files API error (HTTP ${response.status})`, response.status, detail);
	}
	/**
	* Upload one image with an explicit expiry.
	* @param input - deterministic request-version bytes, media type, filename, lifetime, and cancellation.
	* @returns the validated file and reuse deadline. Messages omits expiry metadata;
	*   its deadline uses upload creation plus the requested lifetime.
	*/
	async upload(input) {
		if (input.data.byteLength > 134217728) throw new LlmError("DeepSeek Files API upload exceeds 128 MiB.", "INVALID_REQUEST");
		if (!Number.isSafeInteger(input.expiresAfterSeconds) || input.expiresAfterSeconds < 3600 || input.expiresAfterSeconds > 2592e3) throw new LlmError("DeepSeek file expiry must be between 3600 and 2592000 seconds.", "INVALID_REQUEST");
		const form = new FormData();
		form.set("expires_after[anchor]", "created_at");
		form.set("expires_after[seconds]", String(input.expiresAfterSeconds));
		form.set("file", new Blob([Uint8Array.from(input.data).buffer], { type: input.mediaType }), input.filename);
		const file = parseFileObject(await responseJson(await this.request("/files", {
			method: "POST",
			body: form
		}, input.signal), "upload"), "upload");
		return {
			...file,
			expiresAt: file.createdAt + input.expiresAfterSeconds
		};
	}
	/**
	* List one provider-ordered page of files.
	* @param options - pagination and cancellation.
	* @returns the validated page with null cursors omitted.
	*/
	async list(options = {}) {
		const query = new URLSearchParams();
		if (options.after !== void 0) query.set("after_id", options.after);
		if (options.limit !== void 0) query.set("limit", String(options.limit));
		const value = await responseJson(await this.request(`/files?${query.toString()}`, { method: "GET" }, options.signal), "list");
		if (value === null || typeof value !== "object" || Array.isArray(value)) throw invalidResponse("list");
		const wire = value;
		const firstId = wire.first_id ?? void 0;
		const lastId = wire.last_id ?? void 0;
		if (!Array.isArray(wire.data) || typeof wire.has_more !== "boolean" || firstId !== void 0 && typeof firstId !== "string" || lastId !== void 0 && typeof lastId !== "string") throw invalidResponse("list");
		return {
			data: wire.data.map((item) => parseFileObject(item, "list")),
			...typeof firstId === "string" ? { firstId: DeepSeekFileId(firstId) } : {},
			...typeof lastId === "string" ? { lastId: DeepSeekFileId(lastId) } : {},
			hasMore: wire.has_more
		};
	}
	/**
	* Retrieve one file object.
	* @param fileId - provider file identifier.
	* @param signal - request cancellation.
	* @returns the validated file object.
	*/
	async retrieve(fileId, signal) {
		return parseFileObject(await responseJson(await this.request(`/files/${encodeURIComponent(fileId)}`, { method: "GET" }, signal), "retrieve"), "retrieve");
	}
	/**
	* Delete one provider file.
	* @param fileId - provider file identifier.
	* @param signal - request cancellation.
	*/
	async delete(fileId, signal) {
		const value = await responseJson(await this.request(`/files/${encodeURIComponent(fileId)}`, { method: "DELETE" }, signal), "delete");
		if (value === null || typeof value !== "object" || Array.isArray(value)) throw invalidResponse("delete");
		const wire = value;
		if (wire.id !== fileId || wire.type !== "file_deleted") throw invalidResponse("delete");
	}
};
/** Durable DeepSeek attachment-to-file-id index. @module dsh-llm-deepseek/upload-index */
var InvalidUploadIndexError = class extends Error {};
/**
* Derive a non-secret stable index namespace without persisting or logging authentication headers.
* @param baseURL - normalized provider endpoint namespace.
* @param credentials - serialized authentication headers used only as hash input.
* @returns branded SHA-256 namespace digest.
*/
function deepSeekFileScope(baseURL, credentials) {
	return DeepSeekFileScope(createHash("sha256").update(baseURL.replace(/\/+$/u, "")).update("\0").update(credentials).digest("hex"));
}
function absent(error) {
	return error?.code === "ENOENT";
}
function parseRecord(value) {
	if (value === null || typeof value !== "object" || Array.isArray(value)) throw new InvalidUploadIndexError("llm-deepseek: upload index contains a non-object record");
	const record = value;
	if (typeof record.scope !== "string" || !/^[0-9a-f]{64}$/u.test(record.scope) || typeof record.attachmentId !== "string" || !/^sha256:[0-9a-f]{64}$/u.test(record.attachmentId) || typeof record.variantId !== "string" || !/^sha256:[0-9a-f]{64}$/u.test(record.variantId) || typeof record.fileId !== "string" || record.fileId.length === 0 || !Number.isSafeInteger(record.bytes) || record.bytes < 0 || !Number.isSafeInteger(record.createdAt) || record.createdAt < 0 || !Number.isSafeInteger(record.expiresAt) || record.expiresAt < 0) throw new InvalidUploadIndexError("llm-deepseek: upload index contains an invalid record");
	return {
		scope: DeepSeekFileScope(record.scope),
		attachmentId: record.attachmentId,
		variantId: ImageVariantId(record.variantId),
		fileId: DeepSeekFileId(record.fileId),
		bytes: record.bytes,
		createdAt: record.createdAt,
		expiresAt: record.expiresAt
	};
}
function parseIndex(text) {
	let value;
	try {
		value = JSON.parse(text);
	} catch (error) {
		throw new InvalidUploadIndexError("llm-deepseek: upload index is not valid JSON", { cause: error });
	}
	if (value === null || typeof value !== "object" || Array.isArray(value)) throw new InvalidUploadIndexError("llm-deepseek: upload index is not an object");
	const index = value;
	if (index.formatVersion !== 3 || !Array.isArray(index.records)) throw new InvalidUploadIndexError("llm-deepseek: unsupported upload index format");
	const records = index.records.map(parseRecord);
	const keys = /* @__PURE__ */ new Set();
	for (const record of records) {
		const key = `${record.scope}\0${record.variantId}`;
		if (keys.has(key)) throw new InvalidUploadIndexError("llm-deepseek: upload index contains duplicate mappings");
		keys.add(key);
	}
	return {
		formatVersion: 3,
		records
	};
}
function reusable(record, now, refreshMarginMs) {
	return record.expiresAt - now > refreshMarginMs;
}
/** Atomic local index shared by every DeepSeek session in this DSH home. */
var DeepSeekUploadIndex = class {
	/** Absolute owner-private JSON index path. */
	path;
	/**
	* @param path - explicit test path; omission uses `DSH_HOME/llm-deepseek/files-v3.json`.
	*/
	constructor(path = join(resolveDshHome(), "llm-deepseek", "files-v3.json")) {
		this.path = path;
	}
	async load() {
		try {
			return parseIndex(await readFile(this.path, "utf8"));
		} catch (error) {
			if (absent(error) || error instanceof InvalidUploadIndexError) return {
				formatVersion: 3,
				records: []
			};
			throw error;
		}
	}
	async save(index) {
		await writeFileAtomic(this.path, `${JSON.stringify(index, void 0, 2)}\n`, {
			mode: 384,
			dirMode: 448
		});
	}
	/**
	* Read one reusable mapping.
	* @param scope - endpoint/API-key namespace.
	* @param variantId - complete request-image transformation identity.
	* @param now - current Unix time in milliseconds.
	* @param refreshMarginMs - remaining lifetime below which a mapping is not reused.
	* @returns the mapping when it has enough lifetime remaining.
	*/
	async get(scope, variantId, now, refreshMarginMs) {
		const record = (await this.load()).records.find((candidate) => candidate.scope === scope && candidate.variantId === variantId);
		return record !== void 0 && reusable(record, now, refreshMarginMs) ? record : void 0;
	}
	/**
	* Publish a completed upload unless another process already published a reusable mapping.
	* @param candidate - completed remote upload.
	* @param now - current Unix time in milliseconds.
	* @param refreshMarginMs - minimum reusable remaining lifetime.
	* @returns the winning record and whether the candidate entered the index.
	*/
	async commit(candidate, now, refreshMarginMs) {
		await mkdir(dirname(this.path), {
			recursive: true,
			mode: 448
		});
		return withFileLock(this.path, async () => {
			const index = await this.load();
			const existing = index.records.find((record) => record.scope === candidate.scope && record.variantId === candidate.variantId && reusable(record, now, refreshMarginMs));
			if (existing !== void 0) return {
				record: existing,
				accepted: false
			};
			const records = index.records.filter((record) => reusable(record, now, refreshMarginMs) && !(record.scope === candidate.scope && record.variantId === candidate.variantId));
			records.push(candidate);
			await this.save({
				formatVersion: 3,
				records
			});
			return {
				record: candidate,
				accepted: true
			};
		});
	}
	/**
	* Remove exact mappings in one locked rewrite without deleting concurrently installed successors.
	* @param scope - endpoint/API-key namespace.
	* @param generations - exact remote generations being invalidated; pairs absent from the index are ignored.
	*/
	async remove(scope, generations) {
		const invalidated = new Set(generations.map((generation) => `${generation.variantId}\0${generation.fileId}`));
		await mkdir(dirname(this.path), {
			recursive: true,
			mode: 448
		});
		await withFileLock(this.path, async () => {
			const index = await this.load();
			const records = index.records.filter((record) => !(record.scope === scope && invalidated.has(`${record.variantId}\0${record.fileId}`)));
			if (records.length !== index.records.length) await this.save({
				formatVersion: 3,
				records
			});
		});
	}
	/**
	* Remove every local mapping for one remote namespace.
	* @param scope - endpoint/API-key namespace.
	*/
	async clear(scope) {
		await mkdir(dirname(this.path), {
			recursive: true,
			mode: 448
		});
		await withFileLock(this.path, async () => {
			const index = await this.load();
			const records = index.records.filter((record) => record.scope !== scope);
			if (records.length !== index.records.length) await this.save({
				formatVersion: 3,
				records
			});
		});
	}
};
const OWNED_FILE_PREFIX = "dsh-";
/** The Files resource's parent URL identifies the upload namespace. */
function fileScope(connection) {
	return deepSeekFileScope(messagesApiRoot(connection.baseURL), JSON.stringify(Object.entries(connection.headers).sort(([left], [right]) => left.localeCompare(right))));
}
function abortReason(signal) {
	const reason = signal.reason;
	return reason instanceof Error ? reason : new Error("DeepSeek file upload cancelled with a non-Error reason.", { cause: reason });
}
function uploadFailure(error) {
	return error instanceof Error ? error : new Error("DeepSeek file upload failed with a non-Error reason.", { cause: error });
}
function waitForUpload(operation, signal) {
	signal?.throwIfAborted();
	operation.waiters += 1;
	let released = false;
	const release = (cancelledReason) => {
		if (released) return;
		released = true;
		operation.waiters -= 1;
		if (cancelledReason !== void 0 && operation.waiters === 0 && !operation.settled) operation.controller.abort(cancelledReason);
	};
	if (signal === void 0) return operation.promise.finally(() => {
		release();
	});
	return new Promise((resolve, reject) => {
		const abort = () => {
			const reason = abortReason(signal);
			release(reason);
			reject(reason);
		};
		signal.addEventListener("abort", abort, { once: true });
		operation.promise.then((value) => {
			signal.removeEventListener("abort", abort);
			release();
			resolve(value);
		}, (error) => {
			signal.removeEventListener("abort", abort);
			release();
			reject(uploadFailure(error));
		});
	});
}
function extension(mediaType) {
	switch (mediaType) {
		case "image/png": return "png";
		case "image/jpeg": return "jpeg";
		case "image/webp": return "webp";
		case "image/gif": return "gif";
	}
}
function filename(version) {
	return `${OWNED_FILE_PREFIX}${String(version.attachment.attachmentId).slice(7, 23)}-${String(version.variantId).slice(7, 15)}.${extension(version.mediaType)}`;
}
/** User-scoped durable file-id reuse for the DeepSeek route. */
var DeepSeekFileStore = class {
	index;
	now;
	fetchImpl;
	inflight = /* @__PURE__ */ new Map();
	/**
	* @param options - testable index, clock, and transport boundaries.
	*/
	constructor(options = {}) {
		this.index = options.index ?? new DeepSeekUploadIndex();
		this.now = options.now ?? Date.now;
		this.fetchImpl = options.fetch;
	}
	client(connection) {
		return new DeepSeekFilesClient({
			baseURL: connection.baseURL,
			headers: connection.headers,
			...this.fetchImpl === void 0 ? {} : { fetch: this.fetchImpl }
		});
	}
	/**
	* Resolve or upload one deterministic request image. Concurrent calls share one upload while retaining independent waits.
	* @param version - deterministic model-request bytes and complete transformation identity.
	* @param connection - endpoint and API-key snapshot.
	* @param policy - expiry and quota-recovery policy.
	* @param signal - cancellation of this wait; shared transport stops when no waiter remains.
	* @returns a reusable file id and whether this call published a new upload.
	*/
	ensureUploaded(version, connection, policy, signal) {
		signal?.throwIfAborted();
		const key = `${fileScope(connection)}\0${version.variantId}`;
		let active = this.inflight.get(key);
		if (active?.controller.signal.aborted) {
			this.inflight.delete(key);
			active = void 0;
		}
		if (active !== void 0) return waitForUpload(active, signal);
		const controller = new AbortController();
		const shared = {
			controller,
			settled: false,
			waiters: 0,
			promise: void 0
		};
		shared.promise = this.ensureUploadedOnce(version, connection, policy, controller.signal).then((value) => {
			shared.settled = true;
			return value;
		}, (error) => {
			shared.settled = true;
			throw uploadFailure(error);
		});
		this.inflight.set(key, shared);
		shared.promise.finally(() => {
			if (this.inflight.get(key) === shared) this.inflight.delete(key);
		}).catch(() => {});
		return waitForUpload(shared, signal);
	}
	async ensureUploadedOnce(version, connection, policy, signal) {
		if (version.bytes > 33554432) throw new LlmError("DeepSeek image exceeds the 32 MiB per-image limit.", "INVALID_REQUEST");
		const scope = fileScope(connection);
		const now = this.now();
		const marginMs = policy.refreshMarginSeconds * 1e3;
		const cached = await this.index.get(scope, version.variantId, now, marginMs);
		if (cached !== void 0) return {
			record: cached,
			uploaded: false
		};
		const client = this.client(connection);
		const upload = async () => {
			const remote = await client.upload({
				data: version.data,
				mediaType: version.mediaType,
				filename: filename(version),
				expiresAfterSeconds: policy.expiresAfterSeconds,
				signal
			});
			if (remote.bytes !== version.data.byteLength) throw new LlmError("DeepSeek Files API upload response does not match the submitted image.", "INVALID_RESPONSE");
			return {
				scope,
				attachmentId: version.attachment.attachmentId,
				variantId: version.variantId,
				fileId: remote.id,
				bytes: remote.bytes,
				createdAt: remote.createdAt * 1e3,
				expiresAt: remote.expiresAt * 1e3
			};
		};
		let candidate;
		try {
			candidate = await upload();
		} catch (error) {
			if (!isFilesQuotaError(error)) throw error;
			if (await this.reclaimOldestOwned(connection, policy.quotaCleanupBatch, signal) === 0) throw error;
			candidate = await upload();
		}
		const committed = await this.index.commit(candidate, this.now(), marginMs);
		if (!committed.accepted) try {
			await client.delete(candidate.fileId, signal);
		} catch {}
		return {
			record: committed.record,
			uploaded: committed.accepted
		};
	}
	/**
	* Invalidate exact local mappings in one index update after a model request rejects their remote ids.
	* @param generations - request-image variants with the exact file id the request used for each.
	* @param connection - endpoint and API-key snapshot.
	*/
	async invalidate(generations, connection) {
		await this.index.remove(fileScope(connection), generations);
	}
	/**
	* Delete the indexed remote file for one attachment and remove its local mapping.
	* @param version - exact request-image version to release.
	* @param connection - endpoint and API-key snapshot.
	* @param policy - expiry policy used to locate a reusable mapping.
	* @param signal - request cancellation.
	* @returns whether an indexed file existed and was deleted.
	*/
	async release(version, connection, policy, signal) {
		const scope = fileScope(connection);
		const record = await this.index.get(scope, version.variantId, this.now(), policy.refreshMarginSeconds * 1e3);
		if (record === void 0) return false;
		await this.client(connection).delete(record.fileId, signal);
		await this.index.remove(scope, [{
			variantId: version.variantId,
			fileId: record.fileId
		}]);
		return true;
	}
	/**
	* Delete the oldest provider files whose names identify harness ownership.
	* @param connection - endpoint and API-key snapshot.
	* @param count - positive maximum number of files to delete.
	* @param signal - request cancellation.
	* @returns number of successfully deleted files.
	*/
	async reclaimOldestOwned(connection, count, signal) {
		const client = this.client(connection);
		let after;
		const owned = [];
		while (true) {
			const page = await client.list({
				...after === void 0 ? {} : { after },
				limit: 1e3,
				...signal === void 0 ? {} : { signal }
			});
			for (const file of page.data) {
				if (!file.filename.startsWith(OWNED_FILE_PREFIX)) continue;
				owned.push({
					id: file.id,
					createdAt: file.createdAt
				});
			}
			owned.sort((left, right) => left.createdAt - right.createdAt);
			owned.splice(count);
			if (!page.hasMore || page.lastId === void 0 || page.lastId === after) break;
			after = page.lastId;
		}
		for (const file of owned) await client.delete(file.id, signal);
		return owned.length;
	}
	/**
	* Delete every remote harness-owned file in the active API-key namespace and clear its index.
	* @param connection - endpoint and API-key snapshot.
	* @param signal - request cancellation.
	* @returns number of deleted files.
	*/
	async releaseAll(connection, signal) {
		let total = 0;
		for (;;) {
			const deleted = await this.reclaimOldestOwned(connection, 1e3, signal);
			total += deleted;
			if (deleted < 1e3) break;
		}
		await this.index.clear(fileScope(connection));
		return total;
	}
};
/** Shared Files resolution, bounded stale-id recovery, and normalized-image diagnostics. */
var __addDisposableResource$1 = function(env, value, async) {
	if (value !== null && value !== void 0) {
		if (typeof value !== "object" && typeof value !== "function") throw new TypeError("Object expected.");
		var dispose, inner;
		if (async) {
			if (!Symbol.asyncDispose) throw new TypeError("Symbol.asyncDispose is not defined.");
			dispose = value[Symbol.asyncDispose];
		}
		if (dispose === void 0) {
			if (!Symbol.dispose) throw new TypeError("Symbol.dispose is not defined.");
			dispose = value[Symbol.dispose];
			if (async) inner = dispose;
		}
		if (typeof dispose !== "function") throw new TypeError("Object not disposable.");
		if (inner) dispose = function() {
			try {
				inner.call(this);
			} catch (e) {
				return Promise.reject(e);
			}
		};
		env.stack.push({
			value,
			dispose,
			async
		});
	} else if (async) env.stack.push({ async: true });
	return value;
};
var __disposeResources$1 = (function(SuppressedError) {
	return function(env) {
		function fail(e) {
			env.error = env.hasError ? new SuppressedError(e, env.error, "An error was suppressed during disposal.") : e;
			env.hasError = true;
		}
		var r, s = 0;
		function next() {
			while (r = env.stack.pop()) try {
				if (!r.async && s === 1) return s = 0, env.stack.push(r), Promise.resolve().then(next);
				if (r.dispose) {
					var result = r.dispose.call(r.value);
					if (r.async) return s |= 2, Promise.resolve(result).then(next, function(e) {
						fail(e);
						return next();
					});
				} else s |= 1;
			} catch (e) {
				fail(e);
			}
			if (s === 1) return env.hasError ? Promise.reject(env.error) : Promise.resolve();
			if (env.hasError) throw env.error;
		}
		return next();
	};
})(typeof SuppressedError === "function" ? SuppressedError : function(error, suppressed, message) {
	var e = new Error(message);
	return e.name = "SuppressedError", e.error = error, e.suppressed = suppressed, e;
});
/** A file upload failure eligible for request-wide inline fallback. */
var FileResolutionFailure = class extends Error {
	constructor(cause) {
		super("DeepSeek Files API could not resolve a request image.", { cause });
		this.name = "FileResolutionFailure";
	}
};
function providerRejectedNormalizedImage(detail) {
	return /(?:unsupported|invalid|cannot read|failed to (?:decode|process)).{0,40}image/iu.test(detail) || /image.{0,40}(?:unsupported|invalid|cannot be decoded)/iu.test(detail);
}
function providerRejectedFileId(detail) {
	const file = /\bfile(?:[_ -]?(?:id|api|not[_ -]?found|deleted|expired))?/iu.test(detail);
	const missing = /(?:expired|not[_ -]?found|deleted|do(?:es)? not exist|not created under (?:this|your) account)/iu.test(detail);
	const invalidId = /(?:invalid.{0,20}file[_ -]?(?:id|api)|file[_ -]?(?:id|api).{0,20}invalid)/iu.test(detail);
	return file && (missing || invalidId);
}
function detailNamesFileId(detail, fileId) {
	let index = detail.indexOf(fileId);
	while (index >= 0) {
		const before = detail[index - 1];
		const after = detail[index + fileId.length];
		if ((before === void 0 || !/[\p{L}\p{N}_-]/u.test(before)) && (after === void 0 || !/[\p{L}\p{N}_-]/u.test(after))) return true;
		index = detail.indexOf(fileId, index + 1);
	}
	return false;
}
function staleMappings(files, detail) {
	const unique = [...new Map(files.map((file) => [`${file.version.variantId}\0${file.fileId}`, file])).values()];
	const exact = unique.filter((file) => detailNamesFileId(detail, file.fileId));
	return exact.length > 0 ? exact : unique;
}
function normalizedImageFacts(file) {
	const version = file.version;
	const name = version.attachment.name ?? version.attachment.attachmentId;
	const colour = version.hasAlpha ? "sRGBA" : "sRGB";
	return `"${name}" at message ${file.location.message}, image ${file.location.image} (${version.mediaType}, 8-bit ${colour}, ${version.width}x${version.height})`;
}
function normalizedImageDiagnostic(files, providerMessage, providerDetail) {
	const target = files.find((file) => detailNamesFileId(providerDetail, file.fileId)) ?? (files.length === 1 ? files[0] : void 0);
	if (target !== void 0) return `DeepSeek rejected normalized image ${normalizedImageFacts(target)}: ${providerMessage}. The provider rejected bytes already normalized by the harness; PNG, JPEG, WebP, and GIF remain supported input formats.`;
	return `DeepSeek rejected a normalized request image: ${providerMessage}. Candidate images: ${[...new Map(files.map((file) => [`${file.version.variantId}\0${file.location.message}\0${file.location.image}`, file])).values()].map(normalizedImageFacts).join("; ")}. The provider rejected bytes already normalized by the harness; PNG, JPEG, WebP, and GIF remain supported input formats.`;
}
/** Files state owned by one model request, including at most one stale-id retry. */
var RequestFiles = class {
	files;
	connection;
	policy;
	timeoutMs;
	signal;
	activity;
	used = [];
	retried = false;
	constructor(files, connection, policy, timeoutMs, signal, activity) {
		this.files = files;
		this.connection = connection;
		this.policy = policy;
		this.timeoutMs = timeoutMs;
		this.signal = signal;
		this.activity = activity;
	}
	/** Reset occurrence tracking before serializing the next HTTP attempt. */
	beginAttempt() {
		this.used = [];
	}
	/**
	* Resolve a retained image under its own upload deadline.
	* @param version - prepared request image.
	* @param location - occurrence used by provider-rejection diagnostics.
	* @returns the reusable provider id.
	*/
	async resolve(version, location) {
		const env_1 = {
			stack: [],
			error: void 0,
			hasError: false
		};
		try {
			const limit = __addDisposableResource$1(env_1, deadline(this.signal, this.timeoutMs, "DEEPSEEK_FILES_API_TIMEOUT"), false);
			let resolved;
			try {
				resolved = await this.files.ensureUploaded(version, this.connection, this.policy, limit.signal);
			} catch (error) {
				if (this.signal.aborted) throw error;
				throw new FileResolutionFailure(error);
			}
			this.activity();
			this.used.push({
				version,
				fileId: resolved.record.fileId,
				location
			});
			return resolved.record.fileId;
		} catch (e_1) {
			env_1.error = e_1;
			env_1.hasError = true;
		} finally {
			__disposeResources$1(env_1);
		}
	}
	/**
	* Invalidate every rejected mapping in one index update; only the first stale-id response permits another request.
	* @param detail - provider error fields used for stale-id classification.
	* @returns whether the caller should serialize and dispatch again.
	*/
	async retry(detail) {
		if (this.used.length === 0 || !providerRejectedFileId(detail)) return false;
		await this.files.invalidate(staleMappings(this.used, detail).map((file) => ({
			variantId: file.version.variantId,
			fileId: file.fileId
		})), this.connection);
		if (this.retried) return false;
		this.retried = true;
		return true;
	}
	/**
	* Attribute a normalized-image rejection to the actual uploaded image occurrences.
	* @param status - rejected request's HTTP status.
	* @param message - provider's error message.
	* @param detail - provider error classification fields.
	* @returns the image diagnostic or the original provider message.
	*/
	errorMessage(status, message, detail) {
		return status === 400 && this.used.length > 0 && providerRejectedNormalizedImage(detail) ? normalizedImageDiagnostic(this.used, message, detail) : message;
	}
};
/** Prepare plugin-contributed request fields and commit their delivery after HTTP acceptance. */
/**
* Merge contributions without replacing Messages fields. A rejected preparation or
* a base-field collision reports REQUEST_EXTENSION with the cause chain appended to
* the message. When the merged request fails to serialize, the payload is the
* base request alone and acceptance is a no-op, so contributors resend their
* unaccepted state on a later request. An acceptance failure is reported and
* does not fail the request.
* @param body - serialized Messages request before extension fields.
* @param options - request identity, purpose, and cancellation.
* @param prepare - contributor registry captured for this adapter.
* @param onOmitted - receives the omitted field names and the serialization failure.
* @param onUnaccepted - receives an acceptance failure after HTTP 2xx.
* @returns HTTP payload and a commit to invoke only after a successful HTTP response.
*/
async function prepareRequestExtensions(body, options, prepare, onOmitted, onUnaccepted) {
	let extensions;
	try {
		extensions = await prepare({
			body,
			...options
		});
	} catch (error) {
		throw new LlmError(`DeepSeek request extension preparation failed: ${errorChain(error)}`, "REQUEST_EXTENSION", { cause: error });
	}
	const fields = Object.keys(extensions.fields);
	for (const field of fields) if (Object.hasOwn(body, field)) throw new LlmError(`DeepSeek request extension field ${JSON.stringify(field)} collides with the base request`, "REQUEST_EXTENSION");
	let payload;
	try {
		payload = JSON.stringify({
			...body,
			...extensions.fields
		});
	} catch (error) {
		const base = JSON.stringify(body);
		onOmitted(fields, error);
		return {
			payload: base,
			accept: () => Promise.resolve()
		};
	}
	return {
		payload,
		async accept() {
			try {
				await extensions.accept();
			} catch (error) {
				onUnaccepted(error);
			}
		}
	};
}
/** Deterministic Messages image preparation for Files references and bounded inline fallback. */
function bounds(connection, representation) {
	return {
		representation,
		maxBytes: representation === "raw" ? connection.maxRequestFilesBytes : connection.maxInlineRequestImageBytes,
		maxImages: connection.maxImagesPerRequest,
		byteQuantum: representation === "raw" ? connection.imageOffloadByteQuantum : connection.inlineImageOffloadByteQuantum,
		countQuantum: connection.imageOffloadCountQuantum
	};
}
function* imageRefs(blocks) {
	for (const block of blocks) if (block.type === "image") yield block.attachment;
}
/** Normalize retained image references before converting Messages content.
* @param history - durable history; never mutated.
* @param connection - request-local image budgets.
* @param modelId - target model id.
* @param attachments - mounted attachment store, required only for image requests.
* @param access - current execution-world path resolver.
* @param signal - request cancellation.
* @returns projected history and prepared image bytes keyed by attachment id.
*/
async function prepareImages(history, connection, modelId, attachments, access, signal) {
	const versions = /* @__PURE__ */ new Map();
	const messages = projectOffloadedImages(history, (ref) => offloadedImageText(ref, access(ref)));
	if (!messages.some((message) => contentHasImage(message.content))) return {
		messages,
		versions
	};
	const model = connection.models.find((entry) => entry.id === modelId);
	if (model?.inputModalities?.includes("image") !== true || attachments === void 0) throw new LlmError("DeepSeek Messages image input requires a vision model and attachment service", "UNSUPPORTED_CONTENT");
	if (messages.some((message) => message.role !== "user" && message.role !== "tool" && contentHasImage(message.content))) throw new LlmError("DeepSeek Messages supports images only in user messages and tool results", "UNSUPPORTED_CONTENT");
	for (const message of messages) for (const ref of imageRefs(message.content)) if (!versions.has(ref.attachmentId)) versions.set(ref.attachmentId, await attachments.readImageRequest(ref, resolveRequestImageTarget(model, ref), signal));
	assertImagesFit(messages, versions, connection, "raw");
	return {
		messages,
		versions
	};
}
/** Require logged offload before retrying images that exceed the inline budget.
* @param messages - history already within the Files budget.
* @param versions - normalized versions prepared for retained references.
* @param connection - resolved inline bounds.
* @returns unchanged history within both byte and image-count limits.
*/
function inlineImages(messages, versions, connection) {
	assertImagesFit(messages, versions, connection, "base64");
	return messages;
}
/** Count additional oldest occurrences requiring durable offload at their exact represented bytes. */
function assertImagesFit(messages, versions, connection, representation) {
	const offloadImages = requiredImageOffload(messages, bounds(connection, representation), (block) => versions.get(block.attachment.attachmentId).bytes);
	if (offloadImages > 0) throw new LlmError(`DeepSeek Messages ${representation} request images exceed the route budget; ${offloadImages} more oldest occurrence(s) must be offloaded.`, IMAGE_OFFLOAD_REQUIRED_CODE, { offloadImages });
}
/** Resolve retained images to Files ids, recording every occurrence for failure diagnostics.
* @param messages - history within the Files byte/count budget.
* @param versions - normalized versions for every retained reference.
* @param files - request-owned Files resolution and recovery.
* @returns ids keyed by durable attachment identity.
*/
async function prepareFileIds(messages, versions, files) {
	const ids = /* @__PURE__ */ new Map();
	for (const [index, message] of messages.entries()) {
		let image = 0;
		for (const ref of imageRefs(message.content)) {
			const version = versions.get(ref.attachmentId);
			ids.set(ref.attachmentId, await files.resolve(version, {
				message: index + 1,
				image: ++image
			}));
		}
	}
	return ids;
}
/** Minimal native thinking metadata; durable Harness blocks own all response text. */
/** Reject malformed JSON objects at provider and durable-data reads.
* @param value - untrusted decoded JSON.
* @param code - owning failure category.
* @returns the validated object.
*/
function object(value, code = "MALFORMED_RESPONSE") {
	if (typeof value !== "object" || value === null || Array.isArray(value)) throw new LlmError("DeepSeek Messages expected a JSON object", code);
	return value;
}
/** Construct response metadata without duplicating the assistant text.
* @param model - requested model identity.
* @param blocks - metadata in emitted block order.
* @returns the versioned envelope persisted by the existing assembler.
*/
function replayState(model, blocks) {
	return {
		response: {
			kind: "deepseek-messages",
			version: 1,
			model
		},
		blocks
	};
}
/** Validate native replay, discarding unusable metadata before serializing durable content.
* @param message - durable assistant content and source metadata.
* @param model - target model; cross-model signatures are not portable.
* @param onDegrade - diagnostic for unusable metadata; receives no message content or signatures.
* @returns index-aligned metadata, absent for foreign, cross-model or degraded history.
*/
function readReplay(message, model, onDegrade) {
	try {
		return validateReplay(message, model);
	} catch (error) {
		/* v8 ignore next -- the validator only throws INVALID_REPLAY_STATE; preserve future non-replay failures. */
		if (!(error instanceof LlmError) || error.code !== "INVALID_REPLAY_STATE") throw error;
		onDegrade?.(error.message);
		return;
	}
}
function validateReplay(message, model) {
	if (message.source.kind !== "model" || message.source.replayState === void 0) return void 0;
	const fail = (detail) => {
		throw new LlmError(`DeepSeek Messages replay: ${detail}`, "INVALID_REPLAY_STATE");
	};
	const envelope = object(message.source.replayState, "INVALID_REPLAY_STATE");
	const response = object(envelope.response, "INVALID_REPLAY_STATE");
	if (response.kind !== "deepseek-messages" || response.version !== 1) return fail("unsupported kind or version");
	if (response.model !== message.source.model) return fail("model does not match assistant source model");
	if (!Array.isArray(envelope.blocks) || envelope.blocks.length !== message.content.length) return fail("block count mismatch");
	const blocks = envelope.blocks.map((value, index) => {
		const block = object(value, "INVALID_REPLAY_STATE");
		if (block.type !== message.content[index]?.type || block.type !== "text" && block.type !== "reasoning" && block.type !== "tool-call") return fail("block type mismatch");
		if (block.signature !== void 0 && (block.type !== "reasoning" || typeof block.signature !== "string")) return fail("invalid signature");
		return {
			type: block.type,
			...typeof block.signature === "string" ? { signature: block.signature } : {}
		};
	});
	return response.model === model ? blocks : void 0;
}
/** Map system snapshots, tool changes, and conversation turns to Messages using the configured route capability. */
function unsupported(type) {
	throw new LlmError(`DeepSeek Messages cannot represent ${type}`, "UNSUPPORTED_CONTENT");
}
/** Historical arguments that Messages cannot represent use empty input; durable content stays unchanged. */
function toolInput(raw) {
	let value;
	try {
		value = JSON.parse(raw);
	} catch (_invalidToolHistoryJson) {
		return {};
	}
	return typeof value === "object" && value !== null && !Array.isArray(value) ? value : {};
}
function assistant(message, model, onReplayDegrade) {
	const replay = readReplay(message, model, onReplayDegrade);
	return message.content.flatMap((block, index) => {
		switch (block.type) {
			case "text": return block.text.length === 0 ? [] : {
				type: "text",
				text: block.text
			};
			case "reasoning": return {
				type: "thinking",
				thinking: block.text,
				...replay?.[index]?.signature === void 0 ? {} : { signature: replay[index].signature }
			};
			case "tool-call": return {
				type: "tool_use",
				id: block.id,
				name: block.name,
				input: toolInput(block.arguments)
			};
			default: return unsupported(`assistant content ${block.type}`);
		}
	});
}
/** Serialize one complete request using already prepared image bytes.
* User and tool-result content omits reasoning and tool-call blocks.
* Empty assistant text blocks and empty user/assistant messages are skipped;
* empty tool results retain their call ids.
* Developer messages, already projected for this route by `LlmRuntime`, become
* system-role updates after the preceding user turn, with tool changes as
* `tool_addition` and `tool_removal` references to the declared tool.
* @param options - provider-neutral request.
* @param connection - validated defaults and thinking policy.
* @param history - image-projected history with complete system snapshots; durable messages remain unchanged.
* @param images - request versions for retained images.
* @param access - execution-world paths for image descriptions.
* @param onReplayDegrade - diagnostic for discarded native replay metadata.
* @param fileIds - resolved Files references; omission selects inline image bytes.
* @returns the Messages API JSON body.
*/
function serialize(options, connection, history, images, access, onReplayDegrade, fileIds) {
	const model = connection.models.find((entry) => entry.id === options.model);
	const inHistory = model?.systemPromptUpdate === "in-history";
	const input = (blocks) => blocks.flatMap((block) => {
		if (block.type === "text") return block.text ? [{
			type: "text",
			text: block.text
		}] : [];
		if (block.type === "reasoning" || block.type === "tool-call") return [];
		if (block.type !== "image") return unsupported(`user/tool-result content ${block.type}`);
		const version = images.get(block.attachment.attachmentId);
		if (version === void 0) throw new LlmError("DeepSeek Messages request image is missing", "INVALID_REQUEST");
		const fileId = fileIds?.get(block.attachment.attachmentId);
		if (fileIds !== void 0 && fileId === void 0) throw new LlmError("DeepSeek Messages request file id is missing", "INVALID_REQUEST");
		return [{
			type: "text",
			text: requestImageHandleText(block.attachment, version, access(block.attachment))
		}, fileId === void 0 ? {
			type: "image",
			source: {
				type: "base64",
				media_type: version.mediaType,
				data: Buffer.from(version.data).toString("base64")
			}
		} : {
			type: "image",
			source: {
				type: "file",
				file_id: fileId
			}
		}];
	});
	const messages = [];
	let historySystem;
	const systemUpdates = [];
	const flushSystemUpdates = () => {
		if (systemUpdates.length === 0) return;
		if (messages.at(-1)?.role !== "user") return unsupported("system update without a preceding user or tool-result turn");
		messages.push(...systemUpdates.splice(0));
	};
	for (const message of history) {
		if (message.role === "developer") {
			const content = message.content.flatMap((block) => {
				switch (block.type) {
					case "text": return block.text.length === 0 ? [] : [{
						type: "text",
						text: block.text
					}];
					case "tool-addition": return [{
						type: "tool_addition",
						tool: {
							type: "tool_reference",
							name: block.toolName
						}
					}];
					case "tool-removal": return [{
						type: "tool_removal",
						tool: {
							type: "tool_reference",
							name: block.toolName
						}
					}];
					default: return unsupported(`developer content ${block.type}`);
				}
			});
			if (content.length > 0) systemUpdates.push({
				role: "system",
				content
			});
			continue;
		}
		if (message.content.some((block) => block.type === "tool-addition" || block.type === "tool-removal")) return unsupported("tool-change blocks outside developer messages");
		if (message.role === "system") {
			const texts = message.content.filter((block) => block.type === "text");
			if (texts.length !== message.content.length) return unsupported("non-text system message");
			const text = texts.map((block) => block.text).join("");
			if (inHistory && messages.length > 0) {
				if (text.length === 0) return unsupported("empty in-history system update");
				systemUpdates.push({
					role: "system",
					content: [{
						type: "text",
						text
					}]
				});
			} else historySystem = text;
			continue;
		}
		const content = message.role === "assistant" ? assistant(message, options.model, onReplayDegrade) : message.role === "tool" ? [{
			type: "tool_result",
			tool_use_id: message.toolCallId,
			content: input(message.content),
			...message.isError === void 0 ? {} : { is_error: message.isError }
		}] : message.content.flatMap((block) => input([block]));
		if ((message.role === "user" || message.role === "assistant") && content.length === 0) continue;
		if (message.role === "assistant") flushSystemUpdates();
		const wireRole = message.role === "tool" ? "user" : message.role;
		const previous = messages.at(-1);
		if (previous?.role === wireRole) previous.content.push(...content);
		else messages.push({
			role: wireRole,
			content
		});
	}
	flushSystemUpdates();
	let pending = /* @__PURE__ */ new Set();
	for (const message of messages) if (message.role === "assistant") {
		const calls = message.content.filter((block) => block.type === "tool_use");
		pending = new Set(calls.map((block) => block.id));
		if (pending.size !== calls.length) throw new LlmError("DeepSeek Messages duplicate tool call id", "INVALID_REQUEST");
	} else if (message.role === "user") {
		const results = message.content.filter((block) => block.type === "tool_result");
		for (const result of results) if (!pending.delete(result.tool_use_id)) throw new LlmError("DeepSeek Messages tool result has no matching call", "INVALID_REQUEST");
		if (pending.size > 0) throw new LlmError("DeepSeek Messages tool calls need immediate results", "INVALID_REQUEST");
		message.content = [...results, ...message.content.filter((block) => block.type !== "tool_result")];
	}
	if (pending.size > 0) throw new LlmError("DeepSeek Messages history ends with unresolved tools", "INVALID_REQUEST");
	const effort = options.reasoningEffort ?? connection.defaults.reasoningEffort ?? (connection.defaults.thinking === "disabled" ? "off" : "high");
	if (![
		"off",
		"low",
		"high",
		"max"
	].includes(effort) || connection.defaults.thinking === "disabled" && effort !== "off") throw new LlmError(`DeepSeek Messages does not support reasoning effort ${effort}`, "UNSUPPORTED_REASONING_EFFORT");
	const system = [options.system, historySystem].filter(Boolean).join("\n\n");
	return {
		model: options.model,
		stream: true,
		messages,
		max_tokens: options.maxTokens ?? model?.maxTokens ?? connection.maxTokens,
		thinking: { type: effort === "off" ? "disabled" : "enabled" },
		...effort === "off" ? {} : { output_config: { effort } },
		...system.length === 0 ? {} : { system },
		...options.temperature === void 0 ? {} : { temperature: options.temperature },
		...options.stop === void 0 ? {} : { stop_sequences: options.stop },
		...options.tools === void 0 ? {} : { tools: options.tools.map((tool) => ({
			name: tool.name,
			description: tool.description,
			input_schema: tool.parameters,
			...tool.deferLoading === true ? { defer_loading: true } : {}
		})) }
	};
}
/** Normalize HTTP and in-band Messages errors into provider-neutral failures. */
/** Read only provider error fields used by bounded Files recovery.
* @param raw - decoded HTTP error response.
* @returns code, type, and message text, without unrelated response fields.
*/
function providerErrorDetail(raw) {
	const error = typeof raw === "object" && raw !== null && "error" in raw ? raw.error : void 0;
	if (typeof error !== "object" || error === null) return "";
	const fields = error;
	return [
		fields.code,
		fields.type,
		fields.message
	].filter((value) => typeof value === "string").join(" ");
}
/** Classify a provider error without trusting arbitrary response fields.
* @param raw - decoded response or in-band error event.
* @param status - HTTP status when the error preceded streaming.
* @param headers - response headers for retry delay and request identity.
* @returns a stable error consumed by LlmRuntime and llm-retry.
*/
function providerError(raw, status, headers) {
	const envelope = typeof raw === "object" && raw !== null ? raw : {};
	const error = typeof envelope.error === "object" && envelope.error !== null ? envelope.error : {};
	const message = typeof error.message === "string" ? error.message : `DeepSeek Messages request failed (${status ?? "stream error"})`;
	const type = typeof error.type === "string" ? error.type : "";
	const detail = `${type} ${typeof error.code === "string" ? error.code : ""} ${message}`;
	let code;
	if (status === 401 || status === 403 || ["authentication_error", "permission_error"].includes(type)) code = "AUTH";
	else if (isQuotaExceededError(detail) || status === 402) code = "QUOTA";
	else if (status === 429 || type === "rate_limit_error") code = "RATE_LIMIT";
	else if (isContextWindowExceededError(detail)) code = "CONTEXT_WINDOW_EXCEEDED";
	else if (status === 400 || status === 413 || type === "invalid_request_error") code = "INVALID_REQUEST";
	else if (status !== void 0 && status >= 500 || ["api_error", "overloaded_error"].includes(type)) code = "SERVER";
	else code = status === void 0 ? "SERVER" : `HTTP_${status}`;
	const retry = headers?.get("retry-after");
	const delay = retry == null ? NaN : /^\d+(?:\.\d+)?$/u.test(retry) ? Number(retry) * 1e3 : Date.parse(retry) - Date.now();
	const id = headers?.get("request-id") ?? headers?.get("x-request-id") ?? headers?.get("x-deepseek-request-id");
	return new LlmError(message, code, {
		...status === void 0 ? {} : { status },
		...id ? { requestId: ProviderRequestId(id) } : {},
		...Number.isFinite(delay) && delay > 0 ? { providerRetryAfterMs: delay } : {}
	});
}
/** SSE framing delegated to eventsource-parser; JSON errors remain provider failures. */
/** Decode complete SSE frames without treating an unterminated tail as an event.
* @param body - provider response bytes.
* @param activity - pulse the idle watchdog for events and heartbeat comments.
* @returns JSON events, including message_stop; the translator owns completion.
*/
async function* parseSse(body, activity) {
	const events = body.pipeThrough(new TextDecoderStream()).pipeThrough(new EventSourceParserStream({ onComment: activity }));
	for await (const frame of events) {
		activity();
		let raw;
		try {
			raw = JSON.parse(frame.data);
		} catch (_invalidSseJson) {
			throw new LlmError("DeepSeek Messages SSE contains invalid JSON", "MALFORMED_RESPONSE");
		}
		const event = object(raw);
		if (typeof event.type !== "string" || frame.event !== void 0 && frame.event !== event.type) throw new LlmError("DeepSeek Messages SSE event type mismatch", "MALFORMED_RESPONSE");
		if (event.type === "error") throw providerError(event, void 0);
		yield event;
	}
}
/** Translate Messages events while preserving block order and cumulative usage. */
/** Decode a required string from provider JSON.
* @param value - provider field.
* @returns the validated string.
*/
function string(value) {
	if (typeof value !== "string") throw new LlmError("DeepSeek Messages expected a string field", "MALFORMED_RESPONSE");
	return value;
}
function malformed(detail) {
	throw new LlmError(`DeepSeek Messages stream: ${detail}`, "MALFORMED_RESPONSE");
}
function indexOf(event) {
	if (!Number.isSafeInteger(event.index) || event.index < 0) return malformed("invalid block index");
	return event.index;
}
function updateUsage(usage, raw) {
	const fields = object(raw);
	for (const [wire, local] of Object.entries({
		input_tokens: "inputTokens",
		output_tokens: "outputTokens",
		cache_read_input_tokens: "cacheReadTokens",
		cache_creation_input_tokens: "cacheWriteTokens"
	})) {
		const value = fields[wire];
		if (value === void 0) continue;
		if (!Number.isSafeInteger(value) || value < 0) return malformed(`invalid ${wire}`);
		usage[local] = value;
	}
}
function startBlock(event, index) {
	const native = object(event.content_block);
	let content;
	let replay;
	switch (native.type) {
		case "text":
			content = {
				type: "text",
				text: string(native.text)
			};
			replay = { type: "text" };
			break;
		case "thinking":
			content = {
				type: "reasoning",
				text: string(native.thinking)
			};
			replay = {
				type: "reasoning",
				...native.signature === void 0 ? {} : { signature: string(native.signature) }
			};
			break;
		case "tool_use":
			content = {
				type: "tool-call",
				id: ToolCallId(string(native.id)),
				name: string(native.name),
				arguments: JSON.stringify(object(native.input))
			};
			if (!content.id || !content.name) return malformed("empty tool identity");
			replay = { type: "tool-call" };
			break;
		default: throw new LlmError(`DeepSeek Messages does not support response block ${String(native.type)}`, "UNSUPPORTED_CONTENT");
	}
	return {
		index,
		content,
		replay,
		closed: false,
		json: ""
	};
}
function deltaChunk(block, raw) {
	const delta = object(raw);
	const content = block.content;
	if (delta.type === "text_delta" && content.type === "text") {
		const text = string(delta.text);
		content.text += text;
		return {
			type: "text-delta",
			index: block.index,
			text
		};
	}
	if (delta.type === "thinking_delta" && content.type === "reasoning") {
		const text = string(delta.thinking);
		content.text += text;
		return {
			type: "reasoning-delta",
			index: block.index,
			text
		};
	}
	if (delta.type === "signature_delta" && content.type === "reasoning") {
		block.replay.signature = (block.replay.signature ?? "") + string(delta.signature);
		return;
	}
	if (delta.type === "input_json_delta" && content.type === "tool-call") {
		const argumentsDelta = string(delta.partial_json);
		block.json += argumentsDelta;
		return {
			type: "tool-call-delta",
			index: block.index,
			id: content.id,
			argumentsDelta
		};
	}
	return malformed(`unsupported delta ${String(delta.type)} for ${content.type}`);
}
/** Build the failure for a `refusal` stop, keeping the provider's explanation such as blocked images. */
function refusal(details) {
	const explanation = typeof details === "object" && details !== null && "explanation" in details ? details.explanation : void 0;
	return new LlmError(`DeepSeek refused to answer under its content safety review${typeof explanation === "string" && explanation ? `: ${explanation}` : ""}`, "CONTENT_REFUSED");
}
function stopReason(raw) {
	switch (raw) {
		case "end_turn":
		case "stop_sequence": return { kind: "stop" };
		case "tool_use": return { kind: "tool-calls" };
		case "max_tokens": return { kind: "max-tokens" };
		default: return malformed(`unsupported stop reason ${String(raw)}`);
	}
}
/** Translate decoded SSE data into the Harness stream protocol.
* @param events - framed, decoded provider events in arrival order.
* @param model - requested model id stored in durable replay state.
* @returns blocks, then final usage and a finish chunk on completion. A refusal yields final usage before throwing `CONTENT_REFUSED`.
*/
async function* translate(events, model) {
	const blocks = /* @__PURE__ */ new Map();
	const usage = {
		inputTokens: 0,
		outputTokens: 0
	};
	let started = false;
	let reason;
	let refused;
	for await (const event of events) {
		if (event.type === "message_start") {
			if (started) return malformed("duplicate message_start");
			updateUsage(usage, object(event.message).usage);
			started = true;
			continue;
		}
		if (![
			"content_block_start",
			"content_block_delta",
			"content_block_stop",
			"message_delta",
			"message_stop"
		].includes(String(event.type))) continue;
		if (!started) return malformed("event precedes message_start");
		if (event.type === "content_block_start") {
			const wireIndex = indexOf(event);
			if (blocks.has(wireIndex) || reason !== void 0) return malformed("block starts after settlement or repeats an index");
			const block = startBlock(event, blocks.size);
			blocks.set(wireIndex, block);
			yield {
				type: "block-start",
				index: block.index,
				blockType: block.content.type
			};
			if (block.content.type === "text" || block.content.type === "reasoning") {
				if (block.content.text) yield {
					type: block.content.type === "text" ? "text-delta" : "reasoning-delta",
					index: block.index,
					text: block.content.text
				};
			} else yield {
				type: "tool-call-delta",
				index: block.index,
				id: block.content.id,
				name: block.content.name,
				argumentsDelta: ""
			};
		} else if (event.type === "content_block_delta" || event.type === "content_block_stop") {
			const block = blocks.get(indexOf(event));
			if (block === void 0 || block.closed) return malformed("delta/stop without an open block");
			if (event.type === "content_block_delta") {
				const chunk = deltaChunk(block, event.delta);
				if (chunk !== void 0) yield chunk;
			} else {
				block.closed = true;
				if (block.content.type === "tool-call" && block.json.length > 0) block.content.arguments = block.json;
				yield {
					type: "block-end",
					index: block.index,
					block: { ...block.content }
				};
			}
		} else if (event.type === "message_delta") {
			const delta = object(event.delta);
			if (delta.stop_reason === "refusal") refused = refusal(delta.stop_details);
			else if (delta.stop_reason != null) reason = stopReason(delta.stop_reason);
			if (event.usage !== void 0) updateUsage(usage, event.usage);
		} else {
			usage.totalTokens = usage.inputTokens + usage.outputTokens + (usage.cacheReadTokens ?? 0) + (usage.cacheWriteTokens ?? 0);
			if (refused !== void 0) {
				yield {
					type: "usage",
					usage
				};
				throw refused;
			}
			if (reason === void 0 || [...blocks.values()].some((block) => !block.closed)) return malformed("message_stop without settled blocks and stop reason");
			if (blocks.size === 0 && reason.kind === "stop") throw new LlmError("DeepSeek Messages returned no content", "EMPTY_RESPONSE");
			if (reason.kind !== "max-tokens") for (const { content } of blocks.values()) {
				if (content.type !== "tool-call") continue;
				let parsed;
				try {
					parsed = JSON.parse(content.arguments);
				} catch (_invalidProviderToolJson) {
					return malformed("tool input is invalid JSON");
				}
				object(parsed);
			}
			yield {
				type: "usage",
				usage
			};
			yield {
				type: "finish",
				reason,
				replayState: replayState(model, [...blocks.values()].map((block) => block.replay))
			};
			return;
		}
	}
	throw new LlmError("DeepSeek Messages stream ended before message_stop", "STREAM_CLOSED");
}
/** Direct Messages transport with one cancellable lifecycle per model request. */
var __addDisposableResource = function(env, value, async) {
	if (value !== null && value !== void 0) {
		if (typeof value !== "object" && typeof value !== "function") throw new TypeError("Object expected.");
		var dispose, inner;
		if (async) {
			if (!Symbol.asyncDispose) throw new TypeError("Symbol.asyncDispose is not defined.");
			dispose = value[Symbol.asyncDispose];
		}
		if (dispose === void 0) {
			if (!Symbol.dispose) throw new TypeError("Symbol.dispose is not defined.");
			dispose = value[Symbol.dispose];
			if (async) inner = dispose;
		}
		if (typeof dispose !== "function") throw new TypeError("Object not disposable.");
		if (inner) dispose = function() {
			try {
				inner.call(this);
			} catch (e) {
				return Promise.reject(e);
			}
		};
		env.stack.push({
			value,
			dispose,
			async
		});
	} else if (async) env.stack.push({ async: true });
	return value;
};
var __disposeResources = (function(SuppressedError) {
	return function(env) {
		function fail(e) {
			env.error = env.hasError ? new SuppressedError(e, env.error, "An error was suppressed during disposal.") : e;
			env.hasError = true;
		}
		var r, s = 0;
		function next() {
			while (r = env.stack.pop()) try {
				if (!r.async && s === 1) return s = 0, env.stack.push(r), Promise.resolve().then(next);
				if (r.dispose) {
					var result = r.dispose.call(r.value);
					if (r.async) return s |= 2, Promise.resolve(result).then(next, function(e) {
						fail(e);
						return next();
					});
				} else s |= 1;
			} catch (e) {
				fail(e);
			}
			if (s === 1) return env.hasError ? Promise.reject(env.error) : Promise.resolve();
			if (env.hasError) throw env.error;
		}
		return next();
	};
})(typeof SuppressedError === "function" ? SuppressedError : function(error, suppressed, message) {
	var e = new Error(message);
	return e.name = "SuppressedError", e.error = error, e.suppressed = suppressed, e;
});
/** DeepSeek provider using Messages content and native thinking replay. */
var DeepSeekAdapter = class extends LlmAdapter {
	dependencies;
	files;
	imageAccess = (ref) => {
		const attachments = this.dependencies.resolveAttachments?.();
		return attachments === void 0 ? void 0 : this.dependencies.resolveImageAccess?.(attachments, ref);
	};
	constructor(dependencies) {
		super();
		this.dependencies = dependencies;
		this.files = dependencies.resolveFiles?.() ?? new DeepSeekFileStore();
	}
	providerInfo(provider) {
		return {
			id: provider,
			name: this.dependencies.providerName ?? "DeepSeek"
		};
	}
	providerRetryPolicy(_provider) {
		return this.dependencies.options().retryPolicy;
	}
	async listModels(provider) {
		return this.dependencies.discoverModels?.(provider) ?? [];
	}
	async resolveModel(provider, model, signal) {
		return modelInfo(await this.connection(signal), provider, model);
	}
	imageRequestPricing(_provider, model) {
		return deepSeekImageRequestPricing(this.dependencies.options(), model, this.imageAccess);
	}
	imageRequestTarget(_provider, model, image) {
		const entry = this.dependencies.options().models.find((entry) => entry.id === model);
		if (entry === void 0) throw new LlmError(`DeepSeek model "${model}" has no declared image projection`, "UNKNOWN_MODEL");
		return resolveRequestImageTarget(entry, image);
	}
	async prepareCall(provider, model, signal) {
		const connection = await this.connection(signal);
		this.dependencies.admit?.(connection, model);
		return {
			model: modelInfo(connection, provider, model),
			stream: (options) => this.generate(options, connection)
		};
	}
	stream(options) {
		const connection = this.dependencies.options();
		this.dependencies.admit?.(connection, options.model);
		return this.generate(options, connection);
	}
	connection(signal) {
		return this.dependencies.connect?.(signal) ?? Promise.resolve(this.dependencies.options());
	}
	async *generate(options, connection) {
		const env_1 = {
			stack: [],
			error: void 0,
			hasError: false
		};
		try {
			const consumer = new AbortController();
			const watchdog = __addDisposableResource(env_1, idleWatchdog(options.signal === void 0 ? consumer.signal : AbortSignal.any([consumer.signal, options.signal]), connection.streamIdleTimeoutMs, "MESSAGES_IDLE"), false);
			const iterator = this.request(options, connection, watchdog.signal, () => {
				watchdog.pulse();
			});
			try {
				while (true) {
					const next = await watchdog.next(iterator);
					if (next.done) return;
					yield next.value;
				}
			} catch (error) {
				if (timeoutOf(watchdog.signal, "MESSAGES_IDLE") !== void 0) throw new LlmError("DeepSeek Messages stream idle timeout", "TIMEOUT", { cause: error });
				if (options.signal?.aborted) throw new LlmError("DeepSeek Messages request aborted", "ABORTED", { cause: error });
				if (error instanceof LlmError) throw error;
				throw new LlmError("DeepSeek Messages transport failed", "TRANSPORT", { cause: error });
			} finally {
				consumer.abort();
				/* v8 ignore next -- the detached drain only rejects while unwinding an abandoned request. */
				iterator.return(void 0).catch(() => {});
			}
		} catch (e_1) {
			env_1.error = e_1;
			env_1.hasError = true;
		} finally {
			__disposeResources(env_1);
		}
	}
	async *request(options, connection, signal, activity) {
		signal.throwIfAborted();
		const { messages, versions } = await prepareImages(options.messages, connection, options.model, this.dependencies.resolveAttachments?.(), this.imageAccess, signal);
		const auth = await this.dependencies.resolveAuth(connection);
		try {
			const files = new RequestFiles(this.files, {
				baseURL: connection.baseURL,
				headers: auth.headers
			}, connection.filePolicy, connection.filesApiTimeoutMs, signal, activity);
			let inline = false;
			while (true) {
				signal.throwIfAborted();
				files.beginAttempt();
				let fileIds;
				if (!inline) try {
					fileIds = await prepareFileIds(messages, versions, files);
				} catch (error) {
					if (!(error instanceof FileResolutionFailure)) throw error;
					inline = true;
					continue;
				}
				const body = serialize(options, connection, inline ? inlineImages(messages, versions, connection) : messages, versions, this.imageAccess, (reason) => {
					this.dependencies.onReplayDegrade?.({
						provider: options.provider,
						model: options.model,
						reason
					});
				}, fileIds);
				const requestIdentity = {
					signal,
					...options.sessionId === void 0 ? {} : { sessionId: String(options.sessionId) },
					...options.purpose === void 0 ? {} : { purpose: options.purpose }
				};
				const extensions = await prepareRequestExtensions(body, requestIdentity, this.dependencies.prepareExtensions, (fields, error) => {
					this.dependencies.onExtensionsOmitted?.({
						provider: options.provider,
						model: options.model,
						fields,
						error
					});
				}, (error) => {
					this.dependencies.onExtensionsUnaccepted?.({
						provider: options.provider,
						model: options.model,
						error
					});
				});
				signal.throwIfAborted();
				const betas = [...fileIds !== void 0 && fileIds.size > 0 ? [MESSAGES_FILES_BETA] : [], ...body.messages.some((message) => message.content.some((block) => block.type === "tool_addition" || block.type === "tool_removal")) ? [MESSAGES_TOOL_CHANGES_BETA] : []];
				const response = await fetch(`${messagesApiRoot(connection.baseURL)}/messages`, {
					method: "POST",
					signal,
					body: extensions.payload,
					redirect: "error",
					headers: {
						...attributionHeaders(),
						"content-type": "application/json",
						"accept": "text/event-stream",
						...auth.headers,
						"anthropic-version": "2023-06-01",
						...betas.length === 0 ? {} : { "anthropic-beta": betas.join(",") },
						"x-deepseek-harness-user-id": this.dependencies.resolveUserId(),
						...options.sessionId === void 0 ? {} : { "x-deepseek-harness-session-id": String(options.sessionId) },
						...requestIdentity.purpose === "compaction" ? { "x-deepseek-harness-compact": "1" } : {}
					}
				});
				if (!response.ok) {
					const text = await response.text();
					let raw;
					try {
						raw = JSON.parse(text);
					} catch (_nonJsonGatewayError) {}
					const detail = providerErrorDetail(raw);
					if (await files.retry(detail)) continue;
					const failure = providerError(raw, response.status, response.headers);
					const message = files.errorMessage(response.status, failure.message, detail);
					throw LlmError.fromFailure({
						...failure.failure,
						message
					}, { cause: new Error(text) });
				}
				await extensions.accept();
				if (response.body === null) throw new LlmError("DeepSeek Messages returned no response body", "EMPTY_RESPONSE");
				yield* translate(parseSse(response.body, activity), options.model);
				return;
			}
		} catch (error) {
			if (auth.onRequestError !== void 0) {
				let mapped;
				try {
					mapped = await auth.onRequestError(error);
				} catch (_credentialUpdateFailed) {
					throw error;
				}
				throw mapped;
			}
			throw error;
		}
	}
};
new Intl.Segmenter(void 0, { granularity: "grapheme" });
`${APP_IDENTITY.product}`;
Schema.number().min(Number.MIN_VALUE).max(MAX_TIMER_DELAY_MS).default(5e3).volatile(), Schema.number().step(1).min(0).max(Number.MAX_SAFE_INTEGER).default(6e5).volatile();
// node_modules/@deepseek-ai/dsh-session-projection/lib/index.js
/**
* Service Definition and drive registry for the session-projection capability seam: the merge-extensible client-view type
* table, the `ProjectionDefinition` state-driven computation unit contract,
* and the `ctx.sessionProjections` registry that DRIVES every registered unit
* forward eagerly over committed session events. Domain host plugins
* contribute pure folds and optional client views; the framework owns the
* subscription, the per-session watermark cache, and change notification;
* carriers consume the snapshot read face and the change feed. Neither side
* knows the other
* (capability-seam three-way split). Design authority: the session-projection
* RFC (.agents/notes/proposed/architecture/2026-07-27-session-projection-and-command-log.md).
*
* Whole-value event rule (load-bearing): a state-carrying log event MUST
* carry the complete post-change state, never a bare delta — it keeps every
* unit's transition trivially cheap and every served value self-describing.
*
* @module @deepseek-ai/dsh-session-projection
*/
/**
* Narrow one key selection to the set a read loop consults. A caller that
* already holds a set (such as `summaryKeys()`) is served without a copy; only
* an explicit list allocates.
* @param keys - the caller's selection, or `undefined` for every key.
* @returns the selection as a set, or `undefined` when no selection was given.
*/
function selectedKeys(keys) {
	if (keys === void 0) return void 0;
	return keys instanceof Set ? keys : new Set(keys);
}
/** Convert a log offset to the inclusive cursor immediately before it. */
function cursorBefore(offset) {
	return offset === 0 ? -1 : SessionSeq(offset - 1);
}
/**
* `ctx.sessionProjections`: the projection unit table and its drive. The
* service subscribes to `session/event` once; every committed event passes
* every registered unit's `apply` (eager drive). A changed state reference
* computes the next client view; the change feed is notified only when its
* raw result changes by `Object.is`.
* Cells build lazily — a unit registered after events flowed, or a session
* older than the registry, folds `init` over the in-memory log on first
* touch (event or read). Consumers declare `sessionProjections` as a required
* injection, await registration during activation, and retain its ready handle.
* Registrants sharing a key share one unit and are counted. The last release
* removes the unit from live drives, restores, and client snapshots, while
* checkpoints keep each Session's last cell of it until the key registers
* again and the new unit refolds the log; retained handles still fold new
* events on demand using the original unit.
*/
var SessionProjectionRegistry = class extends Service {
	registrations = /* @__PURE__ */ new Map();
	/** Stable summary key set; dropped whenever the key table changes. */
	summaryKeySet;
	listeners = /* @__PURE__ */ new Set();
	eventListeners = /* @__PURE__ */ new Set();
	/** Keys whose deprecated registry-level read has already been reported. */
	deprecatedStateOfKeys = /* @__PURE__ */ new Set();
	/**
	* Create and install the registry as `ctx.sessionProjections`.
	* @param ctx - Cordis context that owns the service.
	*/
	constructor(ctx) {
		super(ctx, "sessionProjections");
		ctx.on("session/created", (session) => {
			if (session.seq !== 0) return;
			for (const registration of this.registrations.values()) {
				if (registration.refs === 0) continue;
				if (registration.cells.has(session)) continue;
				registration.cells.set(session, {
					state: registration.def.init(session.header, session.inheritedEventCount),
					observedSeq: -1,
					views: [void 0, void 0]
				});
			}
		});
		ctx.on("session/event", (session, event) => {
			this.drive(session, event);
		});
	}
	/** Legacy runtime behavior: [plugin compatibility](../README.md#deprecated-plugin-compatibility). */
	register(definition) {
		const owner = this.ctx;
		let dispose = () => Promise.resolve();
		const ready = this.acquire(definition, (release) => {
			dispose = release;
		});
		let observed = false;
		ready.catch((error) => {
			setImmediate(() => {
				if (observed) return;
				if (owner.fiber.state !== 1 && owner.fiber.state !== 2) return;
				owner.logger.error(error);
			});
		});
		return Object.assign(dispose, {
			then(onFulfilled, onRejected) {
				observed = true;
				return ready.then(onFulfilled, onRejected);
			},
			catch(onRejected) {
				observed = true;
				return ready.catch(onRejected);
			},
			finally(onFinally) {
				observed = true;
				return ready.finally(onFinally);
			},
			[Symbol.toStringTag]: "Promise"
		});
	}
	/** Install one unit; `onEffect` receives its release before the asynchronous handoff. */
	async acquire(definition, onEffect) {
		const wire = definition.wire;
		const erased = {
			key: definition.key,
			stateSchema: definition.stateSchema,
			init: (header, inheritedEventCount) => definition.init(header, inheritedEventCount),
			apply: (state, event) => definition.apply(state, event),
			wire: wire === void 0 ? void 0 : {
				viewSchema: wire.viewSchema,
				view: (state) => wire.view(state),
				summary: wire.summary !== false
			},
			stateVersion: definition.stateVersion
		};
		if (!Number.isSafeInteger(definition.stateVersion) || definition.stateVersion < 0) throw new Error(`session projection ${JSON.stringify(definition.key)} stateVersion must be a non-negative integer, got ${String(definition.stateVersion)}`);
		let registration;
		const dispose = this.ctx.effect(() => {
			const key = erased.key;
			const existing = this.registrations.get(key);
			if (existing === void 0 || existing.refs === 0) {
				registration = {
					def: erased,
					cells: /* @__PURE__ */ new WeakMap(),
					refs: 1
				};
				this.registrations.set(key, registration);
				this.summaryKeySet = void 0;
			} else {
				if (existing.def.stateVersion !== erased.stateVersion) throw new Error(`session projection key ${JSON.stringify(key)} is already registered at stateVersion ${String(existing.def.stateVersion)}; refusing to share it with stateVersion ${String(erased.stateVersion)}`);
				if (existing.def.wire?.summary !== erased.wire?.summary) throw new Error(`session projection key ${JSON.stringify(key)} is already registered with summary=${String(existing.def.wire?.summary)}; refusing to share it with summary=${String(erased.wire?.summary)}`);
				existing.refs += 1;
				registration = existing;
			}
			return () => {
				registration.refs -= 1;
				if (registration.refs === 0) this.summaryKeySet = void 0;
			};
		}, "sessionProjections.register()");
		onEffect(dispose);
		await Promise.resolve();
		this.ctx.fiber.assertActive();
		const handle = {
			async dispose() {
				await dispose();
			},
			stateOf: (session) => {
				return this.cellFor(registration, session).state;
			},
			readerFor: (session) => () => handle.stateOf(session)
		};
		return handle;
	}
	/**
	* Read a currently registered unit after materializing every registered
	* unit at the Session cursor. Unrelated wire views are not produced.
	* The returned state is live; do not mutate it. A released key has no value.
	* The first read of each key logs one deprecation warning per registry.
	* @param session - Session whose committed events are folded.
	* @param key - key of the registered projection.
	* @returns the current state, or `undefined` when the unit is not registered.
	* @deprecated Use an awaited registration's `handle.stateOf(session)` or the owning domain service.
	*/
	stateOf(session, key) {
		if (!this.deprecatedStateOfKeys.has(key)) {
			this.deprecatedStateOfKeys.add(key);
			this.ctx.logger.warn(`sessionProjections.stateOf(session, ${JSON.stringify(key)}) is deprecated; read handle.stateOf(session) from an awaited registration, or use the owning domain service`);
		}
		const registration = this.registrations.get(key);
		if (registration === void 0 || registration.refs === 0) return void 0;
		this.materializeCells(session);
		return this.cellFor(registration, session).state;
	}
	/**
	* Subscribe to the change feed. The registration is an effect on the
	* calling context's fiber.
	* @param listener - called once per client-visible unit whose raw view changed by `Object.is`, per committed event.
	* @returns the exact disposer that unsubscribes.
	*/
	onChanged(listener) {
		const dispose = this.ctx.effect(() => {
			this.listeners.add(listener);
			return () => {
				this.listeners.delete(listener);
			};
		}, "sessionProjections.onChanged()");
		return () => void dispose();
	}
	/**
	* Subscribe to the event-level change feed. The registration is an effect on
	* the calling context's fiber. The listener runs synchronously inside the
	* committed event's `session/event` handling, once after every unit has been
	* driven and after every {@link onChanged} call for that event. If a unit or
	* an {@link onChanged} listener throws during that drive, the listener still
	* receives the changes made before the throw.
	* @param listener - called once per committed event that changed at least one client-visible unit's raw view by `Object.is`.
	* @returns the exact disposer that unsubscribes.
	*/
	onEventChanged(listener) {
		const dispose = this.ctx.effect(() => {
			this.eventListeners.add(listener);
			return () => {
				this.eventListeners.delete(listener);
			};
		}, "sessionProjections.onEventChanged()");
		return () => void dispose();
	}
	/**
	* One consistent cut over every registered client-visible unit for one session, read from
	* the watermark cache (missing cells fold lazily over the in-memory log).
	* Only the returned units are computed: other units, including Host-only
	* units without `wire`, are neither folded nor advanced by this read.
	* Fully synchronous — every value and `asOfSeq` reflect the same log
	* position. Each value passes its unit's `viewSchema` before leaving.
	* @param session - the session whose projection values are read.
	* @param keys - optional client-visible outputs; only these units are computed.
	* @returns the snapshot; `values` is empty when no selected client-visible unit is registered.
	*/
	snapshot(session, keys) {
		const values = {};
		const selected = selectedKeys(keys);
		for (const registration of this.registrations.values()) {
			if (registration.refs === 0) continue;
			if (registration.def.wire === void 0) continue;
			if (selected !== void 0 && !selected.has(registration.def.key)) continue;
			const cell = this.cellFor(registration, session);
			values[registration.def.key] = this.viewCell(registration, cell);
		}
		return {
			asOfSeq: cursorBefore(session.seq),
			values
		};
	}
	/**
	* Read only already-materialized client-visible cells without folding history.
	* Values may trail the live Session and are therefore hints, not a complete
	* baseline. Missing cells are omitted.
	* @param session - attached Session whose cached cells are inspected.
	* @param keys - optional wire keys to view.
	* @returns the lowest common cached cut, or `undefined` when no wire cell exists.
	* @deprecated Returns only values another read already computed and may omit keys; never use it to decide behavior.
	*   Use snapshot(session, keys) for complete values, or a retained handle for host state.
	*/
	cachedSnapshot(session, keys) {
		const values = {};
		let asOfSeq;
		const selected = selectedKeys(keys);
		for (const registration of this.registrations.values()) {
			if (registration.refs === 0) continue;
			if (registration.def.wire === void 0) continue;
			if (selected !== void 0 && !selected.has(registration.def.key)) continue;
			const cell = registration.cells.get(session);
			if (cell === void 0) continue;
			values[registration.def.key] = this.viewCell(registration, cell);
			if (asOfSeq === void 0 || cell.observedSeq < asOfSeq) asOfSeq = cell.observedSeq;
		}
		return asOfSeq === void 0 ? void 0 : {
			asOfSeq,
			values
		};
	}
	/**
	* The keys a Session summary carries: every registered client-visible key
	* whose unit does not declare `summary: false`. The returned set is stable —
	* the same instance on every call — until a registration or its disposal
	* changes the key table, so a consumer may hold it across rows. Callers pass
	* it to a key-taking read face such as `snapshot(session, summaryKeys())`
	* or `viewCheckpoint(rows, summaryKeys())`; those faces use the set as-is.
	* @returns the current summary key set; do not mutate it.
	*/
	summaryKeys() {
		this.summaryKeySet ??= this.deriveSummaryKeys();
		return this.summaryKeySet;
	}
	/** Rebuild the summary key set from the current registrations. */
	deriveSummaryKeys() {
		const keys = /* @__PURE__ */ new Set();
		for (const registration of this.registrations.values()) {
			if (registration.refs === 0) continue;
			if (registration.def.wire === void 0 || !registration.def.wire.summary) continue;
			keys.add(registration.def.key);
		}
		return keys;
	}
	/**
	* State-level checkpoint of every persisted unit for one session, read
	* from the watermark cache (missing cells fold lazily over the in-memory
	* log). This is the write side of the persisted projection cache: the
	* returned rows are the `(key → {ver, seq, val})` part of the durable
	* `(sessionId, key, ver, seq, val)`
	* rows. Every `val` is a DETACHED structured clone — never the live
	* cell reference: the watermark cache is this registry's authoritative
	* mutable state, and a caller reaching the live reference could corrupt
	* every subsequent snapshot and frame through it (plain JSON by the unit
	* contract, so the clone is total).
	* A released unit contributes the Session's last cell. The registry no
	* longer advances that cell, while a retained handle read still advances it
	* forward, so a writer running after a plugin unloads keeps that unit's
	* latest state; a Session that has no cell of it gets no row. {@link restore}
	* folds only live units, so its refreshed rows omit released units.
	* @param session - the session whose unit states are checkpointed.
	* @returns one row per registered key, plus one per released key with a cell for this Session.
	*/
	checkpoint(session) {
		const rows = {};
		for (const registration of this.registrations.values()) {
			const cell = registration.refs === 0 ? registration.cells.get(session) : this.cellFor(registration, session);
			if (cell === void 0) continue;
			rows[registration.def.key] = {
				ver: registration.def.stateVersion,
				seq: cell.observedSeq,
				val: structuredClone(cell.state)
			};
		}
		return rows;
	}
	/**
	* The stored seq a {@link restore} tail read over `checkpoint` must start
	* at: one event BELOW the lowest usable watermark (a row is usable when
	* its `ver` matches the live unit's `stateVersion`; an absent or mismatched row
	* pulls the floor to `0` — that key must refold the full log). The
	* one-below anchor is load-bearing: the tail then proves how far the
	* stored log still extends, so {@link restore} can detect a log that
	* shrank below a row's watermark (crash-repair truncation) instead of
	* serving the stale row as current — an empty tail read from the anchor
	* yields an end below every watermark and the restore rejects for a full
	* re-read.
	* @param checkpoint - persisted rows for one session (possibly stale or empty).
	* @returns the offset for the stored-log suffix read (`SessionHandle.read`),
	*   or `undefined` when no live unit is registered (released predecessors do not count; no read needed —
	*   {@link restore} would serve empty values regardless).
	*/
	restoreFloor(checkpoint) {
		let floor;
		for (const registration of this.registrations.values()) {
			if (registration.refs === 0) continue;
			const row = checkpoint[registration.def.key];
			const need = row !== void 0 && row.ver === registration.def.stateVersion ? Math.max(row.seq + 1, 0) : 0;
			floor = floor === void 0 ? need : Math.min(floor, need);
		}
		return floor === void 0 ? void 0 : SessionLogOffset(Math.max(floor - 1, 0));
	}
	/**
	* View a checkpoint's rows without any log read: for every registered
	* client-visible unit whose row's `ver` matches, serve the schema-validated
	* `view` of the schema-validated stored state; mismatched, malformed, or absent rows leave their key
	* absent (a cold or listing consumer treats it as not-yet-available and a
	* fuller read path refolds it). The zero-I/O rung of the read ladder —
	* values are as stale as their rows, never wrong.
	* @param checkpoint - persisted rows for one session (possibly stale or empty).
	* @param keys - optional wire keys to view.
	* @returns whole values per key with a usable row; empty when none.
	*/
	viewCheckpoint(checkpoint, keys) {
		const values = {};
		const selected = selectedKeys(keys);
		for (const registration of this.registrations.values()) {
			if (registration.refs === 0) continue;
			const def = registration.def;
			if (def.wire === void 0) continue;
			if (selected !== void 0 && !selected.has(def.key)) continue;
			const row = checkpoint[def.key];
			if (row === void 0 || row.ver !== def.stateVersion) continue;
			let state;
			try {
				state = def.stateSchema.parse(row.val);
			} catch {
				continue;
			}
			values[def.key] = def.wire.viewSchema.parse(def.wire.view(state));
		}
		return values;
	}
	/**
	* Cold read: fold every persisted unit over a stored log suffix, seeding
	* each from its checkpoint row when usable — the one read recipe (cached
	* state + forward tail replay + `view`) applied without a live `Session`.
	* Call with the stored events at or past `restoreFloor(checkpoint)` (a
	* `SessionHandle.read` slice) and that same floor as
	* `baseSeq`; the floor's one-below anchor makes the supplied end honest,
	* so a shrunk log is detected here. A row is usable iff its
	* `ver` matches the live unit's `stateVersion`, it does not predate `baseSeq`
	* (`seq >= baseSeq - 1`), and it does not claim events past the
	* supplied end (`seq <= endSeq`); an unusable row is discarded
	* and its key refolds from `init` — which is only sound over the full
	* log, so a discarded row with `baseSeq > 0` throws (the caller re-reads
	* from seq 0, e.g. after a crash-repair truncation shrank the log below
	* a row's watermark).
	* @param checkpoint - persisted rows for one session (possibly stale or empty).
	* @param events - the stored events with `seq >= baseSeq`, in seq order.
	* @param baseSeq - the seq `events` starts at (its first event's seq when non-empty).
	* @param header - immutable metadata for the Session being restored.
	* @param inheritedEventCount - exact fork-inherited prefix length supplied to unit initialization.
	* @returns the snapshot cut at the supplied log end (`asOfSeq` is the last
	*   supplied event's seq, `baseSeq - 1` for an empty tail) plus the
	*   refreshed checkpoint rows at that cut, ready for a durable write-back.
	*   The rows cover live units only: a released unit has no cell for a log
	*   folded without a live `Session`, so a write-back of them omits it.
	*/
	restore(checkpoint, events, baseSeq, header, inheritedEventCount) {
		const endSeq = events.at(-1)?.seq ?? cursorBefore(baseSeq);
		const beforeBase = cursorBefore(baseSeq);
		const values = {};
		const refreshed = {};
		for (const registration of this.registrations.values()) {
			if (registration.refs === 0) continue;
			const def = registration.def;
			const row = checkpoint[def.key];
			const usable = row !== void 0 && row.ver === def.stateVersion && row.seq >= beforeBase && row.seq <= endSeq;
			if (!usable && baseSeq > 0) throw new Error(`session projection ${JSON.stringify(def.key)} cannot restore from seq ${baseSeq}: its checkpoint row is missing, version-mismatched, or beyond the supplied log end; re-read from seq 0`);
			let state = usable ? def.stateSchema.parse(row.val) : def.init(header, inheritedEventCount);
			const startIndex = (usable ? row.seq : beforeBase) - baseSeq + 1;
			for (let index = startIndex; index < events.length; index++) {
				const event = events[index];
				const expectedSeq = SessionSeq(baseSeq + index);
				if (event === void 0 || event.seq !== expectedSeq) throw new Error(`session projection ${JSON.stringify(def.key)} cannot restore across missing seq ${String(expectedSeq)}`);
				state = def.apply(state, event);
			}
			if (def.wire !== void 0) values[def.key] = def.wire.viewSchema.parse(def.wire.view(state));
			refreshed[def.key] = {
				ver: def.stateVersion,
				seq: endSeq,
				val: state
			};
		}
		return {
			snapshot: {
				asOfSeq: endSeq,
				values
			},
			checkpoint: refreshed
		};
	}
	/**
	* Restore an exact cut and install its states on the supplied prepared Session.
	* A later publication reuses these cells; ordinary live reads and event drive
	* advance any constructor-owned suffix exactly once.
	* @param session - exact prepared Session that owns the restored log prefix.
	* @param checkpoint - persisted rows for this Session lifecycle.
	* @param events - exact events at the observation cut.
	* @param baseSeq - first supplied event sequence.
	* @returns all projection values at the supplied cut.
	*/
	hydrate(session, checkpoint, events, baseSeq) {
		const endSeq = events.at(-1)?.seq ?? cursorBefore(baseSeq);
		let complete = true;
		for (const registration of this.registrations.values()) {
			if (registration.refs === 0) continue;
			if (registration.cells.get(session)?.observedSeq !== endSeq) {
				complete = false;
				break;
			}
		}
		if (complete) {
			const values = {};
			for (const registration of this.registrations.values()) {
				if (registration.refs === 0) continue;
				if (registration.def.wire === void 0) continue;
				const current = registration.cells.get(session);
				values[registration.def.key] = this.viewCell(registration, current);
			}
			return {
				asOfSeq: endSeq,
				values
			};
		}
		const restored = this.restore(checkpoint, events, baseSeq, session.header, session.inheritedEventCount);
		for (const registration of this.registrations.values()) {
			if (registration.refs === 0) continue;
			const row = restored.checkpoint[registration.def.key];
			/* v8 ignore next -- restore() writes a row for every registration in the same synchronous pass. */
			if (row === void 0) continue;
			const current = registration.cells.get(session);
			if (current !== void 0 && current.observedSeq > row.seq) continue;
			registration.cells.set(session, {
				state: row.val,
				observedSeq: row.seq,
				views: [void 0, void 0]
			});
		}
		return restored.snapshot;
	}
	/** Materialize every registered unit cell at the Session's current cursor. */
	materializeCells(session) {
		for (const registration of this.registrations.values()) {
			if (registration.refs === 0) continue;
			this.cellFor(registration, session);
		}
	}
	/** Fold one unit from init over `events`, producing a cell watermarked at the last folded event. */
	buildCell(def, header, inheritedEventCount, events) {
		let state = def.init(header, inheritedEventCount);
		for (const event of events) state = def.apply(state, event);
		return {
			state,
			observedSeq: events.at(-1)?.seq ?? -1,
			views: [void 0, void 0]
		};
	}
	/** Read (or lazily build, folding the full in-memory log) one unit's cell. */
	cellFor(registration, session) {
		let cell = registration.cells.get(session);
		if (cell === void 0) {
			cell = this.buildCell(registration.def, session.header, session.inheritedEventCount, session.snapshotEvents());
			registration.cells.set(session, cell);
		} else this.advanceCell(registration.def, cell, session, cursorBefore(session.seq));
		return cell;
	}
	/** Advance one existing cell through a contiguous Session prefix. */
	advanceCell(def, cell, session, throughSeq) {
		if (cell.observedSeq >= throughSeq) return;
		for (let seq = cell.observedSeq + 1; seq <= throughSeq; seq++) {
			const event = session.eventAt(SessionSeq(seq));
			/* v8 ignore next 3 -- throughSeq never exceeds the committed log, whose seqs are contiguous by the Session invariant. */
			if (event === void 0 || event.seq !== seq) throw new Error(`session projection ${JSON.stringify(def.key)} cannot advance across missing seq ${String(seq)}`);
			const next = def.apply(cell.state, event);
			if (!Object.is(next, cell.state)) {
				cell.views[0] = cell.views[1];
				cell.views[1] = void 0;
			}
			cell.state = next;
			cell.observedSeq = SessionSeq(seq);
		}
	}
	/**
	* Eager drive: pass one committed event through every unit; notify per-key
	* listeners on each changed raw view reference, then event listeners once.
	* When a unit or a per-key listener throws, event listeners still receive
	* the changes collected before the throw, and the error then propagates.
	*/
	drive(session, event) {
		const observed = this.listeners.size > 0 || this.eventListeners.size > 0;
		const changes = [];
		try {
			for (const registration of this.registrations.values()) {
				if (registration.refs === 0) continue;
				let cell = registration.cells.get(session);
				if (cell !== void 0 && cell.observedSeq >= event.seq) continue;
				if (cell === void 0) {
					cell = this.buildCell(registration.def, session.header, session.inheritedEventCount, session.snapshotEvents(SessionLogOffset(0), SessionLogOffset(event.seq)));
					registration.cells.set(session, cell);
				} else this.advanceCell(registration.def, cell, session, event.seq === 0 ? -1 : SessionSeq(event.seq - 1));
				const previousState = cell.state;
				const next = registration.def.apply(previousState, event);
				const changed = !Object.is(next, previousState);
				cell.state = next;
				cell.observedSeq = event.seq;
				const wire = registration.def.wire;
				if (changed && wire !== void 0) {
					const views = cell.views;
					views[0] = views[1];
					if (observed) {
						views[1] = wire.view(next);
						if (!Object.is(views[0], views[1])) {
							const key = registration.def.key;
							const value = wire.viewSchema.parse(views[1]);
							changes.push({
								key,
								val: value
							});
							for (const listener of this.listeners) listener(session, key, value, event.seq);
						}
					} else views[1] = void 0;
				}
			}
		} finally {
			if (changes.length > 0) for (const listener of this.eventListeners) listener(session, changes, event.seq);
		}
	}
	/** Return one schema-validated wire value. */
	viewCell(registration, cell) {
		const wire = registration.def.wire;
		/* v8 ignore next -- every caller filters to units with wire before calling viewCell. */
		if (wire === void 0) throw new Error(`session projection ${JSON.stringify(registration.def.key)} has no wire view`);
		return wire.viewSchema.parse(wire.view(cell.state));
	}
};
// node_modules/@deepseek-ai/dsh-tools/lib/pipeline.js
/**
* Schedules one assistant step's tool calls. Exclusive calls form barriers;
* parallel calls use a bounded rolling pool and are reclassified before start.
* Dispatch may overlap, while policy, results, and result context remain
* model-ordered. Abort or an internal scheduler failure stops replenishment
* and drains started calls.
*
* Abort records synthetic error results for skipped calls so replay stays
* valid. A terminal scheduler failure rejects after draining; the owning step
* records conservative recovery results before closing.
* @module dsh-tools/batch
*/
/**
* Execute raw calls with ordered policy and results around overlapping tool bodies.
* Abort drains started calls and synthesizes results for skipped calls. Internal
* failures drain before rejecting with the already committed results and context.
* @param input - raw calls, optional concurrency override, and optional Session owner.
* @param pipeline - executor-owned invocation implementation.
* @param maxParallel - reads the executor's current validated limit when input has no override.
* @returns model-ordered outcomes after every started body has settled.
* @throws RangeError when the explicit concurrency override is not a positive integer.
*/
async function executeToolBatch(input, pipeline, maxParallel) {
	const { calls: toolCalls, signal, agent, toolSet, maxParallelToolCalls } = input;
	if (maxParallelToolCalls !== void 0 && (!Number.isInteger(maxParallelToolCalls) || maxParallelToolCalls < 1)) throw new RangeError("maxParallelToolCalls must be a positive integer");
	const settlement = new BatchSettlement(input);
	try {
		const planned = toolCalls.map((block) => ({
			block,
			exec: {
				callId: block.id,
				name: block.name,
				arguments: parseArguments(block.arguments),
				...agent === void 0 ? {} : { agent },
				...toolSet === void 0 ? {} : { toolSet },
				signal
			}
		}));
		let next = 0;
		let concluded = false;
		while (next < planned.length) {
			const first = planned[next];
			const mode = pipeline.executionMode(first.exec).kind;
			const group = mode === "parallel" ? planned.slice(next) : [first];
			const outcome = await runGroup(pipeline, settlement, maxParallelToolCalls ?? maxParallel(), group, mode, signal);
			next += outcome.consumed;
			concluded ||= outcome.concluded;
			if (outcome.aborted) {
				for (const call of planned.slice(next)) settlement.skip(call.block);
				return settlement.result(concluded);
			}
		}
		return settlement.result(concluded);
	} catch (error) {
		throw new ToolBatchExecutionError(error, settlement.result());
	}
}
/** Parse model arguments, preserving invalid JSON as text and mapping empty input to `{}`. */
function parseArguments(raw) {
	try {
		return raw ? JSON.parse(raw) : {};
	} catch (_error) {
		return raw;
	}
}
/**
* Run one exclusive barrier or parallel pool. Later calls are reclassified
* before start; an exclusive reclassification waits for the current pool to
* drain and remains for the caller's next barrier. Results and contexts commit
* in model order. Abort stops starts, drains and commits started calls, accepts
* their contexts into the owning batch, records results for skipped calls, and
* returns an aborted outcome. Scheduler failure drains dispatches and rejects
* for the owning step to record recovery results.
*/
async function runGroup(pipeline, settlement, maxParallelToolCalls, group, mode, signal) {
	const slots = group.map(() => void 0);
	const callSeqs = group.map(() => void 0);
	let nextToStart = 0;
	let committed = 0;
	let started = 0;
	let aborted = signal.aborted;
	let concluded = false;
	let schedulerFailure;
	const throwSchedulerFailure = () => {
		if (schedulerFailure !== void 0) throw schedulerFailure.error;
	};
	const commitReady = async () => {
		while (committed < group.length) {
			const slot = slots[committed];
			if (slot === void 0) break;
			const call = group[committed];
			const result = await pipeline.complete(slot.exec, slot);
			settlement.commit(call.block, result, callSeqs[committed]);
			concluded ||= result.concludesTurn === true;
			committed++;
		}
	};
	const inFlight = /* @__PURE__ */ new Map();
	const startCall = async (index) => {
		const call = group[index];
		callSeqs[index] = settlement.start(call.block);
		started++;
		const prepared = await pipeline.prepare(call.exec);
		throwSchedulerFailure();
		switch (prepared.kind) {
			case "dispatch": {
				const promise = pipeline.dispatch(prepared.exec).then((outcome) => {
					slots[index] = {
						...outcome,
						exec: prepared.exec
					};
					return index;
				}, (error) => {
					schedulerFailure ??= { error };
					return index;
				});
				inFlight.set(index, promise);
				break;
			}
			case "post-result":
			case "final-result":
				slots[index] = prepared;
				break;
			/* v8 ignore next -- closed-union exhaustiveness guard */
			default: assertNever(prepared, "tool-call scheduler prepare result");
		}
	};
	const fillPool = async () => {
		while (!aborted && nextToStart < group.length && inFlight.size < maxParallelToolCalls) {
			const nextCall = group[nextToStart];
			if (nextToStart > 0 && mode === "parallel" && pipeline.executionMode(nextCall.exec).kind !== "parallel") break;
			await startCall(nextToStart);
			nextToStart++;
			throwSchedulerFailure();
			await commitReady();
			throwSchedulerFailure();
			if (signal.aborted) aborted = true;
		}
	};
	try {
		await fillPool();
		while (inFlight.size > 0) {
			const settledIndex = await Promise.race(inFlight.values());
			inFlight.delete(settledIndex);
			throwSchedulerFailure();
			await commitReady();
			throwSchedulerFailure();
			if (signal.aborted) aborted = true;
			await fillPool();
		}
	} catch (error) {
		schedulerFailure ??= { error };
		await Promise.allSettled(inFlight.values());
		throw schedulerFailure.error;
	}
	if (aborted) {
		for (const call of group.slice(started)) settlement.skip(call.block);
		return {
			consumed: group.length,
			aborted: true,
			concluded
		};
	}
	/* v8 ignore next -- unreachable: a non-aborted group commits every started call */
	if (committed !== started) throw new Error("tool-call scheduler: uncommitted settled calls");
	return {
		consumed: started,
		aborted: false,
		concluded
	};
}
/** Collect committed results and optionally append their durable Session events. */
var BatchSettlement = class {
	input;
	results = [];
	contexts = [];
	constructor(input) {
		this.input = input;
	}
	start(block) {
		if (this.input.log === void 0) return void 0;
		const { agent, log: { turn, step } } = this.input;
		return agent.session.append("tool/call", {
			turn,
			step,
			callId: block.id,
			name: block.name,
			arguments: block.arguments
		}).seq;
	}
	commit(block, result, callSeq) {
		if (this.input.log !== void 0) {
			const { agent, log: { turn, step } } = this.input;
			agent.session.append("tool/result", {
				turn,
				step,
				message: createToolResultMessage({
					callId: block.id,
					content: result.content,
					isError: result.isError
				}),
				...result.error?.info ? { error: result.error.info } : {},
				...result.meta !== void 0 ? { meta: result.meta } : {}
			}, {
				surfaceOp: "append",
				sourceEventSeqs: [callSeq]
			});
		}
		this.results.push({
			callId: block.id,
			result
		});
		this.contexts.push(...result.additionalContexts ?? []);
	}
	skip(block) {
		this.commit(block, {
			content: [{
				type: "text",
				text: "Error: tool call aborted before dispatch"
			}],
			isError: true,
			error: {
				message: "tool call aborted before dispatch",
				info: {
					name: "AbortError",
					code: TOOL_ABORTED_BEFORE_DISPATCH
				}
			}
		}, this.start(block));
	}
	result(concluded = this.results.some(({ result }) => result.concludesTurn === true)) {
		return {
			results: this.results,
			additionalContexts: this.contexts,
			concluded
		};
	}
};
/**
* Shared invocation stages for batch and program schedulers. Schedulers order
* prepare and complete calls while dispatch may overlap. Use executeToolBatch
* for complete calls, including a single-call batch.
*/
var ToolExecutionPipeline = class {
	ctx;
	source;
	tools;
	constructor(ctx, source = {}) {
		this.ctx = ctx;
		this.source = source;
		this.tools = ctx.tools;
	}
	get(name, scope, toolSet) {
		return this.source.get === void 0 ? this.tools.executable(name, scope, toolSet) : this.source.get(name, scope, toolSet);
	}
	resolveExecution(name, scope, nested, toolSet) {
		const tool = this.get(name, scope, toolSet);
		return tool !== void 0 && this.source.reject?.(name, nested) === void 0 ? tool : void 0;
	}
	/** Context deferred by a running tool body, keyed by its scheduler-owned execution. */
	deferredContexts = /* @__PURE__ */ new WeakMap();
	/** Executions whose tool body declared the current turn complete. */
	concludingExecutions = /* @__PURE__ */ new WeakSet();
	/** Original caller cancellation, kept outside the wrapper-mutable execution object. */
	cancellationStates = /* @__PURE__ */ new WeakMap();
	/** Definition-owned final content transform snapshotted before policy begins. */
	contentFinalizers = /* @__PURE__ */ new WeakMap();
	/** Execution-prepared content installed before post-execute policy. */
	contentProjectors = /* @__PURE__ */ new WeakMap();
	/**
	* Classify a pending call through the caller's visible tool definition. Only
	* an exact `true` is parallel; unknown, hidden, undeclared, invalid, or
	* throwing classifiers are exclusive.
	* @param exec - call name, parsed arguments, and optional agent scope.
	* @returns the fail-closed scheduling mode.
	*/
	executionMode(exec) {
		const tool = this.resolveExecution(exec.name, exec.agent, exec.parent !== void 0, exec.toolSet);
		if (!tool?.isConcurrencySafe) return { kind: "exclusive" };
		try {
			return tool.isConcurrencySafe(exec.arguments) === true ? { kind: "parallel" } : { kind: "exclusive" };
		} catch {
			return { kind: "exclusive" };
		}
	}
	createExecution(exec) {
		const deferredContexts = [];
		const token = createExecutionToken();
		const callId = exec.callId;
		const rootCallId = exec.rootCallId ?? callId;
		const name = exec.name;
		const agent = exec.agent;
		const parent = exec.parent;
		const signal = exec.signal;
		const visible = this.get(name, agent, exec.toolSet);
		const rejection = visible === void 0 ? void 0 : this.source.reject?.(name, parent !== void 0);
		const rejected = rejection !== void 0;
		const concludingExecutions = this.concludingExecutions;
		const base = {
			token,
			callId,
			rootCallId,
			name,
			signal,
			...agent !== void 0 ? { agent } : {},
			...exec.toolSet !== void 0 ? { toolSet: exec.toolSet } : {},
			...parent !== void 0 ? { parent } : {},
			...exec.schema !== void 0 ? { schema: exec.schema } : {},
			deferContext(context) {
				deferredContexts.push(context);
			},
			concludeTurn() {
				concludingExecutions.add(this);
			}
		};
		const capturedFinalizer = visible?.finalizeContent?.bind(visible);
		const capturedProjector = visible?.projectContent?.bind(visible);
		const finalizerFor = () => rejected && !signal.aborted ? void 0 : capturedFinalizer;
		try {
			const detached = snapshotJsonValue(exec.arguments);
			if (detached === void 0) throw new TypeError("tool execution arguments must be losslessly JSON-serializable");
			const execution = {
				...base,
				arguments: deepFreeze(detached)
			};
			this.deferredContexts.set(execution, deferredContexts);
			this.contentFinalizers.set(execution, finalizerFor());
			if (!rejected) this.contentProjectors.set(execution, capturedProjector);
			this.cancellationStates.set(execution, {
				callerSignal: signal,
				bodyInvoked: false
			});
			if (rejected) {
				if (signal.aborted) return {
					kind: "final-result",
					exec: execution,
					result: toolAbortedBeforeDispatchResult()
				};
				return {
					kind: "final-result",
					exec: execution,
					result: toolErrorResult(rejection)
				};
			}
			return {
				kind: "ready",
				exec: execution
			};
		} catch (error) {
			const execution = {
				...base,
				arguments: void 0
			};
			this.contentFinalizers.set(execution, finalizerFor());
			return {
				kind: "final-result",
				exec: execution,
				result: toolErrorResult(error)
			};
		}
	}
	/**
	* Snapshot input, assign its correlation token, and run ordered pre-execute
	* policy and guards. Cancellation skips a body that has not started.
	* @param input - the caller-supplied execution input.
	* @returns the prepared execution plus the next scheduler stage.
	*/
	async prepare(input) {
		const created = this.createExecution(input);
		if (created.kind !== "ready") return created;
		const exec = created.exec;
		if (this.callerCancelled(exec)) return {
			kind: "final-result",
			exec,
			result: toolAbortedBeforeDispatchResult()
		};
		try {
			const carrier = scopeTarget(this.tools, exec.agent);
			const gate = await this.ctx.waterfall(carrier, "tools/pre-execute", exec, () => Promise.resolve({ kind: "allow" }));
			const askResolution = gate.kind === "ask" ? await this.serviceAsk(exec, gate) : {
				decision: gate,
				approvalCancelled: false
			};
			const { decision } = askResolution;
			if (this.callerCancelled(exec) && askResolution.approvalCancelled) return {
				kind: "post-result",
				exec,
				result: toolAbortedBeforeDispatchResult()
			};
			if (decision.kind === "cancel") return {
				kind: "post-result",
				exec,
				result: toolAbortedBeforeDispatchResult()
			};
			const denial = decision.kind === "allow" ? this.tools.checkGuards(exec) : decision;
			if (denial !== void 0) {
				const { reason: denialReason, info: denialInfo } = denial;
				return {
					kind: "post-result",
					exec,
					result: this.materializeFinalResult({
						content: [{
							type: "text",
							text: `Error: ${denialReason}`
						}],
						isError: true,
						error: {
							message: denialReason,
							...denialInfo === void 0 ? {} : { info: denialInfo }
						}
					})
				};
			}
			if (this.callerCancelled(exec)) return {
				kind: "post-result",
				exec,
				result: toolAbortedBeforeDispatchResult()
			};
			return {
				kind: "dispatch",
				exec
			};
		} catch (error) {
			return {
				kind: "final-result",
				exec,
				result: toolErrorResult(error)
			};
		}
	}
	/** Whether the original caller signal is currently aborted. */
	callerCancelled(exec) {
		const state = this.cancellationStates.get(exec);
		/* v8 ignore next -- only registry-minted executions reach the staged scheduler methods */
		if (state === void 0) throw new Error("tool registry scheduler invariant violated: missing cancellation state");
		return state.callerSignal.aborted;
	}
	/** Canonical cancellation outcome selected by whether the tool body started. */
	cancellationResult(exec, prior) {
		const state = this.cancellationStates.get(exec);
		/* v8 ignore next -- only registry-minted executions reach the staged scheduler methods */
		if (state === void 0) throw new Error("tool registry scheduler invariant violated: missing cancellation state");
		return state.bodyInvoked ? toolAbortedResult(prior) : toolAbortedBeforeDispatchResult(prior);
	}
	/**
	* Dispatch the registered body with the original caller signal fused back
	* into any around-wrapper replacement. Cancellation never abandons the body:
	* a started promise reaches quiescence before its outcome becomes `ABORTED`.
	* After cancellation, a thrown signal reason or an `Error` named
	* `AbortError` without `HarnessError` identity keeps its message and gains
	* the `ABORTED` identity, whichever operation inside the body aborted; a
	* thrown `HarnessError` and any other failure stay unchanged.
	*/
	async dispatchToolBody(exec) {
		const state = this.cancellationStates.get(exec);
		/* v8 ignore next -- only registry-minted executions reach the staged scheduler methods */
		if (state === void 0) throw new Error("tool registry scheduler invariant violated: missing cancellation state");
		const wrapperSignal = exec.signal;
		const fused = fuseToolSignals(state.callerSignal, wrapperSignal);
		const signal = fused.signal;
		if (isAborted(signal)) {
			fused.dispose();
			return toolAbortedBeforeDispatchResult();
		}
		exec.signal = signal;
		try {
			const tool = this.resolveExecution(exec.name, exec.agent, exec.parent !== void 0, exec.toolSet);
			if (!tool) throw new ToolNotFoundError(exec.name);
			state.bodyInvoked = true;
			const returned = await tool.execute(exec.arguments, exec);
			const result = this.createSuccessResult(exec, tool, returned);
			return isAborted(signal) ? toolAbortedResult(result) : result;
		} catch (error) {
			return isAborted(signal) && isUnclassifiedCancellation(error, signal) ? toolErrorResult(error, {
				name: "AbortError",
				code: TOOL_ABORTED
			}) : toolErrorResult(error);
		} finally {
			fused.dispose();
			exec.signal = wrapperSignal;
		}
	}
	/**
	* Run around-dispatch and the tool body. Tool and unknown-tool failures still
	* receive post-execute; pipeline failures are already final. Started bodies
	* drain on cancellation before a successful outcome becomes `ABORTED`.
	* @param exec - the execution returned by this pipeline's prepare stage.
	* @returns whether the result still needs post-execute.
	*/
	async dispatch(exec) {
		try {
			const mutableExec = exec;
			const carrier = scopeTarget(this.tools, exec.agent);
			const result = await this.ctx.waterfall(carrier, "tools/execute", mutableExec, () => this.dispatchToolBody(mutableExec));
			const normalized = this.normalizeDispatchResult(exec, result);
			const deferredContexts = this.deferredContexts.get(exec);
			/* v8 ignore next -- dispatch only receives executions minted by this registry's prepare stage */
			if (deferredContexts === void 0) throw new Error("tool registry scheduler invariant violated: unprepared execution");
			const resultWithDeferredContexts = deferredContexts.length === 0 ? normalized : this.markCanonical(exec, {
				...normalized,
				additionalContexts: [...deferredContexts, ...normalized.additionalContexts ?? []]
			});
			return {
				kind: "post-result",
				result: this.callerCancelled(exec) && !resultWithDeferredContexts.isError ? this.cancellationResult(exec, resultWithDeferredContexts) : resultWithDeferredContexts
			};
		} catch (error) {
			return {
				kind: "final-result",
				result: toolErrorResult(error)
			};
		}
	}
	/**
	* Run post-execute when required, apply definition-owned content finalization,
	* and publish the lossless, frozen result. Policy and finalization failures
	* become error results. Cancellation replaces a successful outcome before
	* final materialization; tool-owned errors remain intact.
	* @param exec - the execution returned by this pipeline's prepare stage.
	* @param outcome - the preparation or dispatch result awaiting completion.
	* @returns the same materialized result delivered to final observers.
	*/
	async complete(exec, outcome) {
		switch (outcome.kind) {
			case "final-result": return this.finish(exec, outcome.result);
			case "post-result": break;
			/* v8 ignore next -- closed-union exhaustiveness guard */
			default: return assertNever(outcome, "scheduled tool outcome");
		}
		const { result } = outcome;
		try {
			const project = this.contentProjectors.get(exec);
			this.contentProjectors.delete(exec);
			const content = project?.(exec, result);
			const projected = content === void 0 ? result : this.markCanonical(exec, this.materializeFinalResult({
				...result,
				content
			}));
			const postResult = await this.postExecute(exec, projected);
			return this.finish(exec, this.callerCancelled(exec) && !postResult.isError ? this.cancellationResult(exec, postResult) : postResult);
		} catch (error) {
			return this.finish(exec, toolErrorResult(error));
		}
	}
	/**
	* Materialize the candidate, apply definition-owned content finalization,
	* then materialize and notify the authoritative result.
	* @param exec - the prepared execution.
	* @param result - final result.
	* @returns the materialized final result.
	* @internal
	*/
	finish(exec, result) {
		let materializedResult;
		try {
			materializedResult = this.materializeFinalResult(result);
		} catch (error) {
			materializedResult = this.materializeFinalResult(toolErrorResult(error));
		}
		let finalResult;
		try {
			finalResult = this.materializeFinalResult(this.applyFinalContent(exec, materializedResult));
		} catch (error) {
			finalResult = this.materializeFinalResult(toolErrorResult(error));
		}
		this.notifyResult(exec, finalResult);
		return finalResult;
	}
	/** Apply the snapshotted tool-owned content transform without exposing other result fields. */
	applyFinalContent(exec, result) {
		const finalizeContent = this.contentFinalizers.get(exec);
		if (finalizeContent === void 0) return result;
		const content = finalizeContent(exec, result);
		return content === void 0 ? result : {
			...result,
			content
		};
	}
	/** Notify observers without exposing a mutation or error channel into the outcome. */
	notifyResult(exec, result) {
		Object.freeze(exec);
		const { name: toolName, callId } = exec;
		const reportFailure = (error) => {
			this.ctx.logger.warn(`tool "${toolName}" (${callId}): tools/result observer failed: ${toolErrorMessage(error)}`);
		};
		const callbacks = this.ctx.events.dispatch("emit", [
			scopeTarget(this.tools, exec.agent),
			"tools/result",
			exec,
			result
		]);
		for (const callback of callbacks) try {
			const returned = callback(exec, result);
			Promise.resolve(returned).catch(reportFailure);
		} catch (error) {
			reportFailure(error);
		}
	}
	/**
	* Resolve an `ask` decision to allow/deny through the approval seam. The
	* seam is consumed opportunistically with `ctx.get('approval')` — a
	* deployment that composes no ApprovalService keeps the historical degrade
	* to deny, and an unmount mid-session degrades the same way on the next ask.
	* An agent-less execution also degrades: without an agent there is no
	* session to audit to and no UI to route to. Otherwise the outcome maps
	* one-to-one — `allowed-once` proceeds; the three non-grants deny with
	* distinct reasons so the model can tell a human "no" from an absent
	* approval channel. Every denial carries `ApprovalError` with
	* `APPROVAL_REJECTED`, `APPROVAL_CANCELLED`, or `APPROVAL_UNAVAILABLE`.
	*/
	async serviceAsk(exec, ask) {
		const approval = this.ctx.get("approval");
		if (approval === void 0) return {
			decision: approvalDenial(ask.reason ?? `tool "${exec.name}" requires approval (not yet supported)`, APPROVAL_UNAVAILABLE),
			approvalCancelled: false
		};
		if (exec.agent === void 0) return {
			decision: approvalDenial(`tool "${exec.name}" requires approval, but the call has no agent to route it through`, APPROVAL_UNAVAILABLE),
			approvalCancelled: false
		};
		const outcome = await approval.request({
			agent: exec.agent,
			toolName: exec.name,
			callId: exec.callId,
			...ask.reason !== void 0 ? { reason: ask.reason } : {},
			...ask.displayReason !== void 0 ? { displayReason: ask.displayReason } : {},
			signal: exec.signal
		});
		switch (outcome) {
			case "allowed-once": return {
				decision: { kind: "allow" },
				approvalCancelled: false
			};
			case "rejected": return {
				decision: approvalDenial(`the user rejected tool "${exec.name}"`, APPROVAL_REJECTED),
				approvalCancelled: false
			};
			case "cancelled": return {
				decision: approvalDenial(`approval for tool "${exec.name}" was cancelled`, APPROVAL_CANCELLED),
				approvalCancelled: true
			};
			case "unavailable": return {
				decision: approvalDenial(`tool "${exec.name}" requires approval, but no approval channel is available`, APPROVAL_UNAVAILABLE),
				approvalCancelled: false
			};
			default: return assertNever(outcome, "ApprovalOutcome");
		}
	}
	/**
	* Run the `tools/post-execute` waterfall over a dispatched `result` and apply
	* its {@link PostToolDecision}: `accept` keeps the call successful (replacing
	* `content` when given), `block` turns it into an `isError` whose content is
	* the corrective `feedback`. Either decision may attach `additionalContexts`,
	* which are ferried on the returned result for the loop's active-batch FIFO.
	* Context deferred by the tool body survives an accepted result but is
	* discarded when the outer call is blocked; a block exposes only context the
	* blocking decision explicitly supplied.
	* Runs inside `execute`'s outer try/catch (a throwing listener → isError).
	*/
	async postExecute(exec, result) {
		const decision = await this.ctx.waterfall(scopeTarget(this.tools, exec.agent), "tools/post-execute", exec, result, () => Promise.resolve({ kind: "accept" }));
		const decisionContexts = decision.additionalContexts ?? [];
		if (decision.kind === "block") {
			const message = failureMessageFromContent(decision.feedback);
			return this.markCanonical(exec, {
				content: decision.feedback,
				isError: true,
				error: {
					message,
					...decision.info === void 0 ? {} : { info: decision.info }
				},
				...decisionContexts.length > 0 ? { additionalContexts: decisionContexts } : {}
			});
		}
		if (Object.hasOwn(decision, "content") && Object.hasOwn(decision, "value")) throw new TypeError("tools/post-execute accept decision cannot replace both value and content");
		const additionalContexts = [...result.additionalContexts ?? [], ...decisionContexts];
		if (Object.hasOwn(decision, "value")) {
			if (result.isError) throw new TypeError("tools/post-execute cannot replace the value of a failed result");
			const tool = this.resolveExecution(exec.name, exec.agent, exec.parent !== void 0, exec.toolSet);
			if (tool === void 0) throw new ToolNotFoundError(exec.name);
			const replaced = this.createSuccessResult(exec, tool, decision.value);
			return this.markCanonical(exec, {
				...replaced,
				...additionalContexts.length > 0 ? { additionalContexts } : {}
			});
		}
		return this.markCanonical(exec, {
			...result,
			...decision.content !== void 0 ? { content: decision.content } : {},
			...additionalContexts.length > 0 ? { additionalContexts } : {}
		});
	}
	/** Registry-normalized results and the exact dispatch that validated each value. */
	canonicalResults = /* @__PURE__ */ new WeakMap();
	/** Mark one registry-normalized result as canonical only for its owning dispatch. */
	markCanonical(exec, result) {
		this.canonicalResults.set(result, exec.token);
		return result;
	}
	/** Snapshot, validate, render, and optionally project one successful body value. */
	createSuccessResult(exec, tool, candidate) {
		const detached = snapshotToolValue(tool.name, candidate);
		const violations = validateJsonSchemaValue(tool.output.schema, detached, "value");
		if (violations.length > 0) throw new ToolOutputError(tool.name, violations);
		const value = deepFreeze(detached);
		let rendered;
		try {
			rendered = tool.output.render(exec.arguments, value);
		} catch (error) {
			throw projectionError(tool.name, "render", error);
		}
		const content = snapshotProjection(tool.name, "render", rendered);
		let meta;
		if (tool.output.presentationMeta !== void 0) {
			let projected;
			try {
				projected = tool.output.presentationMeta(exec.arguments, value);
			} catch (error) {
				throw projectionError(tool.name, "presentationMeta", error);
			}
			meta = snapshotProjection(tool.name, "presentationMeta", projected);
		}
		const concludesTurn = this.concludingExecutions.has(exec);
		return this.markCanonical(exec, this.materializeFinalResult({
			isError: false,
			value,
			content,
			...meta !== void 0 ? { meta } : {},
			...concludesTurn ? { concludesTurn: true } : {}
		}));
	}
	/** Normalize an around-dispatch wrapper's authored result through the owning output contract. */
	normalizeDispatchResult(exec, result) {
		if (this.canonicalResults.get(result) === exec.token) return result;
		if (result.isError) return this.markCanonical(exec, {
			isError: true,
			error: result.error,
			content: result.content,
			...result.meta !== void 0 ? { meta: result.meta } : {},
			...result.additionalContexts !== void 0 ? { additionalContexts: result.additionalContexts } : {}
		});
		const tool = this.resolveExecution(exec.name, exec.agent, exec.parent !== void 0, exec.toolSet);
		if (tool === void 0) throw new ToolNotFoundError(exec.name);
		const normalized = this.createSuccessResult(exec, tool, result.value);
		return this.markCanonical(exec, {
			...normalized,
			...result.additionalContexts !== void 0 ? { additionalContexts: result.additionalContexts } : {}
		});
	}
	/** Materialize the authoritative commit outcome once, immediately before `tools/result`. */
	materializeFinalResult(result) {
		const presentation = {
			content: result.content,
			...result.meta !== void 0 ? { meta: result.meta } : {},
			...result.additionalContexts !== void 0 ? { additionalContexts: result.additionalContexts } : {}
		};
		if (result.isError) return materializePresentation({
			isError: true,
			error: result.error,
			...presentation
		});
		return deepFreeze({
			...materializePresentation({
				isError: false,
				...presentation,
				...result.concludesTurn === true ? { concludesTurn: true } : {}
			}),
			value: result.value
		});
	}
};
/** Convert one projector exception into the canonical invalid-output failure. */
function projectionError(toolName, projector, error) {
	return new ToolOutputError(toolName, [`output.${projector} failed: ${toolErrorMessage(error)}`]);
}
/** Snapshot one projector result before later durable-result materialization. */
function snapshotProjection(toolName, projector, candidate) {
	try {
		const detached = snapshotJsonValue(candidate);
		if (detached === void 0) throw new ToolOutputError(toolName, [`output.${projector} returned non-lossless JSON`]);
		return detached;
	} catch (error) {
		if (error instanceof ToolOutputError) throw error;
		throw projectionError(toolName, projector, error);
	}
}
/** Snapshot one body or policy value into the canonical invalid-output failure class. */
function snapshotToolValue(toolName, candidate) {
	try {
		const detached = snapshotJsonValue(candidate);
		if (detached === void 0) throw new ToolOutputError(toolName, ["value is not lossless JSON"]);
		return detached;
	} catch (error) {
		if (error instanceof ToolOutputError) throw error;
		throw new ToolOutputError(toolName, [`value snapshot failed: ${toolErrorMessage(error)}`]);
	}
}
/**
* Best-effort human-readable message from an arbitrary thrown value: Error
* instances use `.message`; non-Error objects with a string `message`
* property (e.g. `throw { message: 'denied' }`) use it too; everything else
* is stringified.
* @param error - thrown value from a tool or policy callback.
* @returns a printable failure message, including for hostile thrown values.
*/
function toolErrorMessage(error) {
	try {
		if (error instanceof Error) return error.message;
		if (typeof error === "object" && error !== null && "message" in error && typeof error.message === "string") return error.message;
		return String(error);
	} catch {
		return "<unprintable thrown value>";
	}
}
/** Derive one failure message from policy feedback without changing its rendered blocks. */
function failureMessageFromContent(content) {
	const text = content.map((block) => block.type === "text" ? block.text : `[${block.type} content]`).join("\n");
	return text.length > 0 ? text : "tool result blocked by post-execute policy";
}
/** Snapshot and freeze one durable tool-result projection or reject lossy data. */
function materializePresentation(candidate) {
	const detached = snapshotJsonValue(candidate);
	if (detached === void 0) throw new TypeError("tool result must be losslessly JSON-serializable");
	return deepFreeze(detached);
}
/** Structured `{ name, code }` for a thrown HarnessError, else undefined. */
function errorInfo(error) {
	try {
		return error instanceof HarnessError ? {
			name: error.name,
			code: error.code
		} : void 0;
	} catch {
		return;
	}
}
/** Materialize a non-granting approval outcome as a denial with routable `ApprovalError` identity. */
function approvalDenial(reason, code) {
	return {
		kind: "deny",
		reason,
		info: {
			name: APPROVAL_ERROR_NAME,
			code
		}
	};
}
/** Whether a value thrown after cancellation is that cancellation and carries no identity of its own. */
function isUnclassifiedCancellation(error, signal) {
	if (errorInfo(error) !== void 0) return false;
	try {
		return error === signal.reason || error instanceof Error && error.name === "AbortError";
	} catch {
		return false;
	}
}
/** Mint a same-process correlation token whose identity is its value. */
function createExecutionToken() {
	return Symbol("dsh.tool.execution");
}
function toolErrorResult(error, info = errorInfo(error)) {
	const message = toolErrorMessage(error);
	return {
		content: [{
			type: "text",
			text: `Error: ${message}`
		}],
		isError: true,
		error: {
			message,
			...info ? { info } : {}
		}
	};
}
/** Read live abort state across an await without treating it as synchronously immutable. */
function isAborted(signal) {
	return signal.aborted;
}
/**
* Fuse caller and wrapper cancellation without nesting `AbortSignal.any`.
* Keeping the relay dispatch-scoped also removes listeners when work settles.
*/
function fuseToolSignals(caller, wrapper) {
	if (caller === wrapper) return {
		signal: caller,
		dispose() {}
	};
	const controller = new AbortController();
	let listening = false;
	const dispose = () => {
		if (!listening) return;
		listening = false;
		caller.removeEventListener("abort", abortFromCaller);
		wrapper.removeEventListener("abort", abortFromWrapper);
	};
	const abortFrom = (source) => {
		const reason = source.reason;
		controller.abort(reason);
		dispose();
	};
	const abortFromCaller = () => {
		abortFrom(caller);
	};
	const abortFromWrapper = () => {
		abortFrom(wrapper);
	};
	if (wrapper.aborted) abortFromWrapper();
	else if (caller.aborted) abortFromCaller();
	else {
		listening = true;
		caller.addEventListener("abort", abortFromCaller, { once: true });
		wrapper.addEventListener("abort", abortFromWrapper, { once: true });
	}
	return {
		signal: controller.signal,
		dispose
	};
}
/** Canonical result when cancellation supersedes success after body invocation. */
function toolAbortedResult(prior) {
	const additionalContexts = prior?.additionalContexts ?? [];
	return {
		content: [{
			type: "text",
			text: "Error: tool call aborted"
		}],
		isError: true,
		error: {
			message: "tool call aborted",
			info: {
				name: "AbortError",
				code: TOOL_ABORTED
			}
		},
		...additionalContexts.length > 0 ? { additionalContexts } : {}
	};
}
/** Canonical result when cancellation prevents tool body invocation. */
function toolAbortedBeforeDispatchResult(prior) {
	const additionalContexts = prior?.additionalContexts ?? [];
	return {
		content: [{
			type: "text",
			text: "Error: tool call aborted before dispatch"
		}],
		isError: true,
		error: {
			message: "tool call aborted before dispatch",
			info: {
				name: "AbortError",
				code: TOOL_ABORTED_BEFORE_DISPATCH
			}
		},
		...additionalContexts.length > 0 ? { additionalContexts } : {}
	};
}
// node_modules/@deepseek-ai/dsh-tool-executor-native/lib/index.js
var lib_exports = /* @__PURE__ */ __exportAll({
	NativeToolExecutor: () => NativeToolExecutor,
	apply: () => apply,
	inject: () => inject,
	name: () => name
});
/** Executes visible capabilities directly and owns their complete batch settlement. */
var NativeToolExecutor = class {
	maxParallel;
	pipeline;
	constructor(ctx, maxParallel = () => 10) {
		this.maxParallel = maxParallel;
		this.pipeline = new ToolExecutionPipeline(ctx);
	}
	describe(tools) {
		return { schemas: tools.map((definition) => projectToolSchema(definition, false)) };
	}
	execute(input) {
		return executeToolBatch(input, this.pipeline, this.maxParallel);
	}
};
/** Cordis plugin name. */
const name = "native-tool-executor";
/** Tool registration and scoped dispatch. */
const inject = ["tools"];
/**
* Select native execution in the mounting scope.
* @param ctx - context owning this executor's selection and lifetime.
*/
function apply(ctx) {
	ctx.tools.setExecutor(new NativeToolExecutor(ctx));
}
// src/Types.ts
const deepSeekImageMediaTypes = [
	"image/png",
	"image/jpeg",
	"image/webp",
	"image/gif"
];
/** An image was refused before a model request was submitted. */
var DeepSeekImageAdmissionError = class extends Error {
	name = "DeepSeekImageAdmissionError";
	code;
	constructor(code, message) {
		super(message);
		this.code = code;
	}
};
// src/Images.ts
const inputLimits = {
	maxImageBytes: 1125e3,
	maxImagesPerMessage: 8,
	maxMessageImageBytes: 1125e3,
	maxImagePixels: 16777216,
	maxImageDimension: 4096,
	mediaTypes: deepSeekImageMediaTypes
};
const maxHostImageCount = 600;
const preparationConcurrency = 4;
const jpeg = "image/jpeg";
const sha256 = async (data) => Buffer$1.from(await crypto.subtle.digest("SHA-256", data)).toString("hex");
const stream = (data) => new Blob([Uint8Array.from(data)]).stream();
const imageInputMessage = "The image could not be admitted. Check its format and size.";
const imageServiceMessage = "The image could not be prepared. Try again.";
const invalidImage = (message = imageInputMessage) => new DeepSeekImageAdmissionError("invalid_image", message);
const imageServiceError = (error) => {
	const code = typeof error === "object" && error !== null && "code" in error ? error.code : void 0;
	if (code === 9412 || code === 9413 || code === 9520 || error instanceof Error && /\b(?:9412|9413|9520)\b/u.test(error.message)) return invalidImage();
	return new DeepSeekImageAdmissionError("image_preparation_failed", imageServiceMessage);
};
const dimensions = ({ width, height }) => {
	if (width === void 0 || height === void 0 || !Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0) throw invalidImage();
	return {
		width,
		height
	};
};
var DurableImages = class extends AttachmentStore {
	imageLimits;
	storage;
	session;
	images;
	admission = new AsyncLocalStorage();
	preparing = Promise.resolve();
	constructor(context, storage, session, images, maxInputImages = inputLimits.maxImagesPerMessage, maxRetainedImages = maxHostImageCount) {
		super(context);
		if (!Number.isSafeInteger(maxInputImages) || maxInputImages < 1 || maxInputImages > maxHostImageCount) throw new RangeError(`maxInputImages must be between 1 and ${maxHostImageCount}.`);
		this.imageLimits = {
			...inputLimits,
			maxImagesPerMessage: Math.min(maxInputImages, maxRetainedImages)
		};
		this.storage = storage;
		this.session = session;
		this.images = images;
	}
	async admit(inputs, signal) {
		if (inputs.length > this.imageLimits.maxImagesPerMessage || inputs.reduce((bytes, part) => bytes + part.data.length, 0) > 4 * Math.ceil(inputLimits.maxMessageImageBytes / 3)) throw invalidImage("The image batch exceeds the DeepSeek input limit.");
		const ready = this.preparing.then(async () => {
			signal.throwIfAborted();
			try {
				const encoded = inputs.map(({ media_type, data }) => ({
					mediaType: media_type,
					data
				}));
				return (await this.admission.run(signal, () => admitEncodedImages(this, encoded))).map((attachment) => ({
					type: "image",
					attachment
				}));
			} catch (error) {
				signal.throwIfAborted();
				if (isImageAdmissionError(error)) throw invalidImage();
				throw error;
			}
		});
		this.preparing = ready.then(() => {}, () => {});
		return ready;
	}
	key(id) {
		return `dsh-image:${JSON.stringify([this.session, id])}`;
	}
	async normalize(data, width, height) {
		try {
			const response = (await this.images.input(stream(data)).transform({
				width,
				height,
				fit: "scale-down",
				background: "#ffffff"
			}).output({
				format: jpeg,
				anim: false
			})).response();
			if (response.ok && response.headers.get("content-type") === jpeg) {
				const bytes = new Uint8Array(await response.arrayBuffer());
				const info = await this.images.info(stream(bytes));
				if (info.format === jpeg && bytes.length <= inputLimits.maxImageBytes) return {
					bytes,
					...dimensions(info)
				};
			}
		} catch (error) {
			throw imageServiceError(error);
		}
		throw new DeepSeekImageAdmissionError("image_preparation_failed", imageServiceMessage);
	}
	async prepare(input, signal) {
		const info = await this.images.info(stream(input.data)).catch((error) => {
			throw imageServiceError(error);
		});
		const { width, height } = dimensions(info);
		if (info.format !== input.mediaType || width > inputLimits.maxImageDimension || height > inputLimits.maxImageDimension || width * height > inputLimits.maxImagePixels) throw invalidImage();
		signal?.throwIfAborted();
		const normalized = await this.normalize(input.data, Math.min(width, 1024), Math.min(height, 1024));
		return {
			ref: {
				attachmentId: AttachmentId(await sha256(normalized.bytes)),
				mediaType: jpeg,
				bytes: normalized.bytes.length,
				width: normalized.width,
				height: normalized.height
			},
			data: normalized.bytes
		};
	}
	async validateImage(input) {
		this.validateImageBatch([input]);
		await this.prepare(input);
	}
	async saveImage(input) {
		this.validateImageBatch([input]);
		const entry = await this.prepare(input);
		this.storage.kv.put(this.key(entry.ref.attachmentId), entry);
		return entry.ref;
	}
	async saveImages(inputs) {
		this.validateImageBatch(inputs);
		const signal = this.admission.getStore();
		const entries = [];
		let preparedBytes = 0;
		for (let offset = 0; offset < inputs.length; offset += preparationConcurrency) {
			signal?.throwIfAborted();
			const prepared = await Promise.allSettled(inputs.slice(offset, offset + preparationConcurrency).map((input) => this.prepare(input, signal)));
			signal?.throwIfAborted();
			for (const result of prepared) {
				if (result.status === "rejected") throw result.reason;
				preparedBytes += result.value.data.length;
				if (preparedBytes > this.imageLimits.maxMessageImageBytes) throw invalidImage("The prepared images exceed the DeepSeek input limit.");
				entries.push(result.value);
			}
		}
		this.storage.transactionSync(() => {
			for (const entry of entries) this.storage.kv.put(this.key(entry.ref.attachmentId), entry);
		});
		return entries.map(({ ref }) => ref);
	}
	async readImage(ref, signal) {
		signal?.throwIfAborted();
		const entry = this.storage.kv.get(this.key(ref.attachmentId));
		if (entry === void 0 || entry.ref.mediaType !== ref.mediaType || entry.data.length !== ref.bytes || entry.ref.width !== ref.width || entry.ref.height !== ref.height || await sha256(Uint8Array.from(entry.data)) !== ref.attachmentId) throw new Error("The stored DeepSeek image does not match its reference.");
		signal?.throwIfAborted();
		return entry;
	}
	async readImageRequest(ref, target, signal) {
		const { data } = await this.readImage(ref, signal);
		const image = target.width < ref.width || target.height < ref.height ? await this.normalize(data, target.width, target.height) : {
			bytes: Uint8Array.from(data),
			width: ref.width,
			height: ref.height
		};
		signal?.throwIfAborted();
		if (image.bytes.length > target.maxBytes) throw new RangeError("The DeepSeek image is larger than this model accepts.");
		return {
			variantId: ImageVariantId(await sha256(image.bytes)),
			attachment: ref,
			data: image.bytes,
			width: image.width,
			height: image.height,
			bytes: image.bytes.length,
			mediaType: jpeg,
			depth: "uchar",
			space: "srgb",
			hasAlpha: false
		};
	}
};
// src/History.ts
const operationKey = (operationId) => `dsh-operation:${operationId}`;
const latestSegment = (operation) => typeof operation === "number" ? operation : operation.continuations?.at(-1) ?? operation;
const operationStart = (operation) => typeof operation === "number" ? operation : operation.start;
const segmentEvents = (events, offset, operation) => {
	const start = operationStart(operation) - offset;
	const messageId = typeof operation === "number" ? void 0 : operation.messageId;
	let nativeStart = start;
	let started = false;
	for (let index = start; index < events.length; index++) {
		const event = events[index];
		if (event === void 0) return [];
		if (event.type === "turn/end") return events.slice(start, index + 1);
		if (event.type === "turn/start") {
			if (started) return events.slice(start, index);
			nativeStart = index;
			started = true;
		}
		if (messageId !== void 0 && event.type === "user/message" && event.data.source.kind === "user" && event.data.id !== messageId) return events.slice(start, nativeStart);
	}
	return events.slice(start);
};
const operationEvents = (events, offset, operation) => {
	const first = segmentEvents(events, offset, operation);
	return typeof operation === "number" ? first : [...first, ...(operation.continuations ?? []).flatMap((segment) => segmentEvents(events, offset, segment))];
};
/** Shadow unpublished turns in DSH's model projection while retaining their log. */
const omitUnpublishedTurns = (session, events, offset, operations) => {
	const omitted = /* @__PURE__ */ new Map();
	for (const operation of operations) {
		const owned = operationEvents(events, offset, operation);
		const step = owned.find((event) => event.type === "step/start");
		if (step === void 0) continue;
		for (const event of owned) if (event.surfaceOp !== void 0 && session.deriveEventMessage(event) !== null) omitted.set(event.seq, step.data);
	}
	if (omitted.size === 0) return;
	const nodes = [...session.surface.nodes];
	let group;
	const replace = () => {
		if (group === void 0) return;
		const { step, start, nodes } = group;
		session.append("system/message", {
			...step,
			message: createSystemMessage("")
		}, {
			surfaceOp: {
				op: "replace",
				startSeq: start,
				endSeq: nodes.at(-1) ?? start
			},
			sourceEventSeqs: nodes
		});
		group = void 0;
	};
	for (const [index, seq] of nodes.entries()) {
		const step = omitted.get(seq);
		if (step === void 0) {
			replace();
			continue;
		}
		group ??= {
			step,
			start: seq,
			nodes: []
		};
		group.nodes.push(seq);
		if (index === 0) replace();
	}
	replace();
};
// src/ParkedTools.ts
const parkedModelCalls = (events, parked) => parked.tools.map(({ call, sequence }) => {
	const modelCall = events.findLast((event) => event.seq >= parked.start && event.type === "tool/call" && (sequence === void 0 || event.seq === sequence) && event.data.callId === call.id && event.data.name === call.name);
	if (modelCall?.type !== "tool/call") throw new Error("A parked DeepSeek tool has no durable model call.");
	return modelCall;
});
const interruptedModelCalls = (events) => {
	const end = events.at(-1);
	const start = events.findLast((event) => event.type === "step/start");
	if (end?.type !== "turn/end" || end.data.reason.kind !== "interrupted" || start === void 0) return [];
	const calls = new Map(events.flatMap((event) => event.type === "tool/call" && event.seq > start.seq ? [[event.seq, event]] : []));
	const pending = [];
	for (const event of events) {
		if (event.type !== "tool/result" || event.data.error?.code !== "TOOL_OUTCOME_UNKNOWN") continue;
		const source = event.sourceEventSeqs;
		const call = source?.length === 1 ? calls.get(source[0]) : void 0;
		if (call === void 0 || call.data.callId !== event.data.message.toolCallId || call.data.turn !== event.data.turn || call.data.step !== event.data.step) return [];
		pending.push(call);
		calls.delete(call.seq);
	}
	return pending;
};
const applyToolResult = (session, events, modelCall, result) => {
	const slots = events.filter((event) => event.type === "tool/result" && event.data.message.toolCallId === modelCall.data.callId && event.sourceEventSeqs?.includes(modelCall.seq) === true);
	if (slots.some((event) => {
		const meta = event.type === "tool/result" ? event.data.meta : void 0;
		return typeof meta === "object" && meta !== null && "checkfu_parked_result" in meta && meta.checkfu_parked_result === true;
	})) return;
	const placeholder = slots.find((event) => session.surface.nodes.includes(event.seq));
	const { turn, step, callId } = modelCall.data;
	if (placeholder !== void 0) session.append("system/message", {
		turn,
		step,
		message: createSystemMessage("")
	}, {
		surfaceOp: {
			op: "replace",
			startSeq: placeholder.seq,
			endSeq: placeholder.seq
		},
		sourceEventSeqs: [placeholder.seq]
	});
	session.append("tool/result", {
		turn,
		step,
		message: createToolResultMessage({
			callId,
			content: [{
				type: "text",
				text: result.text
			}, ...result.imageBlocks ?? []],
			isError: result.isError
		}),
		meta: { checkfu_parked_result: true }
	}, {
		surfaceOp: "append",
		sourceEventSeqs: [modelCall.seq]
	});
};
// src/SessionLog.ts
const key = (id) => `dsh-log:${id}`;
const eventKey = (id, index) => `dsh-event:${id}:${index}`;
const stat = (head) => ({
	header: head.header,
	revision: SessionPersistenceRevision(String(head.next)),
	eventCount: head.next
});
const readEvents = (storage, id, offset, end) => {
	const events = [];
	for (let index = offset; index < end; index++) {
		const event = storage.kv.get(eventKey(id, index));
		if (event === void 0) throw new Error("DeepSeek session log has a gap.");
		events.push(event);
	}
	return events;
};
const readForkOmissions = (storage, id) => storage.kv.get(key(id))?.forkOmissions ?? [];
/** Called inside the host transaction that publishes the new session. */
const forkSessionLog = (source, target, unpublishedOperationIds) => {
	const head = source.storage.kv.get(key(source.id));
	if (head === void 0 || head.next === 0) return;
	if (target.storage.kv.get(key(target.id)) !== void 0) throw new SessionAlreadyExistsError(target.id);
	const history = readEvents(source.storage, source.id, 0, head.next);
	const last = history.at(-1);
	if (last === void 0) return;
	const events = materializeAppendBatch(buildForkSeed(history, last.seq));
	assertContiguous(target.id, events, 0);
	const header = materializeCreateHeader({
		...head.header,
		id: target.id,
		createdAt: Date.now(),
		isSeeded: true
	});
	const omissions = [...head.forkOmissions ?? []];
	for (const id of unpublishedOperationIds) {
		const operation = source.storage.kv.get(operationKey(id));
		if (operation !== void 0) omissions.push(operation);
	}
	for (const event of events) target.storage.kv.put(eventKey(target.id, event.seq), event);
	target.storage.kv.put(key(target.id), {
		header,
		next: events.length,
		inheritedEventCount: SessionLogOffset(head.next),
		...omissions.length === 0 ? {} : { forkOmissions: omissions }
	});
};
const durableSessionLog = (storage) => {
	const readHead = (id) => storage.kv.get(key(id));
	const owners = /* @__PURE__ */ new Set();
	const writeFailures = /* @__PURE__ */ new Map();
	const store = (id, events) => {
		const batch = materializeAppendBatch(events);
		storage.transactionSync(() => {
			const head = readHead(id);
			if (head === void 0) throw new SessionPersistenceNotFoundError(id);
			assertContiguous(id, batch, head.next);
			for (const event of batch) storage.kv.put(eventKey(id, event.seq), event);
			storage.kv.put(key(id), {
				...head,
				next: head.next + batch.length
			});
		});
	};
	const flush = async () => {
		if (writeFailures.size > 0) throw new AggregateError([...writeFailures.values()], "DeepSeek session event write failed.");
		await storage.sync();
	};
	const open = (head, access) => {
		const { header } = head;
		const id = header.id;
		if (access === "write") {
			if (owners.has(id)) throw new SessionAlreadyOwnedError(id);
			owners.add(id);
		}
		let closed = false;
		const check = (operation, signal) => {
			signal?.throwIfAborted();
			if (closed) throw new SessionHandleClosedError(id, operation);
			if (operation !== "read" && access !== "write") throw new SessionReadOnlyError(id, operation);
		};
		const close = async () => {
			if (!closed && access === "write") {
				owners.delete(id);
				writeFailures.delete(id);
			}
			closed = true;
		};
		return {
			id,
			header,
			access,
			inheritedEventCount: head.inheritedEventCount ?? SessionLogOffset(0),
			read: async (offset = 0, length = -1, options) => {
				check("read", options?.signal);
				const head = readHead(id);
				if (head === void 0) throw new SessionPersistenceNotFoundError(id);
				const end = length === -1 ? head.next : Math.min(head.next, offset + length);
				return {
					events: readEvents(storage, id, offset, end),
					eventState: "detached"
				};
			},
			append: async (events, options) => {
				check("append", options?.signal);
				store(id, events);
			},
			flush: async (options) => {
				check("flush", options?.signal);
				await flush();
			},
			close,
			[Symbol.asyncDispose]: close
		};
	};
	return class DurableSessionLog extends SessionPersistence {
		static inject = ["sessions"];
		constructor(ctx) {
			super(ctx);
			ctx.on("session/event", (session, event) => {
				if (owners.has(session.id) && !writeFailures.has(session.id)) try {
					store(session.id, [event]);
				} catch (error) {
					writeFailures.set(session.id, error);
				}
			});
			ctx.on("session/flush", () => flush());
		}
		async create(header, options) {
			options?.signal?.throwIfAborted();
			if (header.isSeeded || (options?.inheritedEventCount ?? 0) !== 0) throw new Error("The DeepSeek Durable Object runtime does not create forked sessions.");
			if (readHead(header.id) !== void 0) throw new SessionAlreadyExistsError(header.id);
			const copy = materializeCreateHeader(header);
			const head = {
				header: copy,
				next: 0
			};
			storage.kv.put(key(copy.id), head);
			return open(head, "write");
		}
		async open(id, access, options) {
			options?.signal?.throwIfAborted();
			const head = readHead(id);
			if (head === void 0) throw new SessionPersistenceNotFoundError(id);
			return open(head, access);
		}
		async flush() {
			await flush();
		}
		async stat(id, options) {
			options?.signal?.throwIfAborted();
			const head = readHead(id);
			return head === void 0 ? void 0 : stat(head);
		}
		async list(options) {
			options?.signal?.throwIfAborted();
			return [...(await storage.list({ prefix: "dsh-log:" })).values()].map(stat);
		}
	};
};
// src/Storage.ts
const scopedDeepSeekStorage = (storage, namespace, sessionId) => {
	const prefix = `dsh-scoped:${JSON.stringify([namespace, sessionId])}:`;
	return {
		kv: {
			get: (key) => storage.kv.get(prefix + key),
			put: (key, value) => storage.kv.put(prefix + key, value)
		},
		list: async (options) => new Map(Array.from(await storage.list({ prefix: prefix + options.prefix }), ([key, value]) => [key.slice(prefix.length), value])),
		sync: () => storage.sync(),
		transactionSync: (transaction) => storage.transactionSync(transaction)
	};
};
// \0@oxc-project+runtime@0.156.0/helpers/esm/usingCtx.js
function _usingCtx() {
	var r = "function" == typeof SuppressedError ? SuppressedError : function(r, e) {
		var n = Error();
		return n.name = "SuppressedError", n.error = r, n.suppressed = e, n;
	}, e = {}, n = [];
	function using(r, e) {
		if (null != e) {
			if (Object(e) !== e) throw new TypeError("using declarations can only be used with objects, functions, null, or undefined.");
			if (r) var o = e[Symbol.asyncDispose || Symbol["for"]("Symbol.asyncDispose")];
			if (void 0 === o && (o = e[Symbol.dispose || Symbol["for"]("Symbol.dispose")], r)) var t = o;
			if ("function" != typeof o) throw new TypeError("Object is not disposable.");
			t && (o = function o() {
				try {
					t.call(e);
				} catch (r) {
					return Promise.reject(r);
				}
			}), n.push({
				v: e,
				d: o,
				a: r
			});
		} else r && n.push({
			d: e,
			a: r
		});
		return e;
	}
	return {
		e,
		u: using.bind(null, !1),
		a: using.bind(null, !0),
		d: function d() {
			var o, t = this.e, s = 0;
			function next() {
				for (; o = n.pop();) try {
					if (!o.a && 1 === s) return s = 0, n.push(o), Promise.resolve().then(next);
					if (o.d) {
						var r = o.d.call(o.v);
						if (o.a) return s |= 2, Promise.resolve(r).then(next, err);
					} else s |= 1;
				} catch (r) {
					return err(r);
				}
				if (1 === s) return t !== e ? Promise.reject(t) : Promise.resolve();
				if (t !== e) throw t;
			}
			function err(n) {
				return t = t !== e ? new r(n, t) : n, next();
			}
			return next();
		}
	};
}
// src/DeepSeek.ts
const parkedPrefix = "dsh-parked:";
const parkedKey = (operationId) => parkedPrefix + operationId;
var DeepSeekBusy = class extends Error {
	name = "DeepSeekBusy";
	constructor() {
		super("This session is waiting for a parked tool.");
	}
};
const isDeepSeekAnonymousId = (value) => typeof value === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(value);
const defaultProviderBaseUrl = (provider) => {
	switch (provider) {
		case "deepseek": return PUBLIC_BASE_URL;
		case "openrouter": return "https://openrouter.ai/api";
		default: throw new TypeError("A base URL is required for a custom DeepSeek provider.");
	}
};
const assistantParts = (events) => events.flatMap((event) => event.type === "assistant/message" ? [event.data] : []);
const usageOf = (parts) => parts.reduce((total, { usage }) => ({
	input_tokens: total.input_tokens + (usage?.inputTokens ?? 0),
	output_tokens: total.output_tokens + (usage?.outputTokens ?? 0),
	cache_read_input_tokens: total.cache_read_input_tokens + (usage?.cacheReadTokens ?? 0),
	cache_creation_input_tokens: total.cache_creation_input_tokens + (usage?.cacheWriteTokens ?? 0)
}), {
	input_tokens: 0,
	output_tokens: 0,
	cache_read_input_tokens: 0,
	cache_creation_input_tokens: 0
});
const addUsage = (a, b) => ({
	input_tokens: a.input_tokens + b.input_tokens,
	output_tokens: a.output_tokens + b.output_tokens,
	cache_read_input_tokens: a.cache_read_input_tokens + b.cache_read_input_tokens,
	cache_creation_input_tokens: a.cache_creation_input_tokens + b.cache_creation_input_tokens
});
const refusalUsage = (events) => {
	return events.findLast((event) => event.type === "assistant/attempt")?.data.stream.flatMap((frame) => frame.type === "chunk" && frame.chunk.type === "usage" ? [frame.chunk.usage] : []).at(-1);
};
const failureMessages = /* @__PURE__ */ new Map([
	["AUTH", "The provider rejected the credentials."],
	["CONTENT_REFUSED", "The model refused to complete the request."],
	["CONTEXT_WINDOW_EXCEEDED", "The request exceeded the model's context window."],
	["INVALID_REQUEST", "The provider rejected the model request."],
	["MALFORMED_RESPONSE", "The provider returned an invalid response."],
	["QUOTA", "The provider quota is exhausted."],
	["RATE_LIMIT", "The provider rate limit was reached."],
	["SERVER", "The provider could not complete the request."]
]);
const publicFailure = ({ code, status }) => {
	const message = failureMessages.get(code);
	return {
		code: message === void 0 ? "MODEL_ERROR" : code,
		message: message ?? "The model request failed.",
		...status !== void 0 && Number.isInteger(status) && status >= 400 && status <= 599 ? { status } : {}
	};
};
const messageText = (part) => part?.message.content.flatMap((block) => block.type === "text" ? [block.text] : []).join("\n") ?? "";
const resultOf = (events, priorParts, includeReasoning) => {
	const reason = events.find((event) => event.type === "turn/end")?.data.reason;
	if (reason === void 0 || reason.kind === "interrupted") return {
		kind: "interrupted",
		cause: "restarted"
	};
	const parts = assistantParts(events);
	if (reason.kind === "aborted") {
		const partialText = messageText(parts.findLast((part) => part.interrupted === true));
		return {
			kind: "interrupted",
			cause: "aborted",
			...partialText === "" ? {} : { partialText }
		};
	}
	const prior = usageOf(priorParts);
	if (reason.kind === "error") {
		const error = publicFailure(reason.error);
		if (reason.error.code === "CONTENT_REFUSED") {
			const frame = refusalUsage(events);
			if (frame !== void 0) {
				const usage = usageOf([...parts, { usage: frame }]);
				return {
					kind: "refused",
					text: error.message,
					usage,
					totalUsage: addUsage(prior, usage)
				};
			}
		}
		const usage = usageOf(parts);
		return {
			kind: "failed",
			error,
			...parts.some((part) => part.usage !== void 0) ? { usage } : {},
			totalUsage: addUsage(prior, usage)
		};
	}
	const assistant = parts.at(-1);
	const firstChunk = assistant?.stream[0];
	const startedAt = firstChunk?.type === "chunk" ? firstChunk.time : firstChunk?.time0;
	const usage = usageOf(parts);
	const reasoningText = includeReasoning ? [...priorParts, ...parts].flatMap(({ message }) => message.content.flatMap((block) => block.type === "reasoning" && block.text.length > 0 ? [block.text] : [])).join("\n") : "";
	return {
		kind: "finished",
		text: messageText(assistant),
		...reasoningText === "" ? {} : { reasoningText },
		...startedAt === void 0 ? {} : { startedAt },
		outputLimited: reason.kind === "max-tokens",
		usage,
		totalUsage: addUsage(prior, usage)
	};
};
const openDeepSeekSession = async (options) => {
	const { operationNamespace } = options;
	if (operationNamespace !== void 0 && options.recoveryAlarm !== false) throw new TypeError("A namespaced DeepSeek session requires host-owned alarm recovery.");
	const storage = operationNamespace === void 0 ? options.storage : scopedDeepSeekStorage(options.storage, operationNamespace, options.sessionId);
	const provider = options.provider ?? options.first.provider;
	const model = options.model ?? options.first.modelId;
	const defaultSystem = options.system === void 0 ? options.first.system : options.system;
	const maxTokens = options.maxTokens ?? 8192;
	const contextWindow = options.contextWindow ?? 1e6;
	if (!Number.isSafeInteger(maxTokens) || maxTokens <= 0 || !Number.isSafeInteger(contextWindow) || contextWindow <= 0) throw new RangeError("DeepSeek model token settings must be positive safe integers.");
	const baseUrl = options.baseUrl ?? defaultProviderBaseUrl(provider);
	const preparationCancellation = (operationId) => `dsh-cancelled-preparation:${JSON.stringify([options.sessionId, operationId])}`;
	const wasPreparationCancelled = (operationId) => storage.kv.get(preparationCancellation(operationId)) === true;
	const readOperation = (operationId) => storage.kv.get(operationKey(operationId));
	const wasCancelled = (operation) => typeof operation !== "number" && operation?.cancelledSession === options.sessionId;
	const readParked = (operationId) => {
		const parked = storage.kv.get(parkedKey(operationId));
		return parked !== void 0 && parked.tools.length > 0 ? parked : void 0;
	};
	const id = SessionId(options.sessionId);
	const host = new Context();
	await host.plugin(LlmRuntime);
	await host.plugin(SessionStore);
	await host.plugin(SessionProjectionRegistry);
	await host.plugin(SystemPrompt);
	await host.plugin(ToolsService);
	await host.plugin(lib_exports);
	await host.plugin(AgentRegistry);
	await host.plugin(durableSessionLog(storage));
	const images = options.imagesBinding === void 0 ? void 0 : new DurableImages(host, storage, options.sessionId, options.imagesBinding, options.maxInputImages, options.maxRetainedImages);
	const { nativeToolNames } = options.nativeTools === void 0 ? { nativeToolNames: /* @__PURE__ */ new Set() } : await options.nativeTools.mount(host, { hasAttachments: images !== void 0 });
	const connection = resolveAdapterOptions({
		baseURL: baseUrl,
		defaultContextWindow: contextWindow,
		...options.reasoningEffort === void 0 ? {} : { reasoningEffort: options.reasoningEffort },
		maxTokens,
		...options.maxRetainedImages === void 0 ? {} : { maxImagesPerRequest: options.maxRetainedImages },
		...images === void 0 ? {} : { imageOffloadCountQuantum: 1 },
		models: [{
			id: model,
			inputModalities: images === void 0 ? ["text"] : ["text", "image"],
			contextWindow
		}]
	});
	const saved = options.storage.kv.get("dsh-anonymous");
	const anonymousId = isDeepSeekAnonymousId(saved) ? saved : crypto.randomUUID();
	if (!isDeepSeekAnonymousId(anonymousId)) throw new Error("DeepSeek requires a valid anonymous client identifier.");
	options.storage.kv.put("dsh-anonymous", anonymousId);
	let current;
	const nativeCalls = /* @__PURE__ */ new Map();
	const pendingNativeObservers = /* @__PURE__ */ new Set();
	host.on("session/event", (session, event) => {
		if (current?.handle.agent.session !== session) return;
		if (event.type === "tool/call") {
			current.toolSequences.set(event.data.callId, event.seq);
			if (nativeToolNames.has(event.data.name)) nativeCalls.set(event.data.callId, {
				name: event.data.name,
				arguments: event.data.arguments
			});
			return;
		}
		if (event.type === "tool/result" && options.nativeTools?.onNativeToolCall !== void 0) {
			const callId = event.data.message.toolCallId;
			const call = nativeCalls.get(callId);
			if (call === void 0) return;
			nativeCalls.delete(callId);
			const output = event.data.message.content.flatMap((block) => block.type === "text" ? [block.text] : []).join("\n");
			const task = Promise.resolve(options.nativeTools.onNativeToolCall({
				callId,
				name: call.name,
				arguments: call.arguments === "" ? {} : parseJsonObject(call.arguments) ?? {},
				output,
				isError: event.data.message.isError === true
			})).finally(() => {
				pendingNativeObservers.delete(task);
			});
			pendingNativeObservers.add(task);
		}
	});
	const scopedStream = async function* (source, observer) {
		const iterator = source[Symbol.asyncIterator]();
		const hostScope = deepSeekDispatchScope.getStore();
		const legacyScope = hostScope?.source === "host" && options.modelRequests === void 0 && options.fetchUpstream === void 0 ? hostScope : void 0;
		const dispatch = observer?.dispatch ?? legacyScope?.dispatch ?? ((send) => send());
		const fencedDispatch = options.tools.recover === void 0 ? dispatch : async (send, signal) => {
			await log.flush();
			signal?.throwIfAborted();
			return dispatch(send, signal);
		};
		const scope = {
			source: "engine",
			provider: legacyScope?.provider ?? provider,
			dispatch: fencedDispatch,
			fetchUpstream: options.fetchUpstream ?? legacyScope?.fetchUpstream ?? globalThis.fetch
		};
		try {
			for (;;) {
				const next = await deepSeekDispatchScope.run(scope, () => iterator.next());
				if (next.done === true) return;
				await observer?.onChunk(next.value);
				yield next.value;
			}
		} finally {
			try {
				await observer?.close();
			} finally {
				await iterator.return?.();
			}
		}
	};
	const recordStream = (chunks) => {
		if (current === void 0) throw new Error("No active turn owns the provider stream.");
		return current.recordStream(chunks);
	};
	const boundedImageRequest = (call) => {
		if (images === void 0) return call;
		let remove = requiredImageOffload(call.messages, {
			representation: "base64",
			maxBytes: connection.maxInlineRequestImageBytes,
			maxImages: connection.maxImagesPerRequest,
			byteQuantum: connection.inlineImageOffloadByteQuantum,
			countQuantum: connection.imageOffloadCountQuantum
		}, (block) => block.attachment.bytes);
		if (remove === 0) return call;
		const messages = call.messages.map((message) => ({
			...message,
			content: message.content.map((block) => {
				if (remove === 0 || block.type !== "image" || block.offloaded === true) return block;
				remove--;
				return {
					...block,
					offloaded: true
				};
			})
		}));
		return {
			...call,
			messages
		};
	};
	class MeteredAdapter extends DeepSeekAdapter {
		async prepareCall(...args) {
			const call = await super.prepareCall(...args);
			return {
				...call,
				stream: (options) => recordStream(call.stream(boundedImageRequest(options)))
			};
		}
		stream(options) {
			return recordStream(super.stream(boundedImageRequest(options)));
		}
	}
	class InlineFiles extends DeepSeekFileStore {
		async ensureUploaded() {
			throw new Error("DeepSeek provider file uploads are disabled.");
		}
	}
	const adapter = new MeteredAdapter({
		options: () => {
			const reasoningEffort = current?.request.reasoningEffort;
			return reasoningEffort === void 0 ? connection : {
				...connection,
				defaults: {
					...connection.defaults,
					reasoningEffort
				}
			};
		},
		resolveFiles: () => new InlineFiles({ fetch: async () => {
			throw new Error("DeepSeek image uploads are disabled in the Durable Object runtime.");
		} }),
		...images === void 0 ? {} : { resolveAttachments: () => images },
		resolveAuth: async () => ({ headers: provider === "openrouter" ? { authorization: `Bearer ${options.apiKey ?? ""}` } : { "x-api-key": options.apiKey ?? "" } }),
		resolveUserId: () => anonymousId,
		prepareExtensions: async () => ({
			fields: {},
			accept: async () => {}
		})
	});
	host.llm.registerAdapter([provider], adapter);
	await host.plugin(AgentLoop, { agents: [] });
	const agentOptions = {
		provider,
		model,
		maxTokens
	};
	const setup = (context) => {
		let attempt;
		let preview;
		const seenText = /* @__PURE__ */ new Set();
		context.on("agent/assistant-stream", ({ agent, frame }) => {
			const live = current;
			if (live?.handle.agent !== agent) return;
			if (frame.type === "start") {
				attempt = frame.attemptId;
				preview = void 0;
				seenText.clear();
			}
			if (frame.type !== "chunk" || frame.attemptId !== attempt) return;
			preview ??= options.startPreview?.(live.request.operationId, frame.time);
			const { chunk } = frame;
			if (chunk.type === "block-start" && chunk.blockType === "reasoning") preview?.thinking();
			if (chunk.type === "text-delta") {
				if (!seenText.has(chunk.index) && seenText.size > 0) preview?.text(chunk.index, "\n");
				seenText.add(chunk.index);
				preview?.text(chunk.index, chunk.text);
			}
		});
		context.systemPrompt.section({
			name: options.sessionId,
			order: 0,
			interpolate: false,
			complete: true,
			text: () => {
				return [
					(options.system === void 0 ? current === void 0 ? defaultSystem : current.request.system : options.system) ?? "",
					current?.request.systemContext ?? "",
					options.systemInstructions ?? ""
				].filter(Boolean).join("\n\n");
			}
		});
	};
	const imageToolFailure = (text, notice) => ({
		kind: "result",
		text: text === "" ? notice : `${text}\n${notice}`,
		isError: true
	});
	const prepareToolResult = async ({ text, isError, images: input }, signal) => {
		if (input === void 0 || input.length === 0) return {
			kind: "result",
			text,
			isError
		};
		if (images === void 0) return imageToolFailure(text, "This tool result requires a vision model and an Images binding.");
		try {
			return {
				kind: "result",
				text,
				isError,
				imageBlocks: await images.admit(input, signal)
			};
		} catch (error) {
			signal.throwIfAborted();
			if (!(error instanceof DeepSeekImageAdmissionError)) throw error;
			return imageToolFailure(text, error.message);
		}
	};
	const completedToolImages = /* @__PURE__ */ new WeakMap();
	let registrations = [];
	const registerTools = (context, tools) => {
		for (const release of registrations) release();
		registrations = [];
		for (const tool of tools) {
			if (nativeToolNames.has(tool.name)) continue;
			registrations.push(context.tools.register({
				name: tool.name,
				description: tool.description,
				parameters: decodeJsonObject(tool.parameters),
				...tool.parallel === true ? { isConcurrencySafe: isJsonObject } : {},
				output: {
					schema: { type: "string" },
					render: (_, value) => [{
						type: "text",
						text: String(value)
					}]
				},
				finalizeContent: (execution, result) => {
					const imageBlocks = completedToolImages.get(execution);
					return imageBlocks === void 0 || execution.signal.aborted ? void 0 : [...result.content, ...imageBlocks];
				},
				execute: async (input, execution) => {
					const active = current;
					if (active === void 0) throw new Error("No DeepSeek turn owns this tool call.");
					const { request, start } = active;
					const call = {
						id: execution.callId,
						name: tool.name,
						arguments: decodeJsonObject(input)
					};
					const sequence = active.toolSequences.get(call.id);
					if (sequence === void 0) throw new Error("A DeepSeek tool has no native call event.");
					await log.flush();
					const outcome = await options.tools.call(request, call, execution.signal, { sequence });
					if (outcome.kind === "paused") {
						const parked = readParked(request.operationId);
						storage.kv.put(parkedKey(request.operationId), {
							start,
							tools: [...parked?.tools ?? [], {
								call,
								sequence,
								action: outcome.action
							}]
						});
						execution.concludeTurn();
						return options.waitingForTool ?? "Waiting for the tool result.";
					}
					const { text, isError, imageBlocks } = await prepareToolResult(outcome, execution.signal);
					if (imageBlocks !== void 0) completedToolImages.set(execution, imageBlocks);
					if (isError) throw new Error(text || "Workspace tool failed.");
					return text;
				}
			}));
		}
	};
	const log = host.sessionPersistence;
	let owner;
	const openAgent = async () => await log.stat(id) === void 0 ? host.agents.create({
		sessionId: id,
		agentOptions,
		setup
	}) : host.agents.resume({
		resumeSessionId: id,
		agentOptions,
		setup
	});
	const getAgent = () => {
		owner ??= openAgent().catch((error) => {
			owner = void 0;
			throw error;
		});
		return owner;
	};
	let submitting;
	let maintenance;
	let cancellationPending = true;
	let finishing;
	const finish = (handle) => {
		finishing ??= (async () => {
			try {
				await handle.agent.whenIdle();
				if (pendingNativeObservers.size > 0) await Promise.all(pendingNativeObservers);
				await log.flush();
			} catch (error) {
				try {
					await handle.dispose();
				} catch (disposalError) {
					throw new AggregateError([error, disposalError], "DeepSeek could not release its agent.", { cause: disposalError });
				} finally {
					owner = void 0;
					registrations = [];
				}
				throw error;
			} finally {
				current = void 0;
				finishing = void 0;
			}
		})();
		return finishing;
	};
	const readLog = async (offset, signal) => {
		try {
			var _usingCtx$1 = _usingCtx();
			return (await _usingCtx$1.a(await log.open(id, "read", { signal })).read(offset, -1, { signal })).events;
		} catch (_) {
			_usingCtx$1.e = _;
		} finally {
			await _usingCtx$1.d();
		}
	};
	const parkedOperations = () => storage.list({ prefix: parkedPrefix });
	const repairCancelled = async (handle, signal) => {
		if (!cancellationPending) return;
		try {
			while (cancellationPending) {
				cancellationPending = false;
				for (const [storedKey, parked] of await parkedOperations()) {
					if (parked.tools.length === 0) continue;
					const operation = readOperation(storedKey.slice(11));
					if (operation === void 0 || !wasCancelled(operation)) continue;
					const offset = operationStart(operation);
					const history = await readLog(offset, signal);
					omitUnpublishedTurns(handle.agent.session, history, offset, [operation]);
					await finish(handle);
					storage.kv.put(storedKey, {
						...parked,
						cancelledTools: parked.tools,
						tools: []
					});
				}
			}
		} catch (error) {
			cancellationPending = true;
			throw error;
		}
	};
	const repairWhenIdle = (signal) => {
		if (maintenance !== void 0) return maintenance;
		if (!cancellationPending || submitting !== void 0 || current !== void 0) return;
		maintenance = Promise.resolve().then(async () => {
			try {
				await repairCancelled(await getAgent(), signal);
			} finally {
				maintenance = void 0;
			}
		});
		return maintenance;
	};
	const checkParked = async (request) => {
		const unpublished = new Set(request.unpublishedOperationIds);
		for (const [storedKey, parked] of await parkedOperations()) {
			const operationId = storedKey.slice(11);
			if (parked.tools.some(({ action }) => action !== null) && !unpublished.has(operationId) && !wasCancelled(readOperation(operationId))) throw new DeepSeekBusy();
		}
	};
	const seedPublishedHistory = async (handle, signal) => {
		const prefix = options.publishedSeed;
		const receipt = "dsh-published-history-seeded";
		if (prefix === void 0 || storage.kv.get(receipt) === true) return;
		const existing = new Set((await readLog(0, signal)).flatMap((event) => {
			if (event.type === "user/message") return [event.data.id];
			if (event.type === "assistant/message") return [event.data.message.id];
			return [];
		}));
		const { session } = handle.agent;
		for (const { turn, user, assistant } of prefix) {
			const userId = MessageId(`${options.sessionId}-history-${turn}-user`);
			if (!existing.has(userId)) {
				const message = createUserMessage({
					content: [{
						type: "text",
						text: user
					}],
					source: { kind: "user" }
				});
				session.append("user/message", freezeMessage({
					...message,
					id: userId
				}), { surfaceOp: "append" });
			}
			const assistantId = MessageId(`${options.sessionId}-history-${turn}-assistant`);
			if (!existing.has(assistantId)) {
				const message = createAssistantMessage({
					content: [{
						type: "text",
						text: assistant
					}],
					source: {
						provider,
						model
					}
				});
				session.append("assistant/message", {
					turn: 0,
					step: 0,
					message: freezeMessage({
						...message,
						id: assistantId
					}),
					stream: []
				}, { surfaceOp: "append" });
			}
		}
		await log.flush();
		storage.kv.put(receipt, true);
	};
	const wake = async (handle, request, segment, message, beforeDispatch) => {
		const active = () => current?.request === request;
		const openRequestObserver = options.modelRequests?.(request, active);
		const legacy = openRequestObserver === void 0 ? options.recordRequests?.(request, active) : void 0;
		if (beforeDispatch !== void 0 && !beforeDispatch()) return;
		current = {
			request,
			handle,
			start: segment.start,
			toolSequences: /* @__PURE__ */ new Map(),
			recordStream: legacy === void 0 ? (chunks) => scopedStream(chunks, openRequestObserver?.()) : (chunks) => scopedStream(legacy(chunks), void 0)
		};
		try {
			handle.agent.followup(message);
		} catch (error) {
			await finish(handle);
			throw error;
		}
	};
	const resume = async (request, operation, parked, handle, signal) => {
		const events = await readLog(parked.start, signal);
		if (wasCancelled(readOperation(request.operationId))) return;
		const modelCalls = parkedModelCalls(events, parked);
		const outcomes = (await Promise.allSettled(parked.tools.map(async (tool, index) => {
			if (tool.outcome !== void 0) return tool.outcome;
			const modelCall = modelCalls[index];
			if (modelCall === void 0) throw new Error("A parked DeepSeek tool has no native call event.");
			const save = (outcome) => {
				storage.transactionSync(() => {
					const latest = readParked(request.operationId);
					const retained = latest?.tools[index];
					if (latest === void 0 || retained?.call.id !== tool.call.id || retained.call.name !== tool.call.name) throw new Error("The parked DeepSeek tool changed while it was running.");
					const tools = latest.tools.slice();
					tools[index] = outcome.kind === "paused" ? {
						...retained,
						action: outcome.action
					} : {
						...retained,
						action: null,
						outcome
					};
					storage.kv.put(parkedKey(request.operationId), {
						...latest,
						tools
					});
				});
				return outcome;
			};
			const returned = await options.tools.call(request, tool.call, signal, { sequence: modelCall.seq });
			if (returned.kind === "paused") return save(returned);
			const { kind, text, isError, images: input } = returned;
			if (input === void 0 || input.length === 0) return save({
				kind,
				text,
				isError
			});
			save(imageToolFailure(text, "The tool's images were interrupted before they could be prepared."));
			const outcome = await prepareToolResult(returned, signal);
			signal.throwIfAborted();
			return save(outcome);
		}))).map((result) => {
			if (result.status === "rejected") throw result.reason;
			return result.value;
		});
		signal.throwIfAborted();
		if (wasCancelled(readOperation(request.operationId))) return;
		if (outcomes.some((outcome) => outcome.kind === "paused")) return;
		const previous = operation.continuations ?? [];
		const prepared = previous.at(-1);
		const message = prepared?.preparing === true ? freezeMessage({
			id: prepared.messageId,
			role: "user",
			content: [],
			source: { kind: "user" }
		}) : createUserMessage({
			content: [],
			source: { kind: "user" }
		});
		const segment = {
			start: prepared?.preparing === true ? prepared.start : handle.agent.session.seq,
			messageId: message.id
		};
		const prefix = prepared?.preparing === true ? previous.slice(0, -1) : previous;
		storage.kv.put(operationKey(request.operationId), {
			...operation,
			continuations: [...prefix, {
				...segment,
				preparing: true
			}]
		});
		for (const [index, modelCall] of modelCalls.entries()) {
			const outcome = outcomes[index];
			if (outcome?.kind !== "result") throw new Error("DeepSeek did not receive a result for a parked tool.");
			applyToolResult(handle.agent.session, events, modelCall, outcome);
		}
		await finish(handle);
		if (cancellationPending) await repairCancelled(handle, signal);
		signal.throwIfAborted();
		if (wasCancelled(readOperation(request.operationId))) return;
		storage.transactionSync(() => {
			storage.kv.put(operationKey(request.operationId), {
				...operation,
				continuations: [...prefix, segment]
			});
			storage.kv.put(parkedKey(request.operationId), {
				...parked,
				tools: []
			});
		});
		await wake(handle, request, segment, message, () => !signal.aborted && !wasCancelled(readOperation(request.operationId)));
	};
	const cancelOperation = (operationId) => {
		const operation = readOperation(operationId);
		if (operation === void 0 || typeof operation === "number" || wasCancelled(operation)) return false;
		storage.kv.put(operationKey(operationId), {
			...operation,
			cancelledSession: options.sessionId
		});
		cancellationPending = true;
		return true;
	};
	const cancelParked = (operationId) => readParked(operationId) !== void 0 && cancelOperation(operationId);
	const cancel = async (operationId) => {
		const parked = cancelParked(operationId);
		const live = current;
		const stopping = live?.request.operationId === operationId;
		const submission = submitting?.operationId === operationId ? submitting : void 0;
		if (submission?.recoveryAdmission !== void 0 && !stopping) {
			const recovery = submission.recoveryAdmission;
			recovery.controller.abort();
			if (recovery.eligible) return cancelOperation(operationId) || parked;
			await submission.completion;
			return wasCancelled(readOperation(operationId)) || parked;
		}
		const admission = submission?.imageAdmission;
		if (admission !== void 0 && !stopping && !admission.controller.signal.aborted) {
			if (admission.initial) storage.kv.put(preparationCancellation(operationId), true);
			admission.controller.abort();
			return true;
		}
		if (stopping) {
			live.handle.agent.cancel({ kind: "user" });
			await finish(live.handle);
			cancelParked(operationId);
		}
		if (stopping || parked) await repairWhenIdle(new AbortController().signal)?.catch(() => {
			console.warn("DeepSeek will retry cancelled history cleanup when the session is used.");
		});
		return stopping || parked;
	};
	const stageInterruptedTools = async (request, operation, recovery, callerSignal, signal) => {
		const recover = options.tools.recover;
		if (recover === void 0) return void 0;
		const segment = latestSegment(operation);
		const offset = operationStart(operation);
		const history = await readLog(offset, callerSignal);
		const events = segmentEvents(history, offset, segment);
		const end = events.at(-1)?.seq;
		if (end === void 0 || history.slice(end - offset + 1).some((event) => event.type !== "session/end-seed")) return;
		const calls = interruptedModelCalls(events);
		if (calls.length === 0) return void 0;
		recovery.eligible = true;
		if (recovery.controller.signal.aborted) {
			cancelOperation(request.operationId);
			return;
		}
		signal.throwIfAborted();
		const tools = [];
		for (const { data, seq } of calls) {
			const input = data.arguments === "" ? {} : parseJsonObject(data.arguments);
			if (input === void 0) return void 0;
			const call = {
				id: data.callId,
				name: data.name,
				arguments: input
			};
			const result = await recover(request, call, signal, { sequence: seq });
			signal.throwIfAborted();
			if (result === void 0) return void 0;
			tools.push({
				call,
				sequence: seq,
				action: null,
				outcome: await prepareToolResult(result, signal)
			});
		}
		signal.throwIfAborted();
		if (wasPreparationCancelled(request.operationId) || wasCancelled(readOperation(request.operationId))) return void 0;
		const parked = {
			start: operationStart(segment),
			tools
		};
		storage.kv.put(parkedKey(request.operationId), parked);
		return parked;
	};
	return {
		submit: async (request, callerSignal) => {
			callerSignal.throwIfAborted();
			const operation = readOperation(request.operationId);
			const parked = readParked(request.operationId);
			const preparingRecovery = typeof operation === "object" && parked === void 0 && options.tools.recover !== void 0;
			if (options.apiKey === null || wasCancelled(operation) || wasPreparationCancelled(request.operationId) || operation !== void 0 && parked === void 0 && !preparingRecovery) return;
			const activeOperationId = current?.request.operationId ?? submitting?.operationId;
			if (activeOperationId === request.operationId) return;
			if (activeOperationId !== void 0) throw new Error("The DeepSeek agent is not available for submission.");
			const inputImages = request.images ?? [];
			const preparingInputImages = operation === void 0 && inputImages.length > 0;
			const recovery = preparingRecovery ? {
				controller: new AbortController(),
				eligible: false
			} : void 0;
			const imageAdmission = preparingInputImages || parked !== void 0 && images !== void 0 ? {
				controller: new AbortController(),
				initial: preparingInputImages
			} : void 0;
			const admission = recovery?.controller ?? imageAdmission?.controller;
			const signal = admission === void 0 ? callerSignal : AbortSignal.any([callerSignal, admission.signal]);
			const openingSignal = recovery === void 0 ? signal : callerSignal;
			const completion = Promise.resolve().then(async () => {
				if (maintenance !== void 0) await maintenance;
				openingSignal.throwIfAborted();
				if (!preparingInputImages && options.recoveryAlarm !== false) await options.storage.setAlarm(Date.now() + 5e3);
				openingSignal.throwIfAborted();
				const handle = await getAgent();
				await repairCancelled(handle, openingSignal);
				if (operation === void 0 && options.whenParked === "reject") await checkParked(request);
				openingSignal.throwIfAborted();
				const ready = parked ?? (preparingRecovery && recovery !== void 0 ? await stageInterruptedTools(request, operation, recovery, callerSignal, signal) : void 0);
				if (operation !== void 0 && ready === void 0) return;
				const tools = await options.tools.list(request, signal);
				signal.throwIfAborted();
				if (wasCancelled(readOperation(request.operationId))) return;
				registerTools(handle.agent.ctx, tools);
				if (operation !== void 0) {
					if (typeof operation !== "number" && ready !== void 0) await resume(request, operation, ready, handle, signal);
					return;
				}
				const text = {
					type: "text",
					text: request.text
				};
				let content = [text];
				if (inputImages.length > 0) {
					if (images === void 0) throw new DeepSeekImageAdmissionError("image_preparation_failed", "Configure an Images binding and a vision model to send images to DeepSeek.");
					const admitted = await images.admit(inputImages, signal);
					content = [...request.text === "" ? [] : [text], ...admitted];
				}
				const message = createUserMessage({
					content,
					source: { kind: "user" }
				});
				const hiddenOperations = request.unpublishedOperationIds.flatMap((operationId) => {
					const old = readOperation(operationId);
					return old === void 0 ? [] : [old];
				});
				const unpublished = [...readForkOmissions(storage, id), ...hiddenOperations];
				const offset = unpublished.reduce((earliest, old) => {
					return Math.min(earliest, operationStart(old));
				}, handle.agent.session.seq);
				const history = unpublished.length === 0 ? [] : await readLog(offset, signal);
				signal.throwIfAborted();
				omitUnpublishedTurns(handle.agent.session, history, offset, unpublished);
				await seedPublishedHistory(handle, signal);
				if (cancellationPending) await repairCancelled(handle, signal);
				if (preparingInputImages && options.recoveryAlarm !== false) await options.storage.setAlarm(Date.now() + 5e3);
				signal.throwIfAborted();
				const segment = {
					start: handle.agent.session.seq,
					messageId: message.id
				};
				storage.kv.put(operationKey(request.operationId), segment);
				await wake(handle, request, segment, message, () => {
					delete submission.imageAdmission;
					return !signal.aborted;
				});
			}).catch((error) => {
				if (!admission?.signal.aborted) throw error;
			});
			const submission = {
				operationId: request.operationId,
				completion,
				...imageAdmission === void 0 ? {} : { imageAdmission },
				...recovery === void 0 ? {} : { recoveryAdmission: recovery }
			};
			submitting = submission;
			try {
				await completion;
			} finally {
				submitting = void 0;
			}
		},
		settle: async (request, signal) => {
			if (options.apiKey === null) return { kind: "missing-credentials" };
			if (wasPreparationCancelled(request.operationId) || wasCancelled(readOperation(request.operationId))) {
				await repairWhenIdle(signal);
				return {
					kind: "interrupted",
					cause: "cancelled"
				};
			}
			if (submitting?.operationId === request.operationId) {
				await submitting.completion;
				signal.throwIfAborted();
			}
			const operation = readOperation(request.operationId);
			if (operation === void 0) return wasPreparationCancelled(request.operationId) ? {
				kind: "interrupted",
				cause: "cancelled"
			} : null;
			if (current?.request.operationId === request.operationId) await finish(current.handle);
			else await getAgent();
			if (wasPreparationCancelled(request.operationId) || wasCancelled(readOperation(request.operationId))) {
				await repairWhenIdle(signal);
				return {
					kind: "interrupted",
					cause: "cancelled"
				};
			}
			const parked = readParked(request.operationId);
			const settled = parked !== void 0 && typeof operation !== "number" && operation.continuations?.at(-1)?.preparing === true ? {
				...operation,
				continuations: operation.continuations.slice(0, -1)
			} : operation;
			const segment = latestSegment(settled);
			const offset = operationStart(settled);
			const events = await readLog(offset, signal);
			const latest = segmentEvents(events, offset, segment);
			const all = operationEvents(events, offset, settled);
			const priorParts = assistantParts(all.slice(0, all.length - latest.length));
			if (parked === void 0) return resultOf(latest, priorParts, options.includeReasoning === true);
			const calls = parked.tools.flatMap(({ action }) => action === null ? [] : [action]);
			const usage = usageOf(assistantParts(latest));
			return {
				kind: "paused",
				calls,
				usage,
				totalUsage: addUsage(usageOf(priorParts), usage)
			};
		},
		cancel,
		abort: cancel
	};
};
export { DeepSeekImageAdmissionError as a, forkSessionLog as i, openDeepSeekSession as n, SessionId as o, scopedDeepSeekStorage as r, DeepSeekBusy as t };
