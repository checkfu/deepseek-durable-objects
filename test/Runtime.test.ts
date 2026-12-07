import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { text } from "node:stream/consumers";
import { openDeepSeekSession } from "@checkfu/deepseek-durable-objects";
import type { DeepSeekStorage, DeepSeekTurn } from "@checkfu/deepseek-durable-objects";
import { expect, it } from "vitest";
import { scriptedMessage } from "./helpers/ScriptedMessages.ts";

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
    const rows = new Map<string, unknown>();
    const storage: DeepSeekStorage = {
      kv: {
        get: <Value>(key: string) => rows.get(key) as Value | undefined,
        put: (key, value) => {
          rows.set(key, structuredClone(value));
        },
      },
      list: async () => new Map(),
      sync: async () => {},
      transactionSync: (transaction) => transaction(),
      setAlarm: async () => {},
    };
    const first: DeepSeekTurn = {
      operationId: "first",
      provider: "deepseek",
      modelId: "deepseek-flash",
      system: null,
      text: "Remember violet.",
      unpublishedOperationIds: [],
    };
    const reopen = () =>
      openDeepSeekSession({
        storage,
        sessionId: "external-host",
        first,
        apiKey: "fixture",
        reasoningEffort: "low",
        baseUrl: `http://127.0.0.1:${address.port}`,
        ...(legacy ? {
          recordRequests: () => async function* (source) {
            for await (const chunk of source) {
              chunks++;
              yield chunk;
            }
          },
        } : {}),
        tools: {
          list: async () => [],
          call: async () => {
            throw Error("Unexpected tool call.");
          },
        },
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
      expect(JSON.parse(request)).toMatchObject({ output_config: { effort: "low" } });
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
