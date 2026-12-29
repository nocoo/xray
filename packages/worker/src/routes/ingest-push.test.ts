import { describe, expect, test } from "bun:test";

import { mintPushToken, sha256Hex } from "../lib/push-token-crypto.js";
import { insertItemIgnore } from "../repos/items.js";
import { createPushToken } from "../repos/tokens.js";
import { createWatchlist } from "../repos/watchlists.js";
import { createWorkerHarness } from "../test/http-harness.js";
import { seedUsers } from "../test/sqlite-d1.js";

async function setupPush(scopes = ["ingest:read", "ingest:push"], withWatchlist = true) {
	const h = createWorkerHarness({ XRAY_INGEST_RL: { limit: async () => ({ success: true }) } });
	await seedUsers(h.db, "u1");
	const minted = await mintPushToken();
	const hash = await sha256Hex(minted.plaintext);
	const created = await createPushToken(h.db, "u1", "cli", minted.tokenPrefix, hash);
	await h.db
		.prepare("UPDATE push_tokens SET scopes = ? WHERE id = ?")
		.bind(JSON.stringify(scopes), created.id)
		.run();
	const wl = withWatchlist ? await createWatchlist(h.db, "u1", { name: "WL" }) : null;
	return { h, token: minted.plaintext, watchlistId: wl?.id ?? 999 };
}

