import manifest from "@deepseek-ai/dsh-llm/package.json" with { type: "json" };
import { openRouterMessagesInit, openRouterMessagesResponse } from "./OpenRouterMessages.js";
import { AsyncLocalStorage } from "node:async_hooks";
const modelDispatch = new AsyncLocalStorage();
export const withDeepSeekDispatch = (provider, dispatch, read, fetchUpstream = globalThis.fetch) => modelDispatch.run({ provider, dispatch, fetchUpstream }, read);
/** The bundled LLM package reads its version through Node's createRequire. */
export const createRequire = () => (specifier) => {
    if (specifier !== "../package.json") {
        throw new TypeError("Unsupported DeepSeek LLM manifest import.");
    }
    return { version: manifest.version };
};
/** Preserve the provider's redirect refusal on Workers, which rejects redirect: "error". */
export const fetch = async (input, init) => {
    const send = async (options, fetchUpstream = globalThis.fetch) => {
        const response = await fetchUpstream(input, { ...options, redirect: "manual" });
        if (response.redirected ||
            response.type === "opaqueredirect" ||
            (response.status >= 300 && response.status < 400)) {
            void response.body?.cancel().catch(() => undefined);
            throw new TypeError("DeepSeek provider redirects are not allowed.");
        }
        return response;
    };
    const request = typeof input === "object" && "method" in input ? input : undefined;
    const method = (init?.method ?? request?.method ?? "GET").toUpperCase();
    const url = new URL(typeof input === "object" && "url" in input ? input.url : String(input));
    if (method !== "POST" || !url.pathname.endsWith("/messages")) {
        return send(init);
    }
    const requestScope = modelDispatch.getStore();
    if (requestScope === undefined) {
        throw new Error("No active turn owns the provider request.");
    }
    const openRouter = requestScope.provider === "openrouter";
    const options = openRouter ? openRouterMessagesInit(init ?? {}) : init;
    return requestScope.dispatch(async () => {
        const response = await send(options, requestScope.fetchUpstream);
        return openRouter ? openRouterMessagesResponse(response) : response;
    }, init?.signal ?? request?.signal);
};
