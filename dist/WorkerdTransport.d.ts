export type DeepSeekDispatch = (send: () => Promise<Response>, signal?: AbortSignal | null) => Promise<Response>;
export declare const withDeepSeekDispatch: <Value>(provider: string, dispatch: DeepSeekDispatch, read: () => Value) => Value;
/** The bundled LLM package reads its version through Node's createRequire. */
export declare const createRequire: () => (specifier: string) => {
    version: string;
};
/** Preserve the provider's redirect refusal on Workers, which rejects redirect: "error". */
export declare const fetch: typeof globalThis.fetch;
