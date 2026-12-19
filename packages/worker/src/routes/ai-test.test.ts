import { afterEach, describe, expect, test, vi } from "bun:test";

import { Hono } from "hono";

import { upsertAiConfig } from "../repos/ai-configs.js";
import { createSqliteD1, seedUsers } from "../test/sqlite-d1.js";
import type { AppEnv, AuthUser } from "../types.js";
import { getAiConfigRoute, putAiConfigRoute, testAiConfigRoute } from "./ai.js";

const KEK = "0123456789abcdef0123456789abcdef";
const user: AuthUser = {
	id: "u1",
	email: "a@b.c",
	name: null,
	image: null,
	accessIss: null,
	accessSub: null,
};

async function mount(seedConfig?: { apiKey?: string; baseUrl?: string }) {
	const db = createSqliteD1();
	await seedUsers(db, "u1");
	if (seedConfig) {
		await upsertAiConfig(
			db,
			"u1",
			{
				provider: "openai",
				model: "gpt-4o-mini",
				baseUrl: seedConfig.baseUrl ?? "https://llm.example/v1",
				apiKey: seedConfig.apiKey ?? "sk-unit",
			},
			{ XRAY_SECRETS_KEK: KEK, XRAY_SECRETS_KEY_VERSION: "1" },
		);
	}
	const app = new Hono<AppEnv>();
	app.use("*", async (c, next) => {
		c.set("authUser", user);
		c.env = {
			DB: db,
			XRAY_SECRETS_KEK: KEK,
			XRAY_SECRETS_KEY_VERSION: "1",
		} as AppEnv["Bindings"];
		await next();
	});
	app.get("/cfg", getAiConfigRoute);
	app.put("/cfg", putAiConfigRoute);
	app.post("/t", testAiConfigRoute);
	return { app, db };
}

const origFetch = globalThis.fetch;
afterEach(() => {
	globalThis.fetch = origFetch;
	vi.restoreAllMocks();
});

describe("testAiConfigRoute", () => {
	test("401 without user", async () => {
		const app = new Hono<AppEnv>();
		app.post("/t", testAiConfigRoute);
		expect((await app.request("http://localhost/t", { method: "POST", body: "{}" })).status).toBe(
			401,
		);
	});

	test("400 when not configured", async () => {
		const { app } = await mount();
		const res = await app.request("http://localhost/t", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: "{}",
		});
		expect(res.status).toBe(400);
		expect(((await res.json()) as { error: string }).error).toMatch(/not configured|API key/i);
	});

	test("ok:true when decrypt + upstream JSON content", async () => {
		const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
			expect(String(input)).toBe("https://llm.example/v1/chat/completions");
			expect((init?.headers as Record<string, string> | undefined)?.authorization).toBe(
				"Bearer sk-live-secret",
			);
			return new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }] }), {
				status: 200,
			});
		});
		globalThis.fetch = fetchMock as unknown as typeof fetch;

		const { app } = await mount({ apiKey: "sk-live-secret" });
		const res = await app.request("http://localhost/t", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: "{}",
		});
		expect(res.status).toBe(200);
		expect((await res.json()) as unknown).toMatchObject({
			success: true,
			data: { ok: true, status: 200, provider: "openai" },
		});
		expect(fetchMock).toHaveBeenCalledOnce();
	});

	test("ok:false when upstream non-OK or 2xx non-JSON", async () => {
		globalThis.fetch = vi.fn(
			async () => new Response(JSON.stringify({ error: "invalid_api_key" }), { status: 401 }),
		) as unknown as typeof fetch;
		const { app } = await mount({});
		const res = await app.request("http://localhost/t", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: "{}",
		});
		expect(res.status).toBe(200);
		expect((await res.json()) as unknown).toMatchObject({
			data: { ok: false, status: 401, error: expect.stringMatching(/invalid_api_key/) },
		});

		globalThis.fetch = vi.fn(
			async () => new Response("<html>ok</html>", { status: 200 }),
		) as unknown as typeof fetch;
		const res2 = await app.request("http://localhost/t", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: "{}",
		});
		expect((await res2.json()) as unknown).toMatchObject({
			data: { ok: false, error: expect.stringMatching(/not JSON/i) },
		});
	});

	test("ok:false when baseUrl is http or private", async () => {
		const { app, db } = await mount({});
		await db
			.prepare("UPDATE ai_configs SET base_url = 'http://api.openai.com/v1' WHERE user_id = 'u1'")
			.run();
		const res = await app.request("http://localhost/t", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: "{}",
		});
		expect((await res.json()) as unknown).toMatchObject({
			data: { ok: false, error: expect.stringMatching(/https/i) },
		});

		await db
			.prepare("UPDATE ai_configs SET base_url = 'https://127.0.0.1/v1' WHERE user_id = 'u1'")
			.run();
		const res2 = await app.request("http://localhost/t", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: "{}",
		});
		expect((await res2.json()) as unknown).toMatchObject({
			data: { ok: false, error: expect.stringMatching(/not allowed/i) },
		});
	});

	test("draft body apiKey + provider without saved row, get/put, and empty body", async () => {
		globalThis.fetch = vi.fn(
			async () =>
				new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }] }), {
					status: 200,
				}),
		) as unknown as typeof fetch;
		const { app } = await mount();
		const res = await app.request("http://localhost/t", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				provider: "openai",
				model: "m",
				baseUrl: "https://api.example.com/v1",
				apiKey: "sk-draft",
			}),
		});
		expect((await res.json()) as unknown).toMatchObject({ data: { ok: true, provider: "openai" } });

		expect((await (await app.request("http://localhost/cfg")).json()) as unknown).toMatchObject({
			data: { configured: false },
		});
		expect(
			(
				await app.request("http://localhost/cfg", {
					method: "PUT",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({}),
				})
			).status,
		).toBe(400);
		expect(
			(
				await app.request("http://localhost/cfg", {
					method: "PUT",
					headers: { "content-type": "application/json" },
					body: "not-json",
				})
			).status,
		).toBe(400);

		const ok = await app.request("http://localhost/cfg", {
			method: "PUT",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				provider: "openai",
				model: "m",
				baseUrl: "https://api.example.com/v1",
				apiKey: "sk-new",
			}),
		});
		expect(ok.status).toBe(200);
		expect((await ok.json()) as unknown).toMatchObject({
			data: { provider: "openai", hasApiKey: true },
		});
		expect((await app.request("http://localhost/t", { method: "POST", body: "" })).status).toBe(
			200,
		);
	});
});