describe("ingestPushRoute", () => {
	test("403 when token lacks ingest:push", async () => {
		const { h, token } = await setupPush(["ingest:read"]);
		const res = await h.call("/api/v1/ingest/push", {
			method: "POST",
			headers: h.ingestHdr(token),
		});
		expect(res.status).toBe(403);
	});

	test("rejects missing token and oversized content-length", async () => {
		const { h } = await setupPush();
		expect(
			(
				await h.call("/api/v1/ingest/push", {
					method: "POST",
					headers: { host: "xray-ingest.worker.hexly.ai" },
				})
			).status,
		).toBe(401);
		expect(
			(
				await h.call("/api/v1/ingest/push", {
					method: "POST",
					headers: { host: "xray-ingest.worker.hexly.ai", "content-length": String(2_000_000) },
				})
			).status,
		).toBe(413);
	});

	test("accepts canonical x.com item and rejects schema mismatch", async () => {
		const { h, token, watchlistId } = await setupPush();
		const res = await h.call("/api/v1/ingest/push", {
			method: "POST",
			headers: h.ingestHdr(token),
			body: JSON.stringify({
				watchlist_id: watchlistId,
				items: [
					{
						source_type: "x.com",
						external_id: "tw1",
						created_at: new Date().toISOString().replace(/\.\d{3}Z$/, ".000Z"),
						body: {
							kind: "x.post",
							tweet: { id: "tw1", text: "hello from x", author_id: "u1" },
							includes: { users: [{ id: "u1", name: "Alice", username: "alice" }] },
						},
					},
				],
			}),
		});
		expect(res.status).toBe(200);
		expect(res.body).toMatchObject({ ok: true, accepted: 1 });

		const bad = await h.call("/api/v1/ingest/push", {
			method: "POST",
			headers: h.ingestHdr(token),
			body: JSON.stringify({
				watchlist_id: watchlistId,
				items: [{ source_type: "custom", external_id: "c1", created_at: "bad", body: {} }],
			}),
		});
		expect(bad.status).toBe(200);
		expect(bad.body).toMatchObject({ rejected: 1 });
	});

	test("rejects future created_at and accepts custom", async () => {
		const { h, token, watchlistId } = await setupPush();
		const future = new Date(Date.now() + 3600_000).toISOString().replace(/\.\d{3}Z$/, ".000Z");
		const res = await h.call("/api/v1/ingest/push", {
			method: "POST",
			headers: h.ingestHdr(token),
			body: JSON.stringify({
				watchlist_id: watchlistId,
				items: [
					{
						source_type: "x.com",
						external_id: "fut",
						created_at: future,
						body: { kind: "x.post", tweet: { id: "fut", text: "future" } },
					},
					{
						source_type: "custom",
						external_id: "c-ok",
						created_at: new Date().toISOString().replace(/\.\d{3}Z$/, ".000Z"),
						body: { kind: "custom", text: "custom body", title: "T" },
					},
				],
			}),
		});
		expect(res.status).toBe(200);
		expect((res.body as { accepted: number; rejected: number }).rejected).toBeGreaterThanOrEqual(1);
		expect((res.body as { accepted: number; rejected: number }).accepted).toBeGreaterThanOrEqual(1);
	});

	test("validates request body, unknown watchlist, window expiry, and dedupe", async () => {
		const { h, token } = await setupPush(["ingest:push"], false);
		expect(
			(
				await h.call("/api/v1/ingest/push", {
					method: "POST",
					headers: h.ingestHdr(token),
					body: "{",
				})
			).status,
		).toBe(400);
		expect(
			(
				await h.call("/api/v1/ingest/push", {
					method: "POST",
					headers: h.ingestHdr(token),
					body: JSON.stringify({ watchlist_id: 1, items: [] }),
				})
			).status,
		).toBe(400);
		expect(
			(
				await h.call("/api/v1/ingest/push", {
					method: "POST",
					headers: h.ingestHdr(token),
					body: JSON.stringify({
						watchlist_id: 1,
						items: [
							{
								source_type: "custom",
								external_id: "1",
								created_at: "2026-08-10T12:00:00Z",
								body: { kind: "custom", text: "x" },
							},
						],
					}),
				})
			).status,
		).toBe(404);

		const ctx = await setupPush(["ingest:push"], true);
		await insertItemIgnore(ctx.h.db, "u1", {
			watchlistId: ctx.watchlistId,
			sourceType: "custom",
			externalId: "dup-1",
			text: "existing",
			createdAtMs: Date.now(),
			payload: {},
		});
		const staleIso = new Date(Date.now() - 48 * 3600_000)
			.toISOString()
			.replace(/\.\d{3}Z$/, ".000Z");
		const freshIso = new Date().toISOString().replace(/\.\d{3}Z$/, ".000Z");
		const res = await ctx.h.call("/api/v1/ingest/push", {
			method: "POST",
			headers: ctx.h.ingestHdr(ctx.token),
			body: JSON.stringify({
				watchlist_id: ctx.watchlistId,
				options: { apply_window_hours: 12 },
				items: [
					{
						source_type: "custom",
						external_id: "old-1",
						created_at: staleIso,
						body: { kind: "custom", text: "too old" },
					},
					{
						source_type: "custom",
						external_id: "dup-1",
						created_at: freshIso,
						author: { username: "@Bob" },
						body: { kind: "custom", text: "duplicate" },
					},
				],
			}),
		});
		expect(res.status).toBe(200);
		expect(res.body).toMatchObject({ accepted: 0, deduped: 1, rejected: 1 });
	});

	test("persists matched x.com member avatar_url during ingest push", async () => {
		const { addMember, listMembers } = await import("../repos/members.js");
		const { h, token, watchlistId } = await setupPush();
		await addMember(h.db, "u1", watchlistId, { sourceType: "x.com", handle: "alice" });
		const avatarUrl = "https://pbs.twimg.com/profile_images/99/alice_normal.jpg";
		const res = await h.call("/api/v1/ingest/push", {
			method: "POST",
			headers: h.ingestHdr(token),
			body: JSON.stringify({
				watchlist_id: watchlistId,
				items: [
					{
						source_type: "x.com",
						external_id: "tw-avatar-1",
						created_at: new Date().toISOString().replace(/\.\d{3}Z$/, ".000Z"),
						body: {
							kind: "x.post",
							tweet: { id: "tw-avatar-1", text: "with avatar", author_id: "u-alice" },
							includes: {
								users: [
									{
										id: "u-alice",
										name: "Alice",
										username: "alice",
										profile_image_url: avatarUrl,
									},
								],
							},
						},
					},
				],
			}),
		});
		expect(res.status).toBe(200);
		const members = await listMembers(h.db, "u1", watchlistId);
		expect(members[0]?.avatarUrl).toBe(avatarUrl);
	});
});
