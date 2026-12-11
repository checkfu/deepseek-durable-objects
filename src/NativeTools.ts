import { Service } from "@deepseek-ai/cordis"
import type { Context } from "@deepseek-ai/cordis"
import FileSystem, { FsError, FsTargetKey, FsVersion } from "@deepseek-ai/dsh-fs"
import type {
	FsDeleteOutcome,
	FsDirEntry,
	FsEditOutcome,
	FsEditRequest,
	FsInfo,
	FsMoveOutcome,
	FsPathInfo,
	FsTarget,
	FsWriteIntent,
	FsWriteOutcome,
} from "@deepseek-ai/dsh-fs"
import { applyHunks } from "@deepseek-ai/dsh-fs-patch"
import type { PatchHunk } from "@deepseek-ai/dsh-fs-patch"
import ShellExecutor from "@deepseek-ai/dsh-shell"
import type {
	CollectedOutput,
	DshEnvironment,
	ShellExecRequest,
	ShellExecSpec,
	ShellExecution,
	ShellProcessRead,
	ShellProcessStatus,
	ShellRunResult,
} from "@deepseek-ai/dsh-shell"
import SkillRegistry, { isSkillName } from "@deepseek-ai/dsh-skill"
import type { SkillCandidate, SkillDefinition } from "@deepseek-ai/dsh-skill"
import * as BashTool from "@deepseek-ai/dsh-tool-bash"
import * as FsTool from "@deepseek-ai/dsh-tool-fs"
import * as SkillTool from "@deepseek-ai/dsh-tool-skill"
import * as TodoTool from "@deepseek-ai/dsh-tool-todo"
import * as WebTool from "@deepseek-ai/dsh-tool-web"
import type { ToolExecution } from "@deepseek-ai/dsh-tools"
import WebRuntime from "@deepseek-ai/dsh-web"
import type { WebFetchBody, WebFetchResult, WebSearchResult } from "@deepseek-ai/dsh-web"
import WorkingDirectoryService from "@deepseek-ai/dsh-working-directory"
import { isJsonObject } from "./Json.ts"
import type { DeepSeekNativeToolEvent, DeepSeekNativeToolsPlugin } from "./Types.ts"

export interface DeepSeekNativeFsEntry {
	readonly name: string
	readonly type: "file" | "directory" | "other"
	readonly size?: number
	readonly version?: string
}

export interface DeepSeekNativeFsStat {
	readonly type: "file" | "directory" | "symlink" | "other"
	readonly size?: number
	readonly version?: string
}

export interface DeepSeekNativeFs {
	readonly root?: string
	readonly stat: (path: string, signal?: AbortSignal) => Promise<DeepSeekNativeFsStat | undefined>
	readonly lstat?: (path: string, signal?: AbortSignal) => Promise<DeepSeekNativeFsStat | undefined>
	readonly readBytes: (path: string, signal?: AbortSignal) => Promise<Uint8Array>
	readonly writeBytes: (path: string, content: Uint8Array, signal?: AbortSignal) => Promise<void>
	readonly deleteFile: (path: string, signal?: AbortSignal) => Promise<void>
	readonly listDir: (
		path: string,
		signal?: AbortSignal,
	) => Promise<ReadonlyArray<DeepSeekNativeFsEntry>>
}

export interface DeepSeekNativeShellResult {
	readonly exitCode: number | null
	readonly stdout: string
	readonly stderr: string
	readonly timedOut?: boolean
	readonly aborted?: boolean
}

export interface DeepSeekNativeShell {
	readonly defaultTimeoutMs?: number
	readonly maxTimeoutMs?: number
	readonly exec: (request: {
		readonly command: string
		readonly cwd: string
		readonly timeoutMs: number
		readonly env?: Readonly<Record<string, string>>
		readonly stdin?: string
		readonly signal?: AbortSignal
	}) => Promise<DeepSeekNativeShellResult>
}

export interface DeepSeekNativeSkillEntry {
	readonly name: string
	readonly description: string
	readonly whenToUse?: string
	readonly path?: string
	readonly content?: string
}

export interface DeepSeekNativeSkills {
	readonly list: (signal?: AbortSignal) => Promise<ReadonlyArray<DeepSeekNativeSkillEntry>>
	readonly get: (
		name: string,
		signal?: AbortSignal,
	) => Promise<DeepSeekNativeSkillEntry | undefined>
}

export interface DeepSeekNativeWeb {
	readonly fetch?: (
		request: { readonly url: string },
		signal?: AbortSignal,
	) => Promise<{
		readonly url: string
		readonly statusCode: number
		readonly contentType?: string
		readonly body: string
		readonly truncated?: boolean
	}>
	readonly search?: (
		request: { readonly query: string; readonly maxResults?: number },
		signal?: AbortSignal,
	) => Promise<{
		readonly content?: string
		readonly sources: ReadonlyArray<{
			readonly url: string
			readonly title?: string
			readonly snippet?: string
			readonly summary?: string
			readonly publishedAt?: string
		}>
	}>
}

export interface DeepSeekNativeToolsConfig {
	readonly cwd?: string
	readonly fs?: DeepSeekNativeFs
	readonly fsTools?: {
		readonly read?: boolean
		readonly readImage?: boolean
		readonly write?: boolean
		readonly edit?: boolean
		readonly applyPatch?: boolean
		readonly glob?: boolean
		readonly grep?: boolean
	}
	readonly shell?: DeepSeekNativeShell
	readonly skills?: DeepSeekNativeSkills
	readonly todo?: boolean | { readonly allowParallelInProgress?: boolean }
	readonly web?: DeepSeekNativeWeb
	/** Optional observer invoked when a native tool finishes so hosts can emit observed tool events. */
	readonly onNativeToolCall?: (event: DeepSeekNativeToolEvent) => void | Promise<void>
}

const DEFAULT_CWD = "/workspace"
const DEFAULT_SHELL_TIMEOUT_MS = 120_000
const MAX_SHELL_TIMEOUT_MS = 600_000
const DEFAULT_STDOUT_MAX_BYTES = 65_536
const MAX_SEARCH_ENTRIES = 5000
const MAX_GLOB_RESULTS = 200
const MAX_GREP_DEFAULT_MATCHES = 100
const MAX_GREP_HARD_MATCHES = 500
const MAX_GREP_FILE_BYTES = 1_048_576
const MAX_DIFF_BASIS_BYTES = 1_048_576
const SKIPPED_DIRS = new Set([".git", "node_modules"])

