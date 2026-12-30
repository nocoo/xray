import { describe, expect, test } from "bun:test";

import { createSqliteD1, seedUsers } from "../test/sqlite-d1.js";
import { createChannel } from "./channels.js";
import {
	CHANNEL_KEY_SCOPES,
	createChannelKey,
	createPushToken,
	createQueryToken,
	findActiveTokenByHash,
	listChannelKeys,
	listManagedTokens,
	listPushTokens,
	revokeChannelKey,
	revokePushToken,
	revokeQueryToken,
	touchPushToken,
	updateChannelKey,
	updatePushToken,
} from "./tokens.js";

describe("push-tokens repo", () => {
	test("create list revoke touch", async () => {
		const db = createSqliteD1();
		await seedUsers(db, "u1");
		const t = await createPushToken(db, "u1", "cli", "abcd1234", "hash1");
		expect(t.tokenPrefix).toBe("abcd1234");
		expect(await listPushTokens(db, "u1")).toHaveLength(1);
		expect((await findActiveTokenByHash(db, "hash1"))?.id).toBe(t.id);
		await touchPushToken(db, t.id);
		expect(await revokePushToken(db, "u1", t.id)).toBe(true);
		expect(await listPushTokens(db, "u1")).toHaveLength(0);
	});

	test("channel keys are excluded from watchlist token list and scoped to their channel", async () => {
		const db = createSqliteD1();
		await seedUsers(db, "u1", "u2");
		const ch = await createChannel(db, "u1", { name: "Research" });
		await createPushToken(db, "u1", "watchlist", "aaaa1111", "hash-wl");
		const key = await createChannelKey(db, "u1", ch.id, "Research Agent", "bbbb2222", "hash-ch");
		expect(key).toMatchObject({
			channelId: ch.id,
			label: "Research Agent",
			tokenPrefix: "bbbb2222",
		});
		expect(JSON.parse(String(await tokenScopes(db, "hash-ch")))).toEqual([...CHANNEL_KEY_SCOPES]);
		const listed = await listPushTokens(db, "u1");
		expect(listed).toHaveLength(1);
		expect(listed[0]?.label).toBe("watchlist");
		const keys = await listChannelKeys(db, "u1", ch.id);
		expect(keys).toHaveLength(1);
		expect(keys[0]).toMatchObject({ id: key.id, channelId: ch.id, label: "Research Agent" });
		expect(await listChannelKeys(db, "u1", ch.id + 1)).toHaveLength(0);
		expect(await listChannelKeys(db, "u2", ch.id)).toHaveLength(0);
		expect(await revokeChannelKey(db, "u1", ch.id, key.id)).toBe(true);
		expect(await revokeChannelKey(db, "u1", ch.id, key.id)).toBe(false);
		expect(await revokeChannelKey(db, "u1", ch.id + 1, key.id + 1)).toBe(false);
		expect(await listChannelKeys(db, "u1", ch.id)).toHaveLength(0);
	});

	test("listManagedTokens returns active watchlist and channel keys without hashes", async () => {
		const db = createSqliteD1();
		await seedUsers(db, "u1", "u2");
		const ch = await createChannel(db, "u1", { name: "ch-3" });
		const watch = await createPushToken(db, "u1", "watchlist", "aaaa1111", "hash-wl");
		const key = await createChannelKey(db, "u1", ch.id, "Research Agent", "bbbb2222", "hash-ch");
		await createPushToken(db, "u2", "other", "cccc3333", "hash-other");
		const listed = await listManagedTokens(db, "u1");
		expect(listed).toHaveLength(2);
		expect(listed.map((t) => t.id).sort()).toEqual([watch.id, key.id].sort());
		expect(listed.find((t) => t.id === watch.id)).toMatchObject({
			label: "watchlist",
			channelId: null,
			channelName: null,
			tags: [],
		});
		expect(listed.find((t) => t.id === key.id)).toMatchObject({
			label: "Research Agent",
			channelId: ch.id,
			channelName: "ch-3",
			scopes: [...CHANNEL_KEY_SCOPES],
		});
		expect(JSON.stringify(listed)).not.toMatch(/token_hash|hash-wl|hash-ch/);
		expect(await updatePushToken(db, "u1", watch.id, "renamed-watch")).toBe(true);
		expect((await listManagedTokens(db, "u1")).find((t) => t.id === watch.id)?.scopes).toHaveLength(
			watch.scopes.length,
		);
		expect(
			await updatePushToken(db, "u1", watch.id, "renamed-watch", ["ingest:read", "posts:read"]),
		).toBe(true);
		expect((await listManagedTokens(db, "u1")).find((t) => t.id === watch.id)?.scopes).toEqual([
			"ingest:read",
			"posts:read",
		]);
		expect(await updateChannelKey(db, "u1", ch.id, key.id, "renamed-key")).toBe(true);
		expect((await listChannelKeys(db, "u1", ch.id))[0]?.scopes).toEqual([...CHANNEL_KEY_SCOPES]);
		expect(
			await updateChannelKey(db, "u1", ch.id, key.id, "renamed-key", [
				"articles:read",
				"articles:write",
			]),
		).toBe(true);
		expect((await listChannelKeys(db, "u1", ch.id))[0]?.scopes).toEqual([
			"articles:read",
			"articles:write",
		]);
		expect(await updatePushToken(db, "u1", key.id, "nope")).toBe(false);
		expect(await updateChannelKey(db, "u1", ch.id, watch.id, "nope")).toBe(false);
		expect(await updatePushToken(db, "u2", watch.id, "nope")).toBe(false);
		await revokePushToken(db, "u1", watch.id);
		expect(await updatePushToken(db, "u1", watch.id, "dead")).toBe(false);
		expect((await listManagedTokens(db, "u1")).map((t) => t.label)).toEqual(["renamed-key"]);
	});

	test("degraded D1 responses fall back safely", async () => {
		const nullResults = {
			prepare() {
				const stmt = {
					bind() {
						return stmt;
					},
					async all<T>() {
						return { results: null as T[] };
					},
					async run() {
						return { meta: {} };
					},
				};
				return stmt;
			},
		} as unknown as D1Database;
		expect(await listChannelKeys(nullResults, "u1", 1)).toEqual([]);
		expect(await listManagedTokens(nullResults, "u1")).toEqual([]);
		expect(await revokeChannelKey(nullResults, "u1", 1, 2)).toBe(false);
		expect(await updatePushToken(nullResults, "u1", 1, "x")).toBe(false);
		expect(await updateChannelKey(nullResults, "u1", 1, 2, "x")).toBe(false);
	});

	test("revoke matrix preserves frozen predicates across watchlist, channel, foreign, and query tokens", async () => {
		const db = createSqliteD1();
		await seedUsers(db, "u1", "u2");
		const ch = await createChannel(db, "u1", { name: "C1" });
		const wlTok = await createPushToken(db, "u1", "wl", "w1111111", "hash-w1");
		const chKeyViaPush = await createChannelKey(db, "u1", ch.id, "ck1", "c1111111", "hash-c1");
		const chKeyViaChan = await createChannelKey(db, "u1", ch.id, "ck2", "c2222222", "hash-c2");
		const qTok = await createQueryToken(
			db,
			"u1",
			{ label: "q", access: { watchlistIds: [], channelIds: [ch.id] } },
			{ tokenPrefix: "q1111111", tokenHash: "hash-q1" },
		);
		expect(qTok).not.toBeNull();
		if (!qTok) return;

		// Foreign tenant cannot revoke any token
		expect(await revokePushToken(db, "u2", wlTok.id)).toBe(false);
		expect(await revokePushToken(db, "u2", chKeyViaPush.id)).toBe(false);
		expect(await revokeChannelKey(db, "u2", ch.id, chKeyViaChan.id)).toBe(false);
		expect(await revokeQueryToken(db, "u2", qTok.id)).toBe(false);

		// Query token is excluded from revokePushToken and revokeChannelKey
		expect(await revokePushToken(db, "u1", qTok.id)).toBe(false);
		expect(await revokeChannelKey(db, "u1", ch.id, qTok.id)).toBe(false);
		expect(await revokeQueryToken(db, "u1", qTok.id)).toBe(true);
		expect(await revokeQueryToken(db, "u1", qTok.id)).toBe(false);

		// Same-tenant channel key can be revoked via either revokePushToken (frozen predicate) or revokeChannelKey
		expect(await revokePushToken(db, "u1", chKeyViaPush.id)).toBe(true);
		expect(await revokePushToken(db, "u1", chKeyViaPush.id)).toBe(false);
		expect(await revokeChannelKey(db, "u1", ch.id, chKeyViaChan.id)).toBe(true);
		expect(await revokeChannelKey(db, "u1", ch.id, chKeyViaChan.id)).toBe(false);

		// Watchlist token cannot be revoked via revokeChannelKey, only revokePushToken
		expect(await revokeChannelKey(db, "u1", ch.id, wlTok.id)).toBe(false);
		expect(await revokePushToken(db, "u1", wlTok.id)).toBe(true);
		expect(await revokePushToken(db, "u1", wlTok.id)).toBe(false);
	});
});

async function tokenScopes(db: D1Database, hash: string): Promise<string> {
	const row = await findActiveTokenByHash(db, hash);
	return (row as { scopes: string }).scopes;
}
