import { beforeEach, describe, expect, test } from "bun:test";

import { createSqliteD1, seedUsers } from "../test/sqlite-d1.js";
import { addMember } from "./members.js";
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
		const created = await createWatchlist(db, "u1", { name: "AI", description: "desc" });
		expect(created.name).toBe("AI");
		expect(created.description).toBe("desc");
		expect(created.translateEnabled).toBe(true);
		expect(created.memberCount).toBe(0);

		await addMember(db, "u1", created.id, { sourceType: "x.com", handle: "alice" });

		const list = await listWatchlists(db, "u1");
		expect(list).toHaveLength(1);
		expect(list[0]?.memberCount).toBe(1);

		const got = await getWatchlist(db, "u1", created.id);
		expect(got?.name).toBe("AI");
		expect(got?.memberCount).toBe(1);
		expect(await getWatchlist(db, "other", created.id)).toBeNull();

		const updated = await updateWatchlist(db, "u1", created.id, {
			name: "AI2",
			translateEnabled: false,
		});
		expect(updated).toMatchObject({
			name: "AI2",
			description: "desc",
			icon: "eye",
			translateEnabled: false,
			memberCount: 1,
		});

		const iconUpdated = await updateWatchlist(db, "u1", created.id, {
			description: "  ",
			icon: "  ",
		});
		expect(iconUpdated).toMatchObject({
			name: "AI2",
			description: null,
			icon: "eye",
			memberCount: 1,
		});

		expect(await updateWatchlist(db, "u1", created.id, {})).toMatchObject({
			name: "AI2",
			memberCount: 1,
		});
		expect(await updateWatchlist(db, "other", created.id, { name: "Hijack" })).toBeNull();
		expect((await getWatchlist(db, "u1", created.id))?.name).toBe("AI2");

		expect(await deleteWatchlist(db, "u1", created.id)).toBe(true);
		expect(await listWatchlists(db, "u1")).toHaveLength(0);
	});
});
