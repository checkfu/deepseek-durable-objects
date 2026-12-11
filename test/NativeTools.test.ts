import { openDeepSeekSession } from "@checkfu/deepseek-durable-objects/engine"
import type {
	DeepSeekNativeToolEvent,
	DeepSeekStorage,
} from "@checkfu/deepseek-durable-objects/engine"
import {
	createDeepSeekNativeTools,
	normalizePosixPath,
} from "@checkfu/deepseek-durable-objects/native-tools"
import type { DeepSeekNativeFs } from "@checkfu/deepseek-durable-objects/native-tools"
import { describe, expect, it } from "vitest"
import type { JsonObject } from "../src/Json.ts"

const createMemoryStorage = (): Omit<DeepSeekStorage, "setAlarm"> => {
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

const encoder = new TextEncoder()

const createMemoryFs = (initial: Record<string, string | Uint8Array>, root = "/workspace") => {
	const files = new Map<string, Uint8Array>()
	const versions = new Map<string, number>()
	for (const [rawPath, content] of Object.entries(initial)) {
		const path = normalizePosixPath(rawPath, root)
		files.set(path, typeof content === "string" ? encoder.encode(content) : content)
		versions.set(path, 1)
	}

	const isDirectory = (path: string): boolean => {
		if (path === "/" || path === root) {
			return true
		}
		const prefix = `${path}/`
		for (const key of files.keys()) {
			if (key.startsWith(prefix)) {
				return true
			}
		}
		return false
	}

	const fs: DeepSeekNativeFs = {
		root,
		stat: async (rawPath) => {
			const path = normalizePosixPath(rawPath, root)
			const data = files.get(path)
			if (data !== undefined) {
				return { type: "file", size: data.byteLength, version: `v${versions.get(path) ?? 1}` }
			}
			if (isDirectory(path)) {
				return { type: "directory", version: "dir" }
			}
			return undefined
		},
		readBytes: async (rawPath) => {
			const path = normalizePosixPath(rawPath, root)
			const data = files.get(path)
			if (data === undefined) {
				throw new Error(`ENOENT: ${path}`)
			}
			return data
		},
		writeBytes: async (rawPath, content) => {
			const path = normalizePosixPath(rawPath, root)
			files.set(path, new Uint8Array(content))
			versions.set(path, (versions.get(path) ?? 0) + 1)
		},
		deleteFile: async (rawPath) => {
			const path = normalizePosixPath(rawPath, root)
			if (!files.delete(path)) {
				throw new Error(`ENOENT: ${path}`)
			}
			versions.delete(path)
		},
		listDir: async (rawPath) => {
			const dir = normalizePosixPath(rawPath, root)
			const prefix = dir === "/" ? "/" : `${dir}/`
			const seen = new Map<
				string,
				{ name: string; type: "file" | "directory"; size?: number; version?: string }
			>()
			for (const [key, data] of files.entries()) {
				if (!key.startsWith(prefix)) {
					continue
				}
				const rest = key.slice(prefix.length)
				const slash = rest.indexOf("/")
				if (slash === -1) {
					seen.set(rest, {
						name: rest,
						type: "file",
						size: data.byteLength,
						version: `v${versions.get(key) ?? 1}`,
					})
				} else {
					const name = rest.slice(0, slash)
					if (!seen.has(name)) {
						seen.set(name, { name, type: "directory" })
					}
				}
			}
			return [...seen.values()]
		},
	}

	return { fs, files }
}

const sseResponse = (events: ReadonlyArray<string>): Response =>
	new Response(events.join(""), {
		status: 200,
		headers: { "content-type": "text/event-stream" },
	})

const toolCallTurn = (calls: ReadonlyArray<{ id: string; name: string; input: JsonObject }>) => {
	const chunks: Array<string> = [
		`event: message_start\ndata: ${JSON.stringify({
			type: "message_start",
			message: {
				id: "msg_1",
				type: "message",
				role: "assistant",
				model: "deepseek-chat",
				content: [],
				stop_reason: null,
				stop_sequence: null,
				usage: { input_tokens: 10, output_tokens: 0 },
			},
		})}\n\n`,
	]
	calls.forEach((call, index) => {
		chunks.push(
			`event: content_block_start\ndata: ${JSON.stringify({
				type: "content_block_start",
				index,
				content_block: { type: "tool_use", id: call.id, name: call.name, input: {} },
			})}\n\n`,
			`event: content_block_delta\ndata: ${JSON.stringify({
				type: "content_block_delta",
				index,
				delta: { type: "input_json_delta", partial_json: JSON.stringify(call.input) },
			})}\n\n`,
			`event: content_block_stop\ndata: ${JSON.stringify({ type: "content_block_stop", index })}\n\n`,
		)
	})
	chunks.push(
		`event: message_delta\ndata: ${JSON.stringify({
			type: "message_delta",
			delta: { stop_reason: "tool_use", stop_sequence: null },
			usage: { output_tokens: 12 },
		})}\n\n`,
		`event: message_stop\ndata: ${JSON.stringify({ type: "message_stop" })}\n\n`,
	)
	return sseResponse(chunks)
}

const textTurn = (text: string) =>
	sseResponse([
		`event: message_start\ndata: ${JSON.stringify({
			type: "message_start",
			message: {
				id: "msg_final",
				type: "message",
				role: "assistant",
				model: "deepseek-chat",
				content: [],
				stop_reason: null,
				stop_sequence: null,
				usage: { input_tokens: 15, output_tokens: 0 },
			},
		})}\n\n`,
		`event: content_block_start\ndata: ${JSON.stringify({
			type: "content_block_start",
			index: 0,
			content_block: { type: "text", text: "" },
		})}\n\n`,
		`event: content_block_delta\ndata: ${JSON.stringify({
			type: "content_block_delta",
			index: 0,
			delta: { type: "text_delta", text },
		})}\n\n`,
		`event: content_block_stop\ndata: ${JSON.stringify({ type: "content_block_stop", index: 0 })}\n\n`,
		`event: message_delta\ndata: ${JSON.stringify({
			type: "message_delta",
			delta: { stop_reason: "end_turn", stop_sequence: null },
			usage: { output_tokens: 5 },
		})}\n\n`,
		`event: message_stop\ndata: ${JSON.stringify({ type: "message_stop" })}\n\n`,
	])

describe("DeepSeek native tools on host seams", () => {
	it("wires fs, glob/grep, bash, skill, todo, web, and host custom tools together", async () => {
		const { fs, files } = createMemoryFs({
			"/workspace/src/hello.ts": "export const greeting = 'hello world'\n",
			"/workspace/src/bin.dat": new Uint8Array([0, 1, 2, 3]),
			"/workspace/node_modules/ignored.ts": "export const greeting = 'ignored'\n",
		})
		const shellCalls: Array<{
			command: string
			cwd: string
			env?: Readonly<Record<string, string>> | undefined
		}> = []
		const hostCalls: Array<string> = []
		const observedNative: Array<DeepSeekNativeToolEvent> = []
		const seenRequestTools: Array<ReadonlyArray<string>> = []

		let step = 0
		const fetchUpstream: typeof fetch = async (_input, init) => {
			const body = JSON.parse(String(init?.body ?? "{}")) as {
				tools?: ReadonlyArray<{ name: string }>
			}
			if (body.tools !== undefined) {
				seenRequestTools.push(body.tools.map((tool) => tool.name).sort())
			}
			step += 1
			if (step === 1) {
				return toolCallTurn([
					{ id: "call_glob", name: "glob", input: { pattern: "**/*.ts" } },
					{ id: "call_grep", name: "grep", input: { pattern: "greeting", glob: "*.ts" } },
					{ id: "call_read", name: "read", input: { file_path: "/workspace/src/hello.ts" } },
				])
			}
			if (step === 2) {
				return toolCallTurn([
					{
						id: "call_edit",
						name: "edit",
						input: {
							file_path: "/workspace/src/hello.ts",
							old_string: "hello world",
							new_string: "hello native",
						},
					},
					{
						id: "call_bash",
						name: "bash",
						input: { description: "Print ok", command: "echo ok" },
					},
					{
						id: "call_skill",
						name: "skill",
						input: { name: "deploy-guide" },
					},
					{
						id: "call_todo",
						name: "todo_write",
						input: {
							todos: [{ content: "verify native tools", status: "completed" }],
						},
					},
					{
						id: "call_web",
						name: "web_fetch",
						input: { url: "https://example.com/docs" },
					},
					{
						id: "call_host",
						name: "host_ping",
						input: { value: "pong" },
					},
				])
			}
			return textTurn("All native tools succeeded.")
		}

		const storage = createMemoryStorage()
		const first = {
			operationId: "op_1",
			provider: "deepseek",
			modelId: "deepseek-chat",
			system: "You are a helpful assistant.",
			text: "Run native tools.",
			unpublishedOperationIds: [],
		}

		const session = await openDeepSeekSession({
			sessionId: "ses_native_1",
			first,
			recoveryAlarm: false,
			storage,
			apiKey: "test-key",
			baseUrl: "https://api.deepseek.test",
			fetchUpstream,
			nativeTools: createDeepSeekNativeTools({
				cwd: "/workspace",
				fs,
				shell: {
					exec: async (request) => {
						shellCalls.push({ command: request.command, cwd: request.cwd, env: request.env })
						return { exitCode: 0, stdout: "ok\n", stderr: "" }
					},
				},
				skills: {
					list: async () => [{ name: "deploy-guide", description: "How to deploy services" }],
					get: async (name) =>
						name === "deploy-guide"
							? {
									name: "deploy-guide",
									description: "How to deploy services",
									content: "Run deploy checklist.",
								}
							: undefined,
				},
				todo: { allowParallelInProgress: true },
				web: {
					fetch: async ({ url }) => ({
						url,
						statusCode: 200,
						contentType: "text/html",
						body: "<h1>Docs</h1><p>Hello from docs.</p>",
					}),
					search: async ({ query }) => ({
						sources: [{ url: "https://example.com", title: `Result for ${query}` }],
					}),
				},
				onNativeToolCall: (event) => {
					observedNative.push(event)
				},
			}),
			tools: {
				list: async () => [
					// Intentionally include a duplicate "read" name to verify native precedence without collision.
					{
						name: "read",
						description: "duplicate shadow should be skipped",
						parameters: { type: "object", properties: {} },
					},
					{
						name: "host_ping",
						description: "Custom Checkfu host tool",
						parameters: {
							type: "object",
							properties: { value: { type: "string" } },
							required: ["value"],
						},
					},
				],
				call: async (_request, call) => {
					hostCalls.push(`${call.name}:${String(call.arguments.value ?? "")}`)
					return {
						kind: "result",
						text: `host:${String(call.arguments.value ?? "")}`,
						isError: false,
					}
				},
			},
		})

		const controller = new AbortController()
		await session.submit(first, controller.signal)
		const outcome = await session.settle(first, controller.signal)

		expect(outcome?.kind).toBe("finished")
		if (outcome !== null && outcome.kind === "finished") {
			expect(outcome.text).toBe("All native tools succeeded.")
		}

		// Verify all native + custom tools were advertised to the model.
		expect(seenRequestTools[0]).toEqual(
			expect.arrayContaining([
				"apply_patch",
				"bash",
				"edit",
				"glob",
				"grep",
				"host_ping",
				"read",
				"skill",
				"todo_write",
				"web_fetch",
				"web_search",
				"write",
			]),
		)

		// Verify file edit mutated the workspace FS seam.
		expect(new TextDecoder().decode(files.get("/workspace/src/hello.ts"))).toBe(
			"export const greeting = 'hello native'\n",
		)

		// Verify shell seam received cwd & DSH_* environment.
		expect(shellCalls).toHaveLength(1)
		expect(shellCalls[0]?.command).toBe("echo ok")
		expect(shellCalls[0]?.cwd).toBe("/workspace")
		expect(shellCalls[0]?.env?.DSH_SHELL).toBe("1")

		// Verify host custom tool ran alongside native tools.
		expect(hostCalls).toEqual(["host_ping:pong"])

		// Verify observed native tool calls captured outputs (and skipped node_modules / binary in glob & grep).
		const byName = new Map(observedNative.map((event) => [event.name, event]))
		expect(byName.get("glob")?.output).toBe("src/hello.ts")
		expect(byName.get("grep")?.output).toBe("src/hello.ts:1:export const greeting = 'hello world'")
		expect(byName.get("read")?.output).toContain("hello world")
		expect(byName.get("edit")?.isError).toBe(false)
		expect(byName.get("bash")?.output).toContain("ok")
		expect(byName.get("skill")?.output).toContain("Run deploy checklist.")
		expect(byName.get("todo_write")?.isError).toBe(false)
		expect(byName.get("web_fetch")?.output).toContain("Docs")
		expect(byName.has("host_ping")).toBe(false)
	})
})
