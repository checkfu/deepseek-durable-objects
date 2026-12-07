import {
  openDeepSeekSession,
  type DeepSeekAlarmFreeSessionOptions,
  type DeepSeekSessionOptions,
  type DeepSeekStorage,
  type DeepSeekTurn,
  type StreamChunk,
} from "@checkfu/deepseek-durable-objects/engine";
import { openDeepSeekSession as engine } from "@checkfu/deepseek-durable-objects/engine";
import { withDeepSeekDispatch } from "@checkfu/deepseek-durable-objects/transport";
import { deepSeekWorkerdBuild } from "@checkfu/deepseek-durable-objects/workerd";

const start: typeof openDeepSeekSession = engine;
interface HostOptions extends DeepSeekSessionOptions<DeepSeekTurn, { approvalId: string }> {
  readonly hostLabel: string;
}
const host = (options: HostOptions) => start(options);
const hostAlarm = (options: DeepSeekAlarmFreeSessionOptions<DeepSeekTurn, { approvalId: string }>) =>
  start(options);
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

export { deepSeekWorkerdBuild, host, hostAlarm, open, text, usage, withDeepSeekDispatch };
