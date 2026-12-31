import { describe, expect, test } from "bun:test";

import { CHANNEL_TOKEN_SCOPES, WATCHLIST_TOKEN_SCOPES } from "@xray/shared";
import { Hono } from "hono";

import app from "../index.js";
import { mintPushToken } from "../lib/push-token-crypto.js";
import { setJwtVerifierForTests } from "../middleware/access-auth.js";
import {
	browserHdr as hdr,
	callWorker as call,
	dataOf,
	INGEST_HOST,
	ingestHdr,
	makeTestEnv as makeEnv,
} from "../test/http-harness.js";
import { createSqliteD1 } from "../test/sqlite-d1.js";
import type { AppEnv } from "../types.js";
import {
	createChannelRoute,
	deleteChannelRoute,
	getChannelArticleRoute,
	listChannelArticlesRoute,
	listChannelsRoute,
	markChannelArticlesReadRoute,
	orderChannelsRoute,
	patchChannelRoute,
} from "./channels.js";

async function createChannel(env: AppEnv["Bindings"], name = "Reports") {
	const r = await call(
		"/api/channels",
		{
			method: "POST",
			headers: hdr(),
			body: JSON.stringify({ name, description: "Daily reports" }),
		},
		env,
	);
	expect(r.status).toBe(201);
	return dataOf<{ id: number }>(r.body);
}

async function createKey(env: AppEnv["Bindings"], channelId: number, label = "Research Agent") {
	const r = await call(
		"/api/tokens",
		{
			method: "POST",
			headers: hdr(),
			body: JSON.stringify({
				label,
				group: "channel",
				scopes: [...CHANNEL_TOKEN_SCOPES],
				resourceScope: { watchlists: [], channels: [channelId] },
			}),
		},
		env,
	);
	expect(r.status).toBe(201);
	return dataOf<{ id: number; token: string }>(r.body);
}

function article(externalId = `e-${Math.random().toString(36).slice(2)}`, date = "2026-09-22") {
	return {
		external_id: externalId,
		title: "研发日报 · 2026-09-22",
		report_date: date,
		summary: "A brief report",
		author: "Research Team",
		markdown: "## 今日进展\n\n中文与 English。\n\n![Diagram](https://example.com/chart.png)",
	};
}

async function submit(env: AppEnv["Bindings"], token: string, body: unknown, extra = {}) {
	return call(
		"/api/v1/ingest/articles",
		{ method: "POST", headers: ingestHdr(token, extra), body: JSON.stringify(body) },
		env,
	);
}

