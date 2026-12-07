type Tool = { id: string; name: string };
type Answer = ({ text: string } | { tool: string } | { tools: ReadonlyArray<Tool> }) & {
  refusal?: "complete" | "incomplete" | undefined;
  reasoning?: string;
};

export const scriptedMessage = (request: number, answer: Answer): Response => {
  const { refusal, reasoning } = answer;
  const tools = "tools" in answer ? answer.tools
    : "tool" in answer ? [{ id: "toolu_confirmation", name: answer.tool }] : [];
  const content = "text" in answer
    ? [{ start: { type: "text", text: "" }, delta: { type: "text_delta", text: answer.text } }]
    : tools.map(({ id, name }) => ({
      start: { type: "tool_use", id, name, input: {} },
      delta: { type: "input_json_delta", partial_json: "{}" },
    }));
  const blocks = reasoning === undefined ? content : [
    { start: { type: "thinking", thinking: "" }, delta: { type: "thinking_delta", thinking: reasoning } },
    ...content,
  ];
  const frames = [
    {
      type: "message_start",
      message: {
        id: `msg_${request}`,
        type: "message",
        role: "assistant",
        model: "deepseek-flash",
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: 19, output_tokens: 0 },
      },
    },
    ...blocks.flatMap(({ start, delta }, index) => [
      { type: "content_block_start", index, content_block: start },
      { type: "content_block_delta", index, delta },
      { type: "content_block_stop", index },
    ]),
    {
      type: "message_delta",
      delta:
        refusal === undefined
          ? { stop_reason: tools.length > 0 ? "tool_use" : "end_turn" }
          : {
              stop_reason: "refusal",
              stop_details: {
                type: "refusal",
                category: null,
                explanation: "Untrusted provider explanation.",
              },
            },
      usage:
        refusal === undefined
          ? { output_tokens: 7 }
          : {
              input_tokens: 23,
              output_tokens: 7,
              cache_read_input_tokens: 3,
              cache_creation_input_tokens: 0,
            },
    },
    { type: "message_stop" },
  ];
  if (refusal === "incomplete") {
    frames.pop();
  }
  return new Response(
    frames.map((frame) => `event: ${frame.type}\ndata: ${JSON.stringify(frame)}\n\n`).join(""),
    { headers: { "content-type": "text/event-stream" } },
  );
};
