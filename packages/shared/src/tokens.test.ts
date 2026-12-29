import { describe, expect, test } from "bun:test";

import {
	CHANNEL_TOKEN_SCOPES,
	parseTokenLabel,
	parseTokenScopes,
	TOKEN_LABEL_MAX,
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

describe("parseTokenScopes", () => {
	test("validates, deduplicates, and canonicalizes watchlist and channel scopes", () => {
		expect(
			parseTokenScopes(["members:write", "ingest:read", "ingest:read"], WATCHLIST_TOKEN_SCOPES),
		).toEqual({
			ok: true,
			scopes: ["ingest:read", "members:write"],
		});
		expect(parseTokenScopes(["articles:delete", "articles:read"], CHANNEL_TOKEN_SCOPES)).toEqual({
			ok: true,
			scopes: ["articles:read", "articles:delete"],
		});
		expect(parseTokenScopes(undefined, WATCHLIST_TOKEN_SCOPES, { optional: true })).toEqual({
			ok: true,
			scopes: undefined,
		});
	});

	test("rejects missing, empty, non-array, or unknown scopes", () => {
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
		expect(parseTokenScopes(["ingest:push"], CHANNEL_TOKEN_SCOPES)).toEqual({
			ok: false,
			error: "invalid scope",
		});
		expect(parseTokenScopes([123], CHANNEL_TOKEN_SCOPES)).toEqual({
			ok: false,
			error: "invalid scope",
		});
	});
});
