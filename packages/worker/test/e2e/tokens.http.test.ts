import { describe, expect, test } from "bun:test";

import {
	ADMIN_TOKEN_SCOPES,
	type ArticleInput,
	type Channel,
	CHANNEL_TOKEN_SCOPES,
	type ChannelArticle,
	type ManagedToken,
	type Tag,
	WATCHLIST_TOKEN_SCOPES,
} from "@xray/shared";

import { actorHeaders, dataOf, ingestHeaders, jsonFetch, rawHttp } from "./helpers.js";

async function credentials(actor: "a" | "b" = "a") {
	const headers = actorHeaders(actor);
	const channelResponse = await jsonFetch("/api/channels", {
		method: "POST",
		headers,
		body: JSON.stringify({ name: `Tokens ${crypto.randomUUID()}` }),
	});
	expect(channelResponse.status).toBe(201);
	const channel = dataOf<Channel>(channelResponse.body);
	const watchResponse = await jsonFetch("/api/tokens", {
		method: "POST",
		headers,
		body: JSON.stringify({
			label: "Watchlist producer",
			group: "watchlist",
			scopes: [...WATCHLIST_TOKEN_SCOPES],
			resourceScope: { watchlists: "all", channels: [] },
		}),
	});
	expect(watchResponse.status).toBe(201);
	const watch = dataOf<ManagedToken & { token: string }>(watchResponse.body);
	const keyResponse = await jsonFetch("/api/tokens", {
		method: "POST",
		headers,
		body: JSON.stringify({
			label: "Original producer",
			group: "channel",
			scopes: [...CHANNEL_TOKEN_SCOPES],
			resourceScope: { watchlists: [], channels: [channel.id] },
		}),
	});
	expect(keyResponse.status).toBe(201);
	const key = dataOf<ManagedToken & { token: string }>(keyResponse.body);
	return { channel, watch, key };
}

async function catalog(actor: "a" | "b" = "a") {
	const response = await jsonFetch("/api/tokens", { headers: actorHeaders(actor) });
	expect(response.status).toBe(200);
	return dataOf<ManagedToken[]>(response.body);
}

function submit(token: string, input: ArticleInput) {
	return rawHttp("/api/v1/ingest/articles", {
		method: "POST",
		headers: ingestHeaders(token),
		body: JSON.stringify(input),
	});
}

describe("token management over real HTTP", () => {
	test("lists tenant metadata, tags, edits scopes orthogonally, and keeps report snapshots", async () => {
		const { channel, watch, key } = await credentials();
		const foreign = await credentials("b");
		const tagResponse = await jsonFetch("/api/tags", {
			method: "POST",
			body: JSON.stringify({ name: `Token tag ${crypto.randomUUID()}` }),
		});
		expect(tagResponse.status).toBe(201);
		const tag = dataOf<Tag>(tagResponse.body);
		expect(
			(
				await jsonFetch(`/api/tokens/${key.id}/tags`, {
					method: "PUT",
					body: JSON.stringify({ tagIds: [tag.id] }),
				})
			).status,
		).toBe(200);
		const input: ArticleInput = {
			external_id: crypto.randomUUID(),
			title: "Token rename",
			report_date: "2026-10-14",
			markdown: "## Immutable report",
			summary: "Snapshot",
			author: "Research team",
		};
		const submitted = await submit(key.token, input);
		expect(submitted.status).toBe(201);
		const article = JSON.parse(submitted.text) as { id: number; duplicate: boolean };
		const snapshot = dataOf<ChannelArticle>(
			(await jsonFetch(`/api/channels/${channel.id}/articles/${article.id}`)).body,
		);
		expect(snapshot.sourceLabel).toBe("Original producer");

		const before = await catalog();
		expect(before).toContainEqual(
			expect.objectContaining({
				id: watch.id,
				group: "watchlist",
				resourceScope: { watchlists: "all", channels: [] },
				tags: [],
				scopes: [...WATCHLIST_TOKEN_SCOPES],
			}),
		);
		expect(before).toContainEqual(
			expect.objectContaining({
				id: key.id,
				group: "channel",
				resourceScope: { watchlists: [], channels: [channel.id] },
				tags: [{ id: tag.id, name: tag.name }],
				scopes: [...CHANNEL_TOKEN_SCOPES],
			}),
		);
		expect(before.map((t) => t.id)).not.toContain(foreign.watch.id);
		expect(before.map((t) => t.id)).not.toContain(foreign.key.id);

		const patchRes = await jsonFetch(`/api/tokens/${key.id}`, {
			method: "PATCH",
			body: JSON.stringify({
				label: "Renamed producer",
				group: "channel",
				scopes: [...CHANNEL_TOKEN_SCOPES, "query:read"],
				resourceScope: { watchlists: [], channels: [channel.id] },
			}),
		});
		expect(patchRes.status).toBe(200);
		expect(
			(await rawHttp("/api/v1/query/sources", { headers: ingestHeaders(key.token) })).status,
		).toBe(200);

		const afterSnapshot = dataOf<ChannelArticle>(
			(await jsonFetch(`/api/channels/${channel.id}/articles/${article.id}`)).body,
		);
		expect(afterSnapshot.sourceLabel).toBe("Original producer");

		// Cross-tenant isolation
		expect(
			(
				await jsonFetch(`/api/tokens/${watch.id}`, {
					method: "DELETE",
					headers: actorHeaders("b"),
				})
			).status,
		).toBe(404);
		expect((await jsonFetch(`/api/tokens/${watch.id}`, { method: "DELETE" })).status).toBe(200);
		expect((await jsonFetch(`/api/tokens/${key.id}`, { method: "DELETE" })).status).toBe(200);
	});

	test("requires browser Access and same-origin mutations, never Bearer administration", async () => {
		const { watch, key } = await credentials();
		const adminRes = await jsonFetch("/api/tokens", {
			method: "POST",
			body: JSON.stringify({
				label: "Admin",
				group: "admin",
				scopes: [...ADMIN_TOKEN_SCOPES],
				resourceScope: { watchlists: "all", channels: "all" },
			}),
		});
		expect(adminRes.status).toBe(201);
		const admin = dataOf<ManagedToken & { token: string }>(adminRes.body);

		for (const token of [watch.token, key.token, admin.token]) {
			for (const [method, path] of [
				["GET", "/api/tokens"],
				["POST", "/api/tokens"],
				["PATCH", `/api/tokens/${watch.id}`],
				["DELETE", `/api/tokens/${watch.id}`],
				["GET", "/api/v1/admin/tokens"],
				["GET", "/api/integrations/zheto"],
			] as const) {
				expect(
					(
						await rawHttp(path, {
							method,
							headers: ingestHeaders(token),
						})
					).status,
					`${method} ${path}`,
				).toBe(404);
			}
		}

		expect((await jsonFetch(`/api/tokens/${admin.id}`, { method: "DELETE" })).status).toBe(200);
		expect((await jsonFetch(`/api/tokens/${watch.id}`, { method: "DELETE" })).status).toBe(200);
		expect((await jsonFetch(`/api/tokens/${key.id}`, { method: "DELETE" })).status).toBe(200);
	});
});
