import { describe, expect, test } from "bun:test";

import { createSqliteD1, seedUsers } from "../test/sqlite-d1.js";
import {
	decodeItemCursor,
	deleteItem,
	encodeItemCursor,
	insertItemIgnore,
	listItems,
	updateItem,
} from "./items.js";
import { createWatchlist } from "./watchlists.js";

describe("items repo", () => {
	test("insert dedupe list cursor delete", async () => {
		const db = createSqliteD1();
		await seedUsers(db, "u1");
		const wl = await createWatchlist(db, "u1", { name: "WL" });
		const t0 = Date.now();
		expect(
			await insertItemIgnore(db, "u1", {
				watchlistId: wl.id,
				sourceType: "custom",
				externalId: "a1",
				text: "hello",
				createdAtMs: t0,
				payload: { source_type: "custom" },
			}),
		).toBe("accepted");
		expect(
			await insertItemIgnore(db, "u1", {
				watchlistId: wl.id,
				sourceType: "custom",
				externalId: "a1",
				text: "hello",
				createdAtMs: t0,
				payload: {},
			}),
		).toBe("deduped");
		await insertItemIgnore(db, "u1", {
			watchlistId: wl.id,
			sourceType: "custom",
			externalId: "a2",
			text: "world",
			createdAtMs: t0 - 1000,
			payload: {},
		});

		const page1 = await listItems(db, "u1", wl.id, { limit: 1 });
		expect(page1.items).toHaveLength(1);
		expect(page1.next_cursor).toBeTruthy();
		const page2 = await listItems(db, "u1", wl.id, {
			limit: 1,
			cursor: page1.next_cursor,
		});
		expect(page2.items).toHaveLength(1);
		expect(page2.items[0]?.externalId).toBe("a2");

		const cur = encodeItemCursor(t0, 1);
		expect(decodeItemCursor(cur)).toEqual({ createdAtMs: t0, id: 1 });

		const itemId = page1.items[0]?.id;
		expect(itemId).toBeTypeOf("number");
		expect(await deleteItem(db, "u1", itemId as number)).toBe(true);
	});

	test("listItems filters inclusively by sinceMs with cursor pagination", async () => {
		const db = createSqliteD1();
		await seedUsers(db, "u1");
		const wl = await createWatchlist(db, "u1", { name: "WL" });
		const t0 = Date.now();
		await insertItemIgnore(db, "u1", {
			watchlistId: wl.id,
			sourceType: "custom",
			externalId: "new",
			text: "new",
			createdAtMs: t0,
			payload: {},
		});
		await insertItemIgnore(db, "u1", {
			watchlistId: wl.id,
			sourceType: "custom",
			externalId: "edge",
			text: "edge",
			createdAtMs: t0 - 1000,
			payload: {},
		});
		await insertItemIgnore(db, "u1", {
			watchlistId: wl.id,
			sourceType: "custom",
			externalId: "old",
			text: "old",
			createdAtMs: t0 - 2000,
			payload: {},
		});

		const p1 = await listItems(db, "u1", wl.id, { limit: 1, sinceMs: t0 - 1000 });
		expect(p1.items.map((i) => i.externalId)).toEqual(["new"]);
		expect(p1.next_cursor).toBeTruthy();

		const p2 = await listItems(db, "u1", wl.id, {
			limit: 1,
			sinceMs: t0 - 1000,
			cursor: p1.next_cursor,
		});
		expect(p2.items.map((i) => i.externalId)).toEqual(["edge"]);
		expect(p2.next_cursor).toBeNull();
	});

	test("insertItemIgnore propagates non-conflict FK errors and updateItem binds dynamic indices safely", async () => {
		const db = createSqliteD1();
		await seedUsers(db, "u1");
		const wl = await createWatchlist(db, "u1", { name: "WL" });

		// Targeted ON CONFLICT does NOT swallow FK violations for non-existent watchlistId
		await expect(
			insertItemIgnore(db, "u1", {
				watchlistId: 99999,
				sourceType: "custom",
				externalId: "fk-fail",
				text: "x",
				createdAtMs: Date.now(),
				payload: {},
			}),
		).rejects.toThrow(/FOREIGN KEY/i);

		await insertItemIgnore(db, "u1", {
			watchlistId: wl.id,
			sourceType: "custom",
			externalId: "u-1",
			title: "T0",
			authorUsername: "a0",
			text: "Body 0",
			createdAtMs: Date.now(),
			payload: {},
		});
		const item = (await listItems(db, "u1", wl.id)).items[0];
		expect(item).toBeDefined();
		if (!item) return;

		// Combined title + authorUsername + text edit with watchlistId scope
		const updated = await updateItem(
			db,
			"u1",
			item.id,
			{ title: "T1", authorUsername: "a1", text: "Body 1" },
			{ watchlistId: wl.id },
		);
		expect(updated).toMatchObject({
			title: "T1",
			authorUsername: "a1",
			text: "Body 1",
			contentVersion: 2,
		});
		expect(
			await updateItem(db, "u1", item.id, { text: "Body 2" }, { watchlistId: 999 }),
		).toBeNull();
	});
});
