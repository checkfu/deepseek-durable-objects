import { DurableObject } from "cloudflare:workers";
import { openDeepSeekSession } from "@checkfu/deepseek-durable-objects";
import { withDeepSeekDispatch } from "@checkfu/deepseek-durable-objects/transport";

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
      recordRequests: () => async function* (chunks) {
        const iterator = chunks[Symbol.asyncIterator]();
        try {
          for (;;) {
            const next = await withDeepSeekDispatch(
              turn.provider,
              (send) => send(),
              () => iterator.next(),
              (input, init) => {
                const outgoing = new Request(input, init);
                outgoing.headers.set("x-dispatched-by", "host");
                return fetch(outgoing);
              },
            );
            if (next.done) return;
            yield next.value;
          }
        } finally {
          await iterator.return?.();
        }
      },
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
    const input = path === "/followup"
      ? { ...turn, operationId: "turn:2", text: "Continue our earlier conversation." }
      : turn;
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
