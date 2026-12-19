import { describe, expect, test } from "bun:test";

import { normalizeHandle } from "./handle.js";

describe("normalizeHandle", () => {
	test("strips at and lowercases", () => {
		expect(normalizeHandle("  @KarPathy ")).toBe("karpathy");
		expect(normalizeHandle("Hermes-Agent")).toBe("hermes-agent");
	});
});
