import { DurableObject } from "cloudflare:workers";
import { openDeepSeekSession } from "@checkfu/deepseek-durable-objects/engine";

const key = (operation) => `turn:${operation}`;

export class Session extends DurableObject {
  #runtime;

  async fetch(request) {
    const operation = new URL(request.url).pathname.split("/").at(-1);
    const { storage } = this.ctx;
    if (request.method === "GET") {
      const saved = storage.kv.get(key(operation));
      return saved
        ? Response.json(saved.outcome ?? { kind: "pending" })
        : new Response("Unknown turn.", { status: 404 });
    }

    let text = "";
    if (request.body !== null) {
      for await (const chunk of request.body.pipeThrough(new TextDecoderStream())) {
        text += chunk;
        if (text.length > 16_000) return new Response("Prompt is too long.", { status: 413 });
      }
    }
    if (!text.trim()) return new Response("Enter a prompt.", { status: 400 });
    return this.ctx.blockConcurrencyWhile(async () => {
      const saved = storage.kv.get(key(operation));
      if (saved !== undefined) {
        return saved.text === text
          ? Response.json(saved.outcome ?? { kind: "pending" }, { status: saved.outcome ? 200 : 202 })
          : new Response("That turn ID already has a different prompt.", { status: 409 });
      }
      if (storage.kv.get("pending") !== undefined) {
        return new Response("Wait for the pending turn.", { status: 409 });
      }
      const first = storage.kv.get("first");
      // Arm the alarm first. If the write is interrupted, an alarm with no pending ID does nothing.
      await storage.setAlarm(Date.now());
      storage.transactionSync(() => {
        if (first === undefined) {
          storage.kv.put("first", {
            provider: "deepseek",
            modelId: this.env.DEEPSEEK_MODEL,
            system: null,
          });
        }
        storage.kv.put(key(operation), { text });
        storage.kv.put("pending", operation);
      });
      return Response.json({ kind: "pending" }, { status: 202 });
    });
  }

  async alarm() {
    const { storage } = this.ctx;
    const operationId = storage.kv.get("pending");
    if (operationId === undefined) return;
    const first = storage.kv.get("first");
    const { text } = storage.kv.get(key(operationId));
    const unpublishedOperationIds = storage.kv.get("unpublished") ?? [];
    const turn = { ...first, text, operationId, unpublishedOperationIds };
    this.#runtime ??= openDeepSeekSession({
      storage,
      sessionId: this.ctx.id.toString(),
      first: turn,
      apiKey: this.env.DEEPSEEK_API_KEY ?? null,
      baseUrl: null,
      tools: {
        list: async () => [],
        call: async () => ({ kind: "result", text: "Unknown tool.", isError: true }),
      },
    });
    const runtime = await this.#runtime;
    const signal = AbortSignal.timeout(90_000);
    // Read the durable result first. A restarted alarm must not resend a started model request.
    let outcome = await runtime.settle(turn, signal);
    if (outcome === null) {
      await runtime.submit(turn, signal);
      outcome = await runtime.settle(turn, signal);
    }
    if (outcome === null) throw new Error("The admitted turn is missing a result.");
    storage.transactionSync(() => {
      storage.kv.put(key(operationId), { text, outcome });
      storage.kv.delete("pending");
      if (outcome.kind === "interrupted" || outcome.kind === "failed") {
        storage.kv.put("unpublished", [...unpublishedOperationIds, operationId]);
      } else {
        storage.kv.delete("unpublished");
      }
    });
  }
}

export default {
  fetch(request, env) {
    if (!env.SESSION_TOKEN || request.headers.get("authorization") !== `Bearer ${env.SESSION_TOKEN}`) {
      return new Response("Unauthorized.", { status: 401 });
    }
    const route = /^\/sessions\/([\w-]{1,64})\/turns\/[\w-]{1,64}$/u.exec(new URL(request.url).pathname);
    if (route === null) return new Response("Not found.", { status: 404 });
    if (request.method !== "GET" && request.method !== "POST") {
      return new Response("Method not allowed.", { status: 405, headers: { allow: "GET, POST" } });
    }
    return env.SESSION.getByName(route[1]).fetch(request);
  },
};
