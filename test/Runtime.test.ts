import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { text } from "node:stream/consumers";
import { openDeepSeekSession } from "@checkfu/deepseek-durable-objects";
import type { DeepSeekStorage, DeepSeekTurn } from "@checkfu/deepseek-durable-objects";
import { expect, it } from "vitest";
import { scriptedMessage } from "./helpers/ScriptedMessages.ts";

const memoryStorage = (): Omit<DeepSeekStorage, "setAlarm"> => {
  const rows = new Map<string, unknown>();
  return {
    kv: {
      get: <Value>(key: string) => rows.get(key) as Value | undefined,
      put: (key, value) => {
        rows.set(key, structuredClone(value));
      },
    },
    list: async () => new Map(),
    sync: async () => {},
    transactionSync: (transaction) => transaction(),
  };
};
const firstTurn: DeepSeekTurn = {
  operationId: "first",
  provider: "deepseek",
  modelId: "deepseek-flash",
  system: null,
  text: "Hello.",
  unpublishedOperationIds: [],
};
const noTools = {
  list: async () => [],
  call: async () => {
    throw Error("Unexpected tool call.");
  },
};

it("requires a custom provider endpoint before opening the runtime", async () => {
  const unexpected = () => {
    throw new Error("Invalid provider configuration must not touch the session.");
  };
  await expect(
    openDeepSeekSession({
      storage: {
        kv: { get: unexpected, put: unexpected },
        list: unexpected,
        sync: unexpected,
        transactionSync: unexpected,
        setAlarm: unexpected,
      },
      sessionId: "external-host",
      first: {
        operationId: "first",
        provider: "custom",
        modelId: "deepseek-flash",
        system: null,
        text: "Hello.",
        unpublishedOperationIds: [],
      },
      apiKey: "fixture",
      baseUrl: null,
      tools: { list: unexpected, call: unexpected },
    }),
  ).rejects.toThrow("A base URL is required for a custom DeepSeek provider.");
});

it.each([false, true])("runs without a Checkfu host and restores the native conversation (legacy observer %s)", async (legacy) => {
  let chunks = 0;
  const requests: Array<string> = [];
  const provider = createServer((request, response) => {
    void text(request).then(
      (body) => {
        requests.push(body);
        const reply = requests.length === 1 ? "The marker is violet." : "Violet is still saved.";
        const stream = scriptedMessage(requests.length, { text: reply });
        response.writeHead(stream.status, Object.fromEntries(stream.headers));
        return stream.text().then((body) => response.end(body));
      },
      (error: unknown) =>
        response.destroy(
          error instanceof Error ? error : new Error("Unreadable request.", { cause: error }),
        ),
    );
  });
  try {
    provider.listen(0, "127.0.0.1");
    await once(provider, "listening");
    const address = provider.address();
    assert.ok(address && typeof address !== "string");
    const storage = memoryStorage();
    const first: DeepSeekTurn = {
      ...firstTurn,
      modelId: "ignored-model",
      text: "Remember violet.",
    };
    const reopen = () =>
      openDeepSeekSession({
        storage,
        sessionId: "external-host",
        first,
        apiKey: "fixture",
        reasoningEffort: "low",
        model: "deepseek-flash",
        maxTokens: 64,
        system: "Use this session policy.",
        recoveryAlarm: false,
        baseUrl: `http://127.0.0.1:${address.port}`,
        ...(legacy ? {
          recordRequests: () => async function* (source) {
            for await (const chunk of source) {
              chunks++;
              yield chunk;
            }
          },
        } : {}),
        tools: noTools,
      });
    const signal = AbortSignal.timeout(10_000);
    const driver = await reopen();
    await driver.submit(first, signal);
    const result = await driver.settle(first, signal);
    expect(result).toMatchObject({ kind: "finished", text: "The marker is violet." });
    const restarted = await reopen();
    expect(await restarted.settle(first, signal)).toEqual(result);
    const followup = { ...first, operationId: "second", text: "What is the marker?" };
    await restarted.submit(followup, signal);
    expect(await restarted.settle(followup, signal)).toMatchObject({
      kind: "finished",
      text: "Violet is still saved.",
    });
    expect(requests).toHaveLength(2);
    if (legacy) expect(chunks).toBeGreaterThan(0);
    for (const request of requests) {
      expect(JSON.parse(request)).toMatchObject({
        model: "deepseek-flash",
        max_tokens: 64,
        output_config: { effort: "low" },
      });
      expect(request).toContain("Use this session policy.");
    }
    expect(requests[1]).toContain("Remember violet.");
    expect(requests[1]).toContain("The marker is violet.");
  } finally {
    provider.closeAllConnections();
    await new Promise<void>((resolve, reject) => {
      provider.close((error) => (error === undefined ? resolve() : reject(error)));
    });
  }
});

it.each([
  { status: 400, type: "invalid_request_error", code: "INVALID_REQUEST", message: "The provider rejected the model request." },
  { status: 401, type: "authentication_error", code: "AUTH", message: "The provider rejected the credentials." },
])("returns a safe, durable $code outcome from HTTP $status", async ({ status, type, code, message }) => {
  const storage = memoryStorage();
  let requests = 0;
  const open = () => openDeepSeekSession({
    storage,
    sessionId: "failure",
    first: firstTurn,
    apiKey: "fixture",
    baseUrl: "https://provider.invalid",
    recoveryAlarm: false,
    fetchUpstream: async () => {
      requests++;
      return Response.json(
        { type: "error", error: { type, message: "Untrusted provider response." } },
        { status, headers: { "request-id": "untrusted-request-id" } },
      );
    },
    tools: noTools,
  });
  const signal = AbortSignal.timeout(10_000);
  const driver = await open();
  await driver.submit(firstTurn, signal);
  const result = await driver.settle(firstTurn, signal);
  expect(result).toEqual({
    kind: "failed",
    error: { code, message, status },
    totalUsage: {
      input_tokens: 0,
      output_tokens: 0,
      cache_read_input_tokens: 0,
      cache_creation_input_tokens: 0,
    },
  });
  expect(await (await open()).settle(firstTurn, signal)).toEqual(result);
  expect(requests).toBe(1);
});

it("keeps the partial reply after aborting a running model request", async () => {
  const storage = memoryStorage();
  const text = "The reply was still streaming.";
  const preview = Promise.withResolvers<string>();
  let requests = 0;
  const open = () => openDeepSeekSession({
    storage,
    sessionId: "abort",
    first: firstTurn,
    apiKey: "fixture",
    baseUrl: "https://provider.invalid",
    recoveryAlarm: false,
    fetchUpstream: async (_input, init) => {
      requests++;
      const response = scriptedMessage(requests, { text });
      const [start, block, delta] = (await response.text()).split("\n\n");
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(`${start}\n\n${block}\n\n${delta}\n\n`));
          const signal = init?.signal;
          signal?.addEventListener("abort", () => controller.error(signal.reason), { once: true });
        },
      });
      return new Response(stream, { headers: response.headers });
    },
    startPreview: () => ({ text: (_index, delta) => preview.resolve(delta), thinking: () => {} }),
    tools: noTools,
  });
  const signal = AbortSignal.timeout(10_000);
  const driver = await open();
  try {
    await driver.submit(firstTurn, signal);
    expect(await preview.promise).toBe(text);
  } finally {
    await driver.abort(firstTurn.operationId);
  }
  const expected = { kind: "interrupted", cause: "aborted", partialText: text };
  expect(await driver.settle(firstTurn, signal)).toEqual(expected);
  expect(await (await open()).settle(firstTurn, signal)).toEqual(expected);
  expect(requests).toBe(1);
}, 15_000);