describe("channels browser routes", () => {
	test("ordering requires a valid full set and returns ordered channel DTOs", async () => {
		const env = makeEnv(createSqliteD1());
		const request = (body: string, actor: "a" | "b" = "a") =>
			call("/api/channels/order", { method: "PUT", headers: hdr(actor), body }, env);
		expect(dataOf((await request('{"ids":[]}')).body)).toEqual([]);
		const a = await createChannel(env, "A");
		const b = await createChannel(env, "B");
		for (const body of [
			"{",
			"null",
			"[]",
			"1",
			"{}",
			'{"ids":"x"}',
			'{"ids":[0]}',
			'{"ids":[-1]}',
			'{"ids":[1.1]}',
			'{"ids":["1"]}',
			'{"ids":[9007199254740992]}',
			JSON.stringify({ ids: [a.id, a.id] }),
			'{"ids":[]}',
			JSON.stringify({ ids: [a.id] }),
			JSON.stringify({ ids: [b.id, 9999] }),
			JSON.stringify({ ids: [a.id, b.id], user_id: "other" }),
		]) {
			expect((await request(body)).status, body).toBe(400);
		}
		expect((await request(JSON.stringify({ ids: [a.id, b.id] }), "b")).status).toBe(400);
		const result = await request(JSON.stringify({ ids: [b.id, a.id] }));
		expect(result.status).toBe(200);
		expect(
			dataOf<Array<{ id: number; sortOrder: number }>>(result.body).map((c) => [c.id, c.sortOrder]),
		).toEqual([
			[b.id, 0],
			[a.id, 1],
		]);
	});

	test("delete cascades and permanently invalidates producer keys", async () => {
		const env = makeEnv(createSqliteD1());
		const channel = await createChannel(env);
		const key = await createKey(env, channel.id);
		expect((await submit(env, key.token, article())).status).toBe(201);
		const remove = (id: string, actor: "a" | "b" = "a") =>
			call(`/api/channels/${id}`, { method: "DELETE", headers: hdr(actor) }, env);
		expect((await remove("bad")).status).toBe(400);
		expect((await remove(String(channel.id), "b")).status).toBe(404);
		const result = await remove(String(channel.id));
		expect(result.status).toBe(200);
		expect(dataOf(result.body)).toEqual({ deleted: true });
		expect((await remove(String(channel.id))).status).toBe(404);
		expect((await submit(env, key.token, article())).status).toBe(404);
	});

	test("management mutations reject ingest hosts, bearer-only browser auth and foreign origins", async () => {
		const env = makeEnv(createSqliteD1());
		const channel = await createChannel(env);
		const key = await createKey(env, channel.id);
		for (const [path, method] of [
			[`/api/channels/${channel.id}`, "DELETE"],
			["/api/channels/order", "PUT"],
			["/api/channels/1/articles/read", "PUT"],
			[`/api/tokens/${key.id}`, "PATCH"],
		] as const) {
			const body = JSON.stringify({ ids: [channel.id] });
			expect((await call(path, { method, headers: ingestHdr(key.token), body }, env)).status).toBe(
				404,
			);
			expect(
				(
					await call(
						path,
						{ method, headers: hdr("a", { origin: "https://evil.example" }), body },
						env,
					)
				).status,
			).toBe(403);
			const prod = {
				...env,
				ENVIRONMENT: "production",
				XRAY_LOCAL_JWKS: undefined,
				XRAY_EXTERNAL: undefined,
				CF_ACCESS_TEAM_DOMAIN: "hexly.cloudflareaccess.com",
				CF_ACCESS_AUD: "aud",
			};
			expect(
				(
					await call(
						path,
						{
							method,
							headers: ingestHdr(key.token, {
								host: "xray.hexly.ai",
								origin: "https://xray.hexly.ai",
							}),
							body,
						},
						prod,
					)
				).status,
			).toBe(401);
		}
		expect(
			dataOf<unknown[]>((await call("/api/channels", { headers: hdr() }, env)).body),
		).toHaveLength(1);
	});
	test("create, rename, list with counts, read articles", async () => {
		const env = makeEnv(createSqliteD1());
		const channel = await createChannel(env);
		const key = await createKey(env, channel.id);

		const patched = await call(
			`/api/channels/${channel.id}`,
			{
				method: "PATCH",
				headers: hdr(),
				body: JSON.stringify({ name: "Daily Research", description: "Updated" }),
			},
			env,
		);
		expect(patched.status).toBe(200);
		expect(dataOf<{ name: string; description: string }>(patched.body)).toMatchObject({
			name: "Daily Research",
			description: "Updated",
		});

		const submitted = await submit(env, key.token, article());
		expect(submitted.status).toBe(201);
		const created = submitted.body as {
			id: number;
			channelId: number;
			url: string;
			duplicate: boolean;
		};
		expect(created).toMatchObject({ channelId: channel.id, duplicate: false });
		expect(created.url).toBe(
			`https://xray.dev.hexly.ai/channels/${channel.id}/articles/${created.id}`,
		);

		const listed = await call(`/api/channels/${channel.id}/articles`, { headers: hdr() }, env);
		expect(listed.status).toBe(200);
		expect(listed.text).not.toContain("markdown");
		const page = dataOf<{ items: unknown[]; nextCursor: number | null }>(listed.body);
		expect(page.items).toHaveLength(1);
		expect(page.nextCursor).toBeNull();

		const detail = await call(
			`/api/channels/${channel.id}/articles/${created.id}`,
			{ headers: hdr() },
			env,
		);
		expect(detail.status).toBe(200);
		expect(dataOf<{ markdown: string; sourceLabel: string }>(detail.body)).toMatchObject({
			markdown: article().markdown,
			sourceLabel: "Research Agent",
		});

		const channels = await call("/api/channels", { headers: hdr() }, env);
		expect(dataOf<Array<{ id: number; articleCount: number }>>(channels.body)).toContainEqual(
			expect.objectContaining({ id: channel.id, articleCount: 1 }),
		);

		const single = await call(`/api/channels/${channel.id}`, { headers: hdr() }, env);
		expect(single.status).toBe(200);
		expect(dataOf<{ id: number; name: string; articleCount: number }>(single.body)).toMatchObject({
			id: channel.id,
			name: "Daily Research",
			articleCount: 1,
		});
		expect((await call("/api/channels/0", { headers: hdr() }, env)).status).toBe(400);
		expect((await call("/api/channels/999999", { headers: hdr() }, env)).status).toBe(404);
		expect((await call(`/api/channels/${channel.id}`, { headers: hdr("b") }, env)).status).toBe(
			404,
		);
	});

	test("validation and tenant isolation", async () => {
		const env = makeEnv(createSqliteD1());
		const channel = await createChannel(env);
		const key = await createKey(env, channel.id);

		for (const [path, init] of [
			["/api/channels", { method: "POST", headers: hdr(), body: JSON.stringify({ name: "  " }) }],
			["/api/channels", { method: "POST", headers: hdr(), body: "not-json" }],
			["/api/channels/0", { method: "PATCH", headers: hdr(), body: JSON.stringify({ name: "x" }) }],
			[
				`/api/channels/${channel.id}`,
				{ method: "PATCH", headers: hdr(), body: JSON.stringify({}) },
			],
			[
				"/api/channels/abc",
				{ method: "PATCH", headers: hdr(), body: JSON.stringify({ name: "x" }) },
			],
			[`/api/channels/${channel.id}/articles?date_from=2026-02-30`, { headers: hdr() }],
			[`/api/channels/${channel.id}/articles?limit=0`, { headers: hdr() }],
			[`/api/channels/${channel.id}/articles?limit=101`, { headers: hdr() }],
			[`/api/channels/${channel.id}/articles?before=abc`, { headers: hdr() }],
			[`/api/channels/${channel.id}/articles?before=999`, { headers: hdr() }],
			[`/api/channels/${channel.id}/articles/0`, { headers: hdr() }],
			[`/api/channels/${channel.id}/articles/abc`, { headers: hdr() }],
			[
				"/api/tokens",
				{
					method: "POST",
					headers: hdr(),
					body: JSON.stringify({
						label: "",
						group: "channel",
						scopes: ["articles:write"],
						resourceScope: { watchlists: [], channels: [channel.id] },
					}),
				},
			],
			["/api/tokens", { method: "POST", headers: hdr(), body: "x" }],
			["/api/tokens/0", { method: "DELETE", headers: hdr() }],
			[
				"/api/tokens/0",
				{
					method: "PATCH",
					headers: hdr(),
					body: JSON.stringify({
						label: "x",
						group: "channel",
						scopes: ["articles:write"],
						resourceScope: { watchlists: [], channels: [channel.id] },
					}),
				},
			],
		] as const) {
			const r = await call(path, { ...init }, env);
			expect(r.status, `${init.method ?? "GET"} ${path}`).toBe(400);
		}

		const submitted = await submit(env, key.token, article());
		const { id } = submitted.body as { id: number };
		for (const [path, init] of [
			[
				"/api/channels/999",
				{ method: "PATCH", headers: hdr(), body: JSON.stringify({ name: "x" }) },
			],
			["/api/channels/999/articles", { headers: hdr() }],
			["/api/channels/999/articles/1", { headers: hdr() }],
			["/api/tokens/999", { method: "DELETE", headers: hdr() }],
			[
				`/api/channels/${channel.id}`,
				{ method: "PATCH", headers: hdr("b"), body: JSON.stringify({ name: "Hijack" }) },
			],
			[`/api/channels/${channel.id}/articles`, { headers: hdr("b") }],
			[`/api/channels/${channel.id}/articles/${id}`, { headers: hdr("b") }],
			[`/api/tokens/${key.id}`, { method: "DELETE", headers: hdr("b") }],
			[
				`/api/tokens/${key.id}`,
				{
					method: "PATCH",
					headers: hdr("b"),
					body: JSON.stringify({
						label: "Hijack",
						group: "channel",
						scopes: ["articles:write"],
						resourceScope: { watchlists: [], channels: [channel.id] },
					}),
				},
			],
		] as const) {
			const r = await call(path, { ...init }, env);
			expect(r.status, `${init.method ?? "GET"} ${path} tenant`).toBe(404);
		}
	});

	test("keys: one-time token, listing hides secrets, revocation stops ingest", async () => {
		const env = makeEnv(createSqliteD1());
		const channel = await createChannel(env);
		const key = await createKey(env, channel.id);

		const listed = await call("/api/tokens", { headers: hdr() }, env);
		expect(listed.status).toBe(200);
		expect(listed.text).not.toContain(key.token);
		const keys = dataOf<Array<{ id: number; group: string; lastUsedAtMs: number | null }>>(
			listed.body,
		);
		expect(keys).toHaveLength(1);
		expect(keys[0]).toMatchObject({ id: key.id, group: "channel", lastUsedAtMs: null });

		expect((await submit(env, key.token, article())).status).toBe(201);
		const afterUse = dataOf<Array<{ lastUsedAtMs: number | null }>>(
			(await call("/api/tokens", { headers: hdr() }, env)).body,
		);
		expect(afterUse[0]?.lastUsedAtMs).toEqual(expect.any(Number));

		const revoked = await call(`/api/tokens/${key.id}`, { method: "DELETE", headers: hdr() }, env);
		expect(revoked.status).toBe(200);
		expect(dataOf<{ revoked: boolean }>(revoked.body)).toEqual({ revoked: true });
		expect(
			(await call(`/api/tokens/${key.id}`, { method: "DELETE", headers: hdr() }, env)).status,
		).toBe(404);
		expect((await submit(env, key.token, article())).status).toBe(401);
		expect(dataOf<unknown[]>((await call("/api/tokens", { headers: hdr() }, env)).body)).toEqual(
			[],
		);
	});

	test("unified tokens listing returns both channel and watchlist tokens", async () => {
		const env = makeEnv(createSqliteD1());
		const channel = await createChannel(env);
		await createKey(env, channel.id, "Channel key");
		const watchlist = await call(
			"/api/tokens",
			{
				method: "POST",
				headers: hdr(),
				body: JSON.stringify({
					label: "Watchlist key",
					group: "watchlist",
					scopes: [...WATCHLIST_TOKEN_SCOPES],
					resourceScope: { watchlists: "all", channels: [] },
				}),
			},
			env,
		);
		expect(watchlist.status).toBe(201);
		const listed = dataOf<Array<{ label: string }>>(
			(await call("/api/tokens", { headers: hdr() }, env)).body,
		);
		expect(listed.map((t) => t.label)).toEqual(["Watchlist key", "Channel key"]);
	});

	test("all channel endpoints require browser Access auth (401 without JWT)", async () => {
		const env = makeEnv(createSqliteD1(), { ENVIRONMENT: "production" });
		delete env.XRAY_LOCAL_JWKS;
		delete env.XRAY_EXTERNAL;
		env.CF_ACCESS_TEAM_DOMAIN = "hexly.cloudflareaccess.com";
		env.CF_ACCESS_AUD = "aud-1";
		const noJwt = { host: "xray.hexly.ai", "content-type": "application/json" };
		for (const [path, method] of [
			["/api/channels", "GET"],
			["/api/channels", "POST"],
			["/api/channels/1", "PATCH"],
			["/api/channels/1", "DELETE"],
			["/api/channels/order", "PUT"],
			["/api/channels/1/articles/read", "PUT"],
			["/api/channels/1/articles", "GET"],
			["/api/channels/1/articles/1", "GET"],
			["/api/tokens", "GET"],
			["/api/tokens", "POST"],
			["/api/tokens/1", "PATCH"],
			["/api/tokens/1", "DELETE"],
		] as const) {
			const r = await call(
				path,
				{ method, headers: noJwt, body: method === "GET" ? undefined : "{}" },
				env,
			);
			expect(r.status, `${method} ${path}`).toBe(401);
		}
	});

	test("key label must be a non-empty string", async () => {
		const env = makeEnv(createSqliteD1());
		for (const body of [JSON.stringify({ label: 5 }), JSON.stringify([1]), "null"]) {
			const r = await call("/api/tokens", { method: "POST", headers: hdr(), body }, env);
			expect(r.status, body).toBe(400);
		}
	});

	test("channel body parsing branches", async () => {
		const env = makeEnv(createSqliteD1());
		const channel = await createChannel(env);
		expect(
			(await call("/api/channels", { method: "POST", headers: hdr(), body: "{}" }, env)).status,
		).toBe(400);
		expect(
			(
				await call(
					"/api/channels",
					{ method: "POST", headers: hdr(), body: JSON.stringify({ name: "x", description: 5 }) },
					env,
				)
			).status,
		).toBe(400);
		expect(
			(
				await call(
					`/api/channels/${channel.id}`,
					{ method: "PATCH", headers: hdr(), body: "not-json" },
					env,
				)
			).status,
		).toBe(400);
		const descOnly = await call(
			`/api/channels/${channel.id}`,
			{ method: "PATCH", headers: hdr(), body: JSON.stringify({ description: "only desc" }) },
			env,
		);
		expect(descOnly.status).toBe(200);
		expect(dataOf<{ name: string; description: string | null }>(descOnly.body)).toMatchObject({
			description: "only desc",
		});
	});

	test("handlers reject requests without an authenticated user", async () => {
		const bare = new Hono<AppEnv>();
		bare.use("*", async (c, next) => {
			// @ts-expect-error test env
			c.env = { DB: createSqliteD1(), ENVIRONMENT: "test" };
			return next();
		});
		bare.get("/api/channels", listChannelsRoute);
		bare.post("/api/channels", createChannelRoute);
		bare.patch("/api/channels/:id", patchChannelRoute);
		bare.delete("/api/channels/:id", deleteChannelRoute);
		bare.put("/api/channels/order", orderChannelsRoute);
		bare.put("/api/channels/:id/articles/read", markChannelArticlesReadRoute);
		bare.get("/api/channels/:id/articles", listChannelArticlesRoute);
		bare.get("/api/channels/:id/articles/:articleId", getChannelArticleRoute);
		for (const [path, method] of [
			["/api/channels", "GET"],
			["/api/channels", "POST"],
			["/api/channels/1", "PATCH"],
			["/api/channels/1", "DELETE"],
			["/api/channels/order", "PUT"],
			["/api/channels/1/articles/read", "PUT"],
			["/api/channels/1/articles", "GET"],
			["/api/channels/1/articles/1", "GET"],
		] as const) {
			const res = await bare.request(path, {
				method,
				headers: { "content-type": "application/json" },
				body: method === "GET" || method === "DELETE" ? undefined : "{}",
			});
			expect(res.status, `${method} ${path}`).toBe(401);
		}
	});
});

