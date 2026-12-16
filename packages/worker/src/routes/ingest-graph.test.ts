import { describe, expect, test } from "vitest";
import { mintPushToken, sha256Hex } from "../lib/push-token-crypto.js";
import { addMember } from "../repos/members.js";
import { createPushToken } from "../repos/push-tokens.js";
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
});
