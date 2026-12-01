import type { MessageId } from "@deepseek-ai/dsh-llm";
import type { Session, SessionEvent } from "@deepseek-ai/dsh-session";
export interface DeepSeekSegment {
    readonly start: number;
    readonly messageId: MessageId;
    readonly preparing?: true;
}
export type DeepSeekOperation = number | (DeepSeekSegment & {
    readonly continuations?: ReadonlyArray<DeepSeekSegment>;
});
export declare const latestSegment: (operation: DeepSeekOperation) => number | DeepSeekSegment;
export declare const operationStart: (operation: DeepSeekOperation) => number;
export declare const segmentEvents: (events: ReadonlyArray<SessionEvent>, offset: number, operation: number | DeepSeekSegment) => ReadonlyArray<SessionEvent>;
/** Shadow unpublished turns in DSH's model projection while retaining their log. */
export declare const omitUnpublishedTurns: (session: Session, events: ReadonlyArray<SessionEvent>, offset: number, operations: ReadonlyArray<DeepSeekOperation>) => void;
