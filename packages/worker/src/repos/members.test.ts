import { describe, expect, test } from "bun:test";

import { createSqliteD1, seedUsers } from "../test/sqlite-d1.js";
import {
	addMember,
	deleteMember,
	listMembers,
	MemberConflictError,
	MemberNotFoundError,
	MemberValidationError,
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

	test("inline tags preserve empty array, nocase ordering, colors, and atomic ownership checks", async () => {
		const db = createSqliteD1();
		await seedUsers(db, "u1", "u2");
		const wl1 = await createWatchlist(db, "u1", { name: "WL1" });
		const wl2 = await createWatchlist(db, "u1", { name: "WL2" });
		const tZ = await createTag(db, "u1", "zulu", "red");
		const tA = await createTag(db, "u1", "Alpha", "green");
		const tB = await createTag(db, "u1", "beta", "blue");
		const foreignTag = await createTag(db, "u2", "Foreign", "gray");

		// Member without tags returns exact [] (never [null])
		const plain = await addMember(db, "u1", wl1.id, { sourceType: "x.com", handle: "plain" });
		expect(plain.tags).toEqual([]);

		// Member with multiple tags returns NOCASE sorted tags with colors
		const tagged = await addMember(db, "u1", wl1.id, {
			sourceType: "x.com",
			handle: "tagged",
			tagIds: [tZ.id, tB.id, tA.id],
		});
		expect(tagged.tags).toEqual([
			{ id: tA.id, name: "Alpha", color: "green" },
			{ id: tB.id, name: "beta", color: "blue" },
			{ id: tZ.id, name: "zulu", color: "red" },
		]);

		const listed = await listMembers(db, "u1", wl1.id);
		expect(listed.map((m) => [m.handle, m.tags.map((t) => t.name)])).toEqual([
			["plain", []],
			["tagged", ["Alpha", "beta", "zulu"]],
		]);

		// Invalid/foreign tagIds on add leaves no partial member
		await expect(
			addMember(db, "u1", wl1.id, {
				sourceType: "x.com",
				handle: "ghost",
				tagIds: [tA.id, foreignTag.id],
			}),
		).rejects.toBeInstanceOf(MemberValidationError);
		expect((await listMembers(db, "u1", wl1.id)).map((m) => m.handle)).toEqual(["plain", "tagged"]);

		// Invalid/foreign tagIds on update leaves existing note and tags intact
		await expect(
			updateMember(db, "u1", tagged.id, { note: "should-not-save", tagIds: [foreignTag.id] }),
		).rejects.toBeInstanceOf(MemberValidationError);
		expect((await listMembers(db, "u1", wl1.id))[1]).toMatchObject({
			note: null,
			tags: [
				{ id: tA.id, name: "Alpha", color: "green" },
				{ id: tB.id, name: "beta", color: "blue" },
				{ id: tZ.id, name: "zulu", color: "red" },
			],
		});

		// Foreign tenant or wrong watchlistId returns null and does not clear tags
		expect(await updateMember(db, "u2", tagged.id, { tagIds: [] })).toBeNull();
		expect(
			await updateMember(db, "u1", tagged.id, { tagIds: [] }, { watchlistId: wl2.id }),
		).toBeNull();
		expect((await listMembers(db, "u1", wl1.id))[1]?.tags).toHaveLength(3);

		// Concurrent field PATCHes (note vs displayName vs tagIds) never overwrite each other
		await Promise.all([
			updateMember(db, "u1", tagged.id, { note: "N" }),
			updateMember(db, "u1", tagged.id, { displayName: "D" }),
		]);
		const afterConcurrent = (await listMembers(db, "u1", wl1.id)).find((m) => m.id === tagged.id);
		expect(afterConcurrent).toMatchObject({ displayName: "D", note: "N" });

		// Deleting target tag before batch rolls back atomically, preserving existing tags & note
		await db.prepare("DELETE FROM tags WHERE id = ?").bind(tB.id).run();
		await expect(
			updateMember(db, "u1", tagged.id, { note: "lost-note", tagIds: [tB.id] }),
		).rejects.toBeInstanceOf(MemberValidationError);
		const afterFailedSwap = (await listMembers(db, "u1", wl1.id)).find((m) => m.id === tagged.id);
		expect(afterFailedSwap?.note).toBe("N");
		expect(afterFailedSwap?.tags.map((t) => t.name)).toEqual(["Alpha", "zulu"]);

		// Missing/deleted parent watchlist triggers MemberNotFoundError (404), NOT MemberConflictError (409)
		await expect(
			addMember(db, "u1", 99999, { sourceType: "x.com", handle: "orphan" }),
		).rejects.toBeInstanceOf(MemberNotFoundError);
	});
});
