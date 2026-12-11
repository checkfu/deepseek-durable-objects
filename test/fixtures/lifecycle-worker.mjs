import { DurableObject } from "cloudflare:workers"
import { Lifecycle } from "agents/lifecycle"
import { z } from "zod"
import { DeepSeekHarness } from "@checkfu/deepseek-durable-objects/harness"

export class Agent extends DurableObject {
	harness = new DeepSeekHarness({
		apiKey: this.env.MISSING_KEY
			? undefined
			: this.env.PROVIDER === "openrouter"
				? "router-fixture"
				: "fixture",
		provider: this.env.PROVIDER,
		model: this.env.PROVIDER === "openrouter" ? "deepseek/deepseek-v4-flash" : "deepseek-flash",
		baseUrl: "https://provider.invalid",
		busy: this.env.BUSY,
		tools: Object.fromEntries(
			["refund", "review"].map((name) => [
				name,
				{
					description: `Perform ${name}.`,
					inputSchema:
						this.env.STANDARD_SCHEMA && name === "refund"
							? z.strictObject({ orderId: z.literal("8841") })
							: { type: "object", additionalProperties: false },
					...(this.env.PARALLEL_TOOL_CASE ? { parallel: true } : {}),
					needsApproval:
						this.env.PARALLEL_TOOL_CASE === "crash"
							? false
							: this.env.PARALLEL_TOOL_CASE === "approval" && name === "review"
								? () => true
								: true,
					replay: this.env.REPLAY_SAFE ? "safe" : "unsafe",
					execute: async (_input, { signal, sessionId, invocationId, toolCallId }) => {
						if (sessionId !== undefined) {
							const calls = this.ctx.storage.kv.get("fixture:named-executions") ?? []
							this.ctx.storage.kv.put("fixture:named-executions", [
								...calls,
								{ sessionId, invocationId, toolCallId },
							])
						}
						const key = `fixture:${name}`
						this.ctx.storage.kv.put(key, (this.ctx.storage.kv.get(key) ?? 0) + 1)
						if (this.env.CRASH_TOOL === name) {
							await this.ctx.storage.sync()
							this.ctx.abort("Stop the tool callback.")
						}
						if (this.env.PARALLEL_TOOL_CASE === "crash") {
							signal.throwIfAborted()
							await new Promise((resolve) => {
								signal.addEventListener("abort", resolve, { once: true })
							})
							signal.throwIfAborted()
						}
						return `${name} was executed.`
					},
				},
			]),
		),
	})
	lifecycle = Lifecycle.install(this).use(this.harness)
	watches = new Map()

	async onRequest(request) {
		const url = new URL(request.url)
		const [, method, id] = url.pathname.split("/")
		const harness = this.harness.session(url.searchParams.get("named") ?? undefined)
		switch (method) {
			case "create":
				return Response.json({ id: (await this.harness.sessions.create()).id })
			case "fork":
				return Response.json({ id: (await this.harness.sessions.fork(harness.id)).id })
			case "list":
				return Response.json(await this.harness.sessions.list())
			case "submit":
				return Response.json(await harness.submit(await request.json(), { operationId: id }))
			case "wait":
				return Response.json(await harness.wait(id, request.signal))
			case "approvals":
				return Response.json(await harness.pendingApprovals())
			case "abort":
				return Response.json(await harness.abort(id))
			case "reset":
				await harness.reset(await request.json())
				return Response.json(true)
			case "named-executions":
				return Response.json(this.ctx.storage.kv.get("fixture:named-executions") ?? [])
			case "stats":
				return Response.json({
					pending: await harness.pending(),
					refunds: this.ctx.storage.kv.get("fixture:refund") ?? 0,
					reviews: this.ctx.storage.kv.get("fixture:review") ?? 0,
					alarm: await this.ctx.storage.getAlarm(),
				})
			case "watch-open": {
				const watch = await harness.watch()
				const events = []
				this.watches.set(id, { watch, events })
				watch.start(async (batch) => {
					events.push(...batch)
					if (request.method === "POST") {
						await watch.closed
					}
				})
				return Response.json(watch.state)
			}
			case "watch-events":
				return Response.json(this.watches.get(id).events)
			case "watch-closed":
				await this.watches.get(id).watch.closed
				return Response.json(true)
			case "watch-close": {
				const { watch, events } = this.watches.get(id)
				await watch.stop()
				this.watches.delete(id)
				return Response.json(events)
			}
			case "transcript": {
				const watch = await harness.watch()
				await watch.stop()
				return Response.json(watch.state.messages)
			}
			case "seed-retention":
				this.ctx.storage.kv.put("deepseek-harness:settled", [
					"first",
					...Array.from({ length: 999 }, (_, index) => `older-${index}`),
				])
				return Response.json(true)
			case "crash":
				this.ctx.abort("Stop the fixture isolate.")
				return new Response(null, { status: 404 })
			default:
				return new Response(null, { status: 404 })
		}
	}
}

export default {
	fetch(request, env) {
		const url = new URL(request.url)
		return env.AGENT.getByName(url.searchParams.get("session") ?? "fixture").fetch(request)
	},
}
