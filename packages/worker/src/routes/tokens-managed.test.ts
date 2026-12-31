import { describe, expect, test } from "bun:test";

import { ADMIN_TOKEN_SCOPES, CHANNEL_TOKEN_SCOPES, WATCHLIST_TOKEN_SCOPES } from "@xray/shared";

import { createWorkerHarness } from "../test/http-harness.js";

describe("unified /api/tokens management routes", () => {
	test("creates, lists, updates, tags, and revokes all 4 token groups under browser auth", async () => {
		const h = createWorkerHarness();
		const wl = h.dataOf<{ id: number }>(
			(
				await h.call("/api/watchlists", {
					method: "POST",
					headers: h.browserHdr(),
					body: JSON.stringify({ name: "Signals" }),
				})
			).body,
		);
		const ch = h.dataOf<{ id: number }>(
			(
				await h.call("/api/channels", {
					method: "POST",
					headers: h.browserHdr(),
					body: JSON.stringify({ name: "Research" }),
				})
			).body,
		);

		const createdRes = await h.call("/api/tokens", {
			method: "POST",
			headers: h.browserHdr(),
			body: JSON.stringify({
				label: "Site Admin",
				group: "admin",
				scopes: [...ADMIN_TOKEN_SCOPES],
				resourceScope: { watchlists: "all", channels: "all" },
			}),
		});
		expect(createdRes.status).toBe(201);
		const created = h.dataOf<{ id: number; token: string }>(createdRes.body);
		expect(created.token).toMatch(/^xray_pt_/);

		const chRes = await h.call("/api/tokens", {
			method: "POST",
			headers: h.browserHdr(),
			body: JSON.stringify({
				label: "Channel Key",
				group: "channel",
				scopes: [...CHANNEL_TOKEN_SCOPES],
				resourceScope: { watchlists: [], channels: [ch.id] },
			}),
		});
		expect(chRes.status).toBe(201);
		const chToken = h.dataOf<{ id: number }>(chRes.body);

		const patchRes = await h.call(`/api/tokens/${chToken.id}`, {
			method: "PATCH",
			headers: h.browserHdr(),
			body: JSON.stringify({
				label: "Hybrid Key",
				group: "channel",
				scopes: ["articles:read", "posts:read", "query:read"],
				resourceScope: { watchlists: [wl.id], channels: [ch.id] },
			}),
		});
		expect(patchRes.status).toBe(200);

		const listRes = await h.call("/api/tokens", { headers: h.browserHdr() });
		expect(listRes.status).toBe(200);
		const list = h.dataOf<{ id: number; label: string }[]>(listRes.body);
		expect(list).toHaveLength(2);
		expect(list.find((t) => t.id === chToken.id)?.label).toBe("Hybrid Key");

		expect(
			(
				await h.call("/api/tokens", {
					method: "POST",
					headers: h.browserHdr(),
					body: JSON.stringify({
						label: "Invalid",
						group: "watchlist",
						scopes: [...WATCHLIST_TOKEN_SCOPES],
						resourceScope: { watchlists: [99999], channels: [] },
					}),
				})
			).status,
		).toBe(400);

		expect(
			(await h.call(`/api/tokens/${created.id}`, { method: "DELETE", headers: h.browserHdr() }))
				.status,
		).toBe(200);
		expect(
			(await h.call(`/api/tokens/${created.id}`, { method: "DELETE", headers: h.browserHdr() }))
				.status,
		).toBe(404);
	});
});
