import { DurableObject } from "cloudflare:workers";
import { openDeepSeekSession } from "@checkfu/deepseek-durable-objects";

const turn = {
  operationId: "turn:1",
  provider: "deepseek",
  modelId: "deepseek-flash",
  system: null,
  text: "Ask for confirmation first.",
  unpublishedOperationIds: [],
};

export class Session extends DurableObject {
  #runtime;

  async fetch(request) {
    const { storage } = this.ctx;
    this.#runtime ??= openDeepSeekSession({
      storage,
      sessionId: "workerd-test",
      first: turn,
      apiKey: "fixture",
      baseUrl: "https://provider.invalid",
      tools: {
        list: async () => [
          {
            name: "confirm",
            description: "Wait for the caller.",
            parameters: { type: "object", properties: {} },
          },
        ],
        call: async () =>
          storage.kv.get("confirmed") === true
            ? { kind: "result", text: "confirmed by the caller", isError: false }
            : { kind: "paused", action: { tool: "confirm" } },
      },
    });
    const runtime = await this.#runtime;
    if (request.method === "POST") {
      if (new URL(request.url).pathname === "/answer") {
        storage.kv.put("confirmed", true);
      }
      await runtime.submit(turn, request.signal);
    }
    return Response.json(await runtime.settle(turn, request.signal));
  }

  async alarm() {}
}

export default {
  fetch(request, env) {
    return env.SESSION.getByName("test").fetch(request);
  },
};
