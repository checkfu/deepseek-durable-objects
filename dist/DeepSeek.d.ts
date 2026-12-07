import type { DeepSeekSessionOptions, DeepSeekTurn, DeepSeekTurnOutcome } from "./Types.ts";
export type { StreamChunk } from "./StreamChunk.ts";
export type { DeepSeekStorage } from "./Storage.ts";
export type { DeepSeekFailure, DeepSeekRequestObserver, DeepSeekSessionOptions, DeepSeekTool, DeepSeekToolCall, DeepSeekToolOutcome, DeepSeekTurn, DeepSeekTurnOutcome, Usage } from "./Types.ts";
export declare const openDeepSeekSession: <Request extends DeepSeekTurn, Action extends object>(options: DeepSeekSessionOptions<Request, Action>) => Promise<{
    submit: (request: Request, signal: AbortSignal) => Promise<void>;
    settle: (request: Request, signal: AbortSignal) => Promise<DeepSeekTurnOutcome<Action> | null>;
    abort: (operationId: string) => Promise<boolean>;
}>;
