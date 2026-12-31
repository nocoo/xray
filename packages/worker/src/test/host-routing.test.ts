import { describe, expect, test } from "bun:test";

import { Hono } from "hono";

import app from "../index.js";
import { classifyHost, isIngestAllowedPath } from "../lib/hosts.js";
import { accessAuth } from "../middleware/access-auth.js";
import type { AppEnv } from "../types.js";
import { createSqliteD1 } from "./sqlite-d1.js";

describe("host routing matrix (R3-04)", () => {
	test("locked hosts classify correctly and retired staging hosts are unknown", () => {
		expect(classifyHost("xray.hexly.ai")).toBe("browser");
		expect(classifyHost("xray-ingest.worker.hexly.ai")).toBe("ingest");
		expect(classifyHost("xray-staging.hexly.ai")).toBe("unknown");
		expect(classifyHost("xray-ingest-staging.worker.hexly.ai")).toBe("unknown");
		expect(classifyHost("unknown.example")).toBe("unknown");
	});

	test("ingest allowlist paths", () => {
		expect(isIngestAllowedPath("GET", "/api/live")).toBe(true);
		expect(isIngestAllowedPath("GET", "/api/v1/ingest/graph")).toBe(true);
		expect(isIngestAllowedPath("GET", "/api/me")).toBe(false);
		expect(isIngestAllowedPath("GET", "/")).toBe(false);
	});

	test("middleware-level host reject via app", async () => {
		const mini = new Hono<AppEnv>();
		mini.use("*", async (c, next) => {
			// @ts-expect-error test
			c.env = {
				ENVIRONMENT: "development",
				ALLOWED_EMAILS: "dev@xray.local",
				DB: createSqliteD1(),
			};
			return next();
		});
		mini.use("/api/*", accessAuth);
		mini.get("/api/me", (c) => c.json({ ok: true }));
		mini.get("/api/live", (c) => c.json({ ok: true }));
		mini.get("/api/v1/ingest/graph", (c) => c.json({ watchlists: [] }));
		mini.post("/api/v1/ingest/push", (c) => c.json({ ok: true }));

		expect(
			(await mini.request("/api/me", { headers: { host: "xray-ingest.worker.hexly.ai" } })).status,
		).toBe(404);
		expect(
			(await mini.request("/api/live", { headers: { host: "xray-ingest.worker.hexly.ai" } }))
				.status,
		).toBe(200);
		expect(
			(
				await mini.request("/api/v1/ingest/push", {
					method: "POST",
					headers: { host: "xray.hexly.ai" },
				})
			).status,
		).toBe(404);
		expect(
			(
				await mini.request("/api/v1/ingest/push", {
					method: "POST",
					headers: { host: "xray-ingest.worker.hexly.ai" },
				})
			).status,
		).toBe(200);
		expect(
			(await mini.request("/api/v1/ingest/graph", { headers: { host: "xray.hexly.ai" } })).status,
		).toBe(404);
		expect(
			(
				await mini.request("/api/v1/ingest/graph", {
					headers: { host: "xray-ingest.worker.hexly.ai" },
				})
			).status,
		).toBe(200);
	});

	test("browser SPA deep link falls back to index; ingest root stays 404", async () => {
		const indexHtml = new Response("<!doctype html><title>xray</title>", {
			status: 200,
			headers: { "content-type": "text/html" },
		});
		const assets = {
			fetch: async (input: RequestInfo | URL) => {
				const url =
					typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
				return url.includes("/index.html") || url.endsWith("/")
					? indexHtml.clone()
					: new Response("missing", { status: 404 });
			},
		};
		const env = {
			ENVIRONMENT: "development",
			ALLOWED_EMAILS: "dev@xray.local",
			ASSETS: assets,
			DB: createSqliteD1(),
		};

		const spa = await app.request(
			"http://xray.hexly.ai/watchlist/1",
			{ headers: { host: "xray.hexly.ai", accept: "text/html" } },
			env,
		);
		expect(spa.status).toBe(200);
		expect(await spa.text()).toContain("xray");

		expect(
			(
				await app.request(
					"http://xray-ingest.worker.hexly.ai/",
					{ headers: { host: "xray-ingest.worker.hexly.ai" } },
					env,
				)
			).status,
		).toBe(404);

		expect(
			(await app.request("http://evil.example/", { headers: { host: "evil.example" } }, env))
				.status,
		).toBe(404);
	});
});
