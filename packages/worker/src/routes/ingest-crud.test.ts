import { describe, expect, test } from "bun:test";

import { mintPushToken, sha256Hex } from "../lib/push-token-crypto.js";
import { createChannel } from "../repos/channels.js";
import { insertItemIgnore } from "../repos/items.js";
import {
	createChannelKey,
	createPushToken,
	updateChannelKey,
	updatePushToken,
} from "../repos/tokens.js";
import { createWatchlist } from "../repos/watchlists.js";
import { createWorkerHarness } from "../test/http-harness.js";
import { seedUsers } from "../test/sqlite-d1.js";

async function mintWatchlistToken(db: D1Database, userId: string, scopes: string[]) {
	const minted = await mintPushToken();
	const hash = await sha256Hex(minted.plaintext);
	const dto = await createPushToken(db, userId, "wl-token", minted.tokenPrefix, hash, scopes);
	return { id: dto.id, token: minted.plaintext };
}

async function mintChannelToken(
	db: D1Database,
	userId: string,
	channelId: number,
	scopes: string[],
) {
	const minted = await mintPushToken();
	const hash = await sha256Hex(minted.plaintext);
	const dto = await createChannelKey(
		db,
		userId,
		channelId,
		"ch-key",
		minted.tokenPrefix,
		hash,
		scopes,
	);
	return { id: dto.id, token: minted.plaintext };
}