describe("channels ingest route", () => {
	test("scope boundaries: watchlist tokens cannot post articles and vice versa", async () => {
		const env = makeEnv(createSqliteD1());
		const channel = await createChannel(env);
		const key = await createKey(env, channel.id);
		const watchlistToken = dataOf<{ token: string }>(
			(
				await call(
					"/api/tokens",
					{
						method: "POST",
						headers: hdr(),
						body: JSON.stringify({
							label: "Watchlist producer",
							group: "watchlist",
							scopes: [...WATCHLIST_TOKEN_SCOPES],
							resourceScope: { watchlists: "all", channels: [] },
						}),
					},
					env,
				)
			).body,
		);

		expect((await submit(env, watchlistToken.token, article())).status).toBe(403);
		expect(
			(await call("/api/v1/ingest/graph", { headers: ingestHdr(key.token) }, env)).status,
		).toBe(403);
		expect(
			(
				await call(
					"/api/v1/ingest/push",
					{ method: "POST", headers: ingestHdr(key.token), body: "{}" },
					env,
				)
			).status,
		).toBe(403);
		expect((await submit(env, "invalid-token", article())).status).toBe(401);
		expect(
			(
				await call(
					"/api/v1/ingest/articles",
					{
						method: "POST",
						headers: { host: INGEST_HOST, "content-type": "application/json" },
						body: JSON.stringify(article()),
					},
					env,
				)
			).status,
		).toBe(401);
	});

	test("host matrix: articles only on ingest/local hosts", async () => {
		const env = makeEnv(createSqliteD1());
		const channel = await createChannel(env);
		const key = await createKey(env, channel.id);

		expect(
			(
				await call(
					"/api/v1/ingest/articles",
					{
						method: "POST",
						headers: ingestHdr(key.token, { host: "xray.hexly.ai" }),
						body: JSON.stringify(article()),
					},
					env,
				)
			).status,
		).toBe(404);
		expect(
			(
				await call(
					"/api/v1/ingest/articles",
					{
						method: "POST",
						headers: ingestHdr(key.token, { host: "localhost" }),
						body: JSON.stringify(article()),
					},
					env,
				)
			).status,
		).toBe(201);
		expect(
			(await call(`/api/channels/${channel.id}/articles`, { headers: ingestHdr(key.token) }, env))
				.status,
		).toBe(404);
		expect(
			(
				await call(
					"/api/tokens",
					{ method: "POST", headers: ingestHdr(key.token), body: '{"label":"forbidden"}' },
					env,
				)
			).status,
		).toBe(404);
		expect((await call("/api/live", { headers: { host: INGEST_HOST } }, env)).status).toBe(200);
	});

	test("idempotency under concurrency, conflict never replaces content", async () => {
		const env = makeEnv(createSqliteD1());
		const channel = await createChannel(env);
		const key = await createKey(env, channel.id);
		const second = await createKey(env, channel.id, "Another producer");
		const payload = article();

		const retries = await Promise.all([
			submit(env, key.token, payload),
			submit(env, key.token, payload),
		]);
		expect(retries.map((r) => r.status).sort()).toEqual([200, 201]);
		const ids = retries.map((r) => (r.body as { id: number }).id);
		expect(ids[0]).toBe(ids[1]);

		expect((await submit(env, key.token, { ...payload, markdown: "Replacement" })).status).toBe(
			409,
		);
		expect((await submit(env, second.token, payload)).status).toBe(409);
		expect(
			(await submit(env, second.token, { ...payload, external_id: `${payload.external_id}x` }))
				.status,
		).toBe(201);

		const read = await call(
			`/api/channels/${channel.id}/articles/${ids[0]}`,
			{ headers: hdr() },
			env,
		);
		expect(dataOf<{ markdown: string; sourceLabel: string }>(read.body)).toMatchObject({
			markdown: payload.markdown,
			sourceLabel: "Research Agent",
		});
	});

	test("strict payload validation and bounded bodies", async () => {
		const env = makeEnv(createSqliteD1());
		const channel = await createChannel(env);
		const key = await createKey(env, channel.id);

		for (const bad of [
			null,
			{},
			{ ...article(), report_date: "2026-02-30" },
			{ ...article(), title: " " },
			{ ...article(), title: "a".repeat(241) },
			{ ...article(), external_id: "e".repeat(161) },
			{ ...article(), summary: "s".repeat(1001) },
			{ ...article(), author: "a".repeat(121) },
			{ ...article(), extra: true },
			{ ...article(), markdown: " " },
		]) {
			expect((await submit(env, key.token, bad)).status, JSON.stringify(bad)).toBe(400);
		}
		expect((await submit(env, key.token, "not-json-string")).status).toBe(400);

		const oversized = await submit(env, key.token, {
			...article(),
			markdown: "汉".repeat(400_000),
		});
		expect(oversized.status).toBe(413);

		// streaming body cap without content-length (1 MiB+ of JSON)
		const big = JSON.stringify({ ...article(), markdown: "a".repeat(1_048_600) });
		const stream = new ReadableStream<Uint8Array>({
			start(controller) {
				const bytes = new TextEncoder().encode(big);
				for (let i = 0; i < bytes.length; i += 64 * 1024) {
					controller.enqueue(bytes.slice(i, i + 64 * 1024));
				}
				controller.close();
			},
		});
		const res = await app.request(
			"/api/v1/ingest/articles",
			{
				method: "POST",
				headers: ingestHdr(key.token),
				body: stream,
				duplex: "half",
			} as RequestInit,
			env,
		);
		expect(res.status).toBe(413);

		// declared content-length over the cap short-circuits
		expect(
			(
				await call(
					"/api/v1/ingest/articles",
					{
						method: "POST",
						headers: ingestHdr(key.token, { "content-length": "2000000" }),
						body: JSON.stringify(article()),
					},
					env,
				)
			).status,
		).toBe(413);

		const page = dataOf<{ items: unknown[] }>(
			(await call(`/api/channels/${channel.id}/articles`, { headers: hdr() }, env)).body,
		);
		expect(page.items).toEqual([]);
	});

	test("rate limit gate returns 429 before write", async () => {
		const env = makeEnv(createSqliteD1());
		const channel = await createChannel(env);
		const key = await createKey(env, channel.id);
		env.XRAY_INGEST_RL = { limit: async () => ({ success: false }) };
		expect((await submit(env, key.token, article())).status).toBe(429);
		expect(
			dataOf<{ items: unknown[] }>(
				(await call(`/api/channels/${channel.id}/articles`, { headers: hdr() }, env)).body,
			).items,
		).toEqual([]);
	});

	test("legacy force header cannot replace the binding result", async () => {
		const env = makeEnv(createSqliteD1());
		const channel = await createChannel(env);
		const key = await createKey(env, channel.id);
		const rateKeys: string[] = [];
		env.XRAY_INGEST_RL = {
			limit: async ({ key }) => {
				rateKeys.push(key);
				return { success: true };
			},
		};
		expect((await submit(env, key.token, article(), { "x-test-force-rl": "1" })).status).toBe(201);
		expect(rateKeys).toHaveLength(1);
		expect(rateKeys[0]).toMatch(/^token:\d+$/);
	});

	test("edge auth and body branches", async () => {
		const env = makeEnv(createSqliteD1());
		const channel = await createChannel(env);
		const key = await createKey(env, channel.id);

		// content-length declared and within the cap
		const ok = await submit(env, key.token, article(), { "content-length": "400" });
		expect(ok.status).toBe(201);

		// no body at all
		const noBody = await app.request(
			"/api/v1/ingest/articles",
			{ method: "POST", headers: ingestHdr(key.token) },
			env,
		);
		expect(noBody.status).toBe(400);

		// articles:write token without a channel binding is rejected defensively
		const minted = await mintPushToken();
		const user = await env.DB.prepare("SELECT id FROM users LIMIT 1").first<{ id: string }>();
		await env.DB.prepare(
			`INSERT INTO push_tokens (user_id, token_group, token_prefix, token_hash, label, scopes, resource_scope, created_at_ms)
       VALUES (?, 'channel', ?, ?, 'unbound', '["articles:write"]', '{"watchlists":[],"channels":[]}', ?)`,
		)
			.bind((user as { id: string }).id, minted.tokenPrefix, minted.tokenHash, Date.now())
			.run();
		const unbound = await submit(env, minted.plaintext, article());
		expect(unbound.status).toBe(403);
	});

	test("cross-tenant bound key yields 404 and unset environment uses the dev base", async () => {
		const env = makeEnv(createSqliteD1());
		const channel = await createChannel(env);
		await env.DB.prepare(
			"INSERT OR IGNORE INTO users (id, email, created_at_ms) VALUES ('user-b', 'dev-b@xray.local', 1)",
		).run();
		const userB = await env.DB.prepare("SELECT id FROM users WHERE email = ?")
			.bind("dev-b@xray.local")
			.first<{ id: string }>();
		const minted = await mintPushToken();
		await env.DB.prepare(
			`INSERT INTO push_tokens (user_id, token_group, token_prefix, token_hash, label, scopes, resource_scope, created_at_ms)
       VALUES (?, 'channel', ?, ?, 'thief', '["articles:write"]', ?, ?)`,
		)
			.bind(
				(userB as { id: string }).id,
				minted.tokenPrefix,
				minted.tokenHash,
				JSON.stringify({ watchlists: [], channels: [channel.id] }),
				Date.now(),
			)
			.run();
		expect((await submit(env, minted.plaintext, article())).status).toBe(404);

		setJwtVerifierForTests(async () => ({
			email: "dev@xray.local",
			sub: "sub-channels-noenv",
			iss: "https://hexly.cloudflareaccess.com",
		}));
		try {
			const env2 = makeEnv(createSqliteD1());
			delete env2.ENVIRONMENT;
			delete env2.XRAY_LOCAL_JWKS;
			delete env2.XRAY_EXTERNAL;
			env2.CF_ACCESS_TEAM_DOMAIN = "hexly.cloudflareaccess.com";
			env2.CF_ACCESS_AUD = "aud-1";
			const jwtHeaders = {
				host: "xray.hexly.ai",
				origin: "https://xray.hexly.ai",
				"content-type": "application/json",
				"Cf-Access-Jwt-Assertion": "h.p.s",
			};
			const channelRes = await app.request(
				"/api/channels",
				{ method: "POST", headers: jwtHeaders, body: JSON.stringify({ name: "NoEnv" }) },
				env2,
			);
			expect(channelRes.status).toBe(201);
			const ch = ((await channelRes.json()) as { data: { id: number } }).data;
			const keyRes = await app.request(
				"/api/tokens",
				{
					method: "POST",
					headers: jwtHeaders,
					body: JSON.stringify({
						label: "Agent",
						group: "channel",
						scopes: ["articles:write"],
						resourceScope: { watchlists: [], channels: [ch.id] },
					}),
				},
				env2,
			);
			const key = ((await keyRes.json()) as { data: { token: string } }).data;
			const r = await app.request(
				"/api/v1/ingest/articles",
				{ method: "POST", headers: ingestHdr(key.token), body: JSON.stringify(article()) },
				env2,
			);
			expect(r.status).toBe(201);
			const { url } = (await r.json()) as { url: string };
			expect(url.startsWith("https://xray.dev.hexly.ai/channels/")).toBe(true);
		} finally {
			setJwtVerifierForTests(null);
		}
	});

	test("production url points at the browser host", async () => {
		setJwtVerifierForTests(async () => ({
			email: "dev@xray.local",
			sub: "sub-channels-prod",
			iss: "https://hexly.cloudflareaccess.com",
		}));
		try {
			const env = makeEnv(createSqliteD1(), { ENVIRONMENT: "production" });
			delete env.XRAY_LOCAL_JWKS;
			delete env.XRAY_EXTERNAL;
			env.CF_ACCESS_TEAM_DOMAIN = "hexly.cloudflareaccess.com";
			env.CF_ACCESS_AUD = "aud-1";
			env.XRAY_INGEST_RL = { limit: async () => ({ success: true }) };
			const jwtHeaders = {
				host: "xray.hexly.ai",
				origin: "https://xray.hexly.ai",
				"content-type": "application/json",
				"Cf-Access-Jwt-Assertion": "h.p.s",
			};
			const channelRes = await app.request(
				"/api/channels",
				{ method: "POST", headers: jwtHeaders, body: JSON.stringify({ name: "Prod" }) },
				env,
			);
			expect(channelRes.status).toBe(201);
			const channel = ((await channelRes.json()) as { data: { id: number } }).data;
			const keyRes = await app.request(
				"/api/tokens",
				{
					method: "POST",
					headers: jwtHeaders,
					body: JSON.stringify({
						label: "Prod agent",
						group: "channel",
						scopes: ["articles:write"],
						resourceScope: { watchlists: [], channels: [channel.id] },
					}),
				},
				env,
			);
			const key = ((await keyRes.json()) as { data: { token: string } }).data;
			const r = await app.request(
				"/api/v1/ingest/articles",
				{
					method: "POST",
					headers: ingestHdr(key.token),
					body: JSON.stringify(article()),
				},
				env,
			);
			expect(r.status).toBe(201);
			const { url } = (await r.json()) as { url: string };
			expect(url.startsWith("https://xray.hexly.ai/channels/")).toBe(true);
		} finally {
			setJwtVerifierForTests(null);
		}
	});
});

