import { describe, expect, test, vi } from "bun:test";

import { DEFAULT_MAGPIE_GROUP, DEFAULT_MAGPIE_ORIGIN } from "./config";
import {
	classifyMagpieError,
	classifyMagpieHttpError,
	classifyMagpieNetworkError,
	combineAbortSignals,
	createMagpieFetch,
	createMagpieModel,
	listMagpieGroups,
	magpieV1Base,
	sortMagpieGroups,
	testMagpieConnection,
} from "./magpie-client";

const validCfg = {
	baseUrl: DEFAULT_MAGPIE_ORIGIN,
	apiKey: "mg_test_key",
	group: DEFAULT_MAGPIE_GROUP,
};

describe("translator/magpie-client", () => {
	test("magpieV1Base appends /v1 exactly once and sortMagpieGroups prioritizes group/fast", () => {
		expect(magpieV1Base("http://127.0.0.1:3425/v1/")).toBe("http://127.0.0.1:3425/v1");
		expect(() => magpieV1Base("http://evil.example")).toThrow();
		expect(
			sortMagpieGroups([
				"gpt-5",
				"group/steering",
				"group/fast",
				"group/coding",
				"group/fast",
				"claude-sonnet",
			]),
		).toEqual(["group/fast", "group/coding", "group/steering"]);
	});

	test("combineAbortSignals filters undefined and createMagpieFetch strips User-Agent", async () => {
		expect(combineAbortSignals([undefined, undefined])).toBeUndefined();
		const c1 = new AbortController();
		const c2 = new AbortController();
		expect(combineAbortSignals([undefined, c1.signal])).toBe(c1.signal);
		const combined = combineAbortSignals([c1.signal, c2.signal]);
		expect(combined?.aborted).toBe(false);
		c2.abort();
		expect(combined?.aborted).toBe(true);

		let seenHeaders: Headers | null = null;
		const wrapped = createMagpieFetch(async (_input, init) => {
			seenHeaders = new Headers(init?.headers);
			return Response.json({ ok: true });
		}, 5000);
		await wrapped("http://127.0.0.1:3425/v1/models", {
			headers: { Authorization: "Bearer k", "User-Agent": "ai-sdk/7" },
		});
		expect(seenHeaders?.get("authorization")).toBe("Bearer k");
		expect(seenHeaders?.has("user-agent")).toBe(false);
	});

	test("listMagpieGroups parses groups and classifies 401/403/network/timeout/json errors", async () => {
		const groups = await listMagpieGroups(validCfg, {
			fetchImpl: async (input, init) => {
				expect(String(input)).toBe("http://127.0.0.1:3425/v1/models");
				expect(new Headers(init?.headers).get("authorization")).toBe("Bearer mg_test_key");
				return Response.json({
					data: [{ id: "group/reviewing" }, { id: "group/fast" }, { id: "non-group" }],
				});
			},
		});
		expect(groups).toEqual(["group/fast", "group/reviewing"]);

		await expect(
			listMagpieGroups({ ...validCfg, apiKey: "  " }, { fetchImpl: vi.fn() }),
		).rejects.toThrow(/Gateway Key/i);

		await expect(
			listMagpieGroups(validCfg, {
				fetchImpl: async () => new Response("unauthorized", { status: 401 }),
			}),
		).rejects.toThrow(/401.*Magpie → Gateway/);

		await expect(
			listMagpieGroups(validCfg, {
				fetchImpl: async () => new Response("cors blocked", { status: 403 }),
			}),
		).rejects.toThrow(/403/);

		await expect(
			listMagpieGroups(validCfg, {
				fetchImpl: async () => new Response("bad json", { status: 200 }),
			}),
		).rejects.toThrow(/invalid JSON/);

		await expect(
			listMagpieGroups(validCfg, {
				fetchImpl: async () => {
					throw new TypeError("Failed to fetch");
				},
			}),
		).rejects.toThrow(/Cannot reach local Magpie/);

		const timeoutErr = new Error("timed out");
		timeoutErr.name = "TimeoutError";
		expect(classifyMagpieNetworkError(timeoutErr)).toMatch(/timed out/i);
		const abortErr = new Error("aborted");
		abortErr.name = "AbortError";
		expect(classifyMagpieNetworkError(abortErr)).toMatch(/aborted/i);
		expect(classifyMagpieHttpError(500, "boom")).toBe("Magpie error (500): boom");
		expect(classifyMagpieHttpError(502)).toBe("Magpie error (502)");
		expect(classifyMagpieError({ statusCode: 401, responseBody: "bad" })).toMatch(/401/);
		expect(classifyMagpieError({ statusCode: 503 })).toBe("Magpie error (503)");
		expect(classifyMagpieError(timeoutErr, { timeoutMessage: "Translation run timed out" })).toBe(
			"Translation run timed out",
		);
		expect(classifyMagpieError(new TypeError("Failed to fetch"))).toMatch(
			/Cannot reach local Magpie/,
		);
		expect(classifyMagpieError(new Error("boom"))).toBe("boom");
		expect(classifyMagpieError("raw error")).toBe("raw error");
	});

	test("testMagpieConnection runs both GET /models and POST /chat/completions probe", async () => {
		const calls: string[] = [];
		const ok = await testMagpieConnection(validCfg, {
			fetchImpl: async (input, init) => {
				calls.push(`${init?.method ?? "GET"} ${String(input)}`);
				if (String(input).endsWith("/models")) {
					return Response.json({ data: [{ id: "group/fast" }, { id: "group/coding" }] });
				}
				return Response.json({ choices: [{ message: { content: "ok" } }] });
			},
			now: (() => {
				let t = 100;
				return () => (t += 15);
			})(),
		});
		expect(calls).toEqual([
			"GET http://127.0.0.1:3425/v1/models",
			"POST http://127.0.0.1:3425/v1/chat/completions",
		]);
		expect(ok).toEqual({
			ok: true,
			groups: ["group/fast", "group/coding"],
			groupFound: true,
			latencyMs: 15,
		});

		// POST 403 error reports failure while returning discovered groups
		const postFail = await testMagpieConnection(validCfg, {
			fetchImpl: async (input) => {
				if (String(input).endsWith("/models")) {
					return Response.json({ data: [{ id: "group/fast" }] });
				}
				return new Response("forbidden", { status: 403 });
			},
		});
		expect(postFail.ok).toBe(false);
		expect(postFail.groups).toEqual(["group/fast"]);
		expect(postFail.error).toMatch(/403/);

		// POST network failure
		const postNetFail = await testMagpieConnection(validCfg, {
			fetchImpl: async (input) => {
				if (String(input).endsWith("/models")) {
					return Response.json({ data: [{ id: "group/fast" }] });
				}
				throw new TypeError("Failed to fetch");
			},
		});
		expect(postNetFail.ok).toBe(false);
		expect(postNetFail.error).toMatch(/Cannot reach local Magpie/);

		// GET failure
		const getFail = await testMagpieConnection(validCfg, {
			fetchImpl: async () => new Response("no", { status: 401 }),
		});
		expect(getFail.ok).toBe(false);
		expect(getFail.error).toMatch(/401/);
	});

	test("createMagpieModel constructs a valid AI SDK language model", () => {
		const model = createMagpieModel(validCfg, { fetchImpl: vi.fn() });
		expect(model.modelId).toBe("group/fast");
		expect(() => createMagpieModel({ ...validCfg, apiKey: "" }, { fetchImpl: vi.fn() })).toThrow();
	});
});
