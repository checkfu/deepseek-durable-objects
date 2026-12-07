import { execFileSync } from "node:child_process";
import { access, cp, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { expect, it } from "vitest";
import { scriptedMessage } from "./helpers/ScriptedMessages.ts";

const require = createRequire(import.meta.url);
const wrangler = join(dirname(require.resolve("wrangler/package.json")), "bin/wrangler.js");
const tsc = join(dirname(require.resolve("typescript/package.json")), "bin/tsc");

const build = async (directory: string) => {
  const outdir = join(directory, "build");
  execFileSync(process.execPath, [wrangler, "deploy", "--dry-run", "--minify", "--outdir", outdir], {
    cwd: directory,
    stdio: "pipe",
    timeout: 30_000,
    env: { ...process.env, WRANGLER_SEND_METRICS: "false" },
  });
  const modules = (await readdir(outdir)).filter((file) => /\.m?js$/u.test(file));
  expect(modules).toHaveLength(1);
  const script = join(outdir, modules[0]!);
  expect((await stat(script)).size).toBeLessThanOrEqual(600_000);
  return script;
};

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
    expect((await stat(tarball)).size).toBeLessThanOrEqual(300 * 1024);
    execFileSync(
      "npm",
      [
        "install",
        "--ignore-scripts",
        "--strict-peer-deps",
        "--offline",
        "--no-audit",
        "--no-fund",
        tarball,

      ],
      { cwd: consumer, stdio: "pipe", timeout: 90_000 },
    );
    await expect(access(join(consumer, "node_modules/@deepseek-ai"))).rejects.toMatchObject({ code: "ENOENT" });
    const example = join(consumer, "worker");
    await cp(join(consumer, "node_modules/@checkfu/deepseek-durable-objects/examples/worker"), example, {
      recursive: true,
    });
    const script = await build(example);
    const typeFixture = join(consumer, "consumer.mts");
    await cp(join(root, "test/fixtures/installed-types.mts"), typeFixture);
    execFileSync(process.execPath, [tsc, "--noEmit", "--strict", "--module", "NodeNext", "--target", "ES2024", typeFixture], {
      cwd: consumer,
      stdio: "pipe",
      timeout: 30_000,
    });
    const config = JSON.parse(await readFile(join(example, "wrangler.jsonc"), "utf8"));
    const requests: Array<string> = [];
    const open = () =>
      new Miniflare(
        convertV4MiniflareOptions({
          modulesRoot: example,
          modules: [{ type: "ESModule", path: script }],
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
    await expect.poll(() => read("held"), { timeout: 15_000 }).toEqual({
      kind: "interrupted",
      cause: "restarted",
    });
    expect(requests).toHaveLength(2);
    expect((await post("held", "Hold this request")).status).toBe(200);

    expect((await post("next", "Another prompt.")).status).toBe(202);
    await expect.poll(() => read("next"), { timeout: 10_000 }).toMatchObject({ kind: "finished" });
    expect(requests).toHaveLength(3);
    expect(requests[2]).toContain("One prompt.");
    expect(requests[2]).not.toContain("Hold this request");

    await worker.dispose();
    worker = undefined;
    const routed = join(consumer, "routed");
    const routedConfig = { ...config, main: "worker.mjs", vars: {} };
    await cp(join(root, "test/fixtures/worker.mjs"), join(routed, "worker.mjs"));
    await writeFile(join(routed, "wrangler.jsonc"), JSON.stringify(routedConfig));
    const routeScript = await build(routed);
    const observed: Array<unknown> = [];
    worker = new Miniflare(convertV4MiniflareOptions({
      modulesRoot: routed,
      modules: [{ type: "ESModule", path: routeScript }],
      compatibilityDate: config.compatibility_date,
      compatibilityFlags: config.compatibility_flags,
      durableObjects: { SESSION: { className: "Session", useSQLite: true } },
      bindings: { PROVIDER_ROUTE: { provider: "openrouter", baseUrl: null, effort: "max" } },
      outboundService: async (request) => {
        expect(request.url).toBe("https://openrouter.ai/api/v1/messages");
        expect(request.headers.get("authorization")).toBe("Bearer fixture");
        expect(request.headers.get("x-dispatched-by")).toBe("host");
        expect(request.headers.has("x-deepseek-harness-user-id")).toBe(false);
        expect(request.headers.has("x-deepseek-harness-session-id")).toBe(false);
        observed.push(await request.json());
        return scriptedMessage(1, { text: "Routed successfully." });
      },
    }));
    const response = await worker.dispatchFetch("http://example.test/turn", { method: "POST" });
    expect(await response.json()).toMatchObject({ kind: "finished", text: "Routed successfully." });
    expect(observed).toMatchObject([{ thinking: { type: "adaptive" } }]);
    const accounting = await worker.dispatchFetch("http://example.test/accounting");
    expect(await accounting.json()).toEqual({ dispatches: 1, closed: true, outputTokens: 7 });

  } finally {
    await worker?.dispose();
    await rm(consumer, { recursive: true, force: true });
  }
}, 150_000);
