import { describe, expect, test } from "bun:test";

import { dataOf, ingestHeaders, jsonFetch, rawHttp } from "./helpers.js";

describe("L2 watchlist and channel ingest CRUD + editable scopes", () => {
	test("watchlist token CRUD on posts & members and channel key CRUD on articles", async () => {
		const wl = dataOf<{ id: number }>(
			(
				await jsonFetch("/api/watchlists", {
					method: "POST",
					body: JSON.stringify({ name: `ingest-crud-${Date.now()}` }),
				})
			).body,
		);
		const channel = dataOf<{ id: number }>(
			(
				await jsonFetch("/api/channels", {
					method: "POST",
					body: JSON.stringify({ name: `ch-crud-${Date.now()}` }),
				})
			).body,
		);

		// Create restricted watchlist token, verify 403, then expand scopes via PATCH
		const wlTok = dataOf<{ id: number; token: string; scopes: string[] }>(
			(
				await jsonFetch("/api/tokens", {
					method: "POST",
					body: JSON.stringify({
						label: "Scoped WL",
						group: "watchlist",
						scopes: ["ingest:read", "ingest:push"],
						resourceScope: { watchlists: "all", channels: [] },
					}),
				})
			).body,
		);
		expect(wlTok.scopes).toEqual(["ingest:read", "ingest:push"]);
		expect(
			(
				await rawHttp(`/api/v1/ingest/watchlists/${wl.id}/items`, {
					headers: ingestHeaders(wlTok.token),
				})
			).status,
		).toBe(403);

		expect(
			(
				await jsonFetch(`/api/tokens/${wlTok.id}`, {
					method: "PATCH",
					body: JSON.stringify({
						label: "Full WL",
						group: "watchlist",
						scopes: [
							"ingest:read",
							"ingest:push",
							"posts:read",
							"posts:write",
							"members:read",
							"members:write",
						],
						resourceScope: { watchlists: "all", channels: [] },
					}),
				})
			).status,
		).toBe(200);

		// Push a custom item then list, get, patch, delete
		const pushRes = await rawHttp("/api/v1/ingest/push", {
			method: "POST",
			headers: { ...ingestHeaders(wlTok.token), "content-type": "application/json" },
			body: JSON.stringify({
				watchlist_id: wl.id,
				items: [
					{
						source_type: "custom",
						external_id: `crud-${Date.now()}`,
						created_at: new Date().toISOString(),
						body: { kind: "custom", title: "Draft", text: "Body text" },
					},
				],
			}),
		});
		expect(pushRes.status).toBe(200);

		const listItems = await rawHttp(`/api/v1/ingest/watchlists/${wl.id}/items`, {
			headers: ingestHeaders(wlTok.token),
		});
		expect(listItems.status).toBe(200);
		const itemId =
			dataOf<{ items: Array<{ id: number }> }>(JSON.parse(listItems.text)).items[0]?.id ?? 0;
		expect(itemId).toBeGreaterThan(0);

		expect(
			(
				await rawHttp(`/api/v1/ingest/watchlists/${wl.id}/items/${itemId}`, {
					headers: ingestHeaders(wlTok.token),
				})
			).status,
		).toBe(200);
		expect(
			(
				await rawHttp(`/api/v1/ingest/watchlists/${wl.id}/items/${itemId}`, {
					method: "PATCH",
					headers: { ...ingestHeaders(wlTok.token), "content-type": "application/json" },
					body: JSON.stringify({ title: "Edited", text: "Updated body" }),
				})
			).status,
		).toBe(200);
		expect(
			(
				await rawHttp(`/api/v1/ingest/watchlists/${wl.id}/items/${itemId}`, {
					method: "DELETE",
					headers: ingestHeaders(wlTok.token),
				})
			).status,
		).toBe(200);

		// Members CRUD
		const addMem = await rawHttp(`/api/v1/ingest/watchlists/${wl.id}/members`, {
			method: "POST",
			headers: { ...ingestHeaders(wlTok.token), "content-type": "application/json" },
			body: JSON.stringify({ sourceType: "x.com", handle: "crud_user", displayName: "CRUD" }),
		});
		expect(addMem.status).toBe(201);
		const memberId = dataOf<{ id: number }>(JSON.parse(addMem.text)).id;

		expect(
			(
				await rawHttp(`/api/v1/ingest/watchlists/${wl.id}/members`, {
					headers: ingestHeaders(wlTok.token),
				})
			).status,
		).toBe(200);
		expect(
			(
				await rawHttp(`/api/v1/ingest/watchlists/${wl.id}/members/${memberId}`, {
					method: "PATCH",
					headers: { ...ingestHeaders(wlTok.token), "content-type": "application/json" },
					body: JSON.stringify({ displayName: "CRUD Updated" }),
				})
			).status,
		).toBe(200);
		expect(
			(
				await rawHttp(`/api/v1/ingest/watchlists/${wl.id}/members/${memberId}`, {
					method: "DELETE",
					headers: ingestHeaders(wlTok.token),
				})
			).status,
		).toBe(200);

		// Channel key CRUD: create write-only, verify 403 on read, expand scopes via PATCH, then CRUD
		const chKey = dataOf<{ id: number; token: string; scopes: string[] }>(
			(
				await jsonFetch("/api/tokens", {
					method: "POST",
					body: JSON.stringify({
						label: "Write Only",
						group: "channel",
						scopes: ["articles:write"],
						resourceScope: { watchlists: [], channels: [channel.id] },
					}),
				})
			).body,
		);
		expect(chKey.scopes).toEqual(["articles:write"]);
		expect(
			(await rawHttp("/api/v1/ingest/articles", { headers: ingestHeaders(chKey.token) })).status,
		).toBe(403);

		const createdArticle = await rawHttp("/api/v1/ingest/articles", {
			method: "POST",
			headers: { ...ingestHeaders(chKey.token), "content-type": "application/json" },
			body: JSON.stringify({
				external_id: `ch-crud-${Date.now()}`,
				title: "Report 1",
				report_date: "2026-10-15",
				markdown: "# Body",
			}),
		});
		expect(createdArticle.status).toBe(201);
		const articleId = (JSON.parse(createdArticle.text) as { id: number }).id;

		expect(
			(
				await jsonFetch(`/api/tokens/${chKey.id}`, {
					method: "PATCH",
					body: JSON.stringify({
						label: "Full Channel",
						group: "channel",
						scopes: ["articles:read", "articles:write", "articles:update", "articles:delete"],
						resourceScope: { watchlists: [], channels: [channel.id] },
					}),
				})
			).status,
		).toBe(200);

		expect(
			(await rawHttp("/api/v1/ingest/articles", { headers: ingestHeaders(chKey.token) })).status,
		).toBe(200);
		expect(
			(
				await rawHttp(`/api/v1/ingest/articles/${articleId}`, {
					headers: ingestHeaders(chKey.token),
				})
			).status,
		).toBe(200);
		expect(
			(
				await rawHttp(`/api/v1/ingest/articles/${articleId}`, {
					method: "PATCH",
					headers: { ...ingestHeaders(chKey.token), "content-type": "application/json" },
					body: JSON.stringify({
						title: "Report 1 Edited",
						report_date: "2026-10-15",
						markdown: "# Edited",
					}),
				})
			).status,
		).toBe(200);
		expect(
			(
				await rawHttp(`/api/v1/ingest/articles/${articleId}`, {
					method: "DELETE",
					headers: ingestHeaders(chKey.token),
				})
			).status,
		).toBe(200);

		// Cleanup
		await jsonFetch(`/api/tokens/${wlTok.id}`, { method: "DELETE" });
		await jsonFetch(`/api/tokens/${chKey.id}`, { method: "DELETE" });
		await jsonFetch(`/api/channels/${channel.id}`, { method: "DELETE" });
		await jsonFetch(`/api/watchlists/${wl.id}`, { method: "DELETE" });
	});
});
