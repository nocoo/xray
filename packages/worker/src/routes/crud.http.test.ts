import { describe, expect, test } from "bun:test";

import { Hono } from "hono";

import { createSqliteD1, seedUsers } from "../test/sqlite-d1.js";
import type { AppEnv, AuthUser } from "../types.js";
import {
	addGroupMemberRoute,
	bulkImportGroupMembersRoute,
	copyGroupToWatchlistRoute,
	createGroupRoute,
	deleteGroupMemberRoute,
	deleteGroupRoute,
	getGroupRoute,
	listGroupMembersRoute,
	listGroupsRoute,
	patchGroupRoute,
} from "./groups.js";
import { listWatchlistIngestLogsRoute } from "./ingest-logs.js";
import { deleteItemRoute, listItemsRoute } from "./items.js";
import { getSettingsRoute, patchSettingsRoute } from "./settings.js";
import {
	createTokenRoute,
	listManagedTokensRoute,
	patchTokenRoute,
	revokeTokenRoute,
} from "./tokens.js";
import {
	addMemberRoute,
	createTagRoute,
	createWatchlistRoute,
	deleteMemberRoute,
	deleteWatchlistRoute,
	getWatchlistRoute,
	listMembersRoute,
	listTagsRoute,
	listWatchlistsRoute,
	patchMemberRoute,
	patchWatchlistRoute,
} from "./watchlists.js";

function appWithUser(user: AuthUser, db: D1Database) {
	const app = new Hono<AppEnv>();
	app.use("*", async (c, next) => {
		// @ts-expect-error test env
		c.env = { DB: db, ENVIRONMENT: "test" };
		c.set("authUser", user);
		return next();
	});
	app.get("/api/watchlists", listWatchlistsRoute);
	app.post("/api/watchlists", createWatchlistRoute);
	app.get("/api/watchlists/:id", getWatchlistRoute);
	app.patch("/api/watchlists/:id", patchWatchlistRoute);
	app.delete("/api/watchlists/:id", deleteWatchlistRoute);
	app.get("/api/watchlists/:id/members", listMembersRoute);
	app.post("/api/watchlists/:id/members", addMemberRoute);
	app.patch("/api/watchlists/:id/members/:memberId", patchMemberRoute);
	app.delete("/api/watchlists/:id/members/:memberId", deleteMemberRoute);
	app.get("/api/watchlists/:id/items", listItemsRoute);
	app.get("/api/watchlists/:id/ingest-logs", listWatchlistIngestLogsRoute);
	app.delete("/api/items/:itemId", deleteItemRoute);
	app.get("/api/tags", listTagsRoute);
	app.post("/api/tags", createTagRoute);
	app.get("/api/groups", listGroupsRoute);
	app.post("/api/groups", createGroupRoute);
	app.get("/api/groups/:id", getGroupRoute);
	app.patch("/api/groups/:id", patchGroupRoute);
	app.delete("/api/groups/:id", deleteGroupRoute);
	app.get("/api/groups/:id/members", listGroupMembersRoute);
	app.post("/api/groups/:id/members", addGroupMemberRoute);
	app.post("/api/groups/:id/members/import", bulkImportGroupMembersRoute);
	app.post("/api/groups/:id/copy-to-watchlist", copyGroupToWatchlistRoute);
	app.delete("/api/groups/:id/members/:memberId", deleteGroupMemberRoute);
	app.get("/api/settings", getSettingsRoute);
	app.patch("/api/settings", patchSettingsRoute);
	app.get("/api/tokens", listManagedTokensRoute);
	app.post("/api/tokens", createTokenRoute);
	app.patch("/api/tokens/:id", patchTokenRoute);
	app.delete("/api/tokens/:id", revokeTokenRoute);
	return app;
}

const user: AuthUser = { id: "u1", email: "dev@xray.local", name: "Dev", image: null };

async function setupDb() {
	const db = createSqliteD1();
	await seedUsers(db, "u1", "other");
	return db;
}

