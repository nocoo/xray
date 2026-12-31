import { afterEach, expect, test, vi } from "bun:test";

import * as api from "./tokens";

afterEach(() => {
	vi.unstubAllGlobals();
	sessionStorage.clear();
});

test("unified token APIs use authenticated browser paths and never Bearer administration", async () => {
	const fetch = vi
		.fn()
		.mockResolvedValue({ ok: true, json: async () => ({ success: true, data: [] }) });
	vi.stubGlobal("fetch", fetch);
	const input = {
		label: "Admin Agent",
		group: "admin" as const,
		scopes: ["watchlists:manage" as const, "channels:manage" as const],
		resourceScope: { watchlists: "all" as const, channels: "all" as const },
	};
	expect(await api.fetchTokens()).toEqual([]);
	await api.createToken(input);
	await api.updateToken(8, input);
	await api.revokeToken(8);
	expect(fetch.mock.calls.map(([path, init]) => [path, init.method ?? "GET", init.body])).toEqual([
		["/api/tokens", "GET", undefined],
		["/api/tokens", "POST", JSON.stringify(input)],
		["/api/tokens/8", "PATCH", JSON.stringify(input)],
		["/api/tokens/8", "DELETE", undefined],
	]);
	for (const [, init] of fetch.mock.calls) {
		expect(init.credentials).toBe("same-origin");
		expect(init.headers).not.toHaveProperty("Authorization");
	}
});