const utf8Encoder = new TextEncoder()
const utf8Decoder = new TextDecoder("utf-8", { fatal: true })

export const normalizePosixPath = (input: string, base: string): string => {
	const raw = input.startsWith("/") ? input : `${base.replace(/\/+$/u, "")}/${input}`
	const parts: Array<string> = []
	for (const segment of raw.split("/")) {
		if (segment === "" || segment === ".") {
			continue
		}
		if (segment === "..") {
			parts.pop()
			continue
		}
		parts.push(segment)
	}
	return `/${parts.join("/")}`
}

const relativePosixPath = (root: string, target: string): string => {
	if (target === root) {
		return ""
	}
	const prefix = root === "/" ? "/" : `${root}/`
	return target.startsWith(prefix) ? target.slice(prefix.length) : target
}

const decodeUtf8Text = (bytes: Uint8Array, displayPath: string): string => {
	for (let i = 0; i < bytes.byteLength; i += 1) {
		if (bytes[i] === 0) {
			throw new FsError(`Cannot read binary file "${displayPath}" as text.`, "FS_NOT_TEXT")
		}
	}
	try {
		return utf8Decoder.decode(bytes)
	} catch (error) {
		throw new FsError(`Cannot decode "${displayPath}" as UTF-8 text.`, "FS_NOT_TEXT", {
			cause: error,
		})
	}
}

const detectLineEnding = (text: string): "\r\n" | "\n" => (text.includes("\r\n") ? "\r\n" : "\n")

const normalizeToLf = (text: string): string => text.replaceAll("\r\n", "\n")

const restoreLineEnding = (lfText: string, eol: "\r\n" | "\n"): string =>
	eol === "\r\n" ? lfText.replaceAll("\n", "\r\n") : lfText

const versionOf = (info: DeepSeekNativeFsStat): FsVersion =>
	FsVersion(info.version ?? `v:${info.type}:${info.size ?? 0}`)

const targetOf = (canonical: string): FsTarget => ({
	targetKey: FsTargetKey(canonical),
	displayPath: canonical,
})

const pathOf = (target: FsTarget): string => String(target.targetKey)

const assertNotAborted = (signal: AbortSignal | undefined): void => {
	if (signal?.aborted === true) {
		throw new FsError("Filesystem operation aborted.", "FS_ABORTED", { cause: signal.reason })
	}
}

const toFsError = (error: unknown, fallbackMessage: string): FsError => {
	if (error instanceof FsError) {
		return error
	}
	const message = error instanceof Error ? error.message : String(error)
	if (/not found|enoent/iu.test(message)) {
		return new FsError(message || fallbackMessage, "FS_NOT_FOUND", { cause: error })
	}
	if (/permission|eacces|eperm/iu.test(message)) {
		return new FsError(message || fallbackMessage, "FS_PERMISSION_DENIED", { cause: error })
	}
	if (/is a directory|eisdir/iu.test(message)) {
		return new FsError(message || fallbackMessage, "FS_NOT_REGULAR_FILE", { cause: error })
	}
	if (/not a directory|enotdir/iu.test(message)) {
		return new FsError(message || fallbackMessage, "FS_NOT_DIRECTORY", { cause: error })
	}
	return new FsError(message || fallbackMessage, "FS_IO_ERROR", { cause: error })
}

const createFallbackFs = (root: string): DeepSeekNativeFs => ({
	root,
	stat: async (path) => (path === root || path === "/" ? { type: "directory" } : undefined),
	readBytes: async (path) => {
		throw new FsError(`File not found: ${path}`, "FS_NOT_FOUND")
	},
	writeBytes: async (path) => {
		throw new FsError(`Filesystem writes are unavailable: ${path}`, "FS_PERMISSION_DENIED")
	},
	deleteFile: async (path) => {
		throw new FsError(`Filesystem deletes are unavailable: ${path}`, "FS_PERMISSION_DENIED")
	},
	listDir: async () => [],
})

class DurableFileSystem extends FileSystem {
	private readonly backend: DeepSeekNativeFs
	private readonly root: string

	constructor(ctx: Context, backend: DeepSeekNativeFs, defaultRoot: string) {
		super(ctx)
		this.backend = backend
		this.root = normalizePosixPath(backend.root ?? defaultRoot, "/")
	}

	override async resolve(
		path: string,
		opts?: { cwd?: string; signal?: AbortSignal },
	): Promise<FsTarget> {
		assertNotAborted(opts?.signal)
		const base = opts?.cwd === undefined ? this.root : normalizePosixPath(opts.cwd, this.root)
		return targetOf(normalizePosixPath(path, base))
	}

	override processPath(target: FsTarget): string {
		return pathOf(target)
	}

	override fileUrl(target: FsTarget): string {
		return `file://${encodeURI(pathOf(target))}`
	}

	override contains(parent: FsTarget, child: FsTarget): boolean {
		const p = pathOf(parent)
		const c = pathOf(child)
		if (p === "/") {
			return true
		}
		return c === p || c.startsWith(`${p}/`)
	}

	override async stat(target: FsTarget, signal?: AbortSignal): Promise<FsInfo | undefined> {
		assertNotAborted(signal)
		const info = await this.backend.stat(pathOf(target), signal)
		if (info === undefined) {
			return undefined
		}
		return {
			version: versionOf(info),
			type: info.type === "symlink" ? "other" : info.type,
			...(info.size === undefined ? {} : { size: info.size }),
		}
	}

	override async lstat(
		path: string,
		opts?: { cwd?: string },
		signal?: AbortSignal,
	): Promise<FsPathInfo | undefined> {
		assertNotAborted(signal)
		const base = opts?.cwd === undefined ? this.root : normalizePosixPath(opts.cwd, this.root)
		const canonical = normalizePosixPath(path, base)
		const probe = this.backend.lstat ?? this.backend.stat
		const info = await probe(canonical, signal)
		if (info === undefined) {
			return undefined
		}
		return {
			version: versionOf(info),
			type: info.type,
			...(info.size === undefined ? {} : { size: info.size }),
		}
	}

