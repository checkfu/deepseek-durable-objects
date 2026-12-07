import cloudflare from "@alchemy.run/cloudflare-runtime/rolldown";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { deepSeekWorkerdBuild } from "@checkfu/deepseek-durable-objects/workerd";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { rolldown } from "rolldown";
import { expect, it } from "vitest";
import { scriptedMessage } from "./helpers/ScriptedMessages.ts";

const refusals = [
  { name: "text refusal", answer: { text: "Unreviewed provider text.", refusal: "complete" } },
  { name: "tool refusal", answer: { tool: "confirm", refusal: "complete" } },
  { name: "incomplete refusal", answer: { text: "Unreviewed provider text.", refusal: "incomplete" } },
] as const;
const hostRoute = {
  provider: "deepseek",
  baseUrl: "https://provider.invalid",
  url: "https://provider.invalid/v1/messages",
  apiKey: "fixture",
  authorization: null,
  effort: undefined,
};
const confirm = { tool: "confirm", refusal: undefined };
const refused = {
  kind: "refused",
  text: "The model refused to complete the request.",
  usage: {
    input_tokens: 23,
    output_tokens: 7,
    cache_read_input_tokens: 3,
    cache_creation_input_tokens: 0,
  },
};

it.each([
  { name: "parked tool", answer: confirm, route: hostRoute },
  ...refusals.map((fixture) => ({ ...fixture, route: hostRoute })),
  {
    name: "parked tool using the DeepSeek default",
    answer: confirm,
    route: {
      ...hostRoute,
      baseUrl: null,
      url: "https://api.deepseek.com/anthropic/v1/messages",
    },
  },
  {
    name: "parked tool using the OpenRouter default",
    answer: confirm,
    route: {
      provider: "openrouter",
      baseUrl: null,
      url: "https://openrouter.ai/api/v1/messages",
      apiKey: null,
      authorization: "Bearer fixture",
      effort: "max",
    },
  },
] as const)(
  "preserves the $name outcome through a SQLite Durable Object restart",
  async ({ answer, route }) => {
    const compatibilityDate = "2026-11-17";
    const compatibilityFlags = ["nodejs_compat"];
    const output = await mkdtemp(join(tmpdir(), "deepseek-workerd-"));
    const script = join(output, "worker.mjs");
    const requests: Array<string> = [];
    const dispatches: Array<{
      readonly url: string;
      readonly apiKey: string | null;
      readonly authorization: string | null;
    }> = [];
    let worker: Miniflare | undefined;
    try {
      const bundle = await rolldown({
        input: fileURLToPath(new URL("./fixtures/worker.mjs", import.meta.url)),
        plugins: [deepSeekWorkerdBuild, cloudflare({ compatibilityDate, compatibilityFlags })],
      });
      try {
        await bundle.write({ file: script, format: "esm" });
      } finally {
        await bundle.close();
      }
      const open = () =>
        new Miniflare(
          convertV4MiniflareOptions({
            modulesRoot: output,
            modules: [{ type: "ESModule", path: script }],
            compatibilityDate,
            compatibilityFlags,
            durableObjects: { SESSION: { className: "Session", useSQLite: true } },
            bindings: {
              PROVIDER_ROUTE: {
                provider: route.provider,
                baseUrl: route.baseUrl,
                ...(route.effort === undefined ? {} : { effort: route.effort }),
              },
            },
            resourcePersistencePath: join(output, "storage"),
            outboundService: async (request) => {
              expect(request.headers.get("x-dispatched-by")).toBe("host");
              dispatches.push({
                url: request.url,
                apiKey: request.headers.get("x-api-key"),
                authorization: request.headers.get("authorization"),
              });
              requests.push(await request.text());
              return scriptedMessage(
                requests.length,
                requests.length === 1 ? answer : { text: "Continuation received." },
              );
            },
          }),
        );
      const parked = answer.refusal === undefined;
      const expected = parked
        ? {
            kind: "paused",
            calls: [{ tool: "confirm" }],
            usage: {
              input_tokens: 19,
              output_tokens: 7,
              cache_read_input_tokens: 0,
              cache_creation_input_tokens: 0,
            },
          }
        : answer.refusal === "complete" ? refused : { kind: "failed" };
      worker = open();
      const start = await worker.dispatchFetch("http://example.test/", { method: "POST" });
      const initial = await start.json();
      const target = { url: route.url, apiKey: route.apiKey, authorization: route.authorization };
      expect(dispatches).toEqual([target]);
      expect(initial).toEqual(expected);
      expect(requests).toHaveLength(1);
      const firstAccounting = await worker.dispatchFetch("http://example.test/accounting");
      expect(await firstAccounting.json()).toMatchObject({ dispatches: 1 });

      await worker.dispose();
      worker = open();
      const recovered = await worker.dispatchFetch("http://example.test/");
      expect(await recovered.json()).toEqual(initial);
      expect(requests).toHaveLength(1);

      const followupPath = parked ? "answer" : "followup";
      const resumed = await worker.dispatchFetch(`http://example.test/${followupPath}`, { method: "POST" });
      expect(await resumed.json()).toMatchObject({
        kind: "finished",
        text: "Continuation received.",
      });
      expect(requests).toHaveLength(2);
      const accounting = await worker.dispatchFetch("http://example.test/accounting");
      expect(await accounting.json()).toEqual({ dispatches: 2, closed: true, outputTokens: 7 });
      expect(dispatches).toEqual([target, target]);
      for (const request of requests) {
        expect(JSON.parse(request)).toMatchObject({
          output_config: { effort: route.effort ?? "high" },
          thinking: { type: route.provider === "openrouter" ? "adaptive" : "enabled" },
        });
      }
      if (parked) {
        expect(requests[1]).toContain("confirmed by the caller");
      } else {
        expect(requests[1]).toContain("Ask for confirmation first.");
        expect(requests[1]).not.toContain("Unreviewed provider text.");
        expect(requests[1]).not.toContain("Untrusted provider explanation.");
        expect(requests[1]).not.toContain("toolu_confirmation");
      }
    } finally {
      await worker?.dispose();
      await rm(output, { recursive: true, force: true });
    }
  },
  30_000,
);
