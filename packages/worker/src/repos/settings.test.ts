import { describe, expect, test } from "bun:test";

import { createSqliteD1, seedUsers } from "../test/sqlite-d1.js";
import { getSetting, getWindowHours, setSetting } from "./settings.js";

describe("settings repo", () => {
	test("window hours default and clamp via set", async () => {
		const db = createSqliteD1();
		await seedUsers(db, "u1");
		expect(await getWindowHours(db, "u1")).toBe(24);
		await setSetting(db, "u1", "ingest.windowHours", "48");
		expect(await getSetting(db, "u1", "ingest.windowHours")).toBe("48");
		expect(await getWindowHours(db, "u1")).toBe(48);
	});
});
