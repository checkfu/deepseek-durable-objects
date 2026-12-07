import { DurableObject } from "cloudflare:workers";
import { DeepSeekHarness } from "@checkfu/deepseek-durable-objects/harness";
import { Lifecycle } from "agents/lifecycle";

interface Env {
  SUPPORT: DurableObjectNamespace<Support>;
  SESSION_TOKEN?: string;
  DEEPSEEK_API_KEY?: string;
  OPENROUTER_API_KEY?: string;
  DEEPSEEK_PROVIDER?: "deepseek" | "openrouter";
  DEEPSEEK_MODEL?: string;
}

export class Support extends DurableObject<Env> {
  harness = new DeepSeekHarness({
    apiKey: (this.env.DEEPSEEK_PROVIDER === "openrouter"
      ? this.env.OPENROUTER_API_KEY
      : this.env.DEEPSEEK_API_KEY) ?? null,
    provider: this.env.DEEPSEEK_PROVIDER ?? "deepseek",
    model: this.env.DEEPSEEK_MODEL ?? "deepseek-flash",
    tools: {
      refund: {
        description: "Record a sample refund request after approval.",
        inputSchema: {
          type: "object",
          properties: { orderId: { type: "string" }, amount: { type: "number", minimum: 0 } },
          required: ["orderId", "amount"],
          additionalProperties: false,
        },
        needsApproval: true,
        execute: ({ orderId, amount }) => `Recorded a sample refund of $${amount} for order ${orderId}.`,
      },
    },
    fetchUpstream: async (input, init) => {
      const storage = this.ctx.storage;
      storage.kv.put("demo:model-requests", (storage.kv.get<number>("demo:model-requests") ?? 0) + 1);
      return fetch(input, init);
    },
  });

  lifecycle = Lifecycle.install(this).use(this.harness);

  async onRequest(request: Request): Promise<Response> {
    const [, , resource, rawId, extra] = new URL(request.url).pathname.split("/");
    if (extra !== undefined) return new Response("Not found.", { status: 404 });
    let id: string | undefined;
    try {
      id = rawId === undefined ? undefined : decodeURIComponent(rawId);
    } catch {
      return new Response("Invalid operation or approval ID.", { status: 400 });
    }
    if (resource === "turns" && id !== undefined) {
      if (id.length === 0 || id.length > 512) return new Response("Invalid operation ID.", { status: 400 });
      if (request.method === "GET") return Response.json(await this.harness.wait(id, request.signal));
      if (request.method === "POST") {
        const text = await request.text();
        if (!text.trim()) return new Response("Enter a prompt.", { status: 400 });
        return Response.json(await this.harness.submit(text, { operationId: id }), { status: 202 });
      }
    }
    if (resource === "approvals") {
      if (id === undefined && request.method === "GET") {
        return Response.json(await this.harness.pendingApprovals());
      }
      if (id !== undefined && request.method === "POST") {
        if (id.length === 0) return new Response("Invalid approval ID.", { status: 400 });
        const input = await request.json().catch(() => null);
        if (typeof input !== "object" || input === null || !("approved" in input) || typeof input.approved !== "boolean") {
          return new Response("Supply an approved boolean.", { status: 400 });
        }
        return Response.json(await this.harness.submit({ type: "approval", approvalId: id, approved: input.approved }), {
          status: 202,
        });
      }
    }
    if (resource === "stats" && id === undefined && request.method === "GET") {
      return Response.json({ modelRequests: this.ctx.storage.kv.get<number>("demo:model-requests") ?? 0 });
    }
    return new Response("Not found.", { status: 404 });
  }
}

export default {
  fetch(request: Request, env: Env): Promise<Response> | Response {
    if (!env.SESSION_TOKEN || request.headers.get("authorization") !== `Bearer ${env.SESSION_TOKEN}`) {
      return new Response("Unauthorized.", { status: 401 });
    }
    const name = new URL(request.url).pathname.split("/")[1];
    if (!name || !/^[a-zA-Z0-9-]{1,64}$/u.test(name)) {
      return new Response("Not found.", { status: 404 });
    }
    return env.SUPPORT.getByName(name).fetch(request);
  },
} satisfies ExportedHandler<Env>;
