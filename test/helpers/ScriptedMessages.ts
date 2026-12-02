type Answer = ({ text: string } | { tool: string }) & {
  refusal?: "complete" | "incomplete" | undefined;
};

export const scriptedMessage = (request: number, answer: Answer): Response => {
  const { refusal } = answer;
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
    {
      type: "content_block_start",
      index: 0,
      content_block:
        "tool" in answer
          ? { type: "tool_use", id: "toolu_confirmation", name: answer.tool, input: {} }
          : { type: "text", text: "" },
    },
    {
      type: "content_block_delta",
      index: 0,
      delta:
        "tool" in answer
          ? { type: "input_json_delta", partial_json: "{}" }
          : { type: "text_delta", text: answer.text },
    },
    { type: "content_block_stop", index: 0 },
    {
      type: "message_delta",
      delta:
        refusal === undefined
          ? { stop_reason: "tool" in answer ? "tool_use" : "end_turn" }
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
