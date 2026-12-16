import { describe, expect, test } from "vitest";
import { createSqliteD1, seedUsers } from "../test/sqlite-d1.js";
import { listIngestLogsForWatchlist, listRecentIngestLogs } from "./ingest-logs.js";
import { createWatchlist } from "./watchlists.js";

describe("ingest logs list", () => {
	test("scopes by user and watchlist", async () => {
		const db = createSqliteD1();
		await seedUsers(db, "u1", "u2");
		const wl1 = await createWatchlist(db, "u1", { name: "WL1" });
		const wl2 = await createWatchlist(db, "u1", { name: "WL2" });
		const wlOther = await createWatchlist(db, "u2", { name: "Other" });

		const ins = db.prepare(
			"INSERT INTO ingest_logs (user_id, watchlist_id, attempted, accepted, deduped, rejected, errors_json, created_at_ms) VALUES (?, ?, ?, ?, ?, 0, NULL, ?)",
		);
		await ins.bind("u1", wl1.id, 3, 2, 1, 200).run();
		await ins.bind("u1", wl2.id, 1, 1, 0, 100).run();
		await ins.bind("u2", wlOther.id, 9, 9, 0, 300).run();

		const wl = await listIngestLogsForWatchlist(db, "u1", wl1.id, 10);
		expect(wl).toHaveLength(1);
		expect(wl[0]?.accepted).toBe(2);
		const recent = await listRecentIngestLogs(db, "u1", 10);
		expect(recent).toHaveLength(2);
		expect(recent.every((r) => r.watchlistId === wl1.id || r.watchlistId === wl2.id)).toBe(true);
	});
});
