import { LifecycleCapability } from "agents/lifecycle";
import type { LifecycleJobContext, LifecycleJobOutcome, MemoryLimitContext } from "agents/lifecycle";
import type { AgentHarness, HarnessInput, OperationStatus, Receipt, SessionWatch, SubmitOptions, ToolAnswer } from "agents/experimental/channels";
import type { DeepSeekApproval, DeepSeekHarnessOptions, DeepSeekHarnessSession, DeepSeekOperationResult } from "./HarnessTypes.ts";
/** One Lifecycle capability hosts the default and named sessions in this Durable Object. */
export declare class DeepSeekHarness extends LifecycleCapability implements AgentHarness, DeepSeekHarnessSession {
    #private;
    readonly id = "";
    constructor(options: DeepSeekHarnessOptions);
    readonly sessions: {
        create: () => Promise<DeepSeekHarnessSession>;
        fork: (from: string) => Promise<DeepSeekHarnessSession>;
        list: () => Promise<{
            id: string;
            busy: boolean;
            parent?: string;
        }[]>;
    };
    session(id?: string): DeepSeekHarnessSession;
    onStart(): void;
    onJob(context: LifecycleJobContext): LifecycleJobOutcome | void;
    onJobError(context: LifecycleJobContext): LifecycleJobOutcome | void;
    onMemoryLimit(context: MemoryLimitContext): void;
    submit(input: string | HarnessInput | ToolAnswer, options?: SubmitOptions): Promise<Receipt>;
    wait(operationId: string, signal?: AbortSignal): Promise<DeepSeekOperationResult>;
    prompt(input: string | HarnessInput, options?: SubmitOptions): Promise<DeepSeekOperationResult>;
    pending(): Promise<OperationStatus[]>;
    pendingApprovals(): Promise<readonly DeepSeekApproval[]>;
    busy(): Promise<boolean>;
    abort(operationId?: string): Promise<boolean>;
    reset(handoff?: string): Promise<void>;
    watch(): Promise<SessionWatch>;
}
