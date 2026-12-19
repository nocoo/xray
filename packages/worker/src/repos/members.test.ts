import { describe, expect, test } from "bun:test";

import { createSqliteD1, seedUsers } from "../test/sqlite-d1.js";
import {
	addMember,
	deleteMember,
	listMembers,
	MemberConflictError,
	updateMember,
} from "./members.js";
import { createTag } from "./tags.js";
import { createWatchlist } from "./watchlists.js";

describe("members repo", () => {
	test("add list update delete + conflict", async () => {
		const db = createSqliteD1();
		await seedUsers(db, "u1");
		const wl = await createWatchlist(db, "u1", { name: "WL" });
		const tag = await createTag(db, "u1", "AI", "blue");
		const m = await addMember(db, "u1", wl.id, {
			sourceType: "x.com",
			handle: "@KarPathy",
			tagIds: [tag.id],
		});
		expect(m.handle).toBe("karpathy");
		expect(m.tags[0]?.name).toBe("AI");

		await expect(
			addMember(db, "u1", wl.id, { sourceType: "x.com", handle: "karpathy" }),
		).rejects.toBeInstanceOf(MemberConflictError);

		const updated = await updateMember(db, "u1", m.id, { note: "hi", tagIds: [] });
		expect(updated?.note).toBe("hi");
		expect(updated?.tags).toEqual([]);

		const retagged = await updateMember(db, "u1", m.id, { tagIds: [tag.id] });
		expect(retagged?.tags[0]?.name).toBe("AI");
		expect(retagged?.note).toBe("hi");

		const list = await listMembers(db, "u1", wl.id);
		expect(list).toHaveLength(1);
		expect(list[0]?.tags[0]?.name).toBe("AI");
		expect(await deleteMember(db, "u1", m.id)).toBe(true);
	});
});