test("article route forwards combined filters and rejects malformed bounds", async () => {
	const env = makeEnv(createSqliteD1());
	const channel = await createChannel(env);
	const key = await createKey(env, channel.id);
	await submit(env, key.token, { ...article(), markdown: "Literal %_ Search" });
	const base = `/api/channels/${channel.id}/articles`;
	const good = await call(
		`${base}?date_from=2026-09-22&date_to=2026-09-22&q=literal%20%25_`,
		{ headers: hdr() },
		env,
	);
	expect(good.status).toBe(200);
	expect(dataOf<{ items: unknown[] }>(good.body).items).toHaveLength(1);
	for (const suffix of ["q=absent", "tag_ids=999999", "date_to=2026-09-21"]) {
		const r = await call(`${base}?${suffix}`, { headers: hdr() }, env);
		expect(dataOf<{ items: unknown[] }>(r.body).items).toEqual([]);
	}
	for (const suffix of [
		"date_to=bad",
		"date_from=2026-09-23&date_to=2026-09-22",
		"tag_ids=1,,2",
		`q=${"x".repeat(201)}`,
		`tag_ids=${Array.from({ length: 21 }, (_, i) => i + 1).join(",")}`,
	]) {
		expect((await call(`${base}?${suffix}`, { headers: hdr() }, env)).status).toBe(400);
	}
	expect((await call(`${base}?q=Literal`, { headers: hdr("b") }, env)).status).toBe(404);
});

