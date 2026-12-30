import { afterEach, describe, expect, test, vi } from "bun:test";

import app from "../index.js";
import { externalBinding } from "../test/external-binding.js";
import { identityHeaders, localIdentityBindings } from "../test/signed-identity.js";
import { createSqliteD1 } from "../test/sqlite-d1.js";
import { externalFetch } from "./external.js";

afterEach(() => vi.unstubAllGlobals());

describe("external response boundary", () => {
	test("preserves request data and binding receiver and never retries failed bindings on public fetch", async () => {
		const publicFetch = vi.fn(async () => Response.json({}));
		vi.stubGlobal("fetch", publicFetch);
		const controller = new AbortController();
		const init = {
			method: "POST",
			headers: { authorization: "Bearer fixture" },
			body: "payload",
			redirect: "manual",
			signal: controller.signal,
		} as const;
		const binding = externalBinding(async function (input, received) {
			expect(this).toBe(binding);
			expect(input).toBe("https://provider.example.com/path");
			expect(received).toBe(init);
			return new Response("upstream", { status: 429 });
		});
		const response = await externalFetch(
			{ XRAY_EXTERNAL: binding },
			"https://provider.example.com/path",
			init,
		);
		expect(response.status).toBe(429);
		expect(await response.text()).toBe("upstream");
		await expect(
			externalFetch(
				{
					XRAY_EXTERNAL: externalBinding(async () => {
						throw new Error("denied");
					}),
				},
				"https://unknown.example.com",
			),
		).rejects.toThrow("denied");
		expect(publicFetch).not.toHaveBeenCalled();
		await externalFetch({}, "https://provider.example.com/path", init);
		expect(publicFetch).toHaveBeenCalledWith("https://provider.example.com/path", init);
	});

	test("removed cloud AI endpoints return JSON 404 instead of SPA HTML", async () => {
		const env = {
			DB: createSqliteD1(),
			ENVIRONMENT: "test",
			...localIdentityBindings,
			ASSETS: externalBinding(async () => new Response("<html>SPA</html>", { status: 200 })),
		};
		for (const [method, path] of [
			["GET", "/api/ai-config"],
			["PUT", "/api/ai-config"],
			["POST", "/api/ai-config/test"],
			["POST", "/api/watchlists/1/translate"],
		] as const) {
			const res = await app.request(
				path,
				{
					method,
					headers: {
						host: "localhost",
						origin: "http://localhost",
						...identityHeaders(),
					},
				},
				env,
			);
			expect(res.status, `${method} ${path}`).toBe(404);
			expect(await res.json()).toEqual({ error: "Not found" });
		}
	});

	test("signed dashboard request uses presentation time without changing the authentication clock", async () => {
		const env = {
			DB: createSqliteD1(),
			ENVIRONMENT: "test",
			...localIdentityBindings,
			XRAY_PRESENTATION_TIME: "2000-01-14T12:00:00.000Z",
		};
		const result = await app.request(
			"/api/dashboard",
			{ headers: { host: "localhost", ...identityHeaders() } },
			env,
		);
		expect(result.status).toBe(200);
		const { data } = (await result.json()) as { data: { contentTrend: { date: string }[] } };
		expect(data.contentTrend).toHaveLength(14);
		expect(data.contentTrend[0]?.date).toBe("2000-01-01");
		expect(data.contentTrend[13]?.date).toBe("2000-01-14");
	});
});
