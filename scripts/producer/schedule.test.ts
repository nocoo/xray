import { describe, expect, test } from "bun:test";
import type { CanonicalItem } from "../../packages/shared/src/index.js";
import {
	buildRefreshSchedule,
	DEFAULT_MIN_GAP_MS,
	DEFAULT_SPREAD_WINDOW_MS,
	deferHandleInSchedule,
	filterItemsByWindow,
	rateLimitPauseMs,
	rebaseScheduleQueue,
	selectHandlesForEpoch,
	shuffleHandles,
} from "./schedule.ts";

function lcg(seed: number): () => number {
	let s = seed >>> 0;
	return () => {
		s = (Math.imul(1664525, s) + 1013904223) >>> 0;
		return s / 0x100000000;
	};
}

describe("buildRefreshSchedule", () => {
	test("empty and single handle", () => {
		const empty = buildRefreshSchedule({ handles: [], startMs: 1_000_000 });
		expect(empty.slots).toEqual([]);
		expect(empty.epochMs).toBe(DEFAULT_SPREAD_WINDOW_MS);

		const single = buildRefreshSchedule({
			handles: ["a"],
			startMs: 1_000_000,
			epochMs: 60_000,
			shuffle: false,
			random: () => 0.5,
		});
		expect(single.slots).toHaveLength(1);
		expect(single.slots[0]?.atMs).toBeGreaterThanOrEqual(1_000_000);
		expect(single.slots[0]?.atMs).toBeLessThanOrEqual(1_060_000);
	});

	test("48 handles fit 60min with min gap and expands epoch when needed", () => {
		const handles = Array.from({ length: 48 }, (_, i) => `h${i}`);
		const r = buildRefreshSchedule({
			handles,
			startMs: 1_700_000_000_000,
			epochMs: DEFAULT_SPREAD_WINDOW_MS,
			minGapMs: DEFAULT_MIN_GAP_MS,
			shuffle: true,
			random: lcg(42),
		});
		expect(r.slots).toHaveLength(48);
		expect(r.epochExpanded).toBe(false);
		for (let i = 1; i < r.slots.length; i++) {
			expect((r.slots[i]?.atMs ?? 0) - (r.slots[i - 1]?.atMs ?? 0)).toBeGreaterThanOrEqual(
				DEFAULT_MIN_GAP_MS,
			);
		}
		expect(new Set(r.order).size).toBe(48);

		const expanded = buildRefreshSchedule({
			handles: ["a", "b", "c"],
			startMs: 0,
			epochMs: 10_000,
			minGapMs: 10_000,
			shuffle: false,
			random: () => 0.5,
		});
		expect(expanded.epochExpanded).toBe(true);
		expect(expanded.epochMs).toBe(20_000);
		expect((expanded.slots[1]?.atMs ?? 0) - (expanded.slots[0]?.atMs ?? 0)).toBeGreaterThanOrEqual(
			10_000,
		);
	});

	test("dedupes handles, trims blanks, and handles overshoot pull-back", () => {
		const deduped = buildRefreshSchedule({
			handles: [" a ", "", "  ", "a", "b"],
			startMs: 0,
			epochMs: 60_000,
			minGapMs: 1000,
			shuffle: false,
			random: () => 0.5,
		});
		expect(deduped.order).toEqual(["a", "b"]);

		let n = 0;
		const pulled = buildRefreshSchedule({
			handles: ["a", "b", "c", "d"],
			startMs: 0,
			epochMs: 30_000,
			minGapMs: 5_000,
			maxJitterMs: 50_000,
			jitterRatio: 1,
			shuffle: false,
			random: () => (++n % 2 === 0 ? 0.99 : 0.01),
		});
		expect(pulled.slots).toHaveLength(4);
		for (let i = 1; i < pulled.slots.length; i++) {
			expect(
				(pulled.slots[i]?.atMs ?? 0) - (pulled.slots[i - 1]?.atMs ?? 0),
			).toBeGreaterThanOrEqual(5_000);
		}
	});
});

