// Copied from checkfu/checkfu oxlint.config.ts (general rules only). Keep the two in step.
import cloudflare from "@cloudflare/oxlint-config"
import { defineConfig } from "oxlint"

export default defineConfig({
	...cloudflare,
	// The examples are separate packages with their own installs; without those their types do not resolve.
	ignorePatterns: [...(cloudflare.ignorePatterns ?? []), "dist", "examples"],
	rules: {
		...cloudflare.rules,
		"@typescript-eslint/ban-ts-comment": [
			"error",
			{ "ts-expect-error": true, "ts-ignore": true, "ts-nocheck": true, "ts-check": false },
		],
		"no-warning-comments": [
			"error",
			{ terms: ["oxlint-disable", "eslint-disable"], location: "anywhere" },
		],
		"import/no-cycle": "error",
		"import/no-duplicates": "error",
		"no-proto": "error",
		"no-sequences": "error",
		"promise/no-new-statics": "error",
		"promise/valid-params": "error",
		"vitest/no-focused-tests": "error",
		"vitest/no-disabled-tests": "error",
		// Off after the pilot: 53 findings, and the suggested rewrite is harder to read with exactOptionalPropertyTypes.
		"quality/no-conditional-empty-object-spread": "off",
		"import-x/no-namespace": "off",
	},
	overrides: [
		...(cloudflare.overrides ?? []),
		{
			files: ["**/*.{test,spec}.{ts,tsx,mts,cts}"],
			rules: { "unicorn/consistent-function-scoping": "off" },
		},
		{
			// A harness tool may return any value; the harness sends strings as they are and serializes the rest.
			files: ["src/HarnessTypes.ts"],
			rules: { "quality/no-unknown-returns": "off" },
		},
		{
			files: ["**/test/**/*.{ts,tsx,mts}"],
			rules: {
				"quality/no-chained-type-assertions": "off",
				"typescript/no-unsafe-type-assertion": "off",
			},
		},
	],
})
