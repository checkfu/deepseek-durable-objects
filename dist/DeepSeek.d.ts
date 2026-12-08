import { DeepSeekImageAdmissionError } from "./Types.ts";
import type { DeepSeekAlarmFreeSessionOptions, DeepSeekSessionOptions, DeepSeekTurn, DeepSeekTurnOutcome } from "./Types.ts";
export type { StreamChunk } from "./StreamChunk.ts";
export { DeepSeekImageAdmissionError };
export type { DeepSeekStorage } from "./Storage.ts";
export type { DeepSeekAlarmFreeSessionOptions, DeepSeekFailure, DeepSeekImageInput, DeepSeekImagesBinding, DeepSeekNativeToolEvent, DeepSeekNativeToolsPlugin, DeepSeekReasoningEffort, DeepSeekRequestObserver, DeepSeekSessionOptions, DeepSeekTool, DeepSeekToolCall, DeepSeekToolOutcome, DeepSeekTurn, DeepSeekTurnOutcome, Usage, } from "./Types.ts";
export declare class DeepSeekBusy extends Error {
    readonly name = "DeepSeekBusy";
    constructor();
}
export declare const openDeepSeekSession: <Request extends DeepSeekTurn, Action extends object>(options: DeepSeekSessionOptions<Request, Action> | DeepSeekAlarmFreeSessionOptions<Request, Action>) => Promise<{
    submit: (request: Request, callerSignal: AbortSignal) => Promise<void>;
    settle: (request: Request, signal: AbortSignal) => Promise<DeepSeekTurnOutcome<Action> | null>;
    cancel: (operationId: string) => Promise<boolean>;
    abort: (operationId: string) => Promise<boolean>;
}>;
