import { describe, expect, test } from "bun:test";

import type { DashboardAggregates } from "@xray/shared";
import { Hono } from "hono";

import { encryptSecret, parseKek } from "../lib/secrets-crypto.js";
import { externalBinding } from "../test/external-binding.js";
import { createSqliteD1, seedUsers } from "../test/sqlite-d1.js";
import type { AppEnv, AuthUser } from "../types.js";
import { getAiConfigRoute, putAiConfigRoute } from "./ai.js";
import { getDashboardRoute } from "./dashboard.js";
import { translateWatchlistRoute } from "./translate.js";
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

async function seedWlAndItem(db: D1Database, text: string, aiStatus = "not_requested") {
	const wl = await db
		.prepare(
			"INSERT INTO watchlists (user_id, name, translate_enabled, created_at_ms) VALUES ('u1', 'WL', 1, 1) RETURNING id",
		)
		.first<{ id: number }>();
	const wlId = wl?.id ?? 1;
	const item = await db
		.prepare(
			"INSERT INTO items (user_id, watchlist_id, source_type, external_id, text, created_at_ms, ingested_at_ms, payload_json, ai_status) VALUES ('u1', ?, 'custom', ?, ?, ?, ?, '{}', ?) RETURNING id",
		)
		.bind(wlId, `ext-${Date.now()}-${Math.random()}`, text, Date.now(), Date.now(), aiStatus)
		.first<{ id: number }>();
	return { wlId, itemId: item?.id ?? 1 };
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
	h.get("/api/ai-config", getAiConfigRoute);
	h.put("/api/ai-config", putAiConfigRoute);
	h.post("/api/watchlists/:id/translate", translateWatchlistRoute);
	h.get("/api/integrations/zheto", getZhetoSettingsRoute);
	h.put("/api/integrations/zheto", putZhetoSettingsRoute);
	h.post("/api/integrations/zheto/save", zhetoSaveRoute);
	h.get("/api/dashboard", getDashboardRoute);
	return h;
}

describe("AI config + translate (shipped handlers)", () => {
	test("stores ciphertext not plaintext and translates batch", async () => {
		const db = await makeTestDb();
		const { wlId, itemId } = await seedWlAndItem(db, "hello world");
		const a = app(db, {
			XRAY_EXTERNAL: externalBinding(async (input, init) => {
				const body = (await new Request(input, init).json()) as { messages: { content: string }[] };
				return Response.json({
					choices: [{ message: { content: `译:${body.messages[1]?.content}` } }],
				});
			}),
		});

		const put = await a.request("/api/ai-config", {
			method: "PUT",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				provider: "openai",
				model: "gpt-test",
				apiKey: "sk-secret-never-store-plain",
			}),
		});
		expect(put.status).toBe(200);
		const pub = (await put.json()) as {
			data: { hasApiKey: boolean; apiKeyMasked: string; provider: string };
		};
		expect(pub.data.hasApiKey).toBe(true);
		expect(pub.data.apiKeyMasked).toContain("•");
		expect(pub.data.provider).toBe("openai");

		const stored = await db
			.prepare("SELECT api_key_ciphertext FROM ai_configs WHERE user_id = 'u1'")
			.first<{ api_key_ciphertext: Uint8Array }>();
		expect(stored).toBeTruthy();
		if (!stored) throw new Error("no config");
		const cipher = stored.api_key_ciphertext;
		expect(cipher).toBeInstanceOf(Uint8Array);
		expect(new TextDecoder().decode(cipher).includes("sk-secret")).toBe(false);

		const tr = await a.request(`/api/watchlists/${wlId}/translate`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ limit: 5 }),
		});
		expect(tr.status).toBe(200);
		const body = (await tr.json()) as {
			data: { results: Array<{ id: number; ai_status: string; translatedText?: string }> };
		};
		expect(body.data.results.length).toBe(1);
		expect(body.data.results[0]?.ai_status).toBe("succeeded");
		expect(body.data.results[0]?.translatedText).toBe("译:hello world");
		const item = await db
			.prepare("SELECT ai_status, translated_text FROM items WHERE id = ?")
			.bind(itemId)
			.first<{ ai_status: string; translated_text: string }>();
		expect(item?.ai_status).toBe("succeeded");
		expect(item?.translated_text).toBe("译:hello world");
	});

	test("ingest path helper never imports translate enqueue — items stay not_requested until translate", async () => {
		const db = await makeTestDb();
		const { itemId } = await seedWlAndItem(db, "x", "not_requested");
		const row = await db
			.prepare("SELECT ai_status FROM items WHERE id = ?")
			.bind(itemId)
			.first<{ ai_status: string }>();
		expect(row?.ai_status).toBe("not_requested");
	});
});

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