describe("CRUD HTTP routes", () => {
	test("watchlist + member lifecycle and validation", async () => {
		const db = await setupDb();
		const app = appWithUser(user, db);

		expect(
			(
				await app.request("/api/watchlists", {
					method: "POST",
					body: JSON.stringify({ name: 1 }),
					headers: { "content-type": "application/json" },
				})
			).status,
		).toBe(400);

		const created = await app.request("/api/watchlists", {
			method: "POST",
			body: JSON.stringify({ name: "WL1" }),
			headers: { "content-type": "application/json" },
		});
		expect(created.status).toBe(201);
		const wl = ((await created.json()) as { data: { id: number } }).data;

		expect((await app.request("/api/watchlists")).status).toBe(200);
		expect((await app.request(`/api/watchlists/${wl.id}`)).status).toBe(200);
		expect(
			(
				await app.request(`/api/watchlists/${wl.id}`, {
					method: "PATCH",
					body: JSON.stringify({ name: "WL2" }),
					headers: { "content-type": "application/json" },
				})
			).status,
		).toBe(200);

		const mem = await app.request(`/api/watchlists/${wl.id}/members`, {
			method: "POST",
			body: JSON.stringify({ sourceType: "x.com", handle: "alice" }),
			headers: { "content-type": "application/json" },
		});
		expect(mem.status).toBe(201);
		const member = ((await mem.json()) as { data: { id: number } }).data;

		expect((await app.request(`/api/watchlists/${wl.id}/members`)).status).toBe(200);
		expect(
			(
				await app.request(`/api/watchlists/${wl.id}/members/${member.id}`, {
					method: "PATCH",
					body: JSON.stringify({ note: "n" }),
					headers: { "content-type": "application/json" },
				})
			).status,
		).toBe(200);
		expect(
			(
				await app.request(`/api/watchlists/${wl.id}/members/${member.id}`, {
					method: "PATCH",
					body: JSON.stringify({ note: "should-not-write", tagIds: [99999] }),
					headers: { "content-type": "application/json" },
				})
			).status,
		).toBe(400);
		const afterInvalidPatch = (await (
			await app.request(`/api/watchlists/${wl.id}/members`)
		).json()) as { data: Array<{ id: number; note: string | null; tags: unknown[] }> };
		expect(afterInvalidPatch.data.find((m) => m.id === member.id)?.note).toBe("n");
		expect(afterInvalidPatch.data.find((m) => m.id === member.id)?.tags).toEqual([]);
		expect(
			(await app.request(`/api/watchlists/999/members/${member.id}`, { method: "DELETE" })).status,
		).toBe(404);
		expect(
			(await app.request(`/api/watchlists/${wl.id}/members/${member.id}`, { method: "DELETE" }))
				.status,
		).toBe(200);

		expect((await app.request(`/api/watchlists/${wl.id}/items`)).status).toBe(200);
		expect((await app.request("/api/items/1", { method: "DELETE" })).status).toBe(404);

		const tag = await app.request("/api/tags", {
			method: "POST",
			body: JSON.stringify({ name: "AI" }),
			headers: { "content-type": "application/json" },
		});
		expect(tag.status).toBe(201);
		expect((await app.request("/api/tags")).status).toBe(200);
		expect((await app.request(`/api/watchlists/${wl.id}`, { method: "DELETE" })).status).toBe(200);
	});

	test("groups lifecycle", async () => {
		const db = await setupDb();
		const app = appWithUser(user, db);
		const gRes = await app.request("/api/groups", {
			method: "POST",
			body: JSON.stringify({ name: "G1" }),
			headers: { "content-type": "application/json" },
		});
		expect(gRes.status).toBe(201);
		const g = ((await gRes.json()) as { data: { id: number } }).data;
		expect((await app.request("/api/groups")).status).toBe(200);
		expect((await app.request(`/api/groups/${g.id}`)).status).toBe(200);
		expect(
			(
				await app.request(`/api/groups/${g.id}`, {
					method: "PATCH",
					body: JSON.stringify({ name: "G2" }),
					headers: { "content-type": "application/json" },
				})
			).status,
		).toBe(200);
		const gm = await app.request(`/api/groups/${g.id}/members`, {
			method: "POST",
			body: JSON.stringify({ sourceType: "custom", handle: "bot" }),
			headers: { "content-type": "application/json" },
		});
		expect(gm.status).toBe(201);
		const member = ((await gm.json()) as { data: { id: number } }).data;
		expect((await app.request(`/api/groups/${g.id}/members`)).status).toBe(200);
		expect(
			(await app.request(`/api/groups/${g.id}/members/${member.id}`, { method: "DELETE" })).status,
		).toBe(200);
		expect((await app.request(`/api/groups/${g.id}`, { method: "DELETE" })).status).toBe(200);
	});

	test("settings and tokens", async () => {
		const db = await setupDb();
		const app = appWithUser(user, db);
		expect((await app.request("/api/settings")).status).toBe(200);
		expect(
			(
				await app.request("/api/settings", {
					method: "PATCH",
					body: JSON.stringify({ ingest: { windowHours: 12 } }),
					headers: { "content-type": "application/json" },
				})
			).status,
		).toBe(200);
		expect(
			(
				await app.request("/api/settings", {
					method: "PATCH",
					body: JSON.stringify({ ingest: { windowHours: 999 } }),
					headers: { "content-type": "application/json" },
				})
			).status,
		).toBe(400);

		expect((await app.request("/api/tokens")).status).toBe(200);
		const tok = await app.request("/api/tokens", {
			method: "POST",
			body: JSON.stringify({
				label: "cli",
				group: "watchlist",
				scopes: ["ingest:read", "ingest:push"],
				resourceScope: { watchlists: "all", channels: [] },
			}),
			headers: { "content-type": "application/json" },
		});
		expect(tok.status).toBe(201);
		const id = ((await tok.json()) as { data: { id: number } }).data.id;
		expect(
			(
				await app.request(`/api/tokens/${id}`, {
					method: "PATCH",
					body: JSON.stringify({
						label: "renamed",
						group: "watchlist",
						scopes: ["ingest:read"],
						resourceScope: { watchlists: "all", channels: [] },
					}),
					headers: { "content-type": "application/json" },
				})
			).status,
		).toBe(200);
		expect((await app.request(`/api/tokens/${id}`, { method: "DELETE" })).status).toBe(200);
	});

	test("items invalid id and bad body paths", async () => {
		const db = await setupDb();
		const app = appWithUser(user, db);
		expect((await app.request("/api/watchlists/0")).status).toBe(400);
		expect((await app.request("/api/watchlists/abc")).status).toBe(400);
		expect((await app.request("/api/items/0", { method: "DELETE" })).status).toBe(400);
		expect(
			(
				await app.request("/api/watchlists", {
					method: "POST",
					body: JSON.stringify({}),
					headers: { "content-type": "application/json" },
				})
			).status,
		).toBe(400);
		expect(
			(
				await app.request("/api/groups", {
					method: "POST",
					body: JSON.stringify({ name: "" }),
					headers: { "content-type": "application/json" },
				})
			).status,
		).toBe(400);
		expect(
			(
				await app.request("/api/tokens", {
					method: "POST",
					body: JSON.stringify({ label: "x" }),
					headers: { "content-type": "text/plain" },
				})
			).status,
		).toBe(400);
	});

	test("unauthorized without authUser", async () => {
		const db = await setupDb();
		const app = new Hono<AppEnv>();
		app.use("*", async (c, next) => {
			// @ts-expect-error test
			c.env = { DB: db, ENVIRONMENT: "test" };
			return next();
		});
		app.get("/api/watchlists", listWatchlistsRoute);
		app.get("/api/settings", getSettingsRoute);
		app.get("/api/groups", listGroupsRoute);
		app.post("/api/groups/:id/members/import", bulkImportGroupMembersRoute);
		app.post("/api/groups/:id/copy-to-watchlist", copyGroupToWatchlistRoute);
		app.get("/api/watchlists/:id/ingest-logs", listWatchlistIngestLogsRoute);
		app.get("/api/tokens", listManagedTokensRoute);
		expect((await app.request("/api/watchlists")).status).toBe(401);
		expect((await app.request("/api/settings")).status).toBe(401);
		expect((await app.request("/api/groups")).status).toBe(401);
		expect(
			(await app.request("/api/groups/1/members/import", { method: "POST", body: "{}" })).status,
		).toBe(401);
		expect(
			(await app.request("/api/groups/1/copy-to-watchlist", { method: "POST", body: "{}" })).status,
		).toBe(401);
		expect((await app.request("/api/watchlists/1/ingest-logs")).status).toBe(401);
		expect((await app.request("/api/tokens")).status).toBe(401);
	});

	test("not found paths", async () => {
		const db = await setupDb();
		const app = appWithUser(user, db);
		expect((await app.request("/api/watchlists/999")).status).toBe(404);
		expect((await app.request("/api/groups/999")).status).toBe(404);
		expect(
			(
				await app.request("/api/watchlists/999", {
					method: "PATCH",
					body: JSON.stringify({ name: "x" }),
					headers: { "content-type": "application/json" },
				})
			).status,
		).toBe(404);
		expect(
			(
				await app.request("/api/groups/999", {
					method: "PATCH",
					body: JSON.stringify({ name: "x" }),
					headers: { "content-type": "application/json" },
				})
			).status,
		).toBe(404);
		expect((await app.request("/api/watchlists/999", { method: "DELETE" })).status).toBe(404);
		expect((await app.request("/api/groups/999", { method: "DELETE" })).status).toBe(404);
		expect((await app.request("/api/watchlists/999/members")).status).toBe(404);
		expect((await app.request("/api/groups/999/members")).status).toBe(404);
		expect((await app.request("/api/watchlists/999/items")).status).toBe(404);
		expect((await app.request("/api/tokens/999", { method: "DELETE" })).status).toBe(404);
		expect(
			(
				await app.request("/api/tokens/999", {
					method: "PATCH",
					body: JSON.stringify({
						label: "x",
						group: "watchlist",
						scopes: ["ingest:read"],
						resourceScope: { watchlists: "all", channels: [] },
					}),
					headers: { "content-type": "application/json" },
				})
			).status,
		).toBe(404);
		expect(
			(
				await app.request("/api/tokens/0", {
					method: "PATCH",
					body: JSON.stringify({
						label: "x",
						group: "watchlist",
						scopes: ["ingest:read"],
						resourceScope: { watchlists: "all", channels: [] },
					}),
					headers: { "content-type": "application/json" },
				})
			).status,
		).toBe(400);
	});

	test("invalid json bodies hit catch paths", async () => {
		const db = await setupDb();
		const app = appWithUser(user, db);
		const bad = {
			method: "POST",
			body: "{not-json",
			headers: { "content-type": "application/json" },
		};
		expect((await app.request("/api/watchlists", bad)).status).toBe(400);
		expect((await app.request("/api/groups", bad)).status).toBe(400);
		expect((await app.request("/api/tags", bad)).status).toBe(400);
		expect(
			(
				await app.request("/api/settings", {
					method: "PATCH",
					body: "{bad",
					headers: { "content-type": "application/json" },
				})
			).status,
		).toBe(400);
		expect(
			(
				await app.request("/api/tokens", {
					method: "POST",
					body: "{bad",
					headers: { "content-type": "application/json" },
				})
			).status,
		).toBe(400);
	});

	test("group bulk import, copy-to-watchlist, and watchlist ingest-logs", async () => {
		const db = await setupDb();
		const app = appWithUser(user, db);
		const wlId = (
			(await (
				await app.request("/api/watchlists", {
					method: "POST",
					body: JSON.stringify({ name: "WL" }),
					headers: { "content-type": "application/json" },
				})
			).json()) as { data: { id: number } }
		).data.id;
		const gId = (
			(await (
				await app.request("/api/groups", {
					method: "POST",
					body: JSON.stringify({ name: "G" }),
					headers: { "content-type": "application/json" },
				})
			).json()) as { data: { id: number } }
		).data.id;

		await db
			.prepare(
				"INSERT INTO groups (id, user_id, name, created_at_ms) VALUES (901, 'other', 'Foreign', 1)",
			)
			.run();
		await db
			.prepare(
				"INSERT INTO watchlists (id, user_id, name, created_at_ms) VALUES (902, 'other', 'ForeignWL', 1)",
			)
			.run();
		await db
			.prepare(
				"INSERT INTO ingest_logs (user_id, watchlist_id, attempted, accepted, deduped, rejected, errors_json, created_at_ms) VALUES ('u1', ?, 3, 2, 1, 0, NULL, 1000)",
			)
			.bind(wlId)
			.run();

		expect(
			(
				await app.request(`/api/groups/${gId}/members/import`, {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({}),
				})
			).status,
		).toBe(400);

		expect(
			(
				await app.request(`/api/groups/${gId}/members/import`, {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({
						text: `window.YTD.following.part0 = [{"following":{"accountId":"1"}}];`,
					}),
				})
			).status,
		).toBe(400);

		expect(
			(
				await app.request("/api/groups/901/members/import", {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ text: "@alice" }),
				})
			).status,
		).toBe(404);

		const imp = await app.request(`/api/groups/${gId}/members/import`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ text: "@alice\nbob\n@alice\n" }),
		});
		expect(imp.status).toBe(200);
		expect(((await imp.json()) as { data: { added: number; total: number } }).data).toMatchObject({
			added: 2,
			total: 2,
		});

		expect(
			(
				await app.request(`/api/groups/${gId}/copy-to-watchlist`, {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({}),
				})
			).status,
		).toBe(400);
		expect(
			(
				await app.request(`/api/groups/${gId}/copy-to-watchlist`, {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ watchlistId: 902 }),
				})
			).status,
		).toBe(404);

		const emptyCopy = await app.request(`/api/groups/${gId}/copy-to-watchlist`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ watchlistId: wlId, memberIds: [] }),
		});
		expect(emptyCopy.status).toBe(200);
		expect(
			((await emptyCopy.json()) as { data: { added: number; total: number } }).data,
		).toMatchObject({ added: 0, total: 0 });

		const copied = await app.request(`/api/groups/${gId}/copy-to-watchlist`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ watchlistId: wlId }),
		});
		expect(copied.status).toBe(200);
		expect(
			((await copied.json()) as { data: { added: number; total: number } }).data,
		).toMatchObject({ added: 2, total: 2 });

		const logs = await app.request(`/api/watchlists/${wlId}/ingest-logs?limit=10`);
		expect(logs.status).toBe(200);
		expect(
			((await logs.json()) as { data: Array<{ watchlistId: number; accepted: number }> }).data[0],
		).toMatchObject({ watchlistId: wlId, accepted: 2 });
		expect((await app.request(`/api/watchlists/${wlId}/ingest-logs?limit=1.5`)).status).toBe(400);
		expect((await app.request("/api/watchlists/902/ingest-logs")).status).toBe(404);
	});

	test("watchlist items days filter validates input and uses presentation time", async () => {
		const db = await setupDb();
		const anchor = "2026-06-15T12:00:00.000Z";
		const anchorMs = Date.parse(anchor);
		const app = new Hono<AppEnv>();
		app.use("*", async (c, next) => {
			// @ts-expect-error test env
			c.env = { DB: db, ENVIRONMENT: "test", XRAY_PRESENTATION_TIME: anchor };
			c.set("authUser", user);
			return next();
		});
		app.post("/api/watchlists", createWatchlistRoute);
		app.get("/api/watchlists/:id/items", listItemsRoute);

		const created = await app.request("/api/watchlists", {
			method: "POST",
			body: JSON.stringify({ name: "TimeWL" }),
			headers: { "content-type": "application/json" },
		});
		const wlId = ((await created.json()) as { data: { id: number } }).data.id;
		const dayMs = 86_400_000;
		for (const [ext, offset] of [
			["d0", 0],
			["d2", 2 * dayMs],
			["d8", 8 * dayMs],
			["d40", 40 * dayMs],
		] as const) {
			await db
				.prepare(
					`INSERT INTO items (user_id, watchlist_id, source_type, external_id, text, created_at_ms, ingested_at_ms, payload_json)
           VALUES ('u1', ?, 'custom', ?, ?, ?, ?, '{}')`,
				)
				.bind(wlId, ext, ext, anchorMs - offset, anchorMs)
				.run();
		}

		for (const bad of ["0", "-1", "abc", "1.5", "366"]) {
			expect((await app.request(`/api/watchlists/${wlId}/items?days=${bad}`)).status).toBe(400);
		}

		const idsFor = async (qs: string) => {
			const res = await app.request(`/api/watchlists/${wlId}/items${qs}`);
			expect(res.status).toBe(200);
			const body = (await res.json()) as { data: { items: Array<{ externalId: string }> } };
			return body.data.items.map((i) => i.externalId);
		};

		expect(await idsFor("")).toEqual(["d0", "d2", "d8", "d40"]);
		expect(await idsFor("?days=")).toEqual(["d0", "d2", "d8", "d40"]);
		expect(await idsFor("?days=1")).toEqual(["d0"]);
		expect(await idsFor("?days=7")).toEqual(["d0", "d2"]);
		expect(await idsFor("?days=30")).toEqual(["d0", "d2", "d8"]);
	});
});
