import { afterEach, describe, expect, test, vi } from "bun:test";

import { Hono } from "hono";

import app from "../index.js";
import * as itemPreviews from "../lib/item-preview.js";
import * as previews from "../lib/link-preview.js";
import { createChannel, ingestChannelArticle } from "../repos/channels.js";
import { insertItemIgnore } from "../repos/items.js";
import { createChannelKey } from "../repos/tokens.js";
import { createWatchlist } from "../repos/watchlists.js";
import { makeTestEnv } from "../test/http-harness.js";
import { identityHeaders } from "../test/signed-identity.js";
import { createSqliteD1 } from "../test/sqlite-d1.js";
import type { AppEnv } from "../types.js";
import { articleLinkPreviewRoute, itemLinkPreviewRoute } from "./link-preview.js";

const url = "https://news.example.com/story";
const markdown = `[News](${url}#section)\n\n[HTTP](http://example.com/)\n\n[Local](https://127.0.0.1/)\n\n![Image](https://images.example.com/image.png)\n\n\`https://example.com/code\``;

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

async function setup() {
	const DB = createSqliteD1();
	const env = makeTestEnv(DB);
	const pending: Promise<unknown>[] = [];
	const ctx = {
		waitUntil: (promise: Promise<unknown>) => {
			pending.push(promise);
		},
		passThroughOnException() {},
		props: {},
	};
	const cache = new Map<string, Response>();
	const match = vi.fn(async (key: Request) => cache.get(key.url)?.clone());
	const put = vi.fn(async (key: Request, response: Response) => {
		cache.set(key.url, response);
	});
	vi.stubGlobal("caches", { default: { match, put } });
	const fetched = vi
		.spyOn(previews, "fetchLinkPreview")
		.mockResolvedValue({ ...previews.unavailablePreview(url), title: "Public title" });
	async function call(path: string, actor = "a", host = "127.0.0.1") {
		const response = await app.fetch(
			new Request(`http://127.0.0.1${path}`, { headers: { host, ...identityHeaders(actor) } }),
			env,
			ctx,
		);
		return {
			status: response.status,
			body: (await response.json()) as { data?: unknown; error?: string },
			headers: response.headers,
		};
	}
	const identity = await call("/api/me");
	const userId = (identity.body as unknown as { user: { id: string } }).user.id;
	const channel = await createChannel(DB, userId, { name: "Preview" });
	const key = await createChannelKey(DB, userId, channel.id, "Producer", "prefix", "hash-preview");
	const result = await ingestChannelArticle(
		DB,
		userId,
		channel.id,
		{ keyId: key.id, label: key.label },
		{
			externalId: "preview",
			title: "Report",
			reportDate: "2026-09-22",
			markdown,
			summary: null,
			author: null,
		},
	);
	if (result.status !== "created") throw Error("expected article");
	const path = `/api/channels/${channel.id}/articles/${result.article.id}/link-preview`;
	return {
		DB,
		env,
		call,
		channel,
		articleId: result.article.id,
		path,
		pending,
		match,
		put,
		fetched,
		userId,
	};
}

