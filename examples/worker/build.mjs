import cloudflare from "@alchemy.run/cloudflare-runtime/rolldown";
import { deepSeekWorkerdBuild } from "@checkfu/deepseek-durable-objects/workerd";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { rolldown } from "rolldown";

const config = JSON.parse(readFileSync(new URL("./wrangler.jsonc", import.meta.url), "utf8"));
const bundle = await rolldown({
  input: fileURLToPath(new URL("./worker.mjs", import.meta.url)),
  plugins: [
    deepSeekWorkerdBuild,
    cloudflare({
      compatibilityDate: config.compatibility_date,
      compatibilityFlags: config.compatibility_flags,
    }),
  ],
});
try {
  await bundle.write({ file: fileURLToPath(new URL(config.main, import.meta.url)), format: "esm" });
} finally {
  await bundle.close();
}