	override async readText(target: FsTarget, signal?: AbortSignal): Promise<string> {
		assertNotAborted(signal)
		const filePath = pathOf(target)
		const info = await this.backend.stat(filePath, signal)
		if (info === undefined) {
			throw new FsError(`File not found: ${target.displayPath}`, "FS_NOT_FOUND")
		}
		if (info.type !== "file") {
			throw new FsError(`Not a regular file: ${target.displayPath}`, "FS_NOT_REGULAR_FILE")
		}
		let bytes: Uint8Array
		try {
			bytes = await this.backend.readBytes(filePath, signal)
		} catch (error) {
			throw toFsError(error, `Failed to read ${target.displayPath}`)
		}
		return decodeUtf8Text(bytes, target.displayPath)
	}

	override async streamText(
		target: FsTarget,
		signal?: AbortSignal,
	): Promise<AsyncIterable<string>> {
		const text = await this.readText(target, signal)
		return (async function* () {
			assertNotAborted(signal)
			yield text
		})()
	}

	override async readBytes(
		target: FsTarget,
		signal: AbortSignal | undefined,
		maxBytes: number,
	): Promise<Uint8Array> {
		assertNotAborted(signal)
		const filePath = pathOf(target)
		const info = await this.backend.stat(filePath, signal)
		if (info === undefined) {
			throw new FsError(`File not found: ${target.displayPath}`, "FS_NOT_FOUND")
		}
		if (info.type !== "file") {
			throw new FsError(`Not a regular file: ${target.displayPath}`, "FS_NOT_REGULAR_FILE")
		}
		if (info.size !== undefined && info.size > maxBytes) {
			throw new FsError(
				`File "${target.displayPath}" (${info.size} bytes) exceeds limit (${maxBytes} bytes).`,
				"FS_TOO_LARGE",
			)
		}
		let bytes: Uint8Array
		try {
			bytes = await this.backend.readBytes(filePath, signal)
		} catch (error) {
			throw toFsError(error, `Failed to read ${target.displayPath}`)
		}
		if (bytes.byteLength > maxBytes) {
			throw new FsError(
				`File "${target.displayPath}" (${bytes.byteLength} bytes) exceeds limit (${maxBytes} bytes).`,
				"FS_TOO_LARGE",
			)
		}
		return bytes
	}

	override async readByteRange(
		target: FsTarget,
		range: { offset: number; length: number },
		signal?: AbortSignal,
	): Promise<Uint8Array> {
		assertNotAborted(signal)
		const filePath = pathOf(target)
		const info = await this.backend.stat(filePath, signal)
		if (info === undefined) {
			throw new FsError(`File not found: ${target.displayPath}`, "FS_NOT_FOUND")
		}
		if (info.type !== "file") {
			throw new FsError(`Not a regular file: ${target.displayPath}`, "FS_NOT_REGULAR_FILE")
		}
		let bytes: Uint8Array
		try {
			bytes = await this.backend.readBytes(filePath, signal)
		} catch (error) {
			throw toFsError(error, `Failed to read ${target.displayPath}`)
		}
		if (range.offset >= bytes.byteLength || range.length <= 0) {
			return new Uint8Array(0)
		}
		return bytes.subarray(range.offset, Math.min(bytes.byteLength, range.offset + range.length))
	}

