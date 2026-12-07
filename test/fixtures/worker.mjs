import { DurableObject } from "cloudflare:workers";
import { openDeepSeekSession } from "@checkfu/deepseek-durable-objects";

const firstTurn = {
  operationId: "turn:1",
  modelId: "deepseek-flash",
  system: null,
  text: "Ask for confirmation first.",
  unpublishedOperationIds: [],
};

export class Session extends DurableObject {
  #runtime;

  async fetch(request) {
    const { storage } = this.ctx;
    const turn = { ...firstTurn, provider: this.env.PROVIDER_ROUTE.provider };
    const { effort } = this.env.PROVIDER_ROUTE;
    this.#runtime ??= openDeepSeekSession({
      storage,
      sessionId: "workerd-test",
      first: turn,
      apiKey: "fixture",
      recoveryAlarm: false,
      ...(effort === undefined ? {} : { reasoningEffort: effort }),
      baseUrl: this.env.PROVIDER_ROUTE.baseUrl,
      fetchUpstream: (input, init) => {
        const outgoing = new Request(input, init);
        outgoing.headers.set("x-dispatched-by", "host");
        return fetch(outgoing);
      },
      modelRequests: (_request, active) => () => ({
        dispatch: async (send) => {
          if (!active()) throw new Error("The test no longer owns the provider request.");
          storage.kv.put("dispatches", (storage.kv.get("dispatches") ?? 0) + 1);
          return send();
        },
        onChunk: async (chunk) => {
          if (chunk.type === "usage") storage.kv.put("usage-seen", chunk.usage.outputTokens);
        },
        close: async () => {
          storage.kv.put("stream-closed", true);
        },
      }),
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
    const path = new URL(request.url).pathname;
    if (path === "/alarm") return Response.json(await storage.getAlarm());
    const input = path === "/followup"
      ? { ...turn, operationId: "turn:2", text: "Continue our earlier conversation." }
      : turn;
    if (path === "/accounting") {
      return Response.json({
        dispatches: storage.kv.get("dispatches"),
        closed: storage.kv.get("stream-closed"),
        outputTokens: storage.kv.get("usage-seen"),
      });
    }
    if (request.method === "POST") {
      if (path === "/answer") {
        storage.kv.put("confirmed", true);
      }
      await runtime.submit(input, request.signal);
    }
    return Response.json(await runtime.settle(input, request.signal));
  }

  async alarm() {}
}

export default {
  fetch(request, env) {
    return env.SESSION.getByName("test").fetch(request);
  },
};
