/**
 * L2 real-HTTP matrix — every /api/* route on worker index (docs/06 OBJECTIVE).
 * Hits local Worker runtime via fetch (not app.request).
 */
import { describe, expect, test } from "bun:test";

import { ZHETO_WEBHOOK_URL } from "../../../../fixtures/primitives.js";
import {
	BASE,
	browserHeaders,
	createGroup,
	createWatchlist,
	dataOf,
	ingestHeaders,
	jsonFetch,
	mintToken,
	rawHttp,
} from "./helpers.js";

describe("L2 real HTTP — all API routes", () => {
	test("GET /api/channels/:id/articles/:articleId/link-preview", async () => {
		expect((await jsonFetch("/api/channels/0/articles/0/link-preview")).status).toBe(400);
	});

	test("GET /api/watchlists/:id/items/:itemId/preview", async () => {
		expect((await jsonFetch("/api/watchlists/0/items/0/preview")).status).toBe(400);
		const wl = await createWatchlist(`l2-prev-${Date.now()}`);
		const tok = await mintToken("l2-prev-token");
		const pushRes = await fetch(`${BASE}/api/v1/ingest/push`, {
			method: "POST",
			headers: ingestHeaders(tok.token),
			body: JSON.stringify({
				watchlist_id: wl.id,
				items: [
					{
						source_type: "x.com",
						external_id: "2136723307953262903",
						created_at: new Date().toISOString().replace(/\.\d{3}Z$/, ".000Z"),
						author: { username: "addyosmani" },
						body: {
							kind: "x.post",
							tweet: {
								id: "2136723307953262903",
								text: "Fixture X Article\n\nBody text",
							},
						},
					},
				],
			}),
		});
		expect(pushRes.status).toBe(200);
		const listed = await jsonFetch(`/api/watchlists/${wl.id}/items`);
		const items = dataOf<{ items: Array<{ id: number }> }>(listed.body).items;
		const itemId = items[0]?.id;
		expect(itemId).toBeGreaterThan(0);

		const previewRes = await jsonFetch(`/api/watchlists/${wl.id}/items/${itemId}/preview`);
		expect(previewRes.status).toBe(200);
		expect(
			dataOf<{ kind: string; title: string; imageUrl: string }>(previewRes.body),
		).toMatchObject({
			kind: "x_article",
			title: "Fixture X Article",
			imageUrl: "https://pbs.twimg.com/media/fixture_article_cover.jpg",
		});
	});

	test("GET /api/live", async () => {
		const res = await fetch(`${BASE}/api/live`);
		expect(res.status).toBe(200);
		expect(res.headers.get("content-type")).toBe("application/json; charset=utf-8");
		expect(res.headers.get("cache-control")).toBe("no-store");
		expect(res.headers.get("x-robots-tag")).toBe("noindex");
		expect(res.headers.get("x-content-type-options")).toBe("nosniff");
		const body = (await res.json()) as {
			status?: string;
			checks?: { env?: string; db?: string };
		};
		expect(body.status).toBe("ok");
		expect(body.checks).toEqual({ env: "ok", db: "ok" });
	});

	test("GET /api/me", async () => {
		const { status, body } = await jsonFetch<{ authenticated: boolean; user: { email: string } }>(
			"/api/me",
		);
		expect(status).toBe(200);
		expect(body.authenticated).toBe(true);
		expect(body.user.email).toContain("@");
	});

	test("GET /api/media/proxy", async () => {
		// Route gate: hit the handler (missing url → 400). Full CDN stream is unit-tested.
		const { status, body } = await jsonFetch<{ error?: string }>("/api/media/proxy");
		expect(status).toBe(400);
		expect(body.error).toMatch(/url/i);

		const blocked = await jsonFetch<{ error?: string }>(
			`/api/media/proxy?url=${encodeURIComponent("https://evil.com/x.mp4")}`,
		);
		expect(blocked.status).toBe(403);
	});

	test("GET /api/media/x-avatar", async () => {
		const missing = await jsonFetch<{ error?: string }>("/api/media/x-avatar");
		expect(missing.status).toBe(400);

		const badHandle = await jsonFetch<{ error?: string }>("/api/media/x-avatar?handle=bad/handle");
		expect(badHandle.status).toBe(400);

		const hit = await fetch(`${BASE}/api/media/x-avatar?handle=demo_builder`, {
			headers: browserHeaders(),
		});
		expect(hit.status).toBe(200);
		expect(hit.headers.get("content-type")).toMatch(/^image\//);

		const notFound = await jsonFetch<{ error?: string }>(
			"/api/media/x-avatar?handle=missing_avatar",
		);
		expect(notFound.status).toBe(404);
	});

	test("GET /api/media/x-video", async () => {
		const missing = await jsonFetch<{ error?: string }>("/api/media/x-video");
		expect(missing.status).toBe(400);
		expect(missing.body.error).toMatch(/tweetId/i);

		const badId = await jsonFetch<{ error?: string }>("/api/media/x-video?tweetId=abc");
		expect(badId.status).toBe(400);

		const badIdx = await jsonFetch<{ error?: string }>(
			"/api/media/x-video?tweetId=12345&mediaIndex=99",
		);
		expect(badIdx.status).toBe(400);

		const resolved = await jsonFetch<{ videoUrl: string | null }>(
			"/api/media/x-video?tweetId=2133291707957416059",
		);
		expect(resolved.status).toBe(200);
		expect(resolved.body.videoUrl).toBe(
			"https://video.twimg.com/amplify_video/fixture/vid/1280x720/sample.mp4",
		);
	});

	test("watchlists CRUD + members + tags + items + ingest-logs + delete item", async () => {
		const wl = await createWatchlist(`l2-wl-${Date.now()}`);
		expect(wl.id).toBeGreaterThan(0);

		{
			const { status, body } = await jsonFetch("/api/watchlists");
			expect(status).toBe(200);
			const list = dataOf<Array<{ id: number }>>(body);
			expect(list.some((w) => w.id === wl.id)).toBe(true);
		}

		{
			const { status, body } = await jsonFetch(`/api/watchlists/${wl.id}`);
			expect(status).toBe(200);
			expect(dataOf<{ name: string }>(body).name).toContain("l2-wl-");
		}

		{
			const { status, body } = await jsonFetch(`/api/watchlists/${wl.id}`, {
				method: "PATCH",
				body: JSON.stringify({ name: `l2-wl-patched-${wl.id}`, translateEnabled: true }),
			});
			expect(status).toBe(200);
			expect(dataOf<{ translateEnabled: boolean }>(body).translateEnabled).toBe(true);
		}

		const tag = await (async () => {
			const { status, body } = await jsonFetch("/api/tags", {
				method: "POST",
				body: JSON.stringify({ name: `t-${Date.now()}`, color: "#abc" }),
			});
			expect([200, 201]).toContain(status);
			return dataOf<{ id: number }>(body);
		})();

		{
			const { status, body } = await jsonFetch("/api/tags");
			expect(status).toBe(200);
			expect(dataOf<Array<{ id: number }>>(body).some((t) => t.id === tag.id)).toBe(true);
		}

		const member = await (async () => {
			const { status, body } = await jsonFetch(`/api/watchlists/${wl.id}/members`, {
				method: "POST",
				body: JSON.stringify({
					sourceType: "x.com",
					handle: "l2alice",
					displayName: "Alice",
					tagIds: [tag.id],
				}),
			});
			expect([200, 201]).toContain(status);
			return dataOf<{ id: number }>(body);
		})();

		{
			const { status, body } = await jsonFetch(`/api/watchlists/${wl.id}/members`);
			expect(status).toBe(200);
			expect(dataOf<Array<{ id: number }>>(body).some((m) => m.id === member.id)).toBe(true);
		}

		{
			const { status, body } = await jsonFetch(`/api/watchlists/${wl.id}/members/${member.id}`, {
				method: "PATCH",
				body: JSON.stringify({ note: "l2-note", displayName: "Alice2" }),
			});
			expect(status).toBe(200);
			expect(dataOf<{ note: string | null }>(body).note).toBe("l2-note");
		}

		const tok = await mintToken(`l2-${wl.id}`);
		{
			const res = await fetch(`${BASE}/api/v1/ingest/graph`, {
				headers: ingestHeaders(tok.token),
			});
			expect(res.status).toBe(200);
			const graph = (await res.json()) as { watchlists: Array<{ id: number }> };
			expect(graph.watchlists.some((w) => w.id === wl.id)).toBe(true);
		}
		const externalId = `l2-item-${Date.now()}`;
		{
			const res = await fetch(`${BASE}/api/v1/ingest/push`, {
				method: "POST",
				headers: ingestHeaders(tok.token),
				body: JSON.stringify({
					watchlist_id: wl.id,
					items: [
						{
							source_type: "custom",
							external_id: externalId,
							created_at: new Date().toISOString().replace(/\.\d{3}Z$/, ".000Z"),
							body: { kind: "custom", text: "l2 body", title: "l2" },
						},
					],
				}),
			});
			expect(res.status).toBe(200);
			const push = (await res.json()) as { ok: boolean; accepted: number };
			expect(push.ok).toBe(true);
			expect(push.accepted).toBeGreaterThanOrEqual(1);
		}

		let itemId: number;
		{
			const { status, body } = await jsonFetch(`/api/watchlists/${wl.id}/items?limit=20`);
			expect(status).toBe(200);
			const page = dataOf<{ items: Array<{ id: number; externalId: string }> }>(body);
			const hit = page.items.find((i) => i.externalId === externalId);
			expect(hit).toBeTruthy();
			if (!hit) throw new Error("Ingested item missing");
			itemId = hit.id;
		}

		{
			const { status, body } = await jsonFetch(`/api/watchlists/${wl.id}/ingest-logs?limit=10`);
			expect(status).toBe(200);
			expect(Array.isArray(dataOf(body))).toBe(true);
		}

		{
			const { status, body } = await jsonFetch(`/api/items/${itemId}`, { method: "DELETE" });
			expect(status).toBe(200);
			expect(dataOf<{ deleted: boolean }>(body).deleted).toBe(true);
		}

		{
			const { status } = await jsonFetch(`/api/watchlists/${wl.id}/members/${member.id}`, {
				method: "DELETE",
			});
			expect(status).toBe(200);
		}

		{
			const { status } = await jsonFetch(`/api/watchlists/${wl.id}`, { method: "DELETE" });
			expect(status).toBe(200);
		}

		// token revoke
		{
			const { status } = await jsonFetch(`/api/tokens/${tok.id}`, { method: "DELETE" });
			expect(status).toBe(200);
		}
	});

	test("groups CRUD + members + import + copy-to-watchlist", async () => {
		const g = await createGroup(`l2-g-${Date.now()}`);
		const wl = await createWatchlist(`l2-copy-${Date.now()}`);

		{
			const { status, body } = await jsonFetch("/api/groups");
			expect(status).toBe(200);
			expect(dataOf<Array<{ id: number }>>(body).some((x) => x.id === g.id)).toBe(true);
		}
		{
			const { status, body } = await jsonFetch(`/api/groups/${g.id}`);
			expect(status).toBe(200);
			expect(dataOf<{ id: number }>(body).id).toBe(g.id);
		}
		{
			const { status, body } = await jsonFetch(`/api/groups/${g.id}`, {
				method: "PATCH",
				body: JSON.stringify({ name: `l2-g-renamed-${g.id}` }),
			});
			expect(status).toBe(200);
			expect(dataOf<{ name: string }>(body).name).toContain("renamed");
		}

		const gm = await (async () => {
			const { status, body } = await jsonFetch(`/api/groups/${g.id}/members`, {
				method: "POST",
				body: JSON.stringify({ sourceType: "x.com", handle: "groupbob" }),
			});
			expect([200, 201]).toContain(status);
			return dataOf<{ id: number }>(body);
		})();

		{
			const { status, body } = await jsonFetch(`/api/groups/${g.id}/members`);
			expect(status).toBe(200);
			expect(dataOf<Array<{ id: number }>>(body).some((m) => m.id === gm.id)).toBe(true);
		}

		{
			const { status, body } = await jsonFetch(`/api/groups/${g.id}/members/import`, {
				method: "POST",
				body: JSON.stringify({ text: "@imp1\n@imp2" }),
			});
			expect(status).toBe(200);
			const r = dataOf<{ added: number; total: number }>(body);
			expect(r.total).toBeGreaterThanOrEqual(2);
		}

		{
			const { status, body } = await jsonFetch(`/api/groups/${g.id}/copy-to-watchlist`, {
				method: "POST",
				body: JSON.stringify({ watchlistId: wl.id }),
			});
			expect(status).toBe(200);
			const r = dataOf<{ added: number }>(body);
			expect(r.added).toBeGreaterThanOrEqual(1);
		}

		{
			const { status } = await jsonFetch(`/api/groups/${g.id}/members/${gm.id}`, {
				method: "DELETE",
			});
			expect(status).toBe(200);
		}
		{
			const { status } = await jsonFetch(`/api/groups/${g.id}`, { method: "DELETE" });
			expect(status).toBe(200);
		}
	});

	test("settings + dashboard + push-tokens list", async () => {
		{
			const { status, body } = await jsonFetch("/api/settings");
			expect(status).toBe(200);
			const s = dataOf<{
				ingest: { windowHours: number };
				ai: { translationPrompt: string | null; summaryPrompt: string | null };
			}>(body);
			expect(s.ingest.windowHours).toBeGreaterThan(0);
			expect("translationPrompt" in s.ai).toBe(true);
		}
		{
			const { status, body } = await jsonFetch("/api/settings", {
				method: "PATCH",
				body: JSON.stringify({
					ingest: { windowHours: 36 },
					ai: { translationPrompt: "Translate cleanly", summaryPrompt: "One sentence" },
				}),
			});
			expect(status).toBe(200);
			expect(dataOf(body)).toEqual({
				ingest: { windowHours: 36 },
				ai: { translationPrompt: "Translate cleanly", summaryPrompt: "One sentence" },
			});
		}
		{
			const { status, body } = await jsonFetch("/api/settings", {
				method: "PATCH",
				body: JSON.stringify({ ai: { summaryPrompt: null } }),
			});
			expect(status).toBe(200);
			expect(dataOf(body)).toEqual({
				ingest: { windowHours: 36 },
				ai: { translationPrompt: "Translate cleanly", summaryPrompt: null },
			});
		}
		{
			const wl = await createWatchlist(`l2-tr-write-${Date.now()}`);
			const tok = await mintToken(`l2-tr-tok-${wl.id}`);
			const extId = `l2-tr-item-${Date.now()}`;
			const pushRes = await fetch(`${BASE}/api/v1/ingest/push`, {
				method: "POST",
				headers: ingestHeaders(tok.token),
				body: JSON.stringify({
					watchlist_id: wl.id,
					items: [
						{
							source_type: "custom",
							external_id: extId,
							created_at: new Date().toISOString().replace(/\.\d{3}Z$/, ".000Z"),
							body: { kind: "custom", text: "Hello batch write" },
						},
					],
				}),
			});
			expect(pushRes.status).toBe(200);
			const itemsRes = await jsonFetch(`/api/watchlists/${wl.id}/items`);
			const item = dataOf<{
				items: Array<{
					id: number;
					externalId: string;
					contentVersion: number;
					translationVersion: number;
				}>;
			}>(itemsRes.body).items.find((i) => i.externalId === extId);
			expect(item).toBeTruthy();
			if (!item) throw new Error("missing item");
			expect(item.contentVersion).toBe(1);
			expect(item.translationVersion).toBe(0);

			const initBody = JSON.stringify({
				items: [
					{
						id: item.id,
						mutationId: `m-init-${wl.id}`,
						mode: "initial",
						contentVersion: 1,
						baseTranslationVersion: 0,
						translatedText: "批量写入译文",
					},
				],
			});
			const put1 = await jsonFetch(`/api/watchlists/${wl.id}/translations`, {
				method: "PUT",
				body: initBody,
			});
			expect(put1.status).toBe(200);
			expect(dataOf(put1.body)).toEqual({
				updated: [{ id: item.id, translationVersion: 1 }],
				rejectedIds: [],
			});
			// Idempotent retry
			const putRetry = await jsonFetch(`/api/watchlists/${wl.id}/translations`, {
				method: "PUT",
				body: initBody,
			});
			expect(putRetry.status).toBe(200);
			expect(dataOf(putRetry.body)).toEqual({
				updated: [{ id: item.id, translationVersion: 1 }],
				rejectedIds: [],
			});
			// Force overwrite
			const putForce = await jsonFetch(`/api/watchlists/${wl.id}/translations`, {
				method: "PUT",
				body: JSON.stringify({
					items: [
						{
							id: item.id,
							mutationId: `m-force-${wl.id}`,
							mode: "force",
							contentVersion: 1,
							baseTranslationVersion: 1,
							translatedText: "重译覆盖",
						},
					],
				}),
			});
			expect(putForce.status).toBe(200);
			expect(dataOf(putForce.body)).toEqual({
				updated: [{ id: item.id, translationVersion: 2 }],
				rejectedIds: [],
			});

			await jsonFetch(`/api/tokens/${tok.id}`, { method: "DELETE" });
			await jsonFetch(`/api/watchlists/${wl.id}`, { method: "DELETE" });
		}
		{
			const { status, body } = await jsonFetch("/api/dashboard");
			expect(status).toBe(200);
			const d = dataOf<{ watchlistCount: number }>(body);
			expect(typeof d.watchlistCount).toBe("number");
		}
		{
			const { status, body } = await jsonFetch("/api/tokens");
			expect(status).toBe(200);
			expect(Array.isArray(dataOf(body))).toBe(true);
		}
		// Site Admin API full route coverage over real HTTP
		{
			const adminTok = await mintToken("e2e-admin", undefined, { group: "admin" });
			const ah = ingestHeaders(adminTok.token);
			const wlCreate = await rawHttp("/api/v1/admin/watchlists", {
				method: "POST",
				headers: ah,
				body: JSON.stringify({ name: `admin-wl-${crypto.randomUUID()}` }),
			});
			expect(wlCreate.status).toBe(201);
			const wlId = dataOf<{ id: number }>(JSON.parse(wlCreate.text)).id;
			expect((await rawHttp("/api/v1/admin/watchlists", { headers: ah })).status).toBe(200);
			expect((await rawHttp(`/api/v1/admin/watchlists/${wlId}`, { headers: ah })).status).toBe(200);
			expect(
				(
					await rawHttp(`/api/v1/admin/watchlists/${wlId}`, {
						method: "PATCH",
						headers: ah,
						body: JSON.stringify({ name: `admin-wl-2-${crypto.randomUUID()}` }),
					})
				).status,
			).toBe(200);

			const tagCreate = await rawHttp("/api/v1/admin/tags", {
				method: "POST",
				headers: ah,
				body: JSON.stringify({ name: `atag-${crypto.randomUUID().slice(0, 8)}` }),
			});
			expect(tagCreate.status).toBe(201);
			const tagId = dataOf<{ id: number }>(JSON.parse(tagCreate.text)).id;
			expect((await rawHttp("/api/v1/admin/tags", { headers: ah })).status).toBe(200);
			expect(
				(
					await rawHttp(`/api/v1/admin/tags/${tagId}`, {
						method: "PATCH",
						headers: ah,
						body: JSON.stringify({ name: `atag2-${crypto.randomUUID().slice(0, 8)}` }),
					})
				).status,
			).toBe(200);

			const chCreate = await rawHttp("/api/v1/admin/channels", {
				method: "POST",
				headers: ah,
				body: JSON.stringify({ name: `admin-ch-${crypto.randomUUID()}` }),
			});
			expect(chCreate.status).toBe(201);
			const chId = dataOf<{ id: number }>(JSON.parse(chCreate.text)).id;
			const chList = await rawHttp("/api/v1/admin/channels", { headers: ah });
			expect(chList.status).toBe(200);
			expect((await rawHttp(`/api/v1/admin/channels/${chId}`, { headers: ah })).status).toBe(200);
			const allChannelIds = dataOf<Array<{ id: number }>>(JSON.parse(chList.text)).map((c) => c.id);
			expect(
				(
					await rawHttp("/api/v1/admin/channels/order", {
						method: "PUT",
						headers: ah,
						body: JSON.stringify({ ids: allChannelIds }),
					})
				).status,
			).toBe(200);
			expect(
				(
					await rawHttp(`/api/v1/admin/channels/${chId}/tags`, {
						method: "PUT",
						headers: ah,
						body: JSON.stringify({ tagIds: [tagId] }),
					})
				).status,
			).toBe(200);
			expect(
				(
					await rawHttp(`/api/v1/admin/channels/${chId}`, {
						method: "PATCH",
						headers: ah,
						body: JSON.stringify({ name: `admin-ch-2-${crypto.randomUUID()}` }),
					})
				).status,
			).toBe(200);

			const grpCreate = await rawHttp("/api/v1/admin/groups", {
				method: "POST",
				headers: ah,
				body: JSON.stringify({ name: `admin-grp-${crypto.randomUUID()}` }),
			});
			expect(grpCreate.status).toBe(201);
			const grpId = dataOf<{ id: number }>(JSON.parse(grpCreate.text)).id;
			expect((await rawHttp("/api/v1/admin/groups", { headers: ah })).status).toBe(200);
			expect((await rawHttp(`/api/v1/admin/groups/${grpId}`, { headers: ah })).status).toBe(200);
			expect(
				(
					await rawHttp(`/api/v1/admin/groups/${grpId}`, {
						method: "PATCH",
						headers: ah,
						body: JSON.stringify({ name: `admin-grp-2-${crypto.randomUUID()}` }),
					})
				).status,
			).toBe(200);
			const memCreate = await rawHttp(`/api/v1/admin/groups/${grpId}/members`, {
				method: "POST",
				headers: ah,
				body: JSON.stringify({ sourceType: "x.com", handle: "admin_e2e_a" }),
			});
			expect(memCreate.status).toBe(201);
			const memId = dataOf<{ id: number }>(JSON.parse(memCreate.text)).id;
			expect((await rawHttp(`/api/v1/admin/groups/${grpId}/members`, { headers: ah })).status).toBe(
				200,
			);
			expect(
				(
					await rawHttp(`/api/v1/admin/groups/${grpId}/members/import`, {
						method: "POST",
						headers: ah,
						body: JSON.stringify({ text: "admin_e2e_b" }),
					})
				).status,
			).toBe(200);
			expect(
				(
					await rawHttp(`/api/v1/admin/groups/${grpId}/copy-to-watchlist`, {
						method: "POST",
						headers: ah,
						body: JSON.stringify({ watchlistId: wlId }),
					})
				).status,
			).toBe(200);
			expect(
				(
					await rawHttp(`/api/v1/admin/groups/${grpId}/members/${memId}`, {
						method: "DELETE",
						headers: ah,
					})
				).status,
			).toBe(200);

			expect((await rawHttp("/api/v1/admin/settings", { headers: ah })).status).toBe(200);
			expect(
				(
					await rawHttp("/api/v1/admin/settings", {
						method: "PATCH",
						headers: ah,
						body: JSON.stringify({ ingest: { windowHours: 24 } }),
					})
				).status,
			).toBe(200);

			expect(
				(await rawHttp(`/api/v1/admin/groups/${grpId}`, { method: "DELETE", headers: ah })).status,
			).toBe(200);
			expect(
				(await rawHttp(`/api/v1/admin/channels/${chId}`, { method: "DELETE", headers: ah })).status,
			).toBe(200);
			expect(
				(await rawHttp(`/api/v1/admin/tags/${tagId}`, { method: "DELETE", headers: ah })).status,
			).toBe(200);
			expect(
				(await rawHttp(`/api/v1/admin/watchlists/${wlId}`, { method: "DELETE", headers: ah }))
					.status,
			).toBe(200);
			await jsonFetch(`/api/tokens/${adminTok.id}`, { method: "DELETE" });
		}
	});

	test("removed legacy cloud AI routes return JSON 404", async () => {
		for (const [method, path] of [
			["GET", "/api/ai-config"],
			["PUT", "/api/ai-config"],
			["POST", "/api/ai-config/test"],
			["POST", "/api/watchlists/1/translate"],
		] as const) {
			const res = await jsonFetch(path, { method });
			expect(res.status, `${method} ${path}`).toBe(404);
			expect(res.body).toEqual({ error: "Not found" });
		}
	});

	test("zheto get/put/save", async () => {
		{
			const { status, body } = await jsonFetch("/api/integrations/zheto");
			expect(status).toBe(200);
			expect(typeof dataOf<{ configured: boolean }>(body).configured).toBe("boolean");
		}
		{
			const { status, body } = await jsonFetch("/api/integrations/zheto", {
				method: "PUT",
				body: JSON.stringify({
					webhookUrl: ZHETO_WEBHOOK_URL,
					folder: "l2",
				}),
			});
			expect(status).toBe(200);
			expect(dataOf<{ configured: boolean }>(body).configured).toBe(true);
		}
		{
			const { status, body } = await jsonFetch("/api/integrations/zheto/save", {
				method: "POST",
				body: JSON.stringify({ url: "https://example.com/l2", note: "n" }),
			});
			expect(status).toBe(200);
			expect(dataOf(body)).toMatchObject({
				shortUrl: "https://zhe.to/fixture",
				slug: "fixture",
				originalUrl: "https://example.com/l2",
				isExisting: false,
			});
		}
	});

	test("unsigned browser requests and unknown hosts fail closed", async () => {
		expect((await rawHttp("/api/me", { headers: { host: "xray.dev.hexly.ai" } })).status).toBe(401);
		expect((await rawHttp("/api/live", { headers: { host: "evil.example" } })).status).toBe(404);
	});

	test("tenant isolation: foreign watchlist id → 404", async () => {
		const { status } = await jsonFetch("/api/watchlists/999999001");
		expect(status).toBe(404);
	});
});