	override async listDir(target: FsTarget, signal?: AbortSignal): Promise<Array<FsDirEntry>> {
		assertNotAborted(signal)
		const dirPath = pathOf(target)
		const info = await this.backend.stat(dirPath, signal)
		if (info === undefined) {
			throw new FsError(`Directory not found: ${target.displayPath}`, "FS_NOT_FOUND")
		}
		if (info.type !== "directory") {
			throw new FsError(`Not a directory: ${target.displayPath}`, "FS_NOT_DIRECTORY")
		}
		let entries: ReadonlyArray<DeepSeekNativeFsEntry>
		try {
			entries = await this.backend.listDir(dirPath, signal)
		} catch (error) {
			throw toFsError(error, `Failed to list directory ${target.displayPath}`)
		}
		return [...entries]
			.sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0))
			.map((entry) => ({
				name: entry.name,
				type: entry.type,
				target: targetOf(normalizePosixPath(entry.name, dirPath)),
				...(entry.version === undefined ? {} : { version: FsVersion(entry.version) }),
				...(entry.size === undefined ? {} : { size: entry.size }),
			}))
	}

	private async readBasis(
		filePath: string,
		displayPath: string,
		signal?: AbortSignal,
	): Promise<string | null> {
		try {
			const bytes = await this.backend.readBytes(filePath, signal)
			if (bytes.byteLength > MAX_DIFF_BASIS_BYTES) {
				return null
			}
			return normalizeToLf(decodeUtf8Text(bytes, displayPath))
		} catch {
			return null
		}
	}

	private async currentVersionAfterWrite(
		filePath: string,
		bytes: Uint8Array,
		signal?: AbortSignal,
	): Promise<FsVersion> {
		const info = await this.backend.stat(filePath, signal)
		return info === undefined ? FsVersion(`v:file:${bytes.byteLength}`) : versionOf(info)
	}

	override async writeText(
		target: FsTarget,
		content: string,
		expected?: FsWriteIntent,
		signal?: AbortSignal,
	): Promise<FsWriteOutcome> {
		assertNotAborted(signal)
		const filePath = pathOf(target)
		const existing = await this.backend.stat(filePath, signal)
		if (existing !== undefined && existing.type !== "file") {
			throw new FsError(`Not a regular file: ${target.displayPath}`, "FS_NOT_REGULAR_FILE")
		}
		if (expected !== undefined) {
			if (expected.kind === "createIfAbsent" && existing !== undefined) {
				throw new FsError(
					`File already exists and was not observed: ${target.displayPath}`,
					"FS_NOT_OBSERVED",
				)
			}
			if (expected.kind === "replaceIfVersion") {
				if (existing === undefined || versionOf(existing) !== expected.version) {
					throw new FsError(
						`File changed since it was last read: ${target.displayPath}`,
						"FS_STALE_VERSION",
					)
				}
			}
		}
		const before =
			existing === undefined ? null : await this.readBasis(filePath, target.displayPath, signal)
		const encoded = utf8Encoder.encode(content)
		try {
			await this.backend.writeBytes(filePath, encoded, signal)
		} catch (error) {
			throw toFsError(error, `Failed to write ${target.displayPath}`)
		}
		const version = await this.currentVersionAfterWrite(filePath, encoded, signal)
		return {
			operation: existing === undefined ? "create" : "update",
			version,
			before,
			after: normalizeToLf(content),
		}
	}

	override async editText(
		target: FsTarget,
		edit: FsEditRequest,
		expected?: { version: FsVersion },
		signal?: AbortSignal,
	): Promise<FsEditOutcome> {
		assertNotAborted(signal)
		const filePath = pathOf(target)
		const existing = await this.backend.stat(filePath, signal)
		if (existing === undefined) {
			throw new FsError(`File not found: ${target.displayPath}`, "FS_NOT_FOUND")
		}
		if (existing.type !== "file") {
			throw new FsError(`Not a regular file: ${target.displayPath}`, "FS_NOT_REGULAR_FILE")
		}
		if (expected !== undefined && versionOf(existing) !== expected.version) {
			throw new FsError(
				`File changed since it was last read: ${target.displayPath}`,
				"FS_STALE_VERSION",
			)
		}
		const rawText = await this.readText(target, signal)
		const eol = detectLineEnding(rawText)
		const before = normalizeToLf(rawText)
		const needle = normalizeToLf(edit.oldString)
		const replacement = normalizeToLf(edit.newString)
		if (needle === "") {
			throw new FsError("oldString must not be empty.", "FS_EDIT_NOT_FOUND")
		}
		const first = before.indexOf(needle)
		if (first === -1) {
			throw new FsError(`Edit target not found in ${target.displayPath}.`, "FS_EDIT_NOT_FOUND")
		}
		let after: string
		if (edit.replaceAll) {
			after = before.split(needle).join(replacement)
		} else {
			if (before.indexOf(needle, first + needle.length) !== -1) {
				throw new FsError(
					`Multiple matches found in ${target.displayPath}; provide more context or set replaceAll.`,
					"FS_AMBIGUOUS_EDIT",
				)
			}
			after = `${before.slice(0, first)}${replacement}${before.slice(first + needle.length)}`
		}
		const encoded = utf8Encoder.encode(restoreLineEnding(after, eol))
		try {
			await this.backend.writeBytes(filePath, encoded, signal)
		} catch (error) {
			throw toFsError(error, `Failed to write ${target.displayPath}`)
		}
		const version = await this.currentVersionAfterWrite(filePath, encoded, signal)
		return { version, before, after }
	}

	override async patchText(
		target: FsTarget,
		hunks: ReadonlyArray<PatchHunk>,
		expected?: { version: FsVersion },
		signal?: AbortSignal,
	): Promise<FsEditOutcome> {
		assertNotAborted(signal)
		const filePath = pathOf(target)
		const existing = await this.backend.stat(filePath, signal)
		if (existing === undefined) {
			throw new FsError(
				`File not found for patch: ${target.displayPath}`,
				expected === undefined ? "FS_NOT_FOUND" : "FS_STALE_VERSION",
			)
		}
		if (existing.type !== "file") {
			throw new FsError(`Not a regular file: ${target.displayPath}`, "FS_NOT_REGULAR_FILE")
		}
		if (expected !== undefined && versionOf(existing) !== expected.version) {
			throw new FsError(
				`File changed since it was last read: ${target.displayPath}`,
				"FS_STALE_VERSION",
			)
		}
		const rawText = await this.readText(target, signal)
		const eol = detectLineEnding(rawText)
		const before = normalizeToLf(rawText)
		const applied = applyHunks(before, hunks)
		if (!applied.ok) {
			throw new FsError(
				`Patch hunk at line ${applied.failure.hunkLineNumber} did not match ${target.displayPath}.`,
				"FS_PATCH_MISMATCH",
			)
		}
		const after = applied.after
		const encoded = utf8Encoder.encode(restoreLineEnding(after, eol))
		try {
			await this.backend.writeBytes(filePath, encoded, signal)
		} catch (error) {
			throw toFsError(error, `Failed to write ${target.displayPath}`)
		}
		const version = await this.currentVersionAfterWrite(filePath, encoded, signal)
		return { version, before, after }
	}

	override async deleteFile(
		target: FsTarget,
		expected?: { version: FsVersion },
		signal?: AbortSignal,
	): Promise<FsDeleteOutcome> {
		assertNotAborted(signal)
		const filePath = pathOf(target)
		const existing = await this.backend.stat(filePath, signal)
		if (existing === undefined) {
			throw new FsError(
				`File not found: ${target.displayPath}`,
				expected === undefined ? "FS_NOT_FOUND" : "FS_STALE_VERSION",
			)
		}
		if (existing.type !== "file") {
			throw new FsError(`Not a regular file: ${target.displayPath}`, "FS_NOT_REGULAR_FILE")
		}
		if (expected !== undefined && versionOf(existing) !== expected.version) {
			throw new FsError(
				`File changed since it was last read: ${target.displayPath}`,
				"FS_STALE_VERSION",
			)
		}
		const before = await this.readBasis(filePath, target.displayPath, signal)
		try {
			await this.backend.deleteFile(filePath, signal)
		} catch (error) {
			throw toFsError(error, `Failed to delete ${target.displayPath}`)
		}
		return { before }
	}

	override async moveFile(
		source: FsTarget,
		destination: FsTarget,
		options: {
			hunks?: ReadonlyArray<PatchHunk>
			expectedSource?: { version: FsVersion }
			expectedDestination?: FsWriteIntent
		},
		signal?: AbortSignal,
	): Promise<FsMoveOutcome> {
		assertNotAborted(signal)
		const sourcePath = pathOf(source)
		const destPath = pathOf(destination)
		if (sourcePath === destPath) {
			throw new FsError(
				`Source and destination are identical: ${source.displayPath}`,
				"FS_SAME_TARGET",
			)
		}
		const sourceStat = await this.backend.stat(sourcePath, signal)
		if (sourceStat === undefined) {
			throw new FsError(
				`Source file not found: ${source.displayPath}`,
				options.expectedSource === undefined ? "FS_NOT_FOUND" : "FS_STALE_VERSION",
			)
		}
		if (sourceStat.type !== "file") {
			throw new FsError(`Not a regular file: ${source.displayPath}`, "FS_NOT_REGULAR_FILE")
		}
		if (
			options.expectedSource !== undefined &&
			versionOf(sourceStat) !== options.expectedSource.version
		) {
			throw new FsError(
				`Source file changed since it was last read: ${source.displayPath}`,
				"FS_STALE_VERSION",
			)
		}
		const rawText = await this.readText(source, signal)
		const eol = detectLineEnding(rawText)
		const sourceBefore = normalizeToLf(rawText)
		let nextLf = sourceBefore
		if (options.hunks !== undefined && options.hunks.length > 0) {
			const applied = applyHunks(sourceBefore, options.hunks)
			if (!applied.ok) {
				throw new FsError(
					`Patch hunk at line ${applied.failure.hunkLineNumber} did not match ${source.displayPath}.`,
					"FS_PATCH_MISMATCH",
				)
			}
			nextLf = applied.after
		}
		const destOutcome = await this.writeText(
			destination,
			restoreLineEnding(nextLf, eol),
			options.expectedDestination,
			signal,
		)
		try {
			await this.backend.deleteFile(sourcePath, signal)
			return { sourceBefore, destination: destOutcome, sourceDeleted: true }
		} catch (error) {
			const code = error instanceof FsError ? error.code : "FS_IO_ERROR"
			const message = error instanceof Error ? error.message : String(error)
			return {
				sourceBefore,
				destination: destOutcome,
				sourceDeleted: false,
				sourceFailure: { code, message },
			}
		}
	}
}

