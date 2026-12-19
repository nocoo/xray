import { describe, expect, test } from "bun:test";

import { createSqliteD1, seedUsers } from "../test/sqlite-d1.js";
import {
	addGroupMember,
	createGroup,
	deleteGroup,
	deleteGroupMember,
	getGroup,
	listGroupMembers,
	listGroups,
	updateGroup,
} from "./groups.js";

describe("groups repo", () => {
	test("crud + members", async () => {
		const db = createSqliteD1();
		await seedUsers(db, "u1");
		const g = await createGroup(db, "u1", { name: "Core" });
		expect((await listGroups(db, "u1"))[0]?.name).toBe("Core");
		await updateGroup(db, "u1", g.id, { name: "Core2" });
		expect((await getGroup(db, "u1", g.id))?.name).toBe("Core2");
		const m = await addGroupMember(db, "u1", g.id, {
			sourceType: "custom",
			handle: "Hermes",
		});
		expect(m.handle).toBe("hermes");
		expect(await listGroupMembers(db, "u1", g.id)).toHaveLength(1);
		expect(await deleteGroupMember(db, "u1", m.id)).toBe(true);
		expect(await deleteGroup(db, "u1", g.id)).toBe(true);
	});
});
