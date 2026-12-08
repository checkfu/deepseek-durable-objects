import { createSystemMessage, createToolResultMessage } from "@deepseek-ai/dsh-llm";
import type { ImageBlock } from "@deepseek-ai/dsh-llm";
import type { Session, SessionEvent } from "@deepseek-ai/dsh-session";
import { TOOL_OUTCOME_UNKNOWN } from "@deepseek-ai/dsh-session";
import type { DeepSeekToolCall } from "./Types.ts";

export interface ParkedToolResult {
  readonly kind: "result";
  readonly text: string;
  readonly isError: boolean;
  readonly imageBlocks?: ReadonlyArray<ImageBlock>;
}

export interface ParkedTools<Action> {
  readonly start: number;
  readonly cancelledTools?: ParkedTools<Action>["tools"];
  readonly tools: ReadonlyArray<{
    readonly call: DeepSeekToolCall;
    readonly sequence?: number;
    readonly action: Action | null;
    readonly outcome?: ParkedToolResult;
  }>;
}

export const parkedModelCalls = <Action>(
  events: ReadonlyArray<SessionEvent>,
  parked: ParkedTools<Action>,
): ReadonlyArray<SessionEvent<"tool/call">> =>
  parked.tools.map(({ call, sequence }) => {
    const modelCall = events.findLast(
      (event) =>
        event.seq >= parked.start &&
        event.type === "tool/call" &&
        (sequence === undefined || event.seq === sequence) &&
        event.data.callId === call.id &&
        event.data.name === call.name,
    );
    if (modelCall?.type !== "tool/call") {
      throw new Error("A parked DeepSeek tool has no durable model call.");
    }
    return modelCall;
  });

export const interruptedModelCalls = (
  events: ReadonlyArray<SessionEvent>,
): ReadonlyArray<SessionEvent<"tool/call">> => {
  const end = events.at(-1);
  const start = events.findLast((event) => event.type === "step/start");
  if (end?.type !== "turn/end" || end.data.reason.kind !== "interrupted" || start === undefined) return [];
  const calls = new Map(events.flatMap((event) =>
    event.type === "tool/call" && event.seq > start.seq
      ? [[event.seq, event] as const]
      : []));
  const pending: SessionEvent<"tool/call">[] = [];
  for (const event of events) {
    if (event.type !== "tool/result" || event.data.error?.code !== TOOL_OUTCOME_UNKNOWN) continue;
    const source = event.sourceEventSeqs;
    const call = source?.length === 1 ? calls.get(source[0]!) : undefined;
    if (call === undefined || call.data.callId !== event.data.message.toolCallId ||
        call.data.turn !== event.data.turn || call.data.step !== event.data.step) return [];
    pending.push(call);
    calls.delete(call.seq);
  }
  return pending;
};

export const applyToolResult = (
  session: Session,
  events: ReadonlyArray<SessionEvent>,
  modelCall: SessionEvent<"tool/call">,
  result: Pick<ParkedToolResult, "text" | "isError" | "imageBlocks">,
): void => {
  const slots = events.filter(
    (event) =>
      event.type === "tool/result" &&
      event.data.message.toolCallId === modelCall.data.callId &&
      event.sourceEventSeqs?.includes(modelCall.seq) === true,
  );
  if (
    slots.some((event) => {
      const meta = event.type === "tool/result" ? event.data.meta : undefined;
      return (
        typeof meta === "object" &&
        meta !== null &&
        "checkfu_parked_result" in meta &&
        meta.checkfu_parked_result === true
      );
    })
  ) {
    return;
  }
  const placeholder = slots.find((event) => session.surface.nodes.includes(event.seq));
  const { turn, step, callId } = modelCall.data;
  if (placeholder !== undefined) {
    // A native tool-result rewrite preserves the original error flag. Shadow
    // the placeholder and append the actual grouped result with its own flag.
    session.append(
      "system/message",
      { turn, step, message: createSystemMessage("") },
      {
        surfaceOp: { op: "replace", startSeq: placeholder.seq, endSeq: placeholder.seq },
        sourceEventSeqs: [placeholder.seq],
      },
    );
  }
  session.append(
    "tool/result",
    {
      turn,
      step,
      message: createToolResultMessage({
        callId,
        content: [{ type: "text", text: result.text }, ...result.imageBlocks ?? []],
        isError: result.isError,
      }),
      meta: { checkfu_parked_result: true },
    },
    { surfaceOp: "append", sourceEventSeqs: [modelCall.seq] },
  );
};