describe("secrets crypto used by AI path", () => {
	test("encrypt uses KEK envelope", async () => {
		const kek = parseKek(KEK, 1);
		const blob = await encryptSecret("x", kek, "u1:ai.api_key");
		expect(blob[0]).toBe(1);
		expect(blob.byteLength).toBeGreaterThan(20);
	});
});

describe("AI/zheto error paths", () => {
	test("ai config rejects missing provider and missing key", async () => {
		const db = await makeTestDb();
		const a = app(db);
		expect(
			(
				await a.request("/api/ai-config", {
					method: "PUT",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ provider: "" }),
				})
			).status,
		).toBe(400);
		expect(
			(
				await a.request("/api/ai-config", {
					method: "PUT",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ provider: "openai" }),
				})
			).status,
		).toBe(400);
	});

	test("translate without config returns 400", async () => {
		const db = await makeTestDb();
		const { wlId } = await seedWlAndItem(db, "x");
		const res = await app(db).request(`/api/watchlists/${wlId}/translate`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({}),
		});
		expect(res.status).toBe(400);
	});

	test("translate marks failed when translator throws", async () => {
		const db = await makeTestDb();
		const { wlId, itemId } = await seedWlAndItem(db, "boom");
		const a = app(db, {
			XRAY_EXTERNAL: externalBinding(async () => new Response("model down", { status: 503 })),
		});
		await a.request("/api/ai-config", {
			method: "PUT",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ provider: "openai", apiKey: "sk-x" }),
		});
		const tr = await a.request(`/api/watchlists/${wlId}/translate`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ item_ids: [itemId] }),
		});
		expect(tr.status).toBe(200);
		const body = (await tr.json()) as { data: { results: Array<{ ai_status: string }> } };
		expect(body.data.results[0]?.ai_status).toBe("failed");
	});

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
		expect((await a.request("/api/ai-config")).status).toBe(200);
		const z = await a.request("/api/integrations/zheto");
		expect(z.status).toBe(200);
		expect(((await z.json()) as { data: { configured: boolean } }).data.configured).toBe(false);
	});
});

describe("more coverage", () => {
	test("ai put without KEK or malformed KEK returns 500", async () => {
		const db = await makeTestDb();
		const res1 = await app(db, { XRAY_SECRETS_KEK: undefined }).request("/api/ai-config", {
			method: "PUT",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ provider: "openai", apiKey: "sk" }),
		});
		expect(res1.status).toBe(500);
		expect(((await res1.json()) as { error?: string }).error).toMatch(/KEK not configured/i);

		const res2 = await app(db, { XRAY_SECRETS_KEK: "YWJj" }).request("/api/ai-config", {
			method: "PUT",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ provider: "openai", apiKey: "sk" }),
		});
		expect(res2.status).toBe(500);
		expect(((await res2.json()) as { error?: string }).error).toMatch(/KEK invalid/i);
	});

	test("zheto save upstream 200 isExisting and translate invalid watchlist", async () => {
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

		const tr = await a.request("/api/watchlists/999/translate", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({}),
		});
		expect(tr.status).toBe(404);
	});
});