class DurableShellEnv extends Service {
	private readonly dshHome: string

	constructor(ctx: Context, dshHome: string) {
		super(ctx, "shellEnv")
		this.dshHome = dshHome
	}

	collect(execution: ToolExecution): DshEnvironment {
		const values: Record<`DSH_${string}`, string> = {
			DSH_HOME: this.dshHome,
			DSH_SHELL: "1",
		}
		if (execution.agent !== undefined) {
			values.DSH_SESSION_ID = execution.agent.session.header.id
		}
		return Object.freeze(values)
	}

	list() {
		return []
	}
}

const makeOffsetReader = (getText: () => string) => ({
	readFrom: (offset: number) => {
		const text = getText()
		const start = Math.max(0, Math.min(offset, text.length))
		return {
			text: text.slice(start),
			nextOffset: text.length,
			lossy: false,
		}
	},
})

const truncateOutput = (text: string, maxBytes: number): CollectedOutput => {
	const encoded = utf8Encoder.encode(text)
	if (encoded.byteLength <= maxBytes) {
		return { text, truncated: false }
	}
	const tail = encoded.subarray(encoded.byteLength - maxBytes)
	return {
		text: new TextDecoder("utf-8", { fatal: false }).decode(tail),
		truncated: true,
	}
}

class DurableShellExecutor extends ShellExecutor {
	private readonly backend: DeepSeekNativeShell
	private readonly defaultCwd: string

	constructor(ctx: Context, backend: DeepSeekNativeShell, defaultCwd: string) {
		super(ctx)
		this.backend = backend
		this.defaultCwd = defaultCwd
	}

	override resolve(request: ShellExecRequest): ShellExecSpec {
		const defaultTimeout = this.backend.defaultTimeoutMs ?? DEFAULT_SHELL_TIMEOUT_MS
		const maxTimeout = this.backend.maxTimeoutMs ?? MAX_SHELL_TIMEOUT_MS
		const requestedTimeout = request.timeoutMs ?? defaultTimeout
		const timeoutMs = Math.max(1, Math.min(Math.floor(requestedTimeout), maxTimeout))
		return {
			command: request.command,
			workdir: request.workdir ?? this.defaultCwd,
			timeoutMs,
			onExpiry: request.onExpiry ?? "kill",
			stdoutMaxBytes: request.stdoutMaxBytes ?? DEFAULT_STDOUT_MAX_BYTES,
			...(request.signal === undefined ? {} : { signal: request.signal }),
			...(request.stdin === undefined ? {} : { stdin: request.stdin }),
			...(request.env === undefined ? {} : { env: request.env }),
			...(request.dshEnv === undefined ? {} : { dshEnv: request.dshEnv }),
			sandboxPolicy: request.sandboxPolicy,
		}
	}

	override async execute(spec: ShellExecSpec): Promise<ShellExecution> {
		let status: ShellProcessStatus = "running"
		let exitCode: number | null = null
		const signalName: NodeJS.Signals | null = null
		let stdoutText = ""
		let stderrText = ""
		let readCursor = 0
		const mergedEnv = {
			...spec.env,
			...spec.dshEnv,
		}
		const controller = new AbortController()
		const effectiveSignal =
			spec.signal === undefined
				? controller.signal
				: AbortSignal.any([spec.signal, controller.signal])

		const runPromise: Promise<ShellRunResult> = this.backend
			.exec({
				command: spec.command,
				cwd: spec.workdir,
				timeoutMs: spec.timeoutMs,
				...(Object.keys(mergedEnv).length === 0 ? {} : { env: mergedEnv }),
				...(spec.stdin === undefined ? {} : { stdin: spec.stdin }),
				signal: effectiveSignal,
			})
			.then((ran) => {
				stdoutText = ran.stdout
				stderrText = ran.stderr
				exitCode = ran.exitCode
				const aborted = ran.aborted === true || effectiveSignal.aborted
				const timedOut = !aborted && ran.timedOut === true
				status = aborted || timedOut ? "killed" : "completed"
				return {
					exitCode: ran.exitCode,
					signal: signalName,
					timedOut,
					aborted,
					timeoutMs: spec.timeoutMs,
					stdout: truncateOutput(ran.stdout, spec.stdoutMaxBytes),
					stderr: truncateOutput(ran.stderr, DEFAULT_STDOUT_MAX_BYTES),
				}
			})

		const done = runPromise.then(
			() => undefined,
			(error: unknown) => {
				status = "killed"
				stderrText = `spawn failed: ${error instanceof Error ? error.message : String(error)}`
			},
		)

		const readOutput = (): ShellProcessRead => {
			const combined =
				stderrText === ""
					? stdoutText
					: `${stdoutText}${stdoutText === "" ? "" : "\n"}[stderr]\n${stderrText}`
			const delta = combined.slice(readCursor)
			readCursor = combined.length
			return { delta, lossy: false }
		}

		return {
			get status() {
				return status
			},
			set status(value: ShellProcessStatus) {
				status = value
			},
			get exitCode() {
				return exitCode
			},
			set exitCode(value: number | null) {
				exitCode = value
			},
			get signal() {
				return signalName
			},
			set signal(_value: NodeJS.Signals | null) {
				// Signal names are not reported by remote sandbox exec.
			},
			done,
			readOutput,
			observed: {
				stdout: makeOffsetReader(() => stdoutText),
				stderr: makeOffsetReader(() => stderrText),
			},
			kill: () => {
				if (status !== "running") {
					return false
				}
				controller.abort()
				return true
			},
			result: () => runPromise,
		}
	}
}

