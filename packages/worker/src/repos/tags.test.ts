import { describe, expect, test } from "bun:test";

import { createSqliteD1, seedUsers } from "../test/sqlite-d1.js";
import { createTag, listTags } from "./tags.js";

describe("tags repo", () => {
	test("create and list", async () => {
		const db = createSqliteD1();
		await seedUsers(db, "u1");
		const t = await createTag(db, "u1", "AI", "hsl(0,70%,45%)");
		expect(t.name).toBe("AI");
		expect(await listTags(db, "u1")).toHaveLength(1);
	});
});
