import { beforeEach, describe, expect, test } from "bun:test";

import { createSqliteD1, seedUsers } from "../test/sqlite-d1.js";
import {
	createWatchlist,
	deleteWatchlist,
	getWatchlist,
	listWatchlists,
	updateWatchlist,
} from "./watchlists.js";

describe("watchlists repo", () => {
	let db: D1Database;

	beforeEach(async () => {
		db = createSqliteD1();
		await seedUsers(db, "u1", "other");
	});

	test("create list get update delete", async () => {
		const created = await createWatchlist(db, "u1", { name: "AI" });
		expect(created.name).toBe("AI");
		expect(created.translateEnabled).toBe(true);

		const list = await listWatchlists(db, "u1");
		expect(list).toHaveLength(1);

		const got = await getWatchlist(db, "u1", created.id);
		expect(got?.name).toBe("AI");
		expect(await getWatchlist(db, "other", created.id)).toBeNull();

		const updated = await updateWatchlist(db, "u1", created.id, {
			name: "AI2",
			translateEnabled: false,
		});
		expect(updated?.name).toBe("AI2");
		expect(updated?.translateEnabled).toBe(false);

		expect(await deleteWatchlist(db, "u1", created.id)).toBe(true);
		expect(await listWatchlists(db, "u1")).toHaveLength(0);
	});
});
