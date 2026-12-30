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

	test("batches 50 items into bounded D1 stages, keeps first duplicate winner, updates avatar on duplicate, and indexes rejects", async () => {
		const { addMember, listMembers } = await import("../repos/members.js");
		const { listItems } = await import("../repos/items.js");
		const { h, token, watchlistId } = await setupPush();
		const mById = await addMember(h.db, "u1", watchlistId, {
			sourceType: "x.com",
			handle: "id_owner",
			externalAuthorId: "ext-42",
		});
		const mByHandle = await addMember(h.db, "u1", watchlistId, {
			sourceType: "x.com",
			handle: "bob",
		});

		let batchCalls = 0;
		const origBatch = h.db.batch.bind(h.db);
		(h.db as unknown as { batch: typeof h.db.batch }).batch = (<T>(
			stmts: D1PreparedStatement[],
		) => {
			batchCalls += 1;
			return origBatch<T>(stmts);
		}) as typeof h.db.batch;

		const nowIso = new Date().toISOString().replace(/\.\d{3}Z$/, ".000Z");
		const avatar1 = "https://pbs.twimg.com/profile_images/1/a_normal.jpg";
		const avatar2 = "https://pbs.twimg.com/profile_images/2/a_normal.jpg";
		const res = await h.call("/api/v1/ingest/push", {
			method: "POST",
			headers: h.ingestHdr(token),
			body: JSON.stringify({
				watchlist_id: watchlistId,
				items: [
					// index 0: first winner for tw-dup, matches mById via external_author_id despite different handle
					{
						source_type: "x.com",
						external_id: "tw-dup",
						created_at: nowIso,
						body: {
							kind: "x.post",
							tweet: { id: "tw-dup", text: "first wins", author_id: "ext-42" },
							includes: {
								users: [
									{
										id: "ext-42",
										name: "Id Owner",
										username: "bob",
										profile_image_url: avatar1,
									},
								],
							},
						},
					},
					// index 1: invalid schema -> rejected at index 1
					{ source_type: "custom", external_id: "bad-1", created_at: "nope", body: {} },
					// index 2: in-batch duplicate of tw-dup -> deduped, but updates avatar to avatar2!
					{
						source_type: "x.com",
						external_id: "tw-dup",
						created_at: nowIso,
						body: {
							kind: "x.post",
							tweet: { id: "tw-dup", text: "second loses", author_id: "ext-42" },
							includes: {
								users: [
									{
										id: "ext-42",
										name: "Id Owner",
										username: "bob",
										profile_image_url: avatar2,
									},
								],
							},
						},
					},
					// index 3: matches mByHandle by handle
					{
						source_type: "x.com",
						external_id: "tw-bob",
						created_at: nowIso,
						body: {
							kind: "x.post",
							tweet: { id: "tw-bob", text: "bob post", author_id: "other-id" },
							includes: {
								users: [{ id: "other-id", name: "Bob", username: "Bob" }],
							},
						},
					},
				],
			}),
		});
		expect(res.status).toBe(200);
		expect(res.body).toEqual({
			ok: true,
			accepted: 2,
			deduped: 1,
			rejected: 1,
			errors: [{ index: 1, code: "schema_mismatch", message: expect.any(String) }],
		});
		// 3 batch calls (preflight + write + log/touch) plus 1 auth query = 4 D1 calls total
		expect(batchCalls).toBe(3);

		const items = (await listItems(h.db, "u1", watchlistId)).items;
		const dupItem = items.find((it) => it.externalId === "tw-dup");
		const bobItem = items.find((it) => it.externalId === "tw-bob");
		expect(dupItem?.text).toBe("first wins");
		expect(dupItem?.memberId).toBe(mById.id);
		expect(bobItem?.memberId).toBe(mByHandle.id);

		const members = await listMembers(h.db, "u1", watchlistId);
		expect(members.find((m) => m.id === mById.id)?.avatarUrl).toBe(avatar2);

		// 50-item max batch executes within 3 db.batch calls
		batchCalls = 0;
		const fifty = Array.from({ length: 50 }, (_, i) => ({
			source_type: "custom",
			external_id: `batch-50-${i}`,
			created_at: nowIso,
			body: { kind: "custom", text: `item ${i}` },
		}));
		const res50 = await h.call("/api/v1/ingest/push", {
			method: "POST",
			headers: h.ingestHdr(token),
			body: JSON.stringify({ watchlist_id: watchlistId, items: fifty }),
		});
		expect(res50.status).toBe(200);
		expect(res50.body).toEqual({ ok: true, accepted: 50, deduped: 0, rejected: 0, errors: [] });
		expect(batchCalls).toBe(3);
	});
});