describe("browser article link previews", () => {
	test("requires article ownership and actual Markdown link membership before cache or outbound", async () => {
		const s = await setup();
		for (const path of [
			"/api/channels/bad/articles/1/link-preview",
			"/api/channels/1/articles/0/link-preview",
		])
			expect((await s.call(path)).status).toBe(400);
		expect((await s.call("/api/channels/9999/articles/1/link-preview?url=x")).status).toBe(404);
		expect(
			(await s.call(`/api/channels/${s.channel.id}/articles/9999/link-preview?url=x`)).status,
		).toBe(404);
		expect((await s.call(`${s.path}?url=${encodeURIComponent(url)}`, "b")).status).toBe(404);
		expect(
			(await s.call(`${s.path}?url=${encodeURIComponent(url)}`, "a", "xray-ingest.worker.hexly.ai"))
				.status,
		).toBe(404);
		for (const value of [
			"",
			"bad",
			"x".repeat(4097),
			"https://example.com/code",
			"https://images.example.com/image.png",
			"https://example.com/unlisted",
			"javascript:alert(1)",
			"https://user@news.example.com/story",
		]) {
			expect((await s.call(`${s.path}?url=${encodeURIComponent(value)}`)).status).toBe(400);
		}
		expect((await s.call(s.path)).status).toBe(400);
		expect(s.fetched).not.toHaveBeenCalled();
		expect(s.match).not.toHaveBeenCalled();
		const bare = new Hono<AppEnv>();
		bare.get("/api/channels/:id/articles/:articleId/link-preview", articleLinkPreviewRoute);
		expect((await bare.request(s.path)).status).toBe(401);
	});
	test("valid HTTP or private links return null metadata without outbound", async () => {
		const s = await setup();
		for (const value of ["http://example.com/", "https://127.0.0.1/"]) {
			const response = await s.call(`${s.path}?url=${encodeURIComponent(value)}`);
			expect(response.status).toBe(200);
			expect(response.body.data).toEqual(previews.unavailablePreview(value));
		}
		expect(s.fetched).not.toHaveBeenCalled();
		expect(s.match).not.toHaveBeenCalled();
	});
	test("normalizes fragments, caches by tenant, sets private response and rechecks updated content", async () => {
		const s = await setup();
		const response = await s.call(`${s.path}?url=${encodeURIComponent(`${url}#new`)}`);
		expect(response.status).toBe(200);
		expect(response.body.data).toMatchObject({ url, title: "Public title" });
		expect(response.headers.get("cache-control")).toBe("private, no-store");
		await Promise.all(s.pending);
		expect(s.put).toHaveBeenCalledTimes(1);
		expect(s.put.mock.calls[0]?.[1].headers.get("cache-control")).toBe("public, max-age=900");
		expect((await s.call(`${s.path}?url=${encodeURIComponent(url)}`)).body).toEqual(response.body);
		expect(s.fetched).toHaveBeenCalledTimes(1);
		await s.DB.prepare("UPDATE channel_articles SET markdown = '' WHERE id = ?")
			.bind(s.articleId)
			.run();
		expect((await s.call(`${s.path}?url=${encodeURIComponent(url)}`)).status).toBe(400);
		expect(s.match).toHaveBeenCalledTimes(2);
	});
	test("two owners of the same public link get separate cache entries", async () => {
		const s = await setup();
		await s.call(`${s.path}?url=${encodeURIComponent(url)}`);
		await Promise.all(s.pending);
		const identity = await s.call("/api/me", "b");
		const userId = (identity.body as unknown as { user: { id: string } }).user.id;
		const channel = await createChannel(s.DB, userId, { name: "Other tenant" });
		const key = await createChannelKey(s.DB, userId, channel.id, "Other", "other", "other-hash");
		const result = await ingestChannelArticle(
			s.DB,
			userId,
			channel.id,
			{ keyId: key.id, label: key.label },
			{
				externalId: "other",
				title: "Other report",
				reportDate: "2026-09-22",
				markdown,
				summary: null,
				author: null,
			},
		);
		if (result.status !== "created") throw Error("expected article");
		expect(
			(
				await s.call(
					`/api/channels/${channel.id}/articles/${result.article.id}/link-preview?url=${encodeURIComponent(url)}`,
					"b",
				)
			).status,
		).toBe(200);
		await Promise.all(s.pending);
		expect(s.fetched).toHaveBeenCalledTimes(2);
		expect(s.put.mock.calls[0]?.[0].url).not.toBe(s.put.mock.calls[1]?.[0].url);
	});
	test("cache failures do not lose a usable preview", async () => {
		const s = await setup();
		s.match.mockRejectedValue(Error("cache read unavailable"));
		s.put.mockRejectedValue(Error("cache write unavailable"));
		const response = await s.call(`${s.path}?url=${encodeURIComponent(url)}`);
		expect(response.status).toBe(200);
		expect(response.body.data).toMatchObject({ title: "Public title" });
		await Promise.all(s.pending);
	});
});

describe("GET /api/watchlists/:id/items/:itemId/preview", () => {
	test("validates ids, enforces tenant ownership, caches in D1, and skips D1 write on empty miss", async () => {
		const s = await setup();
		const me = await s.call("/api/me");
		const userId = (me.body as unknown as { user: { id: string } }).user.id;
		const wl = await createWatchlist(s.DB, userId, { name: "Radar" });
		await insertItemIgnore(s.DB, userId, {
			watchlistId: wl.id,
			sourceType: "x.com",
			externalId: "2136723307953262903",
			authorUsername: "addyosmani",
			text: "Title\n\nBody",
			createdAtMs: Date.now(),
			payload: {
				body: {
					kind: "x.post",
					tweet: { id: "2136723307953262903", text: "Title\n\nBody" },
				},
			},
		});
		const row = await s.DB.prepare("SELECT id FROM items WHERE external_id = ?")
			.bind("2136723307953262903")
			.first<{ id: number }>();
		if (!row) throw new Error("expected item");

		expect((await s.call("/api/watchlists/0/items/1/preview")).status).toBe(400);
		expect((await s.call(`/api/watchlists/${wl.id}/items/999999/preview`)).status).toBe(404);
		expect((await s.call(`/api/watchlists/${wl.id}/items/${row.id}/preview`, "b")).status).toBe(
			404,
		);

		const bare = new Hono<AppEnv>();
		bare.get("/api/watchlists/:id/items/:itemId/preview", itemLinkPreviewRoute);
		expect((await bare.request("/api/watchlists/1/items/1/preview")).status).toBe(401);

		const spy = vi.spyOn(itemPreviews, "resolveItemPreview").mockResolvedValueOnce({
			kind: "x_article",
			url: "https://x.com/i/article/1",
			title: "Article Title",
			description: "Summary lead",
			imageUrl: "https://pbs.twimg.com/media/a.jpg",
			siteName: "X Article",
		});

		const first = await s.call(`/api/watchlists/${wl.id}/items/${row.id}/preview`);
		expect(first.status).toBe(200);
		expect(first.body.data).toMatchObject({ kind: "x_article", title: "Article Title" });
		await Promise.all(s.pending);
		expect(spy).toHaveBeenCalledTimes(1);

		// Second call serves directly from persisted D1 preview_json without resolving again
		const second = await s.call(`/api/watchlists/${wl.id}/items/${row.id}/preview`);
		expect(second.status).toBe(200);
		expect(second.body.data).toMatchObject({ kind: "x_article", title: "Article Title" });
		expect(spy).toHaveBeenCalledTimes(1);

		// Empty/unavailable preview is NOT written into D1, and subsequent hit comes from edge cache
		await insertItemIgnore(s.DB, userId, {
			watchlistId: wl.id,
			sourceType: "custom",
			externalId: "empty-1",
			text: "plain text",
			createdAtMs: Date.now(),
			payload: { body: { kind: "custom", text: "plain text" } },
		});
		const emptyRow = await s.DB.prepare(
			"SELECT id FROM items WHERE external_id = 'empty-1'",
		).first<{ id: number }>();
		if (!emptyRow) throw new Error("expected empty item");
		spy.mockResolvedValueOnce({
			kind: "link",
			url: "",
			title: null,
			description: null,
			imageUrl: null,
			siteName: null,
		});
		const miss = await s.call(`/api/watchlists/${wl.id}/items/${emptyRow.id}/preview`);
		expect(miss.status).toBe(200);
		await Promise.all(s.pending);
		const stored = await s.DB.prepare("SELECT preview_json FROM items WHERE id = ?")
			.bind(emptyRow.id)
			.first<{ preview_json: string | null }>();
		expect(stored?.preview_json).toBeNull();

		const cachedMiss = await s.call(`/api/watchlists/${wl.id}/items/${emptyRow.id}/preview`);
		expect(cachedMiss.status).toBe(200);
		expect(spy).toHaveBeenCalledTimes(2);
	});
});
