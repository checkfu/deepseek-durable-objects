import type { DeepSeekNativeToolEvent, DeepSeekNativeToolsPlugin } from "./Types.ts";
export interface DeepSeekNativeFsEntry {
    readonly name: string;
    readonly type: "file" | "directory" | "other";
    readonly size?: number;
    readonly version?: string;
}
export interface DeepSeekNativeFsStat {
    readonly type: "file" | "directory" | "symlink" | "other";
    readonly size?: number;
    readonly version?: string;
}
export interface DeepSeekNativeFs {
    readonly root?: string;
    readonly stat: (path: string, signal?: AbortSignal) => Promise<DeepSeekNativeFsStat | undefined>;
    readonly lstat?: (path: string, signal?: AbortSignal) => Promise<DeepSeekNativeFsStat | undefined>;
    readonly readBytes: (path: string, signal?: AbortSignal) => Promise<Uint8Array>;
    readonly writeBytes: (path: string, content: Uint8Array, signal?: AbortSignal) => Promise<void>;
    readonly deleteFile: (path: string, signal?: AbortSignal) => Promise<void>;
    readonly listDir: (path: string, signal?: AbortSignal) => Promise<ReadonlyArray<DeepSeekNativeFsEntry>>;
}
export interface DeepSeekNativeShellResult {
    readonly exitCode: number | null;
    readonly stdout: string;
    readonly stderr: string;
    readonly timedOut?: boolean;
    readonly aborted?: boolean;
}
export interface DeepSeekNativeShell {
    readonly defaultTimeoutMs?: number;
    readonly maxTimeoutMs?: number;
    readonly exec: (request: {
        readonly command: string;
        readonly cwd: string;
        readonly timeoutMs: number;
        readonly env?: Readonly<Record<string, string>>;
        readonly stdin?: string;
        readonly signal?: AbortSignal;
    }) => Promise<DeepSeekNativeShellResult>;
}
export interface DeepSeekNativeSkillEntry {
    readonly name: string;
    readonly description: string;
    readonly whenToUse?: string;
    readonly path?: string;
    readonly content?: string;
}
export interface DeepSeekNativeSkills {
    readonly list: (signal?: AbortSignal) => Promise<ReadonlyArray<DeepSeekNativeSkillEntry>>;
    readonly get: (name: string, signal?: AbortSignal) => Promise<DeepSeekNativeSkillEntry | undefined>;
}
export interface DeepSeekNativeWeb {
    readonly fetch?: (request: {
        readonly url: string;
    }, signal?: AbortSignal) => Promise<{
        readonly url: string;
        readonly statusCode: number;
        readonly contentType?: string;
        readonly body: string;
        readonly truncated?: boolean;
    }>;
    readonly search?: (request: {
        readonly query: string;
        readonly maxResults?: number;
    }, signal?: AbortSignal) => Promise<{
        readonly content?: string;
        readonly sources: ReadonlyArray<{
            readonly url: string;
            readonly title?: string;
            readonly snippet?: string;
            readonly summary?: string;
            readonly publishedAt?: string;
        }>;
    }>;
}
export interface DeepSeekNativeToolsConfig {
    readonly cwd?: string;
    readonly fs?: DeepSeekNativeFs;
    readonly fsTools?: {
        readonly read?: boolean;
        readonly readImage?: boolean;
        readonly write?: boolean;
        readonly edit?: boolean;
        readonly applyPatch?: boolean;
        readonly glob?: boolean;
        readonly grep?: boolean;
    };
    readonly shell?: DeepSeekNativeShell;
    readonly skills?: DeepSeekNativeSkills;
    readonly todo?: boolean | {
        readonly allowParallelInProgress?: boolean;
    };
    readonly web?: DeepSeekNativeWeb;
    /** Optional observer invoked when a native tool finishes so hosts can emit observed tool events. */
    readonly onNativeToolCall?: (event: DeepSeekNativeToolEvent) => void | Promise<void>;
}
export declare const normalizePosixPath: (input: string, base: string) => string;
export declare const createDeepSeekNativeTools: (config: DeepSeekNativeToolsConfig) => DeepSeekNativeToolsPlugin;
