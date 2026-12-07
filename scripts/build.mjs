import { copyFile, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { rolldown } from "rolldown";

const root = fileURLToPath(new URL("../", import.meta.url));
const dist = resolve(root, "dist");
const declarations = await mkdtemp(resolve(root, ".declarations-"));
const entries = ["index", "DeepSeek", "WorkerdTransport", "WorkerdBuild"];
const inputs = Object.fromEntries(entries.map((entry) => [entry, resolve(root, `src/${entry}.ts`)]));

const llmEntry = "/@deepseek-ai/dsh-llm/lib/index.js";
const providerEntry = "/@deepseek-ai/dsh-llm-deepseek/lib/index.js";
const transportId = "deepseek-durable-objects:workerd-transport";
const transport = resolve(root, "src/WorkerdTransport.ts");
const isVendorModule = (id, suffix) => id?.replaceAll("\\", "/").endsWith(suffix);
let resolvedManifest = false;
let scopedProvider = false;

const deepSeekTransport = {
  name: "bundle-deepseek-transport",
  resolveId(source, importer) {
    if (source === "node:module" && isVendorModule(importer, llmEntry)) {
      resolvedManifest = true;
      return transport;
    }
    if (source === transportId) {
      return transport;
    }
  },
  transform(code, id) {
    if (isVendorModule(id, providerEntry) && code.includes("await fetch(")) {
      scopedProvider = true;
      return `import { fetch } from ${JSON.stringify(transportId)};\n${code}`;
    }
  },
};

const writeBundle = async (input, plugins, external) => {
  const bundle = await rolldown({
    input,
    platform: "neutral",
    transform: { target: "node22.18" },
    resolve: { mainFields: ["module", "main"] },
    plugins,
    external,
    onwarn(warning, warn) {
      if (warning.code === "UNRESOLVED_IMPORT") {
        throw new Error(warning.message);
      }
      warn(warning);
    },
  });
  try {
    return (await bundle.write({ dir: dist, format: "esm" })).output;
  } finally {
    await bundle.close();
  }
};

const writeLicenses = async (outputs) => {
  const directories = new Set();
  for (const chunk of outputs) {
    if (chunk.type !== "chunk") continue;
    for (const [id, module] of Object.entries(chunk.modules)) {
      if (module.renderedLength === 0) continue;
      const packagePath = id.replaceAll("\\", "/").match(/^(.*\/node_modules\/(?:@[^/]+\/)?[^/]+)\//u)?.[1];
      if (packagePath !== undefined) directories.add(packagePath);
    }
  }
  const licenses = await Promise.all([...directories].map(async (directory) => {
    const manifest = JSON.parse(await readFile(resolve(directory, "package.json"), "utf8"));
    const file = (await readdir(directory)).find((name) => /^licen[cs]e(?:\.\w+)?$/iu.test(name));
    // The pinned npm archive omits its upstream MIT LICENSE.md.
    const upstreamLicense = manifest.name === "@cfworker/json-schema" && manifest.version === "4.1.1"
      ? resolve(root, "scripts/licenses/cfworker-json-schema-4.1.1.md")
      : undefined;
    const licensePath = file === undefined ? upstreamLicense : resolve(directory, file);
    if (licensePath === undefined) throw new Error(`Missing bundled license for ${manifest.name}.`);
    const license = await readFile(licensePath, "utf8");
    return `## ${manifest.name} ${manifest.version} (${manifest.license})\n\n${license.trim()}\n`;
  }));
  await writeFile(resolve(root, "THIRD_PARTY_LICENSES.md"), `# Third-party licenses\n\n${licenses.sort().join("\n")}`);
};

try {
  await rm(dist, { recursive: true, force: true });
  const compiler = Bun.spawn(["bun", "run", "tsc", "--project", "tsconfig.build.json", "--outDir", declarations], {
    cwd: root,
    stdout: "inherit",
    stderr: "inherit",
  });
  if (await compiler.exited !== 0) throw new Error("DeepSeek declaration emit failed.");
  const runtime = await writeBundle(inputs, [deepSeekTransport], (id) =>
    (id !== "node:module" && id.startsWith("node:")) || id === "agents" || id.startsWith("agents/"),
  );
  if (!resolvedManifest || !scopedProvider) {
    throw new Error("The installed DeepSeek packages no longer match their transport integration.");
  }
  for (const name of [...entries, "Harness", "HarnessTypes", "Json", "Storage", "StreamChunk", "Types"]) {
    await copyFile(resolve(declarations, `${name}.d.ts`), resolve(dist, `${name}.d.ts`));
  }
  await writeLicenses(runtime);
} finally {
  await rm(declarations, { recursive: true, force: true });
}
