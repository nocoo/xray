import { describe, expect, test, vi } from "bun:test";

import { Hono } from "hono";

import type { AppEnv } from "../types.js";
import { createLiveRoute, liveRoute } from "./live.js";

function mockDb(ok: boolean): D1Database {
	return {
		prepare: () => ({
			first: async () => (ok ? { ok: 1 } : { ok: 0 }),
			bind: () => ({ first: async () => null }),
			all: async () => ({ results: [] }),
			run: async () => ({ success: true }),
		}),
	} as unknown as D1Database;
}

function app(env: AppEnv["Bindings"], handler = liveRoute) {
	const h = new Hono<AppEnv>();
	h.use("*", async (c, next) => {
		// @ts-expect-error test env inject
		c.env = env;
		await next();
	});
	h.get("/api/live", handler);
	return h;
}

function expectLiveHeaders(res: Response) {
	expect(res.headers.get("content-type")).toBe("application/json; charset=utf-8");
	expect(res.headers.get("cache-control")).toBe("no-store");
	expect(res.headers.get("x-robots-tag")).toBe("noindex");
	expect(res.headers.get("x-content-type-options")).toBe("nosniff");
}

describe("GET /api/live", () => {
	test("ok when d1 and env healthy without logging on 200", async () => {
		const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
		const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
		const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			const res = await app({
				DB: mockDb(true),
				ENVIRONMENT: "production",
				CF_ACCESS_TEAM_DOMAIN: "hexly.cloudflareaccess.com",
				CF_ACCESS_AUD: "aud",
			}).request("/api/live");
			expect(res.status).toBe(200);
			expectLiveHeaders(res);
			const text = await res.text();
			expect(text.length).toBeLessThanOrEqual(4096);
			const body = JSON.parse(text) as {
				status: string;
				version: string;
				component: string;
				checks: { env: string; db: string };
			};
			expect(body.status).toBe("ok");
			expect(body.component).toBe("worker");
			expect(body.version).toMatch(/^\d+\.\d+\.\d+$/);
			expect(body.checks).toEqual({ env: "ok", db: "ok" });
			expect(logSpy).not.toHaveBeenCalled();
			expect(infoSpy).not.toHaveBeenCalled();
			expect(errorSpy).not.toHaveBeenCalled();
		} finally {
			logSpy.mockRestore();
			infoSpy.mockRestore();
			errorSpy.mockRestore();
		}
	});

	test("503 down when d1 returns unexpected result", async () => {
		const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			const res = await app({
				DB: mockDb(false),
				ENVIRONMENT: "development",
			}).request("/api/live");
			expect(res.status).toBe(503);
			expectLiveHeaders(res);
			expect(await res.json()).toMatchObject({
				status: "down",
				checks: { env: "ok", db: "error" },
			});
			expect(errorSpy).toHaveBeenCalled();
		} finally {
			errorSpy.mockRestore();
		}
	});

	test("503 down when DB binding missing", async () => {
		const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			const res = await app({
				ENVIRONMENT: "development",
			} as AppEnv["Bindings"]).request("/api/live");
			expect(res.status).toBe(503);
			expectLiveHeaders(res);
			expect(await res.json()).toMatchObject({
				status: "down",
				checks: { env: "error", db: "error" },
			});
			expect(errorSpy).toHaveBeenCalledWith("live_check_missing_binding", "DB");
		} finally {
			errorSpy.mockRestore();
		}
	});

	test("503 down when production Access env is missing", async () => {
		const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			const res = await app({
				DB: mockDb(true),
				ENVIRONMENT: "production",
			}).request("/api/live");
			expect(res.status).toBe(503);
			expectLiveHeaders(res);
			expect(await res.json()).toMatchObject({
				status: "down",
				checks: { env: "error", db: "ok" },
			});
			expect(errorSpy).toHaveBeenCalledWith(
				"live_check_missing_env",
				"CF_ACCESS_TEAM_DOMAIN,CF_ACCESS_AUD",
			);
		} finally {
			errorSpy.mockRestore();
		}
	});

	test("checks local D1 without requiring production Access settings when environment is absent", async () => {
		const response = await app({ DB: mockDb(true) }).request("/api/live");
		expect(response.status).toBe(200);
		expectLiveHeaders(response);
		expect(await response.json()).toMatchObject({
			status: "ok",
			checks: { env: "ok", db: "ok" },
		});
	});

	test("reports D1 failures as sanitized 503 down without leaking raw error details", async () => {
		const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			const db = {
				prepare: () => ({ first: () => Promise.reject(new Error("D1 secret host detail")) }),
			} as unknown as D1Database;
			const response = await app({ DB: db, ENVIRONMENT: "test" }).request("/api/live");
			expect(response.status).toBe(503);
			expectLiveHeaders(response);
			const text = await response.text();
			expect(text).not.toContain("D1 secret host detail");
			expect(JSON.parse(text)).toMatchObject({
				status: "down",
				checks: { env: "ok", db: "error" },
			});
			expect(errorSpy).toHaveBeenCalledWith("live_check_db_failed", "D1 secret host detail");

			const nonErrorDb = {
				prepare: () => ({ first: () => Promise.reject("D1 unavailable") }),
			} as unknown as D1Database;
			const nonErrorRes = await app({ DB: nonErrorDb, ENVIRONMENT: "test" }).request("/api/live");
			expect(nonErrorRes.status).toBe(503);
			expect(await nonErrorRes.text()).not.toContain("D1 unavailable");
		} finally {
			errorSpy.mockRestore();
		}
	});

	test("503 down when D1 query exceeds deadline", async () => {
		const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			const neverDb = {
				prepare: () => ({ first: () => new Promise<never>(() => {}) }),
			} as unknown as D1Database;
			const res = await app({ DB: neverDb, ENVIRONMENT: "test" }, createLiveRoute(15)).request(
				"/api/live",
			);
			expect(res.status).toBe(503);
			expectLiveHeaders(res);
			expect(await res.json()).toMatchObject({
				status: "down",
				checks: { env: "ok", db: "error" },
			});

			const expired = await app({ DB: neverDb, ENVIRONMENT: "test" }, createLiveRoute(0)).request(
				"/api/live",
			);
			expect(expired.status).toBe(503);
			expectLiveHeaders(expired);
			expect(errorSpy).toHaveBeenCalledWith("live_check_db_failed", "live_timeout");
		} finally {
			errorSpy.mockRestore();
		}
	});
});
