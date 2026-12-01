import type { Session, SessionEvent } from "@deepseek-ai/dsh-session";
import type { DeepSeekToolCall } from "./Types.ts";
export interface ParkedTools<Action> {
    readonly start: number;
    readonly tools: ReadonlyArray<{
        readonly call: DeepSeekToolCall;
        readonly action: Action | null;
    }>;
}
export declare const parkedModelCalls: <Action>(events: ReadonlyArray<SessionEvent>, parked: ParkedTools<Action>) => ReadonlyArray<SessionEvent<"tool/call">>;
export declare const applyToolResult: (session: Session, events: ReadonlyArray<SessionEvent>, modelCall: SessionEvent<"tool/call">, result: {
    readonly text: string;
    readonly isError: boolean;
}) => void;
