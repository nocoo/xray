import { beforeEach, describe, expect, test } from "bun:test";

import { ADMIN_TOKEN_SCOPES } from "@xray/shared";

import app from "../index.js";
import { createSqliteD1 } from "../test/sqlite-d1.js";
import { mintAdminToken, mintWatchlistToken } from "../test/token-helpers.js";
import type { Env } from "../types.js";

const INGEST_HOST = "https://xray-ingest.worker.hexly.ai";

async function setup() {
	const db = createSqliteD1();
	await db
		.prepare(
			"INSERT INTO users (id, access_iss, access_sub, email, name, created_at_ms) VALUES (?, ?, ?, ?, ?, ?)",
		)
		.bind("u1", "https://t.cloudflareaccess.com", "sub-1", "u1@example.com", "U1", Date.now())
		.run();
	const env = { DB: db, ENVIRONMENT: "development" } as unknown as Env;
	return { db, env };
}

function call(env: Env, path: string, token: string, method = "GET", body?: unknown) {
	const headers: Record<string, string> = {
		host: "xray-ingest.worker.hexly.ai",
		authorization: `Bearer ${token}`,
		...(body !== undefined ? { "content-type": "application/json" } : {}),
	};
	return app.fetch(
		new Request(`${INGEST_HOST}${path}`, {
			method,
			headers,
			body: body !== undefined ? JSON.stringify(body) : undefined,
		}),
		env,
	);
}

