import { execFileSync } from "node:child_process";
import { access, cp, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from "node:fs/promises";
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

const build = async (directory: string, maximumBytes = 600_000) => {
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
  expect((await stat(script)).size).toBeLessThanOrEqual(maximumBytes);
  return script;
};

const install = async (root: string, consumer: string) => {
  const tarball = execFileSync(
    "bun",
    ["pm", "pack", "--ignore-scripts", "--quiet", "--destination", consumer],
    { cwd: root, encoding: "utf8" },
  ).trim();
  expect((await stat(tarball)).size).toBeLessThanOrEqual(300 * 1024);
  execFileSync(
    "npm",
    ["install", "--ignore-scripts", "--strict-peer-deps", "--offline", "--no-audit", "--no-fund", tarball],
    { cwd: consumer, stdio: "pipe", timeout: 90_000 },
  );
  await expect(access(join(consumer, "node_modules/@deepseek-ai"))).rejects.toMatchObject({ code: "ENOENT" });
};

it("recovers the installed Worker starter by alarm without a second model request", async () => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const consumer = await mkdtemp(join(tmpdir(), "deepseek-starter-"));
  let worker: Miniflare | undefined;
  try {
    await install(root, consumer);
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

it("runs a packed approval Worker in plain Wrangler and keeps approval after restart", async () => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const consumer = await mkdtemp(join(tmpdir(), "deepseek-approval-starter-"));
  let worker: Miniflare | undefined;
  try {
    await install(root, consumer);
    await symlink(join(root, "node_modules/agents"), join(consumer, "node_modules/agents"), "dir");
    const example = join(consumer, "worker");
    await cp(join(consumer, "node_modules/@checkfu/deepseek-durable-objects/examples/harness-worker"), example, {
      recursive: true,
    });
    const script = await build(example, 900_000);
    const config = JSON.parse(await readFile(join(example, "wrangler.jsonc"), "utf8"));
    const requests: string[] = [];
    const open = (authenticated: boolean) => new Miniflare(convertV4MiniflareOptions({
      modulesRoot: example,
      modules: [{ type: "ESModule", path: script }],
      compatibilityDate: config.compatibility_date,
      compatibilityFlags: config.compatibility_flags,
      durableObjects: { SUPPORT: { className: config.migrations[0].new_sqlite_classes[0], useSQLite: true } },
      resourcePersistencePath: join(consumer, "storage"),
      bindings: { DEEPSEEK_API_KEY: "fixture", ...(authenticated ? { SESSION_TOKEN: "fixture-token" } : {}) },
      outboundService: async (request) => {
        expect(request.url).toBe("https://api.deepseek.com/anthropic/v1/messages");
        requests.push(await request.text());
        if (requests.length !== 1) return scriptedMessage(2, { text: "The simulated refund was recorded." });
        const response = scriptedMessage(1, { tool: "refund" });
        const argumentsJson = JSON.stringify(JSON.stringify({ orderId: "8841", amount: 42 }));
        const body = (await response.text()).replace('"partial_json":"{}"', '"partial_json":' + argumentsJson);
        return new Response(body, { headers: response.headers });
      },
    }));
    const send = (path: string, body?: string, auth = true) => worker!.dispatchFetch(
      `http://example.test/refunds/${path}`,
      {
        ...(body === undefined ? {} : { method: "POST", body }),
        headers: auth ? { authorization: "Bearer fixture-token" } : {},
      },
    );
    worker = open(false);
    expect((await send("turns/first", "Please record a refund for order 8841.")).status).toBe(401);
    expect(requests).toHaveLength(0);
    await worker.dispose();
    worker = open(true);
    expect((await send("turns/first", "Please record a refund for order 8841.", false)).status).toBe(401);
    expect((await send("turns/first", " ")).status).toBe(400);
    expect((await send("turns/", "Please refund.")).status).toBe(400);
    expect((await send(`turns/${"x".repeat(513)}`, "Please refund.")).status).toBe(400);
    expect((await send("approvals/malformed", "{")).status).toBe(400);
    expect((await send("stats/extra")).status).toBe(404);
    expect(requests).toHaveLength(0);
    expect((await send("turns/first", "Please record a refund for order 8841.")).status).toBe(202);
    expect(await (await send("turns/first")).json()).toMatchObject({ status: "unanswered", reason: "awaiting_approval" });
    const decisions = await (await send("approvals")).json() as Array<{ approvalId: string }>;
    expect(decisions).toHaveLength(1);
    expect(requests).toHaveLength(1);
    expect(await (await send("stats")).json()).toEqual({ modelRequests: 1 });
    await worker.dispose();
    worker = open(true);
    expect(await (await send("approvals")).json()).toEqual(decisions);
    const approved = await send(`approvals/${encodeURIComponent(decisions[0]!.approvalId)}`, '{"approved":true}');
    expect(approved.status).toBe(202);
    const { operationId } = await approved.json() as { operationId: string };
    expect(await (await send(`turns/${operationId}`)).json()).toMatchObject({
      status: "done", text: "The simulated refund was recorded.",
    });
    const stale = await send(`approvals/${encodeURIComponent(decisions[0]!.approvalId)}`, '{"approved":true}');
    const { operationId: staleId } = await stale.json() as { operationId: string };
    expect(await (await send(`turns/${staleId}`)).json()).toMatchObject({
      status: "unanswered", reason: "no_pending_approval",
    });
    expect(requests).toHaveLength(2);
    expect(requests[1]).toContain("Recorded a sample refund of $42 for order 8841.");
    expect(await (await send("stats")).json()).toEqual({ modelRequests: 2 });
  } finally {
    await worker?.dispose();
    await rm(consumer, { recursive: true, force: true });
  }
}, 60_000);

it("runs the packed vision engine in plain Wrangler with no Files request or retry", async () => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const consumer = await mkdtemp(join(tmpdir(), "deepseek-vision-starter-"));
  let worker: Miniflare | undefined;
  try {
    await install(root, consumer);
    await cp(join(root, "test/fixtures/worker.mjs"), join(consumer, "worker.mjs"));
    const compatibilityDate = "2026-11-17";
    const compatibilityFlags = ["nodejs_compat"];
    await writeFile(join(consumer, "wrangler.jsonc"), JSON.stringify({
      name: "deepseek-vision-test",
      main: "worker.mjs",
      compatibility_date: compatibilityDate,
      compatibility_flags: compatibilityFlags,
      durable_objects: { bindings: [{ name: "SESSION", class_name: "Session" }] },
      migrations: [{ tag: "v1", new_sqlite_classes: ["Session"] }],
      images: { binding: "IMAGES" },
    }));
    const script = await build(consumer);
    const writes: Array<{ url: string; body: string; beta: string }> = [];
    const image = "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFklEQVR4nGOQDD1BEmIY1TCqYfhqAAAf1jYQ+DKwBwAAAABJRU5ErkJggg==";
    const open = (format: string, options: {
      withBinding?: boolean; hold?: "image" | "tools"; limit?: number; duplicates?: number; succeed?: boolean; storage?: string;
      serviceError?: boolean; recoveryAlarm?: boolean; maxInputImages?: number;
    } = {}) => new Miniflare(convertV4MiniflareOptions({
      modulesRoot: consumer,
      modules: [{ type: "ESModule", path: script }],
      compatibilityDate,
      compatibilityFlags,
      durableObjects: { SESSION: { className: "Session", useSQLite: true } },
      ...(options.withBinding !== false ? { images: { binding: "IMAGES" } } : {}),
      ...(options.storage === undefined ? {} : { resourcePersistencePath: join(consumer, options.storage) }),
      bindings: {
        PROVIDER_ROUTE: { provider: "deepseek", baseUrl: null },
        INPUT_IMAGES: Array.from({ length: options.duplicates ?? 1 }, () => ({ media_type: format, data: image })),
        ...(options.hold === "image" ? { HOLD_IMAGE: true } : {}),
        ...(options.hold === "tools" ? { HOLD_TOOL_LIST: true } : {}),
        ...(options.serviceError === true ? { IMAGE_SERVICE_ERROR: true } : {}),
        ...(options.recoveryAlarm === true ? { ENABLE_RECOVERY_ALARM: true } : {}),
        ...(options.limit === undefined ? {} : { MAX_HISTORY_IMAGES: options.limit }),
        ...(options.maxInputImages === undefined ? {} : { MAX_INPUT_IMAGES: options.maxInputImages }),
      },
      outboundService: async (request) => {
        writes.push({ url: request.url, body: await request.text(), beta: request.headers.get("anthropic-beta") ?? "" });
        if (options.succeed === true) return scriptedMessage(writes.length, { text: "Image accepted." });
        return Response.json({
          type: "error",
          error: { type: "invalid_request_error", message: "The referenced file_id is invalid or expired." },
        }, { status: 400 });
      },
    }));
    const send = (path = "/") => worker!.dispatchFetch(`http://example.test${path}`, { method: "POST" });
    worker = open("image/png", { withBinding: false });
    expect((await send()).status).toBe(503);
    expect(writes).toHaveLength(0);
    await worker.dispose();
    worker = open("image/gif", { recoveryAlarm: true });
    const mismatch = await send();
    expect(mismatch.status).toBe(400);
    expect(await mismatch.json()).toMatchObject({ code: "invalid_image" });
    expect(await (await send("/alarm")).json()).toBeNull();
    expect(writes).toHaveLength(0);
    await worker.dispose();
    worker = open("image/png", { serviceError: true, recoveryAlarm: true });
    const serviceError = await send();
    expect(serviceError.status).toBe(503);
    expect(await serviceError.json()).toEqual({
      code: "image_preparation_failed",
      message: "The image could not be prepared. Try again.",
    });
    expect(await (await send("/alarm")).json()).toBeNull();
    expect(writes).toHaveLength(0);
    await worker.dispose();
    worker = open("image/png", { duplicates: 9 });
    expect(await (await send()).text()).toContain("exceeds the DeepSeek input limit");
    expect(writes).toHaveLength(0);
    await worker.dispose();
    for (const hold of ["tools", "image"] as const) {
      const storage = `cancelled-${hold}`;
      worker = open("image/png", { hold, storage });
      const held = send();
      await expect.poll(async () => (await (await send("/image-started")).json()), { timeout: 5000 }).toBe(true);
      expect(await (await send("/cancel")).json()).toBe(true);
      await send("/release-image");
      expect(await (await held).json()).toEqual({ kind: "interrupted", cause: "cancelled" });
      expect(await (await send()).json()).toEqual({ kind: "interrupted", cause: "cancelled" });
      expect(writes).toHaveLength(0);
      await worker.dispose();
      worker = open("image/png", { storage });
      expect(await (await send()).json()).toEqual({ kind: "interrupted", cause: "cancelled" });
      expect(writes).toHaveLength(0);
      await worker.dispose();
    }
    worker = open("image/png");
    const refused = await send();
    expect(refused.status, await refused.clone().text()).toBe(200);
    const settled = await refused.json();
    expect(settled).toMatchObject({ kind: "failed", error: { status: 400 } });
    expect(await (await send()).json()).toEqual(settled);
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({ url: "https://api.deepseek.com/anthropic/v1/messages", beta: "" });
    expect(JSON.parse(writes[0]!.body).messages).toContainEqual(expect.objectContaining({
      role: "user",
      content: expect.arrayContaining([expect.objectContaining({
        type: "image", source: { type: "base64", media_type: "image/jpeg", data: expect.any(String) },
      })]),
    }));
    await worker.dispose();
    worker = open("image/png", { limit: 2, succeed: true, storage: "history-proof" });
    for (const path of ["/", "/followup", "/third"]) {
      const turn = await send(path);
      expect(turn.status, await turn.clone().text()).toBe(200);
      expect(await turn.json()).toMatchObject({ kind: "finished", text: "Image accepted." });
    }
    expect(writes).toHaveLength(4);
    expect(writes.every(({ url, beta }) => url.endsWith("/messages") && !beta.includes("files-api"))).toBe(true);
    const imagesIn = (payload: string) => JSON.parse(payload).messages.flatMap(
      ({ content }: { content: [{ type: string }] }) => content.filter(({ type }) => type === "image"),
    );
    expect(writes.slice(1).map(({ body }) => imagesIn(body).length)).toEqual([1, 2, 2]);
    expect(writes.at(-1)?.body).toContain("Ask for confirmation first.");
    await worker.dispose();
    worker = open("image/png", { withBinding: false, duplicates: 0, succeed: true, storage: "history-proof" });
    const committed = await worker.dispatchFetch("http://example.test/third");
    expect(await committed.json()).toMatchObject({ kind: "finished", text: "Image accepted." });
    expect(writes).toHaveLength(4);
    const continued = await send("/fourth");
    expect(await continued.json()).toMatchObject({ kind: "finished", text: "Image accepted." });
    expect(writes).toHaveLength(5);
    expect(imagesIn(writes[4]!.body)).toEqual([]);
    expect(writes[4]!.body).toContain("Read the most recent image.");
    await worker.dispose();
    worker = open("image/png", { duplicates: 3, maxInputImages: 10, limit: 2 });
    const capped = await send();
    expect(capped.status).toBe(400);
    expect(await capped.json()).toMatchObject({ code: "invalid_image" });
    expect(writes).toHaveLength(5);
    await worker.dispose();
    worker = open("image/png", { duplicates: 10, maxInputImages: 10, succeed: true });
    const combined = await send();
    expect(combined.status, await combined.clone().text()).toBe(200);
    expect(await combined.json()).toMatchObject({ kind: "finished", text: "Image accepted." });
    expect(writes).toHaveLength(6);
    expect(imagesIn(writes[5]!.body)).toHaveLength(10);
  } finally {
    await worker?.dispose();
    await rm(consumer, { recursive: true, force: true });
  }
}, 60_000);
