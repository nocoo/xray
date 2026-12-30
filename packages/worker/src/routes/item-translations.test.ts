import { describe, expect, test } from "bun:test";

import { TRANSLATION_WRITE_MAX, TRANSLATIONS_BODY_MAX_BYTES } from "@xray/shared";
import { Hono } from "hono";

import app from "../index.js";
import { originCheck } from "../middleware/origin-check.js";
import { writeItemTranslations } from "../repos/item-translations.js";
import { getItem, insertItemIgnore, updateItem } from "../repos/items.js";
import { createWatchlist } from "../repos/watchlists.js";
import { identityHeaders, localIdentityBindings } from "../test/signed-identity.js";
import { createSqliteD1, seedUsers } from "../test/sqlite-d1.js";
import type { AppEnv, AuthUser } from "../types.js";
import { putWatchlistTranslationsRoute } from "./item-translations.js";
import { patchSettingsRoute } from "./settings.js";

const userA: AuthUser = {
	id: "u1",
	email: "u1@xray.local",
	name: "User 1",
	image: null,
	accessIss: null,
	accessSub: null,
};

function makeRouteApp(db: D1Database, actor = userA) {
	const h = new Hono<AppEnv>();
	h.use("*", async (c, next) => {
		// @ts-expect-error test env
		c.env = { DB: db, ENVIRONMENT: "test" };
		c.set("authUser", actor);
		return next();
	});
	h.put("/api/watchlists/:id/translations", putWatchlistTranslationsRoute);
	return h;
}

async function seedItem(db: D1Database, userId: string, watchlistId: number, externalId: string) {
	await insertItemIgnore(db, userId, {
		watchlistId,
		sourceType: "x.com",
		externalId,
		text: `Original ${externalId}`,
		createdAtMs: 1_700_000_000_000,
		payload: {
			body: { kind: "x.post", tweet: { id: externalId, text: `Original ${externalId}` } },
		},
	});
	const row = await db
		.prepare("SELECT id FROM items WHERE user_id = ? AND watchlist_id = ? AND external_id = ?")
		.bind(userId, watchlistId, externalId)
		.first<{ id: number }>();
	if (!row) throw new Error("seeded item missing");
	return row.id;
}