test("read state is persistent, tenant scoped, idempotent and browser only", async () => {
	const env = makeEnv(createSqliteD1());
	const channel = await createChannel(env);
	const other = await createChannel(env, "Other");
	const key = await createKey(env, channel.id);
	const created = await submit(env, key.token, article());
	expect(created.status).toBe(201);
	const id = (created.body as { id: number }).id;
	const base = `/api/channels/${channel.id}/articles`;
	const get = () => call(`${base}/${id}`, { headers: hdr() }, env);
	expect(dataOf(await get().then((r) => r.body))).toMatchObject({ isRead: false });
	const put = (path: string, headers = hdr()) => call(path, { method: "PUT", headers }, env);
	for (const path of [`${base}/read`, `${base}/${id}/read`]) {
		expect((await put(path, hdr("b"))).status).toBe(404);
		expect((await put(path, hdr("a", { origin: "https://evil.example" }))).status).toBe(403);
		expect((await put(path, ingestHdr(key.token))).status).toBe(404);
	}
	for (const path of ["/api/channels/no/articles/read", `${base}/0/read`])
		expect((await put(path)).status).toBe(400);
	expect((await put(`${base}/999999/read`)).status).toBe(404);
	expect((await put(`/api/channels/${other.id}/articles/${id}/read`)).status).toBe(404);
	expect((await put(`${base}/${id}/read`)).status).toBe(200);
	expect((await put(`${base}/${id}/read`)).status).toBe(200);
	expect(dataOf((await get()).body)).toMatchObject({ isRead: true });
	expect(
		dataOf<{ hasUnread: boolean }[]>(
			(await call("/api/channels", { headers: hdr() }, env)).body,
		).find((c) => c.hasUnread),
	).toBeUndefined();
	await submit(env, key.token, article());
	expect(
		dataOf<{ hasUnread: boolean }[]>(
			(await call("/api/channels", { headers: hdr() }, env)).body,
		).some((c) => c.hasUnread),
	).toBe(true);
	expect((await put(`${base}/read`)).status).toBe(200);
	expect((await put(`/api/channels/${other.id}/articles/read`)).status).toBe(200);
	expect(
		dataOf<{ items: { isRead: boolean }[] }>(
			(await call(base, { headers: hdr() }, env)).body,
		).items.every((a) => a.isRead),
	).toBe(true);
});
