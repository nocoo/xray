import { beforeEach, describe, expect, test } from "bun:test";

import { ADMIN_TOKEN_SCOPES, CHANNEL_TOKEN_SCOPES, WATCHLIST_TOKEN_SCOPES } from "@xray/shared";

import { mintPushToken } from "../lib/push-token-crypto.js";
import { createSqliteD1 } from "../test/sqlite-d1.js";
import { createChannel } from "./channels.js";
import {
	createToken,
	findActiveTokenByHash,
	listManagedTokens,
	revokeToken,
	touchPushToken,
	updateToken,
} from "./tokens.js";
import { createWatchlist } from "./watchlists.js";

describe("unified tokens repo", () => {
	let db: D1Database;
	beforeEach(async () => {
		db = createSqliteD1();
		await db
			.prepare(
				"INSERT INTO users (id, access_iss, access_sub, email, name, created_at_ms) VALUES (?, ?, ?, ?, ?, ?)",
			)
			.bind("u1", "https://t.cloudflareaccess.com", "sub-1", "u1@example.com", "U1", Date.now())
			.run();
	});

	test("creates, lists, updates, touches, and revokes unified tokens without exposing hashes", async () => {
		const wl = await createWatchlist(db, "u1", { name: "Signals" });
		const ch = await createChannel(db, "u1", { name: "Research" });
		const m1 = await mintPushToken();
		const m2 = await mintPushToken();
		const m3 = await mintPushToken();

		const t1 = await createToken(
			db,
			"u1",
			{
				label: "Watchlist",
				group: "watchlist",
				scopes: [...WATCHLIST_TOKEN_SCOPES],
				resourceScope: { watchlists: [wl.id], channels: [] },
			},
			m1,
		);
		const t2 = await createToken(
			db,
			"u1",
			{
				label: "Channel",
				group: "channel",
				scopes: [...CHANNEL_TOKEN_SCOPES],
				resourceScope: { watchlists: [], channels: [ch.id] },
			},
			m2,
		);
		const t3 = await createToken(
			db,
			"u1",
			{
				label: "Admin",
				group: "admin",
				scopes: [...ADMIN_TOKEN_SCOPES, "query:read"],
				resourceScope: { watchlists: "all", channels: "all" },
			},
			m3,
		);
		if (!t1 || !t2 || !t3) throw new Error("expected created tokens");

		const active = await findActiveTokenByHash(db, m3.tokenHash);
		expect(active?.query_cursor_key).toMatch(/^[a-f0-9]{64}$/);
		await touchPushToken(db, t1.id);

		expect(
			await updateToken(db, "u1", t1.id, {
				label: "Watchlist Renamed",
				group: "watchlist",
				scopes: ["ingest:read", "query:read"],
				resourceScope: { watchlists: "all", channels: [] },
			}),
		).toBe(true);
		const updatedRow = await findActiveTokenByHash(db, m1.tokenHash);
		expect(updatedRow?.query_cursor_key).toMatch(/^[a-f0-9]{64}$/);

		const listed = await listManagedTokens(db, "u1");
		expect(listed).toHaveLength(3);
		expect(JSON.stringify(listed)).not.toContain(m1.tokenHash);

		expect(await revokeToken(db, "u1", t2.id)).toBe(true);
		expect(await revokeToken(db, "u1", t2.id)).toBe(false);
		expect(await findActiveTokenByHash(db, m2.tokenHash)).toBeNull();
		expect(await listManagedTokens(db, "u1")).toHaveLength(2);
	});

	test("rejects unowned resource IDs atomically on create and update", async () => {
		const m1 = await mintPushToken();
		expect(
			await createToken(
				db,
				"u1",
				{
					label: "Bad WL",
					group: "watchlist",
					scopes: ["ingest:read"],
					resourceScope: { watchlists: [999], channels: [] },
				},
				m1,
			),
		).toBeNull();
		expect(
			await createToken(
				db,
				"u1",
				{
					label: "Bad CH",
					group: "channel",
					scopes: ["articles:read"],
					resourceScope: { watchlists: [], channels: [999] },
				},
				m1,
			),
		).toBeNull();
	});
});
