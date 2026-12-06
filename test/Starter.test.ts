import { execFileSync } from "node:child_process";
import { cp, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { expect, it } from "vitest";
import { scriptedMessage } from "./helpers/ScriptedMessages.ts";

it("recovers the installed Worker starter by alarm without a second model request", async () => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const consumer = await mkdtemp(join(tmpdir(), "deepseek-starter-"));
  let worker: Miniflare | undefined;
  try {
    const tarball = execFileSync(
      "bun",
      ["pm", "pack", "--ignore-scripts", "--quiet", "--destination", consumer],
      { cwd: root, encoding: "utf8" },
    ).trim();
    execFileSync(
      "npm",
      [
        "install",
        "--ignore-scripts",
        "--strict-peer-deps",
        "--prefer-offline",
        "--no-audit",
        "--no-fund",
        tarball,
        "@alchemy.run/cloudflare-runtime@2.0.0-beta.87",
        "rolldown@1.2.16",
      ],
      { cwd: consumer, stdio: "pipe", timeout: 90_000 },
    );
    const example = join(consumer, "worker");
    await cp(join(consumer, "node_modules/@checkfu/deepseek-durable-objects/examples/worker"), example, {
      recursive: true,
    });
    execFileSync(process.execPath, ["build.mjs"], { cwd: example, stdio: "pipe", timeout: 30_000 });
    const config = JSON.parse(await readFile(join(example, "wrangler.jsonc"), "utf8"));
    const requests: Array<string> = [];
    const open = () =>
      new Miniflare(
        convertV4MiniflareOptions({
          modulesRoot: example,
          modules: [{ type: "ESModule", path: join(example, config.main) }],
          compatibilityDate: config.compatibility_date,
          compatibilityFlags: config.compatibility_flags,
          durableObjects: {
            SESSION: { className: config.migrations[0].new_sqlite_classes[0], useSQLite: true },
          },
          bindings: {
            ...config.vars,
            DEEPSEEK_API_KEY: "fixture",
            SESSION_TOKEN: "fixture-token",
          },
          resourcePersistencePath: join(consumer, "storage"),
          outboundService: async (request) => {
            expect(request.url).toBe("https://api.deepseek.com/anthropic/v1/messages");
            expect(request.headers.get("x-api-key")).toBe("fixture");
            const payload = await request.text();
            requests.push(payload);
            if (payload.includes("Hold this request")) {
              return new Response(new ReadableStream(), {
                headers: { "content-type": "text/event-stream" },
              });
            }
            return scriptedMessage(requests.length, { text: "Alarm processed the turn." });
          },
        }),
      );
    const turn = (id: string) => `http://example.test/sessions/first/turns/${id}`;
    const auth = { authorization: "Bearer fixture-token" };
    const post = (id: string, body: string) =>
      worker!.dispatchFetch(turn(id), { method: "POST", body, headers: auth });
    const read = async (id: string) => {
      const response = await worker!.dispatchFetch(turn(id), { headers: auth });
      expect(response.status).toBe(200);
      return response.json();
    };

    worker = open();
    expect((await worker.dispatchFetch(turn("first"), { method: "POST", body: "Prompt." })).status).toBe(401);
    expect(requests).toEqual([]);
    expect((await post("first", "One prompt.")).status).toBe(202);
    await expect.poll(() => read("first"), { timeout: 10_000 }).toMatchObject({
      kind: "finished",
      text: "Alarm processed the turn.",
    });
    expect((await post("first", "One prompt.")).status).toBe(200);
    expect((await post("first", "Changed prompt.")).status).toBe(409);
    expect(requests).toHaveLength(1);

    expect((await post("held", "Hold this request")).status).toBe(202);
    await expect.poll(() => requests.length, { timeout: 10_000 }).toBe(2);
    expect((await post("blocked", "Too early.")).status).toBe(409);
    await worker.dispose();
    worker = open();
    await expect.poll(() => read("held"), { timeout: 15_000 }).toEqual({ kind: "interrupted" });
    expect(requests).toHaveLength(2);
    expect((await post("held", "Hold this request")).status).toBe(200);

    expect((await post("next", "Another prompt.")).status).toBe(202);
    await expect.poll(() => read("next"), { timeout: 10_000 }).toMatchObject({ kind: "finished" });
    expect(requests).toHaveLength(3);
    expect(requests[2]).toContain("One prompt.");
    expect(requests[2]).not.toContain("Hold this request");
  } finally {
    await worker?.dispose();
    await rm(consumer, { recursive: true, force: true });
  }
}, 150_000);
