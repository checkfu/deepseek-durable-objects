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

it("resumes a parked tool in the same SQLite Durable Object after Workerd restarts", async () => {
  const compatibilityDate = "2026-11-17";
  const compatibilityFlags = ["nodejs_compat"];
  const output = await mkdtemp(join(tmpdir(), "deepseek-workerd-"));
  const script = join(output, "worker.mjs");
  const requests: Array<string> = [];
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
          resourcePersistencePath: join(output, "storage"),
          outboundService: async (request) => {
            expect(request.url).toBe("https://provider.invalid/v1/messages");
            expect(request.headers.get("x-dispatched-by")).toBe("host");
            requests.push(await request.text());
            return scriptedMessage(
              requests.length,
              requests.length === 1 ? { tool: "confirm" } : { text: "Confirmation received." },
            );
          },
        }),
      );
    const parked = { kind: "paused", calls: [{ tool: "confirm" }] };
    worker = open();
    const start = await worker.dispatchFetch("http://example.test/", { method: "POST" });
    expect(await start.json()).toMatchObject(parked);
    expect(requests).toHaveLength(1);
    await worker.dispose();
    worker = open();
    const recovered = await worker.dispatchFetch("http://example.test/");
    expect(await recovered.json()).toMatchObject(parked);
    expect(requests).toHaveLength(1);
    const resumed = await worker.dispatchFetch("http://example.test/answer", { method: "POST" });
    expect(await resumed.json()).toMatchObject({
      kind: "finished",
      text: "Confirmation received.",
    });
    expect(requests).toHaveLength(2);
    expect(requests[1]).toContain("confirmed by the caller");
  } finally {
    await worker?.dispose();
    await rm(output, { recursive: true, force: true });
  }
}, 30_000);