describe("rateLimitPauseMs / defer / select / rebase / shuffle", () => {
	test("rateLimitPauseMs respects band, remaining epoch, and expired epoch", () => {
		expect(
			rateLimitPauseMs({
				nowMs: 0,
				epochEndMs: 600_000,
				minMs: 100_000,
				maxMs: 200_000,
				random: () => 0.5,
			}),
		).toBe(150_000);
		expect(
			rateLimitPauseMs({
				nowMs: 550_000,
				epochEndMs: 600_000,
				minMs: 120_000,
				maxMs: 300_000,
				random: () => 0,
			}),
		).toBe(50_000);
		expect(rateLimitPauseMs({ nowMs: 1_000_000, epochEndMs: 500_000, random: () => 0.5 })).toBe(0);
		expect(rateLimitPauseMs({ nowMs: 0, epochEndMs: 10_000_000, random: () => 0 })).toBe(120_000);
	});

	test("deferHandleInSchedule reinserts around collisions and drops past epoch end", () => {
		const placed = deferHandleInSchedule({
			remaining: [
				{ handle: "b", atMs: 160_000, index: 0 },
				{ handle: "c", atMs: 300_000, index: 1 },
			],
			handle: "a",
			notBeforeMs: 155_000,
			minGapMs: 12_000,
			epochEndMs: 400_000,
		});
		expect(placed.find((s) => s.handle === "a")?.atMs).toBeGreaterThanOrEqual(172_000);

		const dropped = deferHandleInSchedule({
			remaining: [{ handle: "b", atMs: 100, index: 0 }],
			handle: "a",
			notBeforeMs: 999_999,
			minGapMs: 12_000,
			epochEndMs: 500_000,
		});
		expect(dropped.map((s) => s.handle)).toEqual(["b"]);
	});

	test("selectHandlesForEpoch filters fresh successes and ignores prototype keys", () => {
		expect(selectHandlesForEpoch({ allHandles: [" a ", ""], mode: "full" })).toEqual(["a"]);
		const now = 1_000_000;
		const got = selectHandlesForEpoch({
			allHandles: ["a", "b", "c", "constructor", "toString"],
			mode: "incremental",
			nowMs: now,
			maxAgeMs: 100_000,
			lastSuccessMs: { a: now - 10_000, b: now - 200_000 },
		});
		expect(got.sort()).toEqual(["b", "c", "constructor", "toString"]);
	});

	test("rebaseScheduleQueue enforces minGap and drops past epoch end", () => {
		expect(rebaseScheduleQueue({ queue: [], nowMs: 0, minGapMs: 1000, epochEndMs: 1000 })).toEqual({
			queue: [],
			dropped: [],
		});
		const rebased = rebaseScheduleQueue({
			queue: [
				{ handle: "a", atMs: 100, index: 0 },
				{ handle: "b", atMs: 200, index: 1 },
			],
			nowMs: 50_000,
			minGapMs: 10_000,
			epochEndMs: 55_000,
		});
		expect(rebased.queue.map((s) => s.handle)).toEqual(["a"]);
		expect(rebased.dropped).toEqual(["b"]);
	});

	test("shuffleHandles returns permutation copy", () => {
		const h = ["a", "b", "c", "d"];
		const s = shuffleHandles(h, lcg(7));
		expect([...s].sort()).toEqual([...h].sort());
		expect(s).not.toBe(h);
	});
});

describe("filterItemsByWindow", () => {
	const item = (created_at: string, id = "1"): CanonicalItem => ({
		source_type: "custom",
		external_id: id,
		created_at,
		body: { kind: "custom", text: "t" },
	});

	test("drops future skew, expired items, and invalid dates", () => {
		const now = Date.parse("2026-08-10T12:00:00.000Z");
		const r = filterItemsByWindow(
			[
				item("2026-08-10T11:00:00.000Z"),
				item("2026-08-01T12:00:00.000Z"),
				item("2026-08-10T12:10:00.000Z"),
				item("bad"),
			],
			24,
			now,
		);
		expect(r.kept).toHaveLength(1);
		expect(r.dropped).toBe(3);
	});
});