describe("PUT /api/watchlists/:id/translations", () => {
	test("supports initial, idempotent retry, quote_only, force overwrite, and summary clearing", async () => {
		const db = createSqliteD1();
		await seedUsers(db, "u1");
		const wl = await createWatchlist(db, "u1", { name: "WL1" });
		const itemId = await seedItem(db, "u1", wl.id, "p1");
		const h = makeRouteApp(db);

		// quote_only rejected when main body is not translated yet
		const earlyQuote = await h.request(`/api/watchlists/${wl.id}/translations`, {
			method: "PUT",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				items: [
					{
						id: itemId,
						mutationId: "m-q0",
						mode: "quote_only",
						contentVersion: 1,
						baseTranslationVersion: 0,
						quotedTranslatedText: "引文译文",
					},
				],
			}),
		});
		expect(earlyQuote.status).toBe(200);
		expect(await earlyQuote.json()).toEqual({
			success: true,
			data: { updated: [], rejectedIds: [itemId] },
		});

		// initial write v0 -> v1
		const initPayload = {
			items: [
				{
					id: itemId,
					mutationId: "m-init-1",
					mode: "initial",
					contentVersion: 1,
					baseTranslationVersion: 0,
					translatedText: "主文译文",
					summaryText: "初始摘要",
				},
			],
		};
		const r1 = await h.request(`/api/watchlists/${wl.id}/translations`, {
			method: "PUT",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(initPayload),
		});
		expect(r1.status).toBe(200);
		expect(await r1.json()).toEqual({
			success: true,
			data: { updated: [{ id: itemId, translationVersion: 1 }], rejectedIds: [] },
		});

		// idempotent retry of exact same mutationId returns v1 without double-incrementing
		const r1Retry = await h.request(`/api/watchlists/${wl.id}/translations`, {
			method: "PUT",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(initPayload),
		});
		expect(r1Retry.status).toBe(200);
		expect(await r1Retry.json()).toEqual({
			success: true,
			data: { updated: [{ id: itemId, translationVersion: 1 }], rejectedIds: [] },
		});

		// different initial mutationId rejected because translated_text IS NOT NULL
		const dupInit = await h.request(`/api/watchlists/${wl.id}/translations`, {
			method: "PUT",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				items: [
					{
						id: itemId,
						mutationId: "m-init-other",
						mode: "initial",
						contentVersion: 1,
						baseTranslationVersion: 1,
						translatedText: "不应覆盖",
					},
				],
			}),
		});
		expect(await dupInit.json()).toEqual({
			success: true,
			data: { updated: [], rejectedIds: [itemId] },
		});

		// quote_only supplements quoted_translated_text without touching body/summary (v1 -> v2)
		const quotePayload = {
			items: [
				{
					id: itemId,
					mutationId: "m-quote-1",
					mode: "quote_only",
					contentVersion: 1,
					baseTranslationVersion: 1,
					quotedTranslatedText: "补译引文",
				},
			],
		};
		const r2 = await h.request(`/api/watchlists/${wl.id}/translations`, {
			method: "PUT",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(quotePayload),
		});
		expect(await r2.json()).toEqual({
			success: true,
			data: { updated: [{ id: itemId, translationVersion: 2 }], rejectedIds: [] },
		});
		// idempotent retry of quote_only stays v2
		const r2Retry = await h.request(`/api/watchlists/${wl.id}/translations`, {
			method: "PUT",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(quotePayload),
		});
		expect(await r2Retry.json()).toEqual({
			success: true,
			data: { updated: [{ id: itemId, translationVersion: 2 }], rejectedIds: [] },
		});
		expect(await getItem(db, "u1", itemId)).toMatchObject({
			translatedText: "主文译文",
			quotedTranslatedText: "补译引文",
			summaryText: "初始摘要",
			translationVersion: 2,
		});

		// stale force with baseTranslationVersion=1 rejected
		const staleForce = await h.request(`/api/watchlists/${wl.id}/translations`, {
			method: "PUT",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				items: [
					{
						id: itemId,
						mutationId: "m-force-stale",
						mode: "force",
						contentVersion: 1,
						baseTranslationVersion: 1,
						translatedText: "旧基线重译",
					},
				],
			}),
		});
		expect(await staleForce.json()).toEqual({
			success: true,
			data: { updated: [], rejectedIds: [itemId] },
		});

		// force overwrite at v2 -> v3 clears summaryText when omitted/null
		const r3 = await h.request(`/api/watchlists/${wl.id}/translations`, {
			method: "PUT",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				items: [
					{
						id: itemId,
						mutationId: "m-force-1",
						mode: "force",
						contentVersion: 1,
						baseTranslationVersion: 2,
						translatedText: "重译主文",
						quotedTranslatedText: "重译引文",
						summaryText: null,
					},
				],
			}),
		});
		expect(await r3.json()).toEqual({
			success: true,
			data: { updated: [{ id: itemId, translationVersion: 3 }], rejectedIds: [] },
		});
		expect(await getItem(db, "u1", itemId)).toMatchObject({
			translatedText: "重译主文",
			quotedTranslatedText: "重译引文",
			summaryText: null,
			translationVersion: 3,
			aiStatus: "succeeded",
			translationError: null,
		});
	});

	test("enforces tenant, watchlist, body-size, batch-limit, and duplicate-id boundaries", async () => {
		const db = createSqliteD1();
		await seedUsers(db, "u1", "u2");
		const wlA1 = await createWatchlist(db, "u1", { name: "A1" });
		const wlA2 = await createWatchlist(db, "u1", { name: "A2" });
		const wlB = await createWatchlist(db, "u2", { name: "B1" });
		const itemA1 = await seedItem(db, "u1", wlA1.id, "a1");
		const itemA2 = await seedItem(db, "u1", wlA2.id, "a2");
		const itemB = await seedItem(db, "u2", wlB.id, "b1");
		const h = makeRouteApp(db, userA);

		// Invalid watchlist ID & foreign watchlist
		expect(
			(
				await h.request("/api/watchlists/0/translations", {
					method: "PUT",
					body: JSON.stringify({ items: [] }),
				})
			).status,
		).toBe(400);
		expect(
			(
				await h.request(`/api/watchlists/${wlB.id}/translations`, {
					method: "PUT",
					body: JSON.stringify({ items: [] }),
				})
			).status,
		).toBe(404);

		// Mixed valid + other-watchlist + foreign-tenant + duplicate ID collapse
		const mixed = await h.request(`/api/watchlists/${wlA1.id}/translations`, {
			method: "PUT",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				items: [
					{
						id: itemA1,
						mutationId: "m-1",
						mode: "initial",
						contentVersion: 1,
						baseTranslationVersion: 0,
						translatedText: "第一版",
					},
					{
						id: itemA1,
						mutationId: "m-2",
						mode: "initial",
						contentVersion: 1,
						baseTranslationVersion: 0,
						translatedText: "最后覆盖版",
					},
					{
						id: itemA2,
						mutationId: "m-a2",
						mode: "initial",
						contentVersion: 1,
						baseTranslationVersion: 0,
						translatedText: "跨列表",
					},
					{
						id: itemB,
						mutationId: "m-b",
						mode: "initial",
						contentVersion: 1,
						baseTranslationVersion: 0,
						translatedText: "跨租户",
					},
				],
			}),
		});
		expect(mixed.status).toBe(200);
		expect(await mixed.json()).toEqual({
			success: true,
			data: {
				updated: [{ id: itemA1, translationVersion: 1 }],
				rejectedIds: [itemA2, itemB],
			},
		});
		expect((await getItem(db, "u1", itemA1))?.translatedText).toBe("最后覆盖版");
		expect((await getItem(db, "u1", itemA2))?.translatedText).toBeNull();
		expect((await getItem(db, "u2", itemB))?.translatedText).toBeNull();

		// 26 items rejected with 400, spoofed user_id rejected with 400, invalid json 400
		const tooMany = Array.from({ length: TRANSLATION_WRITE_MAX + 1 }, (_, i) => ({
			id: i + 1,
			mutationId: `m-${i}`,
			mode: "initial",
			contentVersion: 1,
			baseTranslationVersion: 0,
			translatedText: "ok",
		}));
		expect(
			(
				await h.request(`/api/watchlists/${wlA1.id}/translations`, {
					method: "PUT",
					body: JSON.stringify({ items: tooMany }),
				})
			).status,
		).toBe(400);
		expect(
			(
				await h.request(`/api/watchlists/${wlA1.id}/translations`, {
					method: "PUT",
					body: JSON.stringify({
						user_id: "u2",
						items: [
							{
								id: itemA1,
								mutationId: "m-spoof",
								mode: "force",
								contentVersion: 1,
								baseTranslationVersion: 1,
								translatedText: "spoof",
							},
						],
					}),
				})
			).status,
		).toBe(400);
		expect(
			(
				await h.request(`/api/watchlists/${wlA1.id}/translations`, {
					method: "PUT",
					body: "{bad",
				})
			).status,
		).toBe(400);

		// >512 KiB UTF-8 body returns 413 before JSON parsing
		const huge = "中".repeat(Math.ceil((TRANSLATIONS_BODY_MAX_BYTES + 1024) / 3));
		expect(
			(
				await h.request(`/api/watchlists/${wlA1.id}/translations`, {
					method: "PUT",
					body: JSON.stringify({ items: [{ id: itemA1, translatedText: huge }] }),
				})
			).status,
		).toBe(413);

		// Empty repo array returns cleanly
		expect(await writeItemTranslations(db, "u1", wlA1.id, [])).toEqual({
			updated: [],
			rejectedIds: [],
		});
	});

	test("updateItem text edits increment contentVersion and invalidate stale translations without clobbering concurrent title edits", async () => {
		const db = createSqliteD1();
		await seedUsers(db, "u1");
		const wl = await createWatchlist(db, "u1", { name: "Edits" });
		const itemId = await seedItem(db, "u1", wl.id, "edit-1");

		await writeItemTranslations(db, "u1", wl.id, [
			{
				id: itemId,
				mutationId: "m-v1",
				mode: "initial",
				contentVersion: 1,
				baseTranslationVersion: 0,
				translatedText: "旧译文",
				quotedTranslatedText: "旧引文",
				summaryText: "旧摘要",
			},
		]);

		// Title-only PATCH preserves text, contentVersion, and translation
		const afterTitle = await updateItem(db, "u1", itemId, { title: "New Title" });
		expect(afterTitle).toMatchObject({
			title: "New Title",
			text: "Original edit-1",
			contentVersion: 1,
			translationVersion: 1,
			translatedText: "旧译文",
		});

		// Same-text PATCH is a no-op for contentVersion and translation
		const afterSame = await updateItem(db, "u1", itemId, { text: "  Original edit-1  " });
		expect(afterSame).toMatchObject({
			contentVersion: 1,
			translatedText: "旧译文",
		});

		// Real text edit increments contentVersion and clears stale translation + mutationId
		const afterText = await updateItem(db, "u1", itemId, { text: "Edited text B" });
		expect(afterText).toMatchObject({
			title: "New Title",
			text: "Edited text B",
			contentVersion: 2,
			translatedText: null,
			quotedTranslatedText: null,
			summaryText: null,
			aiStatus: "not_requested",
		});

		// Stale translation for contentVersion=1 is rejected cleanly
		const staleRes = await writeItemTranslations(db, "u1", wl.id, [
			{
				id: itemId,
				mutationId: "m-v1",
				mode: "initial",
				contentVersion: 1,
				baseTranslationVersion: 0,
				translatedText: "旧译文",
				quotedTranslatedText: null,
				summaryText: null,
			},
		]);
		expect(staleRes).toEqual({ updated: [], rejectedIds: [itemId] });

		// Missing item returns null; empty input returns existing item
		expect(await updateItem(db, "u1", 999999, { title: "x" })).toBeNull();
		expect((await updateItem(db, "u1", itemId, {}))?.contentVersion).toBe(2);
	});

	test("enforces Access auth (401) and production Origin guard (403) on PUT translations & PATCH settings", async () => {
		const env = {
			DB: createSqliteD1(),
			ENVIRONMENT: "test",
			...localIdentityBindings,
		};

		// Missing Access JWT -> 401; Bearer-only -> 401 on browser host
		for (const headers of [
			{ host: "localhost", origin: "http://localhost" },
			{
				host: "localhost",
				origin: "http://localhost",
				authorization: "Bearer xray_pt_fake",
			},
		]) {
			expect(
				(
					await app.request(
						"/api/watchlists/1/translations",
						{ method: "PUT", headers, body: "{}" },
						env,
					)
				).status,
			).toBe(401);
			expect(
				(await app.request("/api/settings", { method: "PATCH", headers, body: "{}" }, env)).status,
			).toBe(401);
		}

		// Valid signed identity reaches route handler (404 missing watchlist)
		expect(
			(
				await app.request(
					"/api/watchlists/999/translations",
					{
						method: "PUT",
						headers: { host: "localhost", origin: "http://localhost", ...identityHeaders() },
						body: "{}",
					},
					env,
				)
			).status,
		).toBe(404);

		// Production originCheck middleware blocks missing and mismatched Origin (403)
		const prod = new Hono<AppEnv>();
		prod.use("*", async (c, next) => {
			// @ts-expect-error test env
			c.env = { DB: createSqliteD1(), ENVIRONMENT: "production" };
			c.set("authUser", userA);
			return next();
		});
		prod.use("*", originCheck);
		prod.put("/api/watchlists/:id/translations", putWatchlistTranslationsRoute);
		prod.patch("/api/settings", patchSettingsRoute);

		for (const [method, path] of [
			["PUT", "/api/watchlists/1/translations"],
			["PATCH", "/api/settings"],
		] as const) {
			expect(
				(await prod.request(path, { method, headers: { host: "xray.hexly.ai" }, body: "{}" }))
					.status,
			).toBe(403);
			expect(
				(
					await prod.request(path, {
						method,
						headers: { host: "xray.hexly.ai", origin: "https://evil.example" },
						body: "{}",
					})
				).status,
			).toBe(403);
		}
	});
});
