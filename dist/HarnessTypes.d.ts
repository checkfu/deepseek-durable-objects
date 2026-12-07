import type { HarnessInput, HarnessSession, OperationResult, Receipt, SubmitOptions, ToolAnswer } from "agents/experimental/channels";
import type { DeepSeekFailure, Usage } from "./Types.ts";
import type { JsonObject } from "./Json.ts";
export interface DeepSeekHarnessTool {
    readonly description: string;
    readonly inputSchema: JsonObject;
    readonly needsApproval?: boolean | ((input: JsonObject) => boolean | Promise<boolean>);
    readonly replay?: "safe" | "unsafe";
    /** Allow concurrent calls for tools that don't change shared state. A tool that can require approval stays serial. */
    readonly parallel?: true;
    readonly execute: (input: JsonObject, context: {
        readonly toolCallId: string;
        readonly signal: AbortSignal;
    }) => unknown | Promise<unknown>;
}
export interface DeepSeekHarnessOptions {
    readonly apiKey: string | null;
    readonly model: string;
    readonly provider?: "deepseek" | "openrouter";
    readonly baseUrl?: string;
    readonly system?: string;
    readonly reasoningEffort?: "low" | "high" | "max";
    readonly maxTokens?: number;
    readonly turnTimeoutMs?: number;
    readonly busy?: "queue" | "reject";
    readonly tools?: Readonly<Record<string, DeepSeekHarnessTool>>;
    readonly fetchUpstream?: typeof fetch;
}
export interface DeepSeekApproval {
    readonly approvalId: string;
    readonly toolCallId: string;
    readonly toolName: string;
    readonly input: JsonObject;
}
export type DeepSeekOperationResult = OperationResult & {
    readonly usage?: Usage;
    readonly approvals?: readonly DeepSeekApproval[];
    readonly error?: DeepSeekFailure;
    readonly cause?: "aborted" | "restarted" | "cancelled";
    readonly text?: string;
};
export interface DeepSeekHarnessSession extends HarnessSession {
    submit(input: string | HarnessInput | ToolAnswer, options?: SubmitOptions): Promise<Receipt>;
    wait(operationId: string, signal?: AbortSignal): Promise<DeepSeekOperationResult>;
    pendingApprovals(): Promise<readonly DeepSeekApproval[]>;
}
export declare class DeepSeekHarnessBusy extends Error {
    readonly name = "DeepSeekHarnessBusy";
}
export declare class DeepSeekHarnessNotSupported extends Error {
    readonly name = "DeepSeekHarnessNotSupported";
}