const compileGlobPattern = (pattern: string): RegExp => {
	const normalized = pattern.replace(/^\.\//u, "").replace(/^\/+/u, "")
	let source = "^"
	let i = 0
	while (i < normalized.length) {
		const ch = normalized[i]
		if (ch === undefined) {
			break
		}
		if (ch === "*") {
			if (normalized[i + 1] === "*") {
				if (normalized[i + 2] === "/") {
					source += "(?:.*/)?"
					i += 3
				} else {
					source += ".*"
					i += 2
				}
			} else {
				source += "[^/]*"
				i += 1
			}
			continue
		}
		if (ch === "?") {
			source += "[^/]"
			i += 1
			continue
		}
		if (ch === "{") {
			const close = normalized.indexOf("}", i + 1)
			if (close !== -1) {
				const parts = normalized
					.slice(i + 1, close)
					.split(",")
					.map((part) => part.replaceAll(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`))
				source += `(?:${parts.join("|")})`
				i = close + 1
				continue
			}
		}
		if (ch === "[") {
			const close = normalized.indexOf("]", i + 1)
			if (close !== -1) {
				source += normalized.slice(i, close + 1)
				i = close + 1
				continue
			}
		}
		source += ch.replaceAll(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`)
		i += 1
	}
	source += "$"
	return new RegExp(source, "u")
}

const matchesGlob = (relPath: string, pattern: string, compiled: RegExp): boolean => {
	if (compiled.test(relPath)) {
		return true
	}
	if (!pattern.includes("/")) {
		const base = relPath.slice(relPath.lastIndexOf("/") + 1)
		return compiled.test(base)
	}
	return false
}

const shouldSkipDir = (name: string, patternHint: string): boolean =>
	SKIPPED_DIRS.has(name) && !patternHint.includes(name)

const walkFiles = async (
	ctx: Context,
	startTarget: FsTarget,
	patternHint: string,
	signal: AbortSignal,
): Promise<{
	readonly files: Array<{
		readonly relPath: string
		readonly target: FsTarget
		readonly size?: number
	}>
	readonly truncated: boolean
}> => {
	const rootPath = ctx.fs.processPath(startTarget)
	const info = await ctx.fs.stat(startTarget, signal)
	if (info === undefined) {
		throw new FsError(`Path not found: ${startTarget.displayPath}`, "FS_NOT_FOUND")
	}
	if (info.type === "file") {
		const name = rootPath.slice(rootPath.lastIndexOf("/") + 1)
		return {
			files: [
				{
					relPath: name,
					target: startTarget,
					...(info.size === undefined ? {} : { size: info.size }),
				},
			],
			truncated: false,
		}
	}
	if (info.type !== "directory") {
		return { files: [], truncated: false }
	}
	const files: Array<{
		readonly relPath: string
		readonly target: FsTarget
		readonly size?: number
	}> = []
	const queue: Array<FsTarget> = [startTarget]
	let visited = 0
	let truncated = false
	while (queue.length > 0) {
		signal.throwIfAborted()
		const current = queue.shift()
		if (current === undefined) {
			break
		}
		const entries = await ctx.fs.listDir(current, signal)
		for (const entry of entries) {
			visited += 1
			if (visited > MAX_SEARCH_ENTRIES) {
				truncated = true
				break
			}
			if (entry.type === "directory") {
				if (!shouldSkipDir(entry.name, patternHint)) {
					queue.push(entry.target)
				}
			} else if (entry.type === "file") {
				const relPath = relativePosixPath(rootPath, ctx.fs.processPath(entry.target))
				files.push({
					relPath,
					target: entry.target,
					...(entry.size === undefined ? {} : { size: entry.size }),
				})
			}
		}
		if (truncated) {
			break
		}
	}
	files.sort((left, right) =>
		left.relPath < right.relPath ? -1 : left.relPath > right.relPath ? 1 : 0,
	)
	return { files, truncated }
}

const registerFsSearchTools = (
	ctx: Context,
	options: { readonly glob: boolean; readonly grep: boolean },
	registered: Set<string>,
) => {
	if (options.glob) {
		registered.add("glob")
		ctx.tools.register({
			name: "glob",
			description:
				"Find files in the workspace matching a glob pattern (e.g. '**/*.ts', 'src/*.json'). Returns matching relative paths sorted alphabetically.",
			parameters: {
				type: "object",
				properties: {
					pattern: { type: "string", description: "Glob pattern to match file paths." },
					path: {
						type: "string",
						description:
							"Optional directory path to search within (defaults to current working directory).",
					},
				},
				required: ["pattern"],
				additionalProperties: false,
			},
			isConcurrencySafe: isJsonObject,
			output: {
				schema: { type: "string" },
				render: (_, value) => [{ type: "text", text: String(value) }],
			},
			execute: async (input, execution) => {
				if (
					!isJsonObject(input) ||
					typeof input.pattern !== "string" ||
					input.pattern.trim() === ""
				) {
					throw new Error("glob requires a non-empty string 'pattern'.")
				}
				const pattern = input.pattern.trim()
				const cwd =
					execution.agent === undefined
						? ctx.workingDirectory.defaultDirectory
						: await ctx.workingDirectory.ensure(execution.agent, execution.signal)
				const searchPath =
					typeof input.path === "string" && input.path.trim() !== "" ? input.path : cwd
				const startTarget = await ctx.fs.resolve(searchPath, { cwd, signal: execution.signal })
				const compiled = compileGlobPattern(pattern)
				const { files, truncated } = await walkFiles(ctx, startTarget, pattern, execution.signal)
				const matched: Array<string> = []
				for (const file of files) {
					if (matchesGlob(file.relPath, pattern, compiled)) {
						matched.push(file.relPath)
						if (matched.length >= MAX_GLOB_RESULTS) {
							break
						}
					}
				}
				if (matched.length === 0) {
					return "No files matched."
				}
				const suffix =
					matched.length >= MAX_GLOB_RESULTS || truncated
						? `\n(truncated at ${matched.length} results)`
						: ""
				return `${matched.join("\n")}${suffix}`
			},
		})
	}

	if (options.grep) {
		registered.add("grep")
		ctx.tools.register({
			name: "grep",
			description:
				"Search text files in the workspace for lines matching a regular expression pattern. Returns matches formatted as 'path:line:content'.",
			parameters: {
				type: "object",
				properties: {
					pattern: { type: "string", description: "Regular expression pattern to search for." },
					path: {
						type: "string",
						description:
							"Optional file or directory path to search (defaults to current working directory).",
					},
					glob: {
						type: "string",
						description: "Optional glob filter for file names/paths (e.g. '*.ts').",
					},
					ignore_case: {
						type: "boolean",
						description: "When true, perform case-insensitive matching.",
					},
					max_matches: {
						type: "integer",
						description: "Maximum number of matching lines to return (default 100, max 500).",
					},
				},
				required: ["pattern"],
				additionalProperties: false,
			},
			isConcurrencySafe: isJsonObject,
			output: {
				schema: { type: "string" },
				render: (_, value) => [{ type: "text", text: String(value) }],
			},
			execute: async (input, execution) => {
				if (!isJsonObject(input) || typeof input.pattern !== "string" || input.pattern === "") {
					throw new Error("grep requires a non-empty string 'pattern'.")
				}
				let regex: RegExp
				try {
					regex = new RegExp(input.pattern, input.ignore_case === true ? "iu" : "u")
				} catch (error) {
					throw new Error(
						`Invalid regular expression "${input.pattern}": ${error instanceof Error ? error.message : String(error)}`,
						{ cause: error },
					)
				}
				const cwd =
					execution.agent === undefined
						? ctx.workingDirectory.defaultDirectory
						: await ctx.workingDirectory.ensure(execution.agent, execution.signal)
				const searchPath =
					typeof input.path === "string" && input.path.trim() !== "" ? input.path : cwd
				const startTarget = await ctx.fs.resolve(searchPath, { cwd, signal: execution.signal })
				const globFilter =
					typeof input.glob === "string" && input.glob.trim() !== "" ? input.glob.trim() : undefined
				const compiledGlob = globFilter === undefined ? undefined : compileGlobPattern(globFilter)
				const limit =
					typeof input.max_matches === "number" &&
					Number.isInteger(input.max_matches) &&
					input.max_matches > 0
						? Math.min(input.max_matches, MAX_GREP_HARD_MATCHES)
						: MAX_GREP_DEFAULT_MATCHES
				const { files } = await walkFiles(ctx, startTarget, globFilter ?? "", execution.signal)
				const matches: Array<string> = []
				let capped = false
				for (const file of files) {
					execution.signal.throwIfAborted()
					if (
						compiledGlob !== undefined &&
						globFilter !== undefined &&
						!matchesGlob(file.relPath, globFilter, compiledGlob)
					) {
						continue
					}
					if (file.size !== undefined && file.size > MAX_GREP_FILE_BYTES) {
						continue
					}
					let content: string
					try {
						content = await ctx.fs.readText(file.target, execution.signal)
					} catch (error) {
						if (
							error instanceof FsError &&
							(error.code === "FS_NOT_TEXT" ||
								error.code === "FS_TOO_LARGE" ||
								error.code === "FS_NOT_REGULAR_FILE")
						) {
							continue
						}
						throw error
					}
					const lines = normalizeToLf(content).split("\n")
					for (let index = 0; index < lines.length; index += 1) {
						const line = lines[index] ?? ""
						if (regex.test(line)) {
							matches.push(`${file.relPath}:${index + 1}:${line}`)
							if (matches.length >= limit) {
								capped = true
								break
							}
						}
					}
					if (capped) {
						break
					}
				}
				if (matches.length === 0) {
					return "No matches found."
				}
				return capped
					? `${matches.join("\n")}\n(truncated at ${limit} matches)`
					: matches.join("\n")
			},
		})
	}
}

const normalizeSkillName = (raw: string): string => {
	const cleaned = raw
		.trim()
		.toLowerCase()
		.replaceAll(/[^a-z0-9-]+/gu, "-")
		.replaceAll(/-+/gu, "-")
		.replaceAll(/^-|-$/gu, "")
	return isSkillName(cleaned) ? cleaned : "skill"
}

const isHtmlContentType = (contentType: string | undefined): boolean =>
	contentType !== undefined && /(?:text\/html|application\/xhtml\+xml)/iu.test(contentType)

const mountDeepSeekNativeTools = async (
	host: Context,
	config: DeepSeekNativeToolsConfig,
	options: { readonly hasAttachments: boolean },
): Promise<{ readonly nativeToolNames: ReadonlySet<string> }> => {
	const cwd = normalizePosixPath(config.cwd ?? config.fs?.root ?? DEFAULT_CWD, "/")
	const registered = new Set<string>()
	const needsFsLayer =
		config.fs !== undefined || config.shell !== undefined || config.skills !== undefined

	if (needsFsLayer) {
		const backend = config.fs ?? createFallbackFs(cwd)
		host.plugin(
			class extends DurableFileSystem {
				constructor(ctx: Context) {
					super(ctx, backend, cwd)
				}
			},
		)
		await host.plugin(WorkingDirectoryService, { defaultDirectory: cwd })
	}

	if (config.fs !== undefined) {
		const fsTools = config.fsTools ?? {}
		const enableRead = fsTools.read ?? true
		const enableReadImage = fsTools.readImage ?? options.hasAttachments
		const enableWrite = fsTools.write ?? true
		const enableEdit = fsTools.edit ?? true
		const enableApplyPatch = fsTools.applyPatch ?? true
		const enableGlob = fsTools.glob ?? true
		const enableGrep = fsTools.grep ?? true

		await host.plugin(FsTool, {
			read: enableRead,
			readImage: enableReadImage,
			write: enableWrite,
			edit: enableEdit,
			applyPatch: enableApplyPatch,
		})
		if (enableRead) {
			registered.add("read")
		}
		if (enableReadImage && options.hasAttachments) {
			registered.add("read_image")
		}
		if (enableWrite) {
			registered.add("write")
		}
		if (enableEdit) {
			registered.add("edit")
		}
		if (enableApplyPatch) {
			registered.add("apply_patch")
		}

		registerFsSearchTools(host, { glob: enableGlob, grep: enableGrep }, registered)
	}

	if (config.shell !== undefined) {
		const shellBackend = config.shell
		host.plugin(
			class extends DurableShellEnv {
				constructor(ctx: Context) {
					super(ctx, cwd)
				}
			},
		)
		host.plugin(
			class extends DurableShellExecutor {
				constructor(ctx: Context) {
					super(ctx, shellBackend, cwd)
				}
			},
		)
		await host.plugin(BashTool, {
			enableRunInBackground: false,
			promoteOnTimeout: false,
		})
		registered.add("bash")
	}

	if (config.skills !== undefined) {
		const skillsBackend = config.skills
		await host.plugin(SkillRegistry)
		host.skills.registerProvider(() => ({
			name: "checkfu",
			list: async ({ signal }): Promise<ReadonlyArray<SkillCandidate>> => {
				const entries = await skillsBackend.list(signal)
				return entries.map((entry) => {
					const name = normalizeSkillName(entry.name)
					return {
						name,
						description: entry.description || name,
						...(entry.whenToUse === undefined ? {} : { whenToUse: entry.whenToUse }),
						...(entry.path === undefined ? {} : { path: entry.path }),
						invocation: { modelInvocable: true, userInvocable: true },
						source: "runtime",
						provider: "checkfu",
						rank: 200,
						locator: entry.name,
					}
				})
			},
			get: async (candidate, { signal }): Promise<SkillDefinition | undefined> => {
				const rawName = typeof candidate.locator === "string" ? candidate.locator : candidate.name
				const entry = await skillsBackend.get(rawName, signal)
				if (entry === undefined) {
					return undefined
				}
				return {
					name: candidate.name,
					description: entry.description || candidate.description,
					...(entry.whenToUse === undefined ? {} : { whenToUse: entry.whenToUse }),
					...(entry.path === undefined ? {} : { path: entry.path }),
					invocation: candidate.invocation,
					source: candidate.source,
					provider: candidate.provider,
					content: entry.content ?? "",
				}
			},
		}))
		await host.plugin(SkillTool)
		registered.add("skill")
	}

	if (config.todo !== undefined && config.todo !== false) {
		const allowParallelInProgress =
			typeof config.todo === "object" ? (config.todo.allowParallelInProgress ?? true) : true
		await host.plugin(TodoTool, { allowParallelInProgress })
		registered.add("todo_write")
	}

	if (
		config.web !== undefined &&
		(config.web.fetch !== undefined || config.web.search !== undefined)
	) {
		const webBackend = config.web
		await host.plugin(WebRuntime, {
			...(webBackend.search === undefined ? {} : { searchProvider: "checkfu-search" }),
			...(webBackend.fetch === undefined ? {} : { fetchProvider: "checkfu-fetch" }),
		})
		if (webBackend.fetch !== undefined) {
			const doFetch = webBackend.fetch
			host.web.registerFetchProvider({
				id: "checkfu-fetch",
				title: "Checkfu egress fetch",
				available: () => true,
				fetch: async (request, signal): Promise<WebFetchResult> => {
					const response = await doFetch({ url: request.url }, signal)
					const body: WebFetchBody = isHtmlContentType(response.contentType)
						? { kind: "html", content: response.body }
						: { kind: "text", content: response.body }
					return {
						url: response.url,
						statusCode: response.statusCode,
						body,
						truncated: response.truncated === true,
					}
				},
			})
		}
		if (webBackend.search !== undefined) {
			const doSearch = webBackend.search
			host.web.registerSearchProvider({
				id: "checkfu-search",
				title: "Checkfu web search",
				available: () => true,
				search: async (request, signal): Promise<WebSearchResult> => {
					const response = await doSearch(
						{
							query: request.query,
							...(request.maxResults === undefined ? {} : { maxResults: request.maxResults }),
						},
						signal,
					)
					return {
						...(response.content === undefined ? {} : { content: response.content }),
						sources: response.sources,
						truncated: false,
					}
				},
			})
		}
		await host.plugin(WebTool, {
			fetch: webBackend.fetch !== undefined,
			search: webBackend.search !== undefined,
		})
		if (webBackend.fetch !== undefined) {
			registered.add("web_fetch")
		}
		if (webBackend.search !== undefined) {
			registered.add("web_search")
		}
	}

	return { nativeToolNames: registered }
}

const isCordisContext = (value: unknown): value is Context =>
	typeof value === "object" &&
	value !== null &&
	"plugin" in value &&
	typeof value.plugin === "function"

export const createDeepSeekNativeTools = (
	config: DeepSeekNativeToolsConfig,
): DeepSeekNativeToolsPlugin => ({
	mount: (host, options) => {
		if (!isCordisContext(host)) {
			throw new TypeError("DeepSeek native tools mount only on a DeepSeek engine host.")
		}
		return mountDeepSeekNativeTools(host, config, options)
	},
	...(config.onNativeToolCall === undefined ? {} : { onNativeToolCall: config.onNativeToolCall }),
})
