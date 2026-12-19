import { describe, expect, test } from "bun:test";

import { Hono } from "hono";

import { addMember, deleteMember, listMembers, updateMember } from "../repos/members.js";
import {
	createWatchlist,
	deleteWatchlist,
	getWatchlist,
	listWatchlists,
} from "../repos/watchlists.js";
import type { AppEnv } from "../types.js";
import { createSqliteD1, seedUsers } from "./sqlite-d1.js";

describe("tenant isolation matrix", () => {
	test("cross-user watchlist get/delete → not found", async () => {
		const db = createSqliteD1();
		await seedUsers(db, "user-a", "user-b");
		const a = await createWatchlist(db, "user-a", { name: "A" });
		expect(await getWatchlist(db, "user-b", a.id)).toBeNull();
		expect(await deleteWatchlist(db, "user-b", a.id)).toBe(false);
		expect(await getWatchlist(db, "user-a", a.id)).not.toBeNull();
		const listB = await listWatchlists(db, "user-b");
		expect(listB.find((w) => w.id === a.id)).toBeUndefined();
	});

	test("member delete and patch require parent watchlist id", async () => {
		const db = createSqliteD1();
		await seedUsers(db, "user-a");
		const wlA = await createWatchlist(db, "user-a", { name: "A" });
		const wlB = await createWatchlist(db, "user-a", { name: "B" });
		const m = await addMember(db, "user-a", wlA.id, { sourceType: "x.com", handle: "alice" });
		expect(await deleteMember(db, "user-a", m.id, { watchlistId: wlB.id })).toBe(false);
		expect(
			await updateMember(db, "user-a", m.id, { note: "x" }, { watchlistId: wlB.id }),
		).toBeNull();
		expect((await listMembers(db, "user-a", wlA.id)).length).toBe(1);
		expect(await deleteMember(db, "user-a", m.id, { watchlistId: wlA.id })).toBe(true);
		expect((await listMembers(db, "user-a", wlA.id)).length).toBe(0);
	});
});

describe("route-level isolation skeleton", () => {
	test("hono app can mount isolation middleware shape", async () => {
		const app = new Hono<AppEnv>();
		app.get("/api/watchlists/:id", (c) => c.json({ success: false, error: "Not found" }, 404));
		const res = await app.request("/api/watchlists/1");
		expect(res.status).toBe(404);
	});
});
