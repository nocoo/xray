import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { acquireLock } from "./local-runtime";

const dirs: string[] = [];

afterEach(async () => {
	while (dirs.length) {
		const dir = dirs.pop();
		if (dir) await rm(dir, { recursive: true, force: true });
	}
});

async function makeTempDir() {
	const dir = await mkdtemp(join(tmpdir(), "xray-lock-test-"));
	dirs.push(dir);
	return dir;
}

describe("acquireLock", () => {
	test("creates a new lock file and refuses when held by a live PID", async () => {
		const dir = await makeTempDir();
		const lock = join(dir, "active.lock");
		await acquireLock(lock, process.pid);
		expect(await readFile(lock, "utf8")).toBe(String(process.pid));
		await expect(acquireLock(lock, process.pid)).rejects.toMatchObject({ code: "EEXIST" });
	});

	test("reclaims a stale lock left by a dead PID", async () => {
		const dir = await makeTempDir();
		const lock = join(dir, "active.lock");
		// PID 99999999 does not exist on macOS/Linux.
		await writeFile(lock, "99999999", { mode: 0o600 });
		await acquireLock(lock, process.pid);
		expect(await readFile(lock, "utf8")).toBe(String(process.pid));
	});

	test("keeps a fresh empty lock but reclaims an old empty lock", async () => {
		const dir = await makeTempDir();
		const lock = join(dir, "active.lock");
		await writeFile(lock, "", { mode: 0o600 });
		await expect(acquireLock(lock, process.pid)).rejects.toMatchObject({ code: "EEXIST" });

		const old = new Date(Date.now() - 10_000);
		await utimes(lock, old, old);
		await acquireLock(lock, process.pid);
		expect(await readFile(lock, "utf8")).toBe(String(process.pid));
	});
});
