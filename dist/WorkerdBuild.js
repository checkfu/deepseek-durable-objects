import { fileURLToPath } from "node:url";
const transport = "deepseek-durable-objects:workerd-transport";
const llmEntry = "/@deepseek-ai/dsh-llm/lib/index.js";
const providerEntry = "/@deepseek-ai/dsh-llm-deepseek/lib/index.js";
/** Add to the Worker bundler's input plugins to use the published SDK on workerd. */
export const deepSeekWorkerdBuild = {
    name: "deepseek-durable-objects-workerd",
    resolveId: {
        order: "pre",
        handler(source, importer) {
            if (source === transport || (source === "node:module" && importer?.endsWith(llmEntry))) {
                return fileURLToPath(new URL("./WorkerdTransport.js", import.meta.url));
            }
        },
    },
    transform(code, id) {
        if (id.endsWith(providerEntry)) {
            return `import { fetch } from ${JSON.stringify(transport)};\n${code}`;
        }
    },
};
