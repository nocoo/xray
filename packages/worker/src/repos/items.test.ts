import { describe, expect, test } from "vitest";
import { createSqliteD1, seedUsers } from "../test/sqlite-d1.js";
import {
	decodeItemCursor,
	deleteItem,
	encodeItemCursor,
	insertItemIgnore,
	listItems,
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
});
