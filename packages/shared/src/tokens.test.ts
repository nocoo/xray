import { describe, expect, test } from "bun:test";

import {
	ADMIN_TOKEN_SCOPES,
	ALL_TOKEN_SCOPES,
	CHANNEL_TOKEN_SCOPES,
	defaultResourceScopeForGroup,
	defaultScopesForGroup,
	hasAdminScope,
	hasChannelScope,
	hasQueryScope,
	hasWatchlistScope,
	hasWriteScope,
	parseTokenGroup,
	parseTokenInput,
	parseTokenLabel,
	parseTokenResourceScope,
	parseTokenScopes,
	QUERY_TOKEN_SCOPES,
	resolveSingleChannelId,
	TOKEN_LABEL_MAX,
	tokenPermitsChannel,
	tokenPermitsWatchlist,
	WATCHLIST_TOKEN_SCOPES,
} from "./tokens.js";

describe("parseTokenLabel", () => {
	test("trims a valid 1..64 name", () => {
		expect(parseTokenLabel({ label: "  Producer  " })).toEqual({ ok: true, label: "Producer" });
		expect(parseTokenLabel({ label: "a" }).ok).toBe(true);
		expect(parseTokenLabel({ label: "a".repeat(TOKEN_LABEL_MAX) })).toEqual({
			ok: true,
			label: "a".repeat(TOKEN_LABEL_MAX),
		});
	});

	test("rejects invalid bodies without truncating", () => {
		expect(parseTokenLabel(null).ok).toBe(false);
		expect(parseTokenLabel("x")).toEqual({ ok: false, error: "invalid body" });
		expect(parseTokenLabel([])).toEqual({ ok: false, error: "invalid body" });
		expect(parseTokenLabel({})).toEqual({ ok: false, error: "label required" });
		expect(parseTokenLabel({ label: 1 })).toEqual({ ok: false, error: "label required" });
		expect(parseTokenLabel({ label: "   " })).toEqual({ ok: false, error: "label required" });
		const tooLong = `  ${"b".repeat(TOKEN_LABEL_MAX + 1)}  `;
		expect(parseTokenLabel({ label: tooLong })).toEqual({ ok: false, error: "label too long" });
		expect(tooLong.trim().length).toBe(TOKEN_LABEL_MAX + 1);
	});
});

describe("parseTokenScopes and group helpers", () => {
	test("validates, deduplicates, and canonicalizes scopes across all groups", () => {
		expect(
			parseTokenScopes(["members:write", "ingest:read", "ingest:read"], WATCHLIST_TOKEN_SCOPES),
		).toEqual({ ok: true, scopes: ["ingest:read", "members:write"] });
		expect(parseTokenScopes(["articles:delete", "articles:read"], CHANNEL_TOKEN_SCOPES)).toEqual({
			ok: true,
			scopes: ["articles:read", "articles:delete"],
		});
		expect(
			parseTokenScopes(["settings:manage", "query:read", "articles:write"], ALL_TOKEN_SCOPES),
		).toEqual({
			ok: true,
			scopes: ["query:read", "articles:write", "settings:manage"],
		});
		expect(parseTokenScopes(undefined, WATCHLIST_TOKEN_SCOPES, { optional: true })).toEqual({
			ok: true,
			scopes: undefined,
		});
	});

	test("rejects missing, empty, non-array, or unknown scopes and groups", () => {
		expect(parseTokenScopes(undefined, WATCHLIST_TOKEN_SCOPES)).toEqual({
			ok: false,
			error: "scopes required",
		});
		expect(parseTokenScopes("ingest:read", WATCHLIST_TOKEN_SCOPES)).toEqual({
			ok: false,
			error: "scopes must be an array",
		});
		expect(parseTokenScopes([], WATCHLIST_TOKEN_SCOPES)).toEqual({
			ok: false,
			error: "select at least one scope",
		});
		expect(parseTokenScopes(["query:read"], WATCHLIST_TOKEN_SCOPES)).toEqual({
			ok: false,
			error: "invalid scope",
		});
		expect(parseTokenScopes([123], CHANNEL_TOKEN_SCOPES)).toEqual({
			ok: false,
			error: "invalid scope",
		});
		expect(parseTokenGroup("admin")).toEqual({ ok: true, group: "admin" });
		expect(parseTokenGroup("unknown")).toEqual({ ok: false, error: "invalid token group" });
	});

	test("group defaults and scope predicates stay orthogonal", () => {
		expect(defaultScopesForGroup("query")).toEqual([...QUERY_TOKEN_SCOPES]);
		expect(defaultScopesForGroup("watchlist")).toEqual([...WATCHLIST_TOKEN_SCOPES]);
		expect(defaultScopesForGroup("channel")).toEqual([...CHANNEL_TOKEN_SCOPES]);
		expect(defaultScopesForGroup("admin")).toEqual([...ADMIN_TOKEN_SCOPES]);

		expect(defaultResourceScopeForGroup("query")).toEqual({ watchlists: "all", channels: "all" });
		expect(defaultResourceScopeForGroup("watchlist")).toEqual({ watchlists: "all", channels: [] });
		expect(defaultResourceScopeForGroup("channel")).toEqual({ watchlists: [], channels: [] });
		expect(defaultResourceScopeForGroup("channel", 7)).toEqual({ watchlists: [], channels: [7] });
		expect(defaultResourceScopeForGroup("admin")).toEqual({ watchlists: "all", channels: "all" });

		expect(hasQueryScope(["query:read"])).toBe(true);
		expect(hasWatchlistScope(["posts:read"])).toBe(true);
		expect(hasChannelScope(["articles:write"])).toBe(true);
		expect(hasAdminScope(["tags:manage"])).toBe(true);
		expect(hasAdminScope(["query:read"])).toBe(false);
		expect(hasWriteScope(["articles:read", "posts:read", "members:read", "ingest:read"])).toBe(
			false,
		);
		expect(hasWriteScope(["articles:write"])).toBe(true);
		expect(hasWriteScope(["posts:write"])).toBe(true);

		expect(tokenPermitsWatchlist({ watchlists: "all", channels: [] }, 42)).toBe(true);
		expect(tokenPermitsWatchlist({ watchlists: [1, 2], channels: [] }, 2)).toBe(true);
		expect(tokenPermitsWatchlist({ watchlists: [1, 2], channels: [] }, 3)).toBe(false);
		expect(tokenPermitsChannel({ watchlists: [], channels: "all" }, 9)).toBe(true);
		expect(tokenPermitsChannel({ watchlists: [], channels: [9] }, 9)).toBe(true);
		expect(tokenPermitsChannel({ watchlists: [], channels: [9] }, 10)).toBe(false);
		expect(resolveSingleChannelId({ watchlists: [], channels: [5] })).toBe(5);
		expect(resolveSingleChannelId({ watchlists: [], channels: [5, 6] })).toBeNull();
		expect(resolveSingleChannelId({ watchlists: [], channels: "all" })).toBeNull();
	});
});

