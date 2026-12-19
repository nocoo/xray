import { describe, expect, test } from "bun:test";

import { parseMemberImportText } from "../lib/twitter-export.js";
import { createSqliteD1, seedUsers } from "../test/sqlite-d1.js";
import {
	addGroupMember,
	bulkImportGroupMembers,
	copyGroupMembersToWatchlist,
	createGroup,
	listGroupMembers,
} from "./groups.js";
import { listMembers } from "./members.js";
import { createWatchlist } from "./watchlists.js";

describe("bulkImportGroupMembers + copyGroupMembersToWatchlist", () => {
	test("import handles then copy to watchlist is idempotent", async () => {
		const db = createSqliteD1();
		await seedUsers(db, "u1");
		const g = await createGroup(db, "u1", { name: "G" });
		const seeds = parseMemberImportText("@alice\nbob\n@alice\n");
		expect(seeds).not.toBeNull();
		if (!seeds) return;
		const imp = await bulkImportGroupMembers(db, "u1", g.id, seeds);
		expect(imp.added).toBe(2);
		expect(imp.skipped).toBe(0);

		const again = await bulkImportGroupMembers(db, "u1", g.id, seeds);
		expect(again.added).toBe(0);
		expect(again.skipped).toBe(2);

		const members = await listGroupMembers(db, "u1", g.id);
		expect(members.map((m) => m.handle).sort()).toEqual(["alice", "bob"]);

		const wl = await createWatchlist(db, "u1", { name: "WL" });
		const copy = await copyGroupMembersToWatchlist(db, "u1", g.id, wl.id);
		expect(copy.added).toBe(2);
		expect(await listMembers(db, "u1", wl.id)).toHaveLength(2);

		const copy2 = await copyGroupMembersToWatchlist(db, "u1", g.id, wl.id);
		expect(copy2.added).toBe(0);
		expect(copy2.skipped).toBe(2);
	});

	test("cross-user group → not found", async () => {
		const db = createSqliteD1();
		await seedUsers(db, "u1", "u2");
		const g = await createGroup(db, "u1", { name: "G" });
		await addGroupMember(db, "u1", g.id, { sourceType: "x.com", handle: "x" });
		const wl = await createWatchlist(db, "u2", { name: "WL2" });
		await expect(copyGroupMembersToWatchlist(db, "u2", g.id, wl.id)).rejects.toThrow(/not found/i);
	});

	test("copy selected memberIds only", async () => {
		const db = createSqliteD1();
		await seedUsers(db, "u1");
		const g = await createGroup(db, "u1", { name: "G" });
		const a = await addGroupMember(db, "u1", g.id, { sourceType: "x.com", handle: "alice" });
		await addGroupMember(db, "u1", g.id, { sourceType: "x.com", handle: "bob" });
		const wl = await createWatchlist(db, "u1", { name: "WL" });
		const copy = await copyGroupMembersToWatchlist(db, "u1", g.id, wl.id, { memberIds: [a.id] });
		expect(copy.added).toBe(1);
		expect(copy.total).toBe(1);
		expect((await listMembers(db, "u1", wl.id)).map((m) => m.handle)).toEqual(["alice"]);
	});

	test("selected copy chunks at 14 rows (7 binds/row under D1 100-param limit)", async () => {
		const db = createSqliteD1();
		await seedUsers(db, "u1");
		const g = await createGroup(db, "u1", { name: "G" });
		const ids: number[] = [];
		for (let i = 0; i < 15; i++) {
			const m = await addGroupMember(db, "u1", g.id, {
				sourceType: "x.com",
				handle: `user${String(i).padStart(2, "0")}`,
			});
			ids.push(m.id);
		}
		const wl = await createWatchlist(db, "u1", { name: "WL" });
		const copy = await copyGroupMembersToWatchlist(db, "u1", g.id, wl.id, { memberIds: ids });
		expect(copy.added).toBe(15);
		expect(copy.total).toBe(15);
		expect(await listMembers(db, "u1", wl.id)).toHaveLength(15);
	});
});