describe("Site Admin API (/api/v1/admin/*)", () => {
	let db: D1Database;
	let env: Env;
	beforeEach(async () => {
		const s = await setup();
		db = s.db;
		env = s.env;
	});

	test("manages watchlists, channels, groups, tags, and settings via admin scopes", async () => {
		const { token } = await mintAdminToken(db, "u1", [...ADMIN_TOKEN_SCOPES]);

		// Watchlists CRUD
		const wlCreate = await call(env, "/api/v1/admin/watchlists", token, "POST", {
			name: "Admin WL",
			description: "desc",
		});
		expect(wlCreate.status).toBe(201);
		const wlId = ((await wlCreate.json()) as { data: { id: number } }).data.id;
		expect((await call(env, "/api/v1/admin/watchlists", token)).status).toBe(200);
		expect((await call(env, `/api/v1/admin/watchlists/${wlId}`, token)).status).toBe(200);
		expect(
			(
				await call(env, `/api/v1/admin/watchlists/${wlId}`, token, "PATCH", {
					name: "Admin WL 2",
				})
			).status,
		).toBe(200);

		// Tags CRUD
		const tagCreate = await call(env, "/api/v1/admin/tags", token, "POST", { name: "Infra" });
		expect(tagCreate.status).toBe(201);
		const tagId = ((await tagCreate.json()) as { data: { id: number } }).data.id;
		expect((await call(env, "/api/v1/admin/tags", token)).status).toBe(200);
		expect(
			(await call(env, `/api/v1/admin/tags/${tagId}`, token, "PATCH", { name: "Platform" })).status,
		).toBe(200);

		// Channels CRUD + order + tags
		const chCreate = await call(env, "/api/v1/admin/channels", token, "POST", {
			name: "Ops Reports",
		});
		expect(chCreate.status).toBe(201);
		const chId = ((await chCreate.json()) as { data: { id: number } }).data.id;
		expect((await call(env, "/api/v1/admin/channels", token)).status).toBe(200);
		const chGet = await call(env, `/api/v1/admin/channels/${chId}`, token);
		expect(chGet.status).toBe(200);
		expect(((await chGet.json()) as { data: { id: number; name: string } }).data).toMatchObject({
			id: chId,
			name: "Ops Reports",
		});
		expect((await call(env, "/api/v1/admin/channels/999999", token)).status).toBe(404);
		expect((await call(env, "/api/v1/admin/channels/0", token)).status).toBe(400);
		expect(
			(await call(env, "/api/v1/admin/channels/order", token, "PUT", { ids: [chId] })).status,
		).toBe(200);
		expect(
			(await call(env, `/api/v1/admin/channels/${chId}/tags`, token, "PUT", { tagIds: [tagId] }))
				.status,
		).toBe(200);
		expect(
			(await call(env, `/api/v1/admin/channels/${chId}`, token, "PATCH", { name: "Ops 2" })).status,
		).toBe(200);

		// Groups CRUD + members + copy-to-watchlist
		const grpCreate = await call(env, "/api/v1/admin/groups", token, "POST", { name: "Core" });
		expect(grpCreate.status).toBe(201);
		const grpId = ((await grpCreate.json()) as { data: { id: number } }).data.id;
		expect((await call(env, "/api/v1/admin/groups", token)).status).toBe(200);
		expect((await call(env, `/api/v1/admin/groups/${grpId}`, token)).status).toBe(200);
		expect(
			(await call(env, `/api/v1/admin/groups/${grpId}`, token, "PATCH", { name: "Core 2" })).status,
		).toBe(200);
		const memAdd = await call(env, `/api/v1/admin/groups/${grpId}/members`, token, "POST", {
			sourceType: "x.com",
			handle: "alice",
		});
		expect(memAdd.status).toBe(201);
		const memId = ((await memAdd.json()) as { data: { id: number } }).data.id;
		expect((await call(env, `/api/v1/admin/groups/${grpId}/members`, token)).status).toBe(200);
		expect(
			(
				await call(env, `/api/v1/admin/groups/${grpId}/members/import`, token, "POST", {
					text: "bob",
				})
			).status,
		).toBe(200);
		expect(
			(
				await call(env, `/api/v1/admin/groups/${grpId}/copy-to-watchlist`, token, "POST", {
					watchlistId: wlId,
				})
			).status,
		).toBe(200);
		expect(
			(await call(env, `/api/v1/admin/groups/${grpId}/members/${memId}`, token, "DELETE")).status,
		).toBe(200);

		// Settings read + update
		expect((await call(env, "/api/v1/admin/settings", token)).status).toBe(200);
		expect(
			(await call(env, "/api/v1/admin/settings", token, "PATCH", { ingest: { windowHours: 48 } }))
				.status,
		).toBe(200);

		// Cleanup deletes
		expect((await call(env, `/api/v1/admin/groups/${grpId}`, token, "DELETE")).status).toBe(200);
		expect((await call(env, `/api/v1/admin/channels/${chId}`, token, "DELETE")).status).toBe(200);
		expect((await call(env, `/api/v1/admin/tags/${tagId}`, token, "DELETE")).status).toBe(200);
		expect((await call(env, `/api/v1/admin/watchlists/${wlId}`, token, "DELETE")).status).toBe(200);
	});

	test("enforces per-domain admin scopes and never exposes token or zhe.to administration", async () => {
		const { token: tagsOnly } = await mintAdminToken(db, "u1", ["tags:manage"]);
		const { token: fullAdmin } = await mintAdminToken(db, "u1", [...ADMIN_TOKEN_SCOPES]);
		const { token: wlOnly } = await mintWatchlistToken(db, "u1");

		expect((await call(env, "/api/v1/admin/tags", tagsOnly)).status).toBe(200);
		expect((await call(env, "/api/v1/admin/watchlists", tagsOnly)).status).toBe(403);
		expect((await call(env, "/api/v1/admin/settings", wlOnly)).status).toBe(403);

		// Token & zhe.to routes are never reachable via ingest host / Bearer admin token
		expect((await call(env, "/api/tokens", fullAdmin)).status).toBe(404);
		expect((await call(env, "/api/v1/admin/tokens", fullAdmin)).status).toBe(404);
		expect((await call(env, "/api/integrations/zheto", fullAdmin)).status).toBe(404);
		expect((await call(env, "/api/v1/admin/integrations/zheto", fullAdmin)).status).toBe(404);
	});
});
