/** Provider-neutral stream frames delivered to request observers. */
export type StreamChunk = {
    type: "block-start";
    index: number;
    blockType: ContentBlock["type"];
} | {
    type: "text-delta";
    index: number;
    text: string;
} | {
    type: "reasoning-delta";
    index: number;
    text: string;
} | {
    type: "tool-call-delta";
    index: number;
    id: string;
    name?: string;
    argumentsDelta: string;
} | {
    type: "block-end";
    index: number;
    block: ContentBlock;
} | {
    type: "usage";
    usage: TokenUsage;
} | {
    type: "finish";
    reason: FinishReason;
    replayState?: {
        response: unknown;
        blocks?: ReadonlyArray<unknown>;
    };
};
interface TokenUsage {
    inputTokens: number;
    outputTokens: number;
    totalTokens?: number;
    cacheReadTokens?: number;
    cacheWriteTokens?: number;
    reasoningTokens?: number;
}
interface FileAttachment {
    attachmentId: string;
    name: string;
    bytes: number;
}
interface ImageAttachment extends Omit<FileAttachment, "name"> {
    name?: string;
    mediaType: "image/png" | "image/jpeg" | "image/webp" | "image/gif";
    width: number;
    height: number;
    originalDimensions?: {
        width: number;
        height: number;
    };
}
type ContentBlock = {
    type: "text";
    text: string;
} | {
    type: "reasoning";
    text: string;
} | {
    type: "image";
    attachment: ImageAttachment;
    offloaded?: true;
} | {
    type: "file";
    attachment: FileAttachment;
} | {
    type: "tool-call";
    id: string;
    name: string;
    arguments: string;
} | {
    type: "tool-addition";
    toolName: string;
    tool?: never;
} | {
    type: "tool-removal";
    toolName: string;
};
interface LlmFailure {
    readonly message: string;
    readonly code: string;
    readonly status?: number;
    readonly requestId?: string;
    readonly providerRetryAfterMs?: number;
    readonly offloadImages?: number;
}
type FinishReason = {
    kind: "stop";
} | {
    kind: "tool-calls";
} | {
    kind: "max-tokens";
} | {
    kind: "aborted";
    failure: LlmFailure;
} | {
    kind: "error";
    failure: LlmFailure;
};
export {};
