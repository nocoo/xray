import { describe, expect, test } from "bun:test";

import {
	isUniqueError,
	parseChannelBody,
	parseGroupBody,
	parseIdParam,
	parseMemberCreateBody,
	parseMemberPatchBody,
	parseTagBody,
	parseWatchlistBody,
} from "./http.js";

describe("parseIdParam", () => {
	test("accepts positive ints and rejects invalid inputs", () => {
		expect(parseIdParam("12")).toBe(12);
		for (const bad of [undefined, "0", "-1", "x"]) expect(parseIdParam(bad)).toBeNull();
	});

	test("isUniqueError matches only UNIQUE/PK constraints and excludes FK/NOT NULL", () => {
		expect(isUniqueError(new Error("UNIQUE constraint failed: users.email"))).toBe(true);
		expect(isUniqueError(new Error("SQLITE_CONSTRAINT_UNIQUE"))).toBe(true);
		expect(isUniqueError(new Error("FOREIGN KEY constraint failed"))).toBe(false);
		expect(
			isUniqueError(new Error("NOT NULL constraint failed: watchlist_member_tags.tag_id")),
		).toBe(false);
	});
});

describe("parseWatchlistBody / parseGroupBody / parseChannelBody", () => {
	test("watchlist create/patch matrix", () => {
		for (const bad of [
			null,
			{},
			{ name: null },
			{ name: 1 },
			{ name: "x".repeat(200) },
			{ name: "   " },
			{ name: "a", description: 1 },
			{ name: "a", icon: 1 },
			{ name: "a", translateEnabled: "yes" },
		]) {
			expect(parseWatchlistBody(bad, "create").ok).toBe(false);
		}
		expect(
			parseWatchlistBody(
				{ name: "  A  ", description: "d", icon: "eye", translateEnabled: true },
				"create",
			),
		).toMatchObject({
			ok: true,
			value: { name: "A", description: "d", icon: "eye", translateEnabled: true },
		});
		expect(parseWatchlistBody({ name: "a", description: null }, "create").ok).toBe(true);
		expect(parseWatchlistBody({ name: "a", description: "  " }, "create").ok).toBe(true);
		expect(parseWatchlistBody({}, "patch").ok).toBe(false);
		for (const ok of [
			{ name: "n" },
			{ description: null },
			{ icon: "x" },
			{ translateEnabled: false },
		]) {
			expect(parseWatchlistBody(ok, "patch").ok).toBe(true);
		}
	});

	test("group and channel create/patch matrix", () => {
		expect(parseGroupBody(null, "create").ok).toBe(false);
		expect(parseGroupBody({ name: "   " }, "create").ok).toBe(false);
		expect(parseGroupBody({ name: 1 }, "create").ok).toBe(false);
		expect(parseGroupBody({ name: "g", description: null, icon: "users" }, "create").ok).toBe(true);
		expect(parseGroupBody({}, "patch").ok).toBe(false);
		for (const ok of [{ name: "g" }, { description: "d" }, { icon: "i" }]) {
			expect(parseGroupBody(ok, "patch").ok).toBe(true);
		}
		expect(parseChannelBody({ name: "c" }, "create").ok).toBe(true);
		expect(parseChannelBody({}, "patch").ok).toBe(false);
		expect(parseChannelBody({ description: null }, "patch").ok).toBe(true);
	});
});

describe("parseMember bodies & parseTagBody", () => {
	test("member create/patch matrix", () => {
		for (const bad of [
			null,
			{ handle: "a" },
			{ sourceType: "x.com" },
			{ sourceType: "x.com", handle: "   " },
			{ sourceType: "custom", handle: "h", tagIds: ["1"] },
			{ sourceType: "x.com", handle: "a", tagIds: [0] },
			{ sourceType: "x.com", handle: "a", tagIds: Array.from({ length: 51 }, (_, i) => i + 1) },
			{ sourceType: "x.com", handle: "a", displayName: 1 },
		]) {
			expect(parseMemberCreateBody(bad).ok).toBe(false);
		}
		expect(
			parseMemberCreateBody({
				sourceType: "x.com",
				handle: "Elon",
				displayName: null,
				note: null,
				externalAuthorId: null,
				tagIds: [1, 2],
			}).ok,
		).toBe(true);
		expect(parseMemberPatchBody(null).ok).toBe(false);
		expect(parseMemberPatchBody({}).ok).toBe(false);
		expect(parseMemberPatchBody({ note: 1 }).ok).toBe(false);
		for (const ok of [{ note: "n" }, { displayName: null }, { tagIds: [3] }]) {
			expect(parseMemberPatchBody(ok).ok).toBe(true);
		}
	});

	test("parseTagBody defaults color and validates fields", () => {
		const def = parseTagBody({ name: "t" });
		expect(def.ok).toBe(true);
		if (def.ok) expect(def.value.color).toContain("hsl");
		expect(parseTagBody({ name: "t", color: "  " }).ok).toBe(true);
		expect(parseTagBody({ name: "t", color: "#fff" }).ok).toBe(true);
		for (const bad of [null, { name: "   " }, { name: "t", color: 1 }]) {
			expect(parseTagBody(bad).ok).toBe(false);
		}
	});
});
