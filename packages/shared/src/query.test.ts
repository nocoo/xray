import { describe, expect, test } from "bun:test";

import { parseContentQuery } from "./query.js";

describe("query content contracts", () => {
	test("parses UTC intervals and defaults", () => {
		expect(parseContentQuery({ watchlistId: "1" })).toEqual({
			ok: true,
			value: {
				source: { kind: "watchlist", id: 1 },
				startMs: null,
				endMs: null,
				order: "desc",
				limit: 100,
				cursor: null,
			},
		});
		const start = "2026-10-14T00:00:00Z",
			end = "2026-10-15T00:00:00.123Z";
		expect(
			parseContentQuery({ channelId: "2", start, end, order: "asc", limit: "1", cursor: "abc" }),
		).toEqual({
			ok: true,
			value: {
				source: { kind: "channel", id: 2 },
				startMs: Date.parse(start),
				endMs: Date.parse(end),
				order: "asc",
				limit: 1,
				cursor: "abc",
			},
		});
		expect(parseContentQuery({ watchlistId: "1", start: "0001-01-01T00:00:00.1Z" }).ok).toBe(true);
		expect(parseContentQuery({ watchlistId: "1", end: "2026-10-14T00:00:00.12Z" }).ok).toBe(true);
	});
	test("requires exactly one canonical positive source ID", () => {
		for (const raw of [
			{},
			{ watchlistId: "1", channelId: "2" },
			...["", "0", "-1", "1.5", "1e2", "01", " 1", "9007199254740992"].flatMap((id) => [
				{ watchlistId: id },
				{ channelId: id },
			]),
		])
			expect(parseContentQuery(raw).ok).toBe(false);
	});
	test("rejects invalid dates, precision and query options", () => {
		for (const raw of [
			{ start: "" },
			{ start: "2026-02-30T00:00:00Z" },
			{ start: "2026-10-14" },
			{ start: "2026-10-14T00:00:00+00:00" },
			{ start: "2026-10-14T00:00:00.1234Z" },
			{ start: "2026-10-14T24:00:00Z" },
			{ start: "2026-10-14T00:60:00Z" },
			{ end: "2026-10-14T00:00:60Z" },
			{ start: "2026-10-15T00:00:00Z", end: "2026-10-14T00:00:00Z" },
			{ start: "2026-10-14T00:00:00Z", end: "2026-10-14T00:00:00Z" },
			{ order: "random" },
			{ limit: "0" },
			{ limit: "101" },
			{ limit: "NaN" },
			{ limit: "1.5" },
			{ cursor: "" },
			{ cursor: "x".repeat(2049) },
			{ tenant: "other" },
		])
			expect(parseContentQuery({ watchlistId: "1", ...raw }).ok, JSON.stringify(raw)).toBe(false);
	});
});
