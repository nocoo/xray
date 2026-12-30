import { describe, expect, test } from "bun:test";

import type { DashboardAggregates } from "@xray/shared";
import { Hono } from "hono";

import { encryptSecret, parseKek } from "../lib/secrets-crypto.js";
import { externalBinding } from "../test/external-binding.js";
import { createSqliteD1, seedUsers } from "../test/sqlite-d1.js";
import type { AppEnv, AuthUser } from "../types.js";
import { getDashboardRoute } from "./dashboard.js";
import { getZhetoSettingsRoute, putZhetoSettingsRoute, zhetoSaveRoute } from "./zheto.js";

const KEK = "0123456789abcdef0123456789abcdef";
const user: AuthUser = {
	id: "u1",
	email: "dev@xray.local",
	name: "Dev",
	image: null,
	accessIss: null,
	accessSub: null,
};

async function makeTestDb() {
	const db = createSqliteD1();
	await seedUsers(db, "u1");
	return db;
}

function app(db: D1Database, envExtra: Record<string, unknown> = {}) {
	const h = new Hono<AppEnv>();
	h.use("*", async (c, next) => {
		// @ts-expect-error test env
		c.env = {
			DB: db,
			ENVIRONMENT: "test",
			XRAY_SECRETS_KEK: KEK,
			XRAY_SECRETS_KEY_VERSION: "1",
			ZHETO_WEBHOOK_ALLOW_HOSTS: "example.com,localhost",
			...envExtra,
		};
		c.set("authUser", user);
		return next();
	});
	h.get("/api/integrations/zheto", getZhetoSettingsRoute);
	h.put("/api/integrations/zheto", putZhetoSettingsRoute);
	h.post("/api/integrations/zheto/save", zhetoSaveRoute);
	h.get("/api/dashboard", getDashboardRoute);
	return h;
}

describe("zhe.to save (shipped handlers)", () => {
	test("success and missing secret fail closed", async () => {
		const db = await makeTestDb();
		const calls: unknown[] = [];
		const a = app(db, {
			XRAY_EXTERNAL: externalBinding(async (input, init) => {
				const request = new Request(input, init);
				const body = (await request.json()) as { url: string };
				calls.push({ webhookUrl: request.url, body });
				return Response.json(
					{ data: { shortUrl: "https://zhe.to/abc", slug: "abc", originalUrl: body.url } },
					{ status: 201 },
				);
			}),
		});

		const fail = await a.request("/api/integrations/zheto/save", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ url: "https://x.com/i/status/1" }),
		});
		expect(fail.status).toBe(400);

		const put = await a.request("/api/integrations/zheto", {
			method: "PUT",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				webhookUrl: "https://example.com/api/webhook/tok",
				folder: "inbox",
			}),
		});
		expect(put.status).toBe(200);
		const settings = (await put.json()) as {
			data: { configured: boolean; webhookUrlMasked: string };
		};
		expect(settings.data.configured).toBe(true);
		expect(settings.data.webhookUrlMasked).toContain("•");
		const sec = await db
			.prepare("SELECT ciphertext FROM integration_secrets WHERE user_id = 'u1'")
			.first<{ ciphertext: Uint8Array }>();
		expect(new TextDecoder().decode(sec?.ciphertext).includes("example.com")).toBe(false);

		const save = await a.request("/api/integrations/zheto/save", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ url: "https://x.com/i/status/99", note: "n" }),
		});
		expect(save.status).toBe(200);
		const data = (await save.json()) as {
			data: { shortUrl: string; slug: string; isExisting: boolean };
		};
		expect(data.data.shortUrl).toBe("https://zhe.to/abc");
		expect(data.data.isExisting).toBe(false);
		expect(calls).toHaveLength(1);
		expect((calls[0] as { body: { url: string; note: string; folder: string } }).body).toEqual({
			url: "https://x.com/i/status/99",
			note: "n",
			folder: "inbox",
		});

		const a2 = app(db, {
			XRAY_EXTERNAL: externalBinding(async () => Response.json({}, { status: 500 })),
		});
		const bad = await a2.request("/api/integrations/zheto/save", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ url: "https://x.com/i/status/1" }),
		});
		expect(bad.status).toBe(502);
		expect((await bad.text()).includes("example.com")).toBe(false);
	});
});

describe("dashboard aggregates", () => {
	test("returns the unified content contract for the authenticated owner", async () => {
		const db = createSqliteD1();
		await db.exec(`INSERT INTO users (id,email,created_at_ms) VALUES ('u1','one@test.local',0),('u2','two@test.local',0);
   INSERT INTO channels (user_id,name,created_at_ms) VALUES ('u1','Reports',0),('u2','Other',0);`);
		const res = await app(db).request("/api/dashboard?user_id=u2");
		expect(res.status).toBe(200);
		const { data } = (await res.json()) as { data: DashboardAggregates };
		expect(data).toMatchObject({
			channelCount: 1,
			watchlistCount: 0,
			contentCount: 0,
			content24h: 0,
			pendingAi: 0,
		});
		expect(data.contentTrend).toHaveLength(14);
	});
});

describe("secrets crypto used by zhe.to path", () => {
	test("encrypt uses KEK envelope", async () => {
		const kek = parseKek(KEK, 1);
		const blob = await encryptSecret("x", kek, "u1:zheto.webhook");
		expect(blob[0]).toBe(1);
		expect(blob.byteLength).toBeGreaterThan(20);
	});
});

describe("zheto error paths", () => {
	test("zheto rejects bad webhook host and handles empty configs", async () => {
		const db = await makeTestDb();
		const a = app(db);
		expect(
			(
				await a.request("/api/integrations/zheto", {
					method: "PUT",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ webhookUrl: "https://evil.example/hook" }),
				})
			).status,
		).toBe(400);
		const z = await a.request("/api/integrations/zheto");
		expect(z.status).toBe(200);
		expect(((await z.json()) as { data: { configured: boolean } }).data.configured).toBe(false);
	});

	test("zheto put without KEK or malformed KEK returns 500", async () => {
		const db = await makeTestDb();
		const res1 = await app(db, { XRAY_SECRETS_KEK: undefined }).request("/api/integrations/zheto", {
			method: "PUT",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ webhookUrl: "https://example.com/api/webhook/t" }),
		});
		expect(res1.status).toBe(500);
		expect(((await res1.json()) as { error?: string }).error).toMatch(/KEK not configured/i);

		const res2 = await app(db, { XRAY_SECRETS_KEK: "YWJj" }).request("/api/integrations/zheto", {
			method: "PUT",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ webhookUrl: "https://example.com/api/webhook/t" }),
		});
		expect(res2.status).toBe(500);
		expect(((await res2.json()) as { error?: string }).error).toMatch(/KEK invalid/i);
	});

	test("zheto save upstream 200 isExisting", async () => {
		const db = await makeTestDb();
		const a = app(db, {
			XRAY_EXTERNAL: externalBinding(async () =>
				Response.json({ data: { shortUrl: null, slug: null, originalUrl: "https://x.com/1" } }),
			),
		});
		await a.request("/api/integrations/zheto", {
			method: "PUT",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ webhookUrl: "https://example.com/api/webhook/t" }),
		});
		const save = await a.request("/api/integrations/zheto/save", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ url: "https://x.com/i/status/1" }),
		});
		expect(save.status).toBe(200);
		expect(((await save.json()) as { data: { isExisting: boolean } }).data.isExisting).toBe(true);
	});
});
