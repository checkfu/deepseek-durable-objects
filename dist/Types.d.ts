import type { StreamChunk } from "./StreamChunk.ts";
import type { JsonObject } from "./Json.ts";
import type { DeepSeekStorage } from "./Storage.ts";
import type { DeepSeekDispatch } from "./WorkerdTransport.ts";
export interface DeepSeekNativeToolEvent {
    readonly callId: string;
    readonly name: string;
    readonly arguments: JsonObject;
    readonly output: string;
    readonly isError: boolean;
}
export interface DeepSeekNativeToolsPlugin {
    readonly mount: (host: unknown, options: {
        readonly hasAttachments: boolean;
    }) => Promise<{
        readonly nativeToolNames: ReadonlySet<string>;
    }>;
    readonly onNativeToolCall?: (event: DeepSeekNativeToolEvent) => void | Promise<void>;
}
export declare const deepSeekImageMediaTypes: readonly ["image/png", "image/jpeg", "image/webp", "image/gif"];
export interface DeepSeekImageInput {
    readonly media_type: (typeof deepSeekImageMediaTypes)[number];
    readonly data: string;
}
/** An image was refused before a model request was submitted. */
export declare class DeepSeekImageAdmissionError extends Error {
    readonly name = "DeepSeekImageAdmissionError";
    readonly code: "invalid_image" | "image_preparation_failed";
    constructor(code: DeepSeekImageAdmissionError["code"], message: string);
}
/** The byte-only Cloudflare Images binding used to prepare JPEG input for DeepSeek. */
export interface DeepSeekImagesBinding {
    info(stream: ReadableStream<Uint8Array>): Promise<{
        readonly format: string;
        readonly width?: number;
        readonly height?: number;
    }>;
    input(stream: ReadableStream<Uint8Array>): {
        transform(options: {
            readonly width: number;
            readonly height: number;
            readonly fit: "scale-down";
            readonly background: string;
        }): {
            output(options: {
                readonly format: "image/jpeg";
                readonly anim: false;
            }): Promise<{
                response(): Response;
            }>;
        };
    };
}
export type DeepSeekReasoningEffort = "low" | "high" | "max";
export interface DeepSeekTurn {
    readonly operationId: string;
    readonly provider: string;
    readonly modelId: string;
    readonly system: string | null;
    readonly systemContext?: string;
    readonly reasoningEffort?: DeepSeekReasoningEffort;
    readonly text: string;
    readonly images?: ReadonlyArray<DeepSeekImageInput>;
    readonly unpublishedOperationIds: ReadonlyArray<string>;
}
interface TranscriptTurn {
    readonly turn: number;
    readonly user: string;
    readonly assistant: string;
}
export interface DeepSeekTool {
    readonly name: string;
    readonly description: string;
    readonly parameters: unknown;
    /** Opt in only for tools that can run alongside siblings and never pause for approval. */
    readonly parallel?: true;
}
export interface DeepSeekToolCall {
    readonly id: string;
    readonly name: string;
    readonly arguments: JsonObject;
}
export type DeepSeekToolOutcome<Action> = {
    readonly kind: "result";
    readonly text: string;
    readonly isError: boolean;
    /** Inline media for a vision route with an Images binding. */
    readonly images?: ReadonlyArray<DeepSeekImageInput>;
} | {
    readonly kind: "paused";
    readonly action: Action;
};
interface Preview {
    readonly text: (part: number, delta: string) => void;
    readonly thinking: () => void;
}
export interface Usage {
    readonly input_tokens: number;
    readonly output_tokens: number;
    readonly cache_read_input_tokens: number;
    readonly cache_creation_input_tokens: number;
}
export interface DeepSeekFailure {
    readonly code: string;
    readonly message: string;
    readonly status?: number;
}
export type DeepSeekTurnOutcome<Action> = {
    readonly kind: "finished";
    readonly text: string;
    /** Reasoning returned by the provider for this operation, when requested. */
    readonly reasoningText?: string;
    readonly startedAt?: number;
    readonly outputLimited: boolean;
    readonly usage: Usage;
    readonly totalUsage: Usage;
} | {
    readonly kind: "refused";
    readonly text: string;
    readonly usage: Usage;
    readonly totalUsage: Usage;
} | {
    readonly kind: "paused";
    readonly calls: ReadonlyArray<Action>;
    readonly usage: Usage;
    readonly totalUsage: Usage;
} | {
    readonly kind: "failed";
    readonly usage?: Usage;
    readonly totalUsage: Usage;
    readonly error: DeepSeekFailure;
} | {
    readonly kind: "interrupted";
    readonly cause: "aborted" | "restarted" | "cancelled";
    readonly partialText?: string;
} | {
    readonly kind: "missing-credentials";
};
export interface DeepSeekRequestObserver {
    /** Wrap each individual HTTP attempt, including provider SDK retries. */
    readonly dispatch: DeepSeekDispatch;
    readonly onChunk: (chunk: StreamChunk) => Promise<void>;
    readonly close: () => Promise<void>;
}
interface DeepSeekSessionConfiguration<Request extends DeepSeekTurn, Action extends object> {
    readonly sessionId: string;
    readonly first: Request;
    readonly model?: string;
    readonly provider?: string;
    readonly system?: string | null;
    readonly maxTokens?: number;
    readonly contextWindow?: number;
    /** Enable byte-based image input for a vision model. */
    readonly imagesBinding?: DeepSeekImagesBinding;
    /** Maximum images accepted in one submitted turn. Defaults to eight. */
    readonly maxInputImages?: number;
    /** Maximum number of retained images sent in one model request. */
    readonly maxRetainedImages?: number;
    /** Include provider reasoning in a finished result. Defaults to false. */
    readonly includeReasoning?: boolean;
    readonly whenParked?: "bypass" | "reject";
    readonly publishedSeed?: ReadonlyArray<TranscriptTurn>;
    readonly systemInstructions?: string;
    readonly waitingForTool?: string;
    /** Optional native DeepSeek tool bundle created via `@checkfu/deepseek-durable-objects/native-tools`. */
    readonly nativeTools?: DeepSeekNativeToolsPlugin;
    readonly tools: {
        readonly list: (request: Request, signal: AbortSignal) => Promise<ReadonlyArray<DeepSeekTool>>;
        readonly call: (request: Request, call: DeepSeekToolCall, signal: AbortSignal, context: {
            readonly sequence: number;
        }) => Promise<DeepSeekToolOutcome<Action>>;
        /** Resolve an interrupted call from the host's durable receipt without executing the tool. */
        readonly recover?: (request: Request, call: DeepSeekToolCall, signal: AbortSignal, context: {
            readonly sequence: number;
        }) => Promise<Extract<DeepSeekToolOutcome<Action>, {
            kind: "result";
        }> | undefined>;
    };
    readonly startPreview?: (operationId: string, timestamp: number) => Preview | undefined;
    readonly apiKey: string | null;
    /** Reasoning effort for this runtime. Omit it to use the provider default. */
    readonly reasoningEffort?: DeepSeekReasoningEffort;
    /** The built-in provider endpoint when null. Custom providers require an explicit base URL. */
    readonly baseUrl: string | null;
    /** Optional upstream transport. The runtime owns request scoping and redirect handling. */
    readonly fetchUpstream?: typeof fetch;
    /** Prepare per-stream accounting with one active ownership check per turn. */
    readonly modelRequests?: (request: Request, active: () => boolean) => () => DeepSeekRequestObserver;
    /** @deprecated Use modelRequests, which takes precedence when both hooks are supplied. */
    readonly recordRequests?: (request: Request, active: () => boolean) => (source: AsyncIterable<StreamChunk>) => AsyncIterable<StreamChunk>;
}
export interface DeepSeekSessionOptions<Request extends DeepSeekTurn, Action extends object> extends DeepSeekSessionConfiguration<Request, Action> {
    readonly recoveryAlarm?: true;
    readonly operationNamespace?: never;
    readonly storage: DeepSeekStorage;
}
/** Disable the engine alarm when the host already owns recovery, such as a Lifecycle capability. */
export interface DeepSeekAlarmFreeSessionOptions<Request extends DeepSeekTurn, Action extends object> extends DeepSeekSessionConfiguration<Request, Action> {
    readonly recoveryAlarm: false;
    /** Isolate stored sessions by this namespace and sessionId. Keep both stable when reopening. */
    readonly operationNamespace?: string;
    readonly storage: Omit<DeepSeekStorage, "setAlarm">;
}
export {};
