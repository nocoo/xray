import { describe, expect, test } from "bun:test";

import { createSqliteD1, seedUsers } from "../test/sqlite-d1.js";
import { createChannel } from "./channels.js";
import {
	CHANNEL_KEY_SCOPES,
	createChannelKey,
	createPushToken,
	findActiveTokenByHash,
	listChannelKeys,
	listManagedTokens,
	listPushTokens,
	revokeChannelKey,
	revokePushToken,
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
		expect(
			await updatePushToken(db, "u1", watch.id, "renamed-watch", ["ingest:read", "posts:read"]),
		).toBe(true);
		expect(await updateChannelKey(db, "u1", ch.id, key.id, "renamed-key")).toBe(true);
		expect(
			await updateChannelKey(db, "u1", ch.id, key.id, "renamed-key", [
				"articles:read",
				"articles:write",
			]),
		).toBe(true);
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
});

async function tokenScopes(db: D1Database, hash: string): Promise<string> {
	const row = await findActiveTokenByHash(db, hash);
	return (row as { scopes: string }).scopes;
}
