import { writeFile } from "node:fs/promises"
import { isBuiltin } from "node:module"
import { fileURLToPath } from "node:url"
import { rolldown } from "rolldown"

async function bundleSource(input: URL): Promise<string> {
	const bundle = await rolldown({
		input: fileURLToPath(input),
		platform: "neutral",
		external: (id) => isBuiltin(id) || id.startsWith("cloudflare:"),
		resolve: { mainFields: ["module", "main"] },
	})
	try {
		const { output } = await bundle.generate({ format: "esm", codeSplitting: false })
		const [worker] = output
		if (output.length !== 1 || worker?.type !== "chunk") {
			throw new Error("Expected one bundled Workerd module.")
		}
		return worker.code
	} finally {
		await bundle.close()
	}
}

export function bundleWorkerdFixture(input: URL) {
	let source: Promise<string> | undefined
	return async (file: string) => {
		source ??= bundleSource(input)
		await writeFile(file, await source)
	}
}