describe("watchlist ingest CRUD routes", () => {
	test("legacy watchlist token keeps existing scopes until updated, then supports full post & member CRUD", async () => {
		const h = createWorkerHarness();
		await seedUsers(h.db, "u1", "u2");
		const wl = await createWatchlist(h.db, "u1", { name: "AI" });
		const wlOther = await createWatchlist(h.db, "u1", { name: "Other" });
		const foreignWl = await createWatchlist(h.db, "u2", { name: "Foreign" });

		await insertItemIgnore(h.db, "u1", {
			watchlistId: wl.id,
			sourceType: "custom",
			externalId: "ext-1",
			title: "Initial",
			text: "Hello body",
			createdAtMs: Date.now() - 1000,
			payload: { kind: "custom" },
		});

		const legacy = await mintWatchlistToken(h.db, "u1", ["ingest:read", "ingest:push"]);
		expect(
			(
				await h.call(`/api/v1/ingest/watchlists/${wl.id}/items`, {
					headers: h.ingestHdr(legacy.token),
				})
			).status,
		).toBe(403);
		expect(
			(
				await h.call(`/api/v1/ingest/watchlists/${wl.id}/members`, {
					headers: h.ingestHdr(legacy.token),
				})
			).status,
		).toBe(403);

		// Upgrade scopes on the existing key
		await updatePushToken(h.db, "u1", legacy.id, "wl-token", [
			"ingest:read",
			"ingest:push",
			"posts:read",
			"posts:write",
			"members:read",
			"members:write",
		]);

		// List posts
		const listed = await h.call(`/api/v1/ingest/watchlists/${wl.id}/items?limit=10&days=7`, {
			headers: h.ingestHdr(legacy.token),
		});
		expect(listed.status).toBe(200);
		const items = (listed.body as { data: { items: Array<{ id: number; text: string }> } }).data
			.items;
		expect(items).toHaveLength(1);
		const itemId = items[0]?.id ?? 0;
		expect(itemId).toBeGreaterThan(0);

		// Get single post + cross-watchlist & cross-tenant 404
		const fetched = await h.call(`/api/v1/ingest/watchlists/${wl.id}/items/${itemId}`, {
			headers: h.ingestHdr(legacy.token),
		});
		expect(fetched.status).toBe(200);
		expect((fetched.body as { data: { title: string } }).data.title).toBe("Initial");
		expect(
			(
				await h.call(`/api/v1/ingest/watchlists/${wlOther.id}/items/${itemId}`, {
					headers: h.ingestHdr(legacy.token),
				})
			).status,
		).toBe(404);
		expect(
			(
				await h.call(`/api/v1/ingest/watchlists/${foreignWl.id}/items`, {
					headers: h.ingestHdr(legacy.token),
				})
			).status,
		).toBe(404);

		// Patch post + validation errors
		expect(
			(
				await h.call(`/api/v1/ingest/watchlists/${wl.id}/items/${itemId}`, {
					method: "PATCH",
					headers: h.ingestHdr(legacy.token),
					body: JSON.stringify({ unknown: 1 }),
				})
			).status,
		).toBe(400);
		expect(
			(
				await h.call(`/api/v1/ingest/watchlists/${wl.id}/items/${itemId}`, {
					method: "PATCH",
					headers: h.ingestHdr(legacy.token),
					body: JSON.stringify({ text: "   " }),
				})
			).status,
		).toBe(400);
		const patched = await h.call(`/api/v1/ingest/watchlists/${wl.id}/items/${itemId}`, {
			method: "PATCH",
			headers: h.ingestHdr(legacy.token),
			body: JSON.stringify({ title: "Updated", text: "New body", authorUsername: "alice" }),
		});
		expect(patched.status).toBe(200);
		expect(
			(patched.body as { data: { title: string; text: string; authorUsername: string } }).data,
		).toMatchObject({
			title: "Updated",
			text: "New body",
			authorUsername: "alice",
		});

		// Delete post
		expect(
			(
				await h.call(`/api/v1/ingest/watchlists/${wl.id}/items/${itemId}`, {
					method: "DELETE",
					headers: h.ingestHdr(legacy.token),
				})
			).status,
		).toBe(200);
		expect(
			(
				await h.call(`/api/v1/ingest/watchlists/${wl.id}/items/${itemId}`, {
					method: "DELETE",
					headers: h.ingestHdr(legacy.token),
				})
			).status,
		).toBe(404);

		// Members CRUD
		const createdMember = await h.call(`/api/v1/ingest/watchlists/${wl.id}/members`, {
			method: "POST",
			headers: h.ingestHdr(legacy.token),
			body: JSON.stringify({ sourceType: "x.com", handle: "@sama", displayName: "Sam" }),
		});
		expect(createdMember.status).toBe(201);
		const memberId = (createdMember.body as { data: { id: number } }).data.id;

		// Duplicate -> 409
		expect(
			(
				await h.call(`/api/v1/ingest/watchlists/${wl.id}/members`, {
					method: "POST",
					headers: h.ingestHdr(legacy.token),
					body: JSON.stringify({ sourceType: "x.com", handle: "sama" }),
				})
			).status,
		).toBe(409);

		// List members
		const membersRes = await h.call(`/api/v1/ingest/watchlists/${wl.id}/members`, {
			headers: h.ingestHdr(legacy.token),
		});
		expect(membersRes.status).toBe(200);
		expect((membersRes.body as { data: Array<{ id: number }> }).data).toHaveLength(1);

		// Patch member
		const patchedMember = await h.call(`/api/v1/ingest/watchlists/${wl.id}/members/${memberId}`, {
			method: "PATCH",
			headers: h.ingestHdr(legacy.token),
			body: JSON.stringify({ displayName: "Sam Altman", note: "CEO" }),
		});
		expect(patchedMember.status).toBe(200);
		expect(
			(patchedMember.body as { data: { displayName: string; note: string } }).data,
		).toMatchObject({
			displayName: "Sam Altman",
			note: "CEO",
		});

		// Delete member
		expect(
			(
				await h.call(`/api/v1/ingest/watchlists/${wl.id}/members/${memberId}`, {
					method: "DELETE",
					headers: h.ingestHdr(legacy.token),
				})
			).status,
		).toBe(200);
		expect(
			(
				await h.call(`/api/v1/ingest/watchlists/${wl.id}/members/${memberId}`, {
					method: "DELETE",
					headers: h.ingestHdr(legacy.token),
				})
			).status,
		).toBe(404);
	});

	test("validates invalid ids, query params, and patch fields on watchlist ingest routes", async () => {
		const h = createWorkerHarness();
		await seedUsers(h.db, "u1");
		const wl = await createWatchlist(h.db, "u1", { name: "AI" });
		const tok = await mintWatchlistToken(h.db, "u1", [
			"posts:read",
			"posts:write",
			"members:read",
			"members:write",
		]);
		expect(
			(await h.call("/api/v1/ingest/watchlists/0/items", { headers: h.ingestHdr(tok.token) }))
				.status,
		).toBe(400);
		expect(
			(
				await h.call(`/api/v1/ingest/watchlists/${wl.id}/items?days=999`, {
					headers: h.ingestHdr(tok.token),
				})
			).status,
		).toBe(400);
		expect(
			(
				await h.call(`/api/v1/ingest/watchlists/${wl.id}/items?cursor=bad`, {
					headers: h.ingestHdr(tok.token),
				})
			).status,
		).toBe(400);
		expect(
			(
				await h.call(`/api/v1/ingest/watchlists/${wl.id}/items/0`, {
					headers: h.ingestHdr(tok.token),
				})
			).status,
		).toBe(400);
		expect(
			(
				await h.call(`/api/v1/ingest/watchlists/${wl.id}/items/1`, {
					method: "PATCH",
					headers: h.ingestHdr(tok.token),
					body: JSON.stringify({}),
				})
			).status,
		).toBe(400);
		expect(
			(
				await h.call(`/api/v1/ingest/watchlists/${wl.id}/members`, {
					method: "POST",
					headers: h.ingestHdr(tok.token),
					body: JSON.stringify({ sourceType: "invalid", handle: "a" }),
				})
			).status,
		).toBe(400);
		expect(
			(
				await h.call(`/api/v1/ingest/watchlists/${wl.id}/members/999`, {
					method: "PATCH",
					headers: h.ingestHdr(tok.token),
					body: JSON.stringify({ note: "x" }),
				})
			).status,
		).toBe(404);
	});
});