describe("parseTokenResourceScope and parseTokenInput", () => {
	test("canonicalizes valid resource scopes and mixed-group token inputs", () => {
		expect(parseTokenResourceScope({ watchlists: [3, 1, 3], channels: [5, 2, 5] })).toEqual({
			ok: true,
			value: { watchlists: [1, 3], channels: [2, 5] },
		});

		expect(
			parseTokenInput({
				label: "  Hybrid Agent ",
				group: "admin",
				scopes: ["watchlists:manage", "query:read", "articles:write"],
				resourceScope: { watchlists: "all", channels: [2, 1] },
			}),
		).toEqual({
			ok: true,
			value: {
				label: "Hybrid Agent",
				group: "admin",
				scopes: ["query:read", "articles:write", "watchlists:manage"],
				resourceScope: { watchlists: "all", channels: [1, 2] },
			},
		});

		expect(
			parseTokenInput({
				label: "Admin only",
				group: "admin",
				scopes: ["settings:manage"],
				resourceScope: { watchlists: [], channels: [] },
			}).ok,
		).toBe(true);
	});

	test("rejects malformed resource scopes, unknown keys, oversized lists, and scope/resource mismatches", () => {
		for (const bad of [
			null,
			[],
			{},
			{ watchlists: "all", channels: "all", extra: 1 },
			{ watchlists: "none", channels: [] },
			{ watchlists: [], channels: null },
			{ watchlists: [0], channels: [] },
			{ watchlists: ["1"], channels: [] },
			{ watchlists: [1.5], channels: [] },
			{
				watchlists: Array.from({ length: 101 }, (_, i) => i + 1),
				channels: [],
			},
		]) {
			expect(parseTokenResourceScope(bad).ok, JSON.stringify(bad)).toBe(false);
		}

		expect(
			parseTokenInput({
				label: "x",
				group: "query",
				scopes: ["query:read"],
				resourceScope: { watchlists: "all", channels: "all" },
				extra: true,
			}).ok,
		).toBe(false);
		expect(
			parseTokenInput({
				label: "Empty query",
				group: "query",
				scopes: ["query:read"],
				resourceScope: { watchlists: [], channels: [] },
			}),
		).toEqual({ ok: false, error: "select at least one watchlist or channel for query:read" });
		expect(
			parseTokenInput({
				label: "Empty watchlist",
				group: "watchlist",
				scopes: ["ingest:push"],
				resourceScope: { watchlists: [], channels: "all" },
			}),
		).toEqual({ ok: false, error: "select at least one watchlist for watchlist scopes" });
		expect(
			parseTokenInput({
				label: "Empty channel",
				group: "channel",
				scopes: ["articles:write"],
				resourceScope: { watchlists: "all", channels: [] },
			}),
		).toEqual({ ok: false, error: "select at least one channel for channel scopes" });
	});
});
