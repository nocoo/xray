import { readdirSync } from "node:fs";
import { join, resolve } from "node:path";

import { setup, teardown } from "./global-setup.js";

const dir = resolve(import.meta.dirname);
const files = readdirSync(dir)
	.filter((f) => f.endsWith(".test.ts"))
	.sort()
	.map((f) => join(dir, f));

if (files.length === 0) {
	throw new Error("No L2 E2E test files found");
}

await setup();
let failed = false;
try {
	for (const file of files) {
		const proc = Bun.spawn(["bun", "test", "--timeout=60000", file], {
			cwd: resolve(dir, "../.."),
			stdout: "inherit",
			stderr: "inherit",
			env: process.env,
		});
		const code = await proc.exited;
		if (code !== 0) failed = true;
	}
} finally {
	await teardown();
}

if (failed) process.exit(1);
