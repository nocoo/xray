import { describe, expect, test } from "bun:test";

import { mintPushToken, sha256Hex } from "../lib/push-token-crypto.js";
import { addMember } from "../repos/members.js";
import { createPushToken } from "../repos/tokens.js";
import { createWatchlist } from "../repos/watchlists.js";
import { createWorkerHarness } from "../test/http-harness.js";
import { seedUsers } from "../test/sqlite-d1.js";

async function mintWithScopes(db: D1Database, userId: string, scopes: string[]) {
	const minted = await mintPushToken();
	const hash = await sha256Hex(minted.plaintext);
	const created = await createPushToken(db, userId, "test", minted.tokenPrefix, hash);
	await db
		.prepare("UPDATE push_tokens SET scopes = ? WHERE id = ?")
		.bind(JSON.stringify(scopes), created.id)
		.run();
	return minted.plaintext;
}

describe("ingestGraphRoute", () => {
	test("401 without bearer", async () => {
		const h = createWorkerHarness();
		const res = await h.call("/api/v1/ingest/graph", {
			headers: { host: "xray-ingest.worker.hexly.ai" },
		});
		expect(res.status).toBe(401);
	});

	test("403 when token lacks ingest:read", async () => {
		const h = createWorkerHarness();
		await seedUsers(h.db, "u1");
		const token = await mintWithScopes(h.db, "u1", ["ingest:push"]);
		const res = await h.call("/api/v1/ingest/graph", { headers: h.ingestHdr(token) });
		expect(res.status).toBe(403);
	});

	test("429 when rate limited", async () => {
		const h = createWorkerHarness({ XRAY_INGEST_RL: { limit: async () => ({ success: false }) } });
		await seedUsers(h.db, "u1");
		const token = await mintWithScopes(h.db, "u1", ["ingest:read"]);
		const res = await h.call("/api/v1/ingest/graph", { headers: h.ingestHdr(token) });
		expect(res.status).toBe(429);
	});

	test("200 empty graph", async () => {
		const h = createWorkerHarness();
		await seedUsers(h.db, "u1");
		const token = await mintWithScopes(h.db, "u1", ["ingest:read", "ingest:push"]);
		const res = await h.call("/api/v1/ingest/graph", { headers: h.ingestHdr(token) });
		expect(res.status).toBe(200);
		expect(res.body).toEqual({ watchlists: [] });
	});

	test("200 owner x.com members only", async () => {
		const h = createWorkerHarness();
		await seedUsers(h.db, "u1");
		const token = await mintWithScopes(h.db, "u1", ["ingest:read"]);
		const wl1 = await createWatchlist(h.db, "u1", { name: "AI" });
		const wl2 = await createWatchlist(h.db, "u1", { name: "Empty" });
		await addMember(h.db, "u1", wl1.id, { sourceType: "x.com", handle: "sama" });
		await addMember(h.db, "u1", wl1.id, { sourceType: "custom", handle: "note" });

		const res = await h.call("/api/v1/ingest/graph", { headers: h.ingestHdr(token) });
		expect(res.status).toBe(200);
		expect(res.body).toEqual({
			watchlists: [
				{ id: wl1.id, name: "AI", members: [{ handle: "sama", sourceType: "x.com" }] },
				{ id: wl2.id, name: "Empty", members: [] },
			],
		});
	});

	test("uses a single batched query across multiple watchlists, preserves ordering, and touches token", async () => {
		const h = createWorkerHarness();
		await seedUsers(h.db, "u1", "u2");
		const token = await mintWithScopes(h.db, "u1", ["ingest:read"]);
		const wl1 = await createWatchlist(h.db, "u1", { name: "First" });
		const wl2 = await createWatchlist(h.db, "u1", { name: "Second" });
		const wl3 = await createWatchlist(h.db, "u1", { name: "Empty" });
		const foreign = await createWatchlist(h.db, "u2", { name: "Foreign" });
		await addMember(h.db, "u1", wl1.id, { sourceType: "x.com", handle: "zeta" });
		await addMember(h.db, "u1", wl1.id, { sourceType: "x.com", handle: "alpha" });
		await addMember(h.db, "u1", wl2.id, { sourceType: "x.com", handle: "beta" });
		await addMember(h.db, "u2", foreign.id, { sourceType: "x.com", handle: "other" });

		let batchCalls = 0;
		const origBatch = h.db.batch.bind(h.db);
		h.db.batch = (stmts: D1PreparedStatement[]) => {
			batchCalls++;
			return origBatch(stmts);
		};

		const res = await h.call("/api/v1/ingest/graph", { headers: h.ingestHdr(token) });
		expect(res.status).toBe(200);
		expect(batchCalls).toBe(1);
		expect(res.body).toEqual({
			watchlists: [
				{
					id: wl1.id,
					name: "First",
					members: [
						{ handle: "zeta", sourceType: "x.com" },
						{ handle: "alpha", sourceType: "x.com" },
					],
				},
				{ id: wl2.id, name: "Second", members: [{ handle: "beta", sourceType: "x.com" }] },
				{ id: wl3.id, name: "Empty", members: [] },
			],
		});
		const row = await h.db
			.prepare("SELECT last_used_at_ms FROM push_tokens WHERE user_id = 'u1'")
			.first<{ last_used_at_ms: number | null }>();
		expect(row?.last_used_at_ms).not.toBeNull();
	});
});
