import {
  openDeepSeekSession,
  type DeepSeekStorage,
  type DeepSeekTurn,
  type StreamChunk,
} from "@checkfu/deepseek-durable-objects";
import { openDeepSeekSession as engine } from "@checkfu/deepseek-durable-objects/engine";
import { withDeepSeekDispatch } from "@checkfu/deepseek-durable-objects/transport";
import { deepSeekWorkerdBuild } from "@checkfu/deepseek-durable-objects/workerd";

const start: typeof openDeepSeekSession = engine;
const usage = (frame: Extract<StreamChunk, { type: "usage" }>) => frame.usage.outputTokens;
const text = (frame: Extract<StreamChunk, { type: "text-delta" }>) => frame.text;
const open = (storage: DeepSeekStorage, first: DeepSeekTurn) => start({
  storage,
  sessionId: "example",
  first,
  tools: { list: async () => [], call: async () => ({ kind: "result", text: "", isError: false }) },
  apiKey: null,
  baseUrl: null,
});

export { deepSeekWorkerdBuild, open, text, usage, withDeepSeekDispatch };
