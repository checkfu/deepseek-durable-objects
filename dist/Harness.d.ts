import { LifecycleCapability } from "agents/lifecycle";
import type { LifecycleJobContext, LifecycleJobOutcome, MemoryLimitContext } from "agents/lifecycle";
import type { AgentHarness, HarnessInput, OperationStatus, Receipt, SessionWatch, SubmitOptions, ToolAnswer } from "agents/experimental/channels";
import type { DeepSeekApproval, DeepSeekHarnessOptions, DeepSeekHarnessSession, DeepSeekOperationResult } from "./HarnessTypes.ts";
export declare class DeepSeekHarness extends LifecycleCapability implements AgentHarness, DeepSeekHarnessSession {
    #private;
    readonly id = "";
    readonly sessions: {
        create: () => Promise<DeepSeekHarnessSession>;
        fork: () => Promise<DeepSeekHarnessSession>;
        list: () => Promise<{
            id: string;
            busy: boolean;
        }[]>;
    };
    constructor(options: DeepSeekHarnessOptions);
    session(id?: string): DeepSeekHarnessSession;
    onStart(): void;
    submit(input: string | HarnessInput | ToolAnswer, options?: SubmitOptions): Promise<Receipt>;
    wait(id: string, signal?: AbortSignal): Promise<DeepSeekOperationResult>;
    prompt(input: string | HarnessInput, options?: SubmitOptions): Promise<DeepSeekOperationResult>;
    pending(): Promise<OperationStatus[]>;
    pendingApprovals(): Promise<readonly DeepSeekApproval[]>;
    busy(): Promise<boolean>;
    onJob({ job }: LifecycleJobContext): LifecycleJobOutcome | void;
    onJobError({ job }: LifecycleJobContext): LifecycleJobOutcome | void;
    onMemoryLimit(context: MemoryLimitContext): void;
    abort(operationId?: string): Promise<boolean>;
    reset(handoff?: string): Promise<void>;
    watch(): Promise<SessionWatch>;
}
