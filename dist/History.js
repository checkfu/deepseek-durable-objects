import { createSystemMessage } from "@deepseek-ai/dsh-llm";
export const latestSegment = (operation) => typeof operation === "number" ? operation : (operation.continuations?.at(-1) ?? operation);
export const operationStart = (operation) => typeof operation === "number" ? operation : operation.start;
export const segmentEvents = (events, offset, operation) => {
    const start = operationStart(operation) - offset;
    const messageId = typeof operation === "number" ? undefined : operation.messageId;
    // Outcome replacements are appended before the continuation wakes the loop.
    // Keep those rows even when a cancelled continuation has no native input.
    let nativeStart = start;
    let started = false;
    for (let index = start; index < events.length; index++) {
        const event = events[index];
        if (event === undefined) {
            return [];
        }
        if (event.type === "turn/end") {
            return events.slice(start, index + 1);
        }
        if (event.type === "turn/start") {
            if (started) {
                return events.slice(start, index);
            }
            nativeStart = index;
            started = true;
        }
        if (messageId !== undefined &&
            event.type === "user/message" &&
            event.data.source.kind === "user" &&
            event.data.id !== messageId) {
            // A later turn can reuse the log offset of an operation whose first write failed.
            return events.slice(start, nativeStart);
        }
    }
    return events.slice(start);
};
const operationEvents = (events, offset, operation) => {
    const first = segmentEvents(events, offset, operation);
    return typeof operation === "number"
        ? first
        : [
            ...first,
            ...(operation.continuations ?? []).flatMap((segment) => segmentEvents(events, offset, segment)),
        ];
};
/** Shadow unpublished turns in DSH's model projection while retaining their log. */
export const omitUnpublishedTurns = (session, events, offset, operations) => {
    const omitted = new Map();
    for (const operation of operations) {
        const owned = operationEvents(events, offset, operation);
        const step = owned.find((event) => event.type === "step/start");
        if (step === undefined) {
            continue;
        }
        for (const event of owned) {
            if (event.surfaceOp !== undefined && session.deriveEventMessage(event) !== null) {
                omitted.set(event.seq, step.data);
            }
        }
    }
    if (omitted.size === 0) {
        return;
    }
    const nodes = [...session.surface.nodes];
    let group;
    const replace = () => {
        if (group === undefined) {
            return;
        }
        const { step, start, nodes } = group;
        // DSH projects an empty system message to no model input. The logged
        // replacement also invalidates the upstream request series.
        session.append("system/message", { ...step, message: createSystemMessage("") }, {
            surfaceOp: { op: "replace", startSeq: start, endSeq: nodes.at(-1) ?? start },
            sourceEventSeqs: nodes,
        });
        group = undefined;
    };
    for (const [index, seq] of nodes.entries()) {
        const step = omitted.get(seq);
        if (step === undefined) {
            replace();
            continue;
        }
        group ??= { step, start: seq, nodes: [] };
        group.nodes.push(seq);
        // The protected system prompt at the head permits only a single-node edit.
        if (index === 0) {
            replace();
        }
    }
    replace();
};
