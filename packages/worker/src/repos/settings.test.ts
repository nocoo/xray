import { describe, expect, test } from "bun:test";

import { Hono } from "hono";

import { getSettingsRoute, patchSettingsRoute } from "../routes/settings.js";
import { createSqliteD1, seedUsers } from "../test/sqlite-d1.js";
import type { AppEnv, AuthUser } from "../types.js";
import {
	applySettingsPatch,
	getAiPrompts,
	getSetting,
	getWindowHours,
	SETTING_TRANSLATION_PROMPT,
} from "./settings.js";

const user: AuthUser = {
	id: "u1",
	email: "owner@xray.local",
	name: "Owner",
	image: null,
	accessIss: null,
	accessSub: null,
};

function makeApp(db: D1Database) {
	const h = new Hono<AppEnv>();
	h.use("*", async (c, next) => {
		// @ts-expect-error test env
		c.env = { DB: db, ENVIRONMENT: "test" };
		c.set("authUser", user);
		return next();
	});
	h.get("/api/settings", getSettingsRoute);
	h.patch("/api/settings", patchSettingsRoute);
	return h;
}

describe("settings repo & routes", () => {
	test("window hours default and clamp via patch", async () => {
		const db = createSqliteD1();
		await seedUsers(db, "u1");
		expect(await getWindowHours(db, "u1")).toBe(24);
		await applySettingsPatch(db, "u1", { windowHours: 48 });
		expect(await getSetting(db, "u1", "ingest.windowHours")).toBe("48");
		expect(await getWindowHours(db, "u1")).toBe(48);
		expect(await getAiPrompts(db, "u1")).toEqual({
			translationPrompt: null,
			summaryPrompt: null,
		});
	});

	test("partial PATCH updates atomically, preserves omitted legacy >4000 prompt, and clears null/blank", async () => {
		const db = createSqliteD1();
		await seedUsers(db, "u1");
		const legacyPrompt = "L".repeat(5000);
		await db
			.prepare(`INSERT INTO settings (user_id, key, value, updated_at_ms) VALUES (?, ?, ?, ?)`)
			.bind("u1", SETTING_TRANSLATION_PROMPT, legacyPrompt, Date.now())
			.run();

		const app = makeApp(db);
		const initial = await app.request("/api/settings");
		expect(initial.status).toBe(200);
		expect(await initial.json()).toEqual({
			success: true,
			data: {
				email: "owner@xray.local",
				name: "Owner",
				image: null,
				ingest: { windowHours: 24 },
				ai: { translationPrompt: legacyPrompt, summaryPrompt: null },
			},
		});

		// Updating ingest + summaryPrompt leaves >4000 legacy translationPrompt untouched.
		const p1 = await app.request("/api/settings", {
			method: "PATCH",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				ingest: { windowHours: 72 },
				ai: { summaryPrompt: "  One line takeaway  " },
			}),
		});
		expect(p1.status).toBe(200);
		expect(await p1.json()).toEqual({
			success: true,
			data: {
				ingest: { windowHours: 72 },
				ai: { translationPrompt: legacyPrompt, summaryPrompt: "One line takeaway" },
			},
		});

		// Clearing legacy prompt via null and summaryPrompt via blank deletes both rows.
		const p2 = await app.request("/api/settings", {
			method: "PATCH",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ ai: { translationPrompt: null, summaryPrompt: "   " } }),
		});
		expect(p2.status).toBe(200);
		expect(await p2.json()).toEqual({
			success: true,
			data: {
				ingest: { windowHours: 72 },
				ai: { translationPrompt: null, summaryPrompt: null },
			},
		});

		// Setting a fresh translationPrompt works and preserves windowHours.
		const p3 = await app.request("/api/settings", {
			method: "PATCH",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ ai: { translationPrompt: "Keep technical terms in English." } }),
		});
		expect(p3.status).toBe(200);
		expect(await p3.json()).toEqual({
			success: true,
			data: {
				ingest: { windowHours: 72 },
				ai: { translationPrompt: "Keep technical terms in English.", summaryPrompt: null },
			},
		});
	});

	test("rejects empty, unknown, and invalid settings patches", async () => {
		const db = createSqliteD1();
		await seedUsers(db, "u1");
		const app = makeApp(db);

		for (const body of [
			"{}",
			JSON.stringify({ ai: {} }),
			JSON.stringify({ ingest: {} }),
			JSON.stringify({ user_id: "u2", ingest: { windowHours: 12 } }),
			JSON.stringify({ ingest: { windowHours: 999 } }),
			JSON.stringify({ ai: { translationPrompt: "x".repeat(4001) } }),
			"not-json",
		]) {
			const res = await app.request("/api/settings", {
				method: "PATCH",
				headers: { "content-type": "application/json" },
				body,
			});
			expect(res.status, body.slice(0, 60)).toBe(400);
		}

		// No-op applySettingsPatch returns current settings cleanly.
		expect(await applySettingsPatch(db, "u1", {})).toEqual({
			ingest: { windowHours: 24 },
			ai: { translationPrompt: null, summaryPrompt: null },
		});
	});

	test("reads user settings in one query and batches patch with readback", async () => {
		const db = createSqliteD1();
		await seedUsers(db, "u1");
		let prepareCalls = 0;
		let batchCalls = 0;
		const origPrepare = db.prepare.bind(db);
		const origBatch = db.batch.bind(db);
		(db as unknown as { prepare: typeof db.prepare }).prepare = (sql: string) => {
			prepareCalls += 1;
			return origPrepare(sql);
		};
		(db as unknown as { batch: typeof db.batch }).batch = (<T>(stmts: D1PreparedStatement[]) => {
			batchCalls += 1;
			return origBatch<T>(stmts);
		}) as typeof db.batch;

		const app = makeApp(db);
		const r1 = await app.request("/api/settings");
		expect(r1.status).toBe(200);
		expect(prepareCalls).toBe(1);
		expect(batchCalls).toBe(0);

		prepareCalls = 0;
		const r2 = await app.request("/api/settings", {
			method: "PATCH",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ ingest: { windowHours: 36 }, ai: { translationPrompt: "zh-CN" } }),
		});
		expect(r2.status).toBe(200);
		expect(await r2.json()).toEqual({
			success: true,
			data: {
				ingest: { windowHours: 36 },
				ai: { translationPrompt: "zh-CN", summaryPrompt: null },
			},
		});
		expect(batchCalls).toBe(1);
	});
});
