import { describe, expect, test } from "bun:test";

import { getV2NavGroups, isActivePath } from "./nav-config";

describe("nav-config", () => {
	test("v2 groups expose expected labels, order and dynamic sections", () => {
		const groups = getV2NavGroups();
		const labels = groups.flatMap((g) => g.items.map((i) => i.label));
		expect(labels).toEqual(
			expect.arrayContaining([
				"Dashboard",
				"All watchlists",
				"All groups",
				"All channels",
				"Channels",
				"zhe.to",
				"Settings",
			]),
		);
		expect(groups.map((g) => g.label)).toEqual([
			"Dashboard",
			"Watchlists",
			"Groups",
			"Channels",
			"Integrations",
			"Settings",
		]);
		expect(groups.find((g) => g.label === "Watchlists")?.dynamic).toBe("watchlists");
		expect(groups.find((g) => g.label === "Groups")?.dynamic).toBe("groups");
		expect(groups.find((g) => g.label === "Channels")?.dynamic).toBe("channels");
		expect(groups.find((g) => g.label === "Settings")?.items.map((item) => item.href)).toEqual([
			"/channels",
			"/tags",
			"/tokens",
			"/settings",
		]);
		expect(groups.find((g) => g.label === "Settings")?.items.map((item) => item.label)).toEqual([
			"Channels",
			"Tags",
			"Tokens",
			"Settings",
		]);
		for (const banned of [
			"Explore",
			"Tweets",
			"Analytics",
			"Bookmarks",
			"Usage",
			"Webhooks",
			"My Account",
			"AI Settings",
			"Push Tokens",
		]) {
			expect(labels).not.toContain(banned);
		}
		for (const g of groups) expect(g.items.length).toBeGreaterThan(0);
	});

	test("isActivePath matches nested routes", () => {
		expect(isActivePath("/", "/")).toBe(true);
		expect(isActivePath("/watchlist/1", "/watchlist")).toBe(true);
		expect(isActivePath("/groups", "/watchlist")).toBe(false);
	});
});