describe("channel ingest CRUD routes", () => {
	test("legacy channel key keeps write-only until scopes updated, then supports full article CRUD scoped to its channel", async () => {
		const h = createWorkerHarness();
		await seedUsers(h.db, "u1");
		const ch1 = await createChannel(h.db, "u1", { name: "Briefings" });
		const ch2 = await createChannel(h.db, "u1", { name: "Other" });

		const legacy = await mintChannelToken(h.db, "u1", ch1.id, ["articles:write"]);
		const otherKey = await mintChannelToken(h.db, "u1", ch2.id, [
			"articles:read",
			"articles:write",
			"articles:update",
			"articles:delete",
		]);

		// Publish via existing articles:write
		const created = await h.call("/api/v1/ingest/articles", {
			method: "POST",
			headers: h.ingestHdr(legacy.token),
			body: JSON.stringify({
				external_id: "rep-1",
				title: "Morning Brief",
				report_date: "2026-10-15",
				markdown: "# Hello",
			}),
		});
		expect(created.status).toBe(201);
		const articleId = (created.body as { id: number }).id;

		// Legacy key cannot read/update/delete yet
		expect(
			(await h.call("/api/v1/ingest/articles", { headers: h.ingestHdr(legacy.token) })).status,
		).toBe(403);
		expect(
			(
				await h.call(`/api/v1/ingest/articles/${articleId}`, {
					headers: h.ingestHdr(legacy.token),
				})
			).status,
		).toBe(403);
		expect(
			(
				await h.call(`/api/v1/ingest/articles/${articleId}`, {
					method: "PATCH",
					headers: h.ingestHdr(legacy.token),
					body: JSON.stringify({
						title: "Edited",
						report_date: "2026-10-15",
						markdown: "# Edited",
					}),
				})
			).status,
		).toBe(403);
		expect(
			(
				await h.call(`/api/v1/ingest/articles/${articleId}`, {
					method: "DELETE",
					headers: h.ingestHdr(legacy.token),
				})
			).status,
		).toBe(403);

		// Channel isolation: ch2 key cannot access ch1's article
		expect(
			(
				await h.call(`/api/v1/ingest/articles/${articleId}`, {
					headers: h.ingestHdr(otherKey.token),
				})
			).status,
		).toBe(404);
		expect(
			(
				await h.call(`/api/v1/ingest/articles/${articleId}`, {
					method: "DELETE",
					headers: h.ingestHdr(otherKey.token),
				})
			).status,
		).toBe(404);

		// Upgrade scopes on legacy key
		await updateChannelKey(h.db, "u1", ch1.id, legacy.id, "ch-key", [
			"articles:read",
			"articles:write",
			"articles:update",
			"articles:delete",
		]);

		// List & Get
		const listRes = await h.call("/api/v1/ingest/articles", { headers: h.ingestHdr(legacy.token) });
		expect(listRes.status).toBe(200);
		expect((listRes.body as { data: { items: Array<{ id: number }> } }).data.items).toHaveLength(1);

		const getRes = await h.call(`/api/v1/ingest/articles/${articleId}`, {
			headers: h.ingestHdr(legacy.token),
		});
		expect(getRes.status).toBe(200);
		expect((getRes.body as { data: { title: string } }).data.title).toBe("Morning Brief");

		// Patch + invalid fields 400
		expect(
			(
				await h.call(`/api/v1/ingest/articles/${articleId}`, {
					method: "PATCH",
					headers: h.ingestHdr(legacy.token),
					body: JSON.stringify({ external_id: "cant-change" }),
				})
			).status,
		).toBe(400);
		const patchRes = await h.call(`/api/v1/ingest/articles/${articleId}`, {
			method: "PATCH",
			headers: h.ingestHdr(legacy.token),
			body: JSON.stringify({
				title: "Evening Brief",
				report_date: "2026-10-15",
				markdown: "# Updated",
			}),
		});
		expect(patchRes.status).toBe(200);
		expect((patchRes.body as { data: { title: string } }).data.title).toBe("Evening Brief");

		// Delete
		expect(
			(
				await h.call(`/api/v1/ingest/articles/${articleId}`, {
					method: "DELETE",
					headers: h.ingestHdr(legacy.token),
				})
			).status,
		).toBe(200);
		expect(
			(
				await h.call(`/api/v1/ingest/articles/${articleId}`, {
					method: "DELETE",
					headers: h.ingestHdr(legacy.token),
				})
			).status,
		).toBe(404);
	});
});
