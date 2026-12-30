import { describe, expect, test } from "bun:test";

import {
	findUnknownKey,
	isHttpsUrl,
	isRecord,
	isSafeNonNegativeInt,
	isSafePositiveInt,
	parseOptionalBoundedText,
} from "./validate.js";

describe("shared validate helpers", () => {
	test("isRecord accepts plain objects and rejects primitives, null, and arrays", () => {
		expect(isRecord({})).toBe(true);
		expect(isRecord({ a: 1 })).toBe(true);
		expect(isRecord(null)).toBe(false);
		expect(isRecord(undefined)).toBe(false);
		expect(isRecord([])).toBe(false);
		expect(isRecord("x")).toBe(false);
	});

	test("findUnknownKey checks against arrays and Sets", () => {
		expect(findUnknownKey({ a: 1, b: 2 }, ["a", "b"])).toBeNull();
		expect(findUnknownKey({ a: 1, c: 3 }, ["a", "b"])).toBe("c");
		expect(findUnknownKey({ "": 0, other: 1, a: 1 }, ["a"])).toBe("");
		expect(findUnknownKey({ a: 1 }, new Set(["a"]))).toBeNull();
		expect(findUnknownKey({ a: 1, x: 2 }, new Set(["a"]))).toBe("x");
		expect(findUnknownKey({ "": 0, extra: 2, a: 1 }, new Set(["a"]))).toBe("");
	});

	test("integer and https URL predicates validate bounds strictly", () => {
		expect(isSafePositiveInt(1)).toBe(true);
		expect(isSafePositiveInt(0)).toBe(false);
		expect(isSafePositiveInt(-1)).toBe(false);
		expect(isSafePositiveInt(1.5)).toBe(false);
		expect(isSafePositiveInt("1")).toBe(false);

		expect(isSafeNonNegativeInt(0)).toBe(true);
		expect(isSafeNonNegativeInt(5)).toBe(true);
		expect(isSafeNonNegativeInt(-1)).toBe(false);

		expect(isHttpsUrl("https://example.com/a")).toBe(true);
		expect(isHttpsUrl("http://example.com/a")).toBe(false);
		expect(isHttpsUrl("not-a-url")).toBe(false);
	});

	test("parseOptionalBoundedText trims, collapses empty to null, and enforces max length", () => {
		expect(parseOptionalBoundedText(undefined, "f", 10)).toEqual({ ok: true, value: null });
		expect(parseOptionalBoundedText(null, "f", 10)).toEqual({ ok: true, value: null });
		expect(parseOptionalBoundedText("   ", "f", 10)).toEqual({ ok: true, value: null });
		expect(parseOptionalBoundedText("  ok  ", "f", 10)).toEqual({ ok: true, value: "ok" });
		expect(parseOptionalBoundedText(123, "f", 10)).toEqual({
			ok: false,
			error: "f must be string or null",
		});
		expect(parseOptionalBoundedText("x".repeat(11), "f", 10)).toEqual({
			ok: false,
			error: "f exceeds 10 chars",
		});
	});
});
