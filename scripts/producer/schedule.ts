import { type CanonicalItem, FUTURE_SKEW_MS } from "../../packages/shared/src/index.js";

export const DEFAULT_SPREAD_WINDOW_MS = 60 * 60_000;
export const DEFAULT_MIN_GAP_MS = 12_000;
export const DEFAULT_MAX_JITTER_MS = 20_000;
export const DEFAULT_JITTER_RATIO = 0.3;
export const DEFAULT_429_PAUSE_MIN_MS = 120_000;
export const DEFAULT_429_PAUSE_MAX_MS = 300_000;

export type ScheduleSlot = {
	handle: string;
	atMs: number;
	index: number;
};

export type BuildRefreshScheduleInput = {
	handles: string[];
	startMs: number;
	epochMs?: number;
	minGapMs?: number;
	jitterRatio?: number;
	maxJitterMs?: number;
	shuffle?: boolean;
	random?: () => number;
};

export type BuildRefreshScheduleResult = {
	slots: ScheduleSlot[];
	epochMs: number;
	minGapMs: number;
	idealSlotMs: number;
	epochExpanded: boolean;
	order: string[];
};

function atIndex(arr: number[], i: number): number {
	const v = arr[i];
	if (v === undefined) throw new Error(`schedule index ${i} out of range`);
	return v;
}

export function shuffleHandles(handles: string[], random: () => number = Math.random): string[] {
	const a = handles.slice();
	for (let i = a.length - 1; i > 0; i--) {
		const j = Math.floor(random() * (i + 1));
		const ti = a[i];
		const tj = a[j];
		if (ti !== undefined && tj !== undefined) {
			a[i] = tj;
			a[j] = ti;
		}
	}
	return a;
}

export function buildRefreshSchedule(input: BuildRefreshScheduleInput): BuildRefreshScheduleResult {
	const epochMsIn = Math.max(1, Math.floor(input.epochMs ?? DEFAULT_SPREAD_WINDOW_MS));
	const minGapMs = Math.max(0, Math.floor(input.minGapMs ?? DEFAULT_MIN_GAP_MS));
	const jitterRatio = input.jitterRatio ?? DEFAULT_JITTER_RATIO;
	const maxJitterMs = Math.max(0, Math.floor(input.maxJitterMs ?? DEFAULT_MAX_JITTER_MS));
	const random = input.random ?? Math.random;

	const unique = [...new Set(input.handles.map((h) => h.trim()).filter(Boolean))];
	const order = input.shuffle !== false ? shuffleHandles(unique, random) : unique;
	const n = order.length;

	if (n === 0) {
		return {
			slots: [],
			epochMs: epochMsIn,
			minGapMs,
			idealSlotMs: epochMsIn,
			epochExpanded: false,
			order: [],
		};
	}

	const minEpoch = n <= 1 ? epochMsIn : (n - 1) * minGapMs;
	const epochExpanded = minEpoch > epochMsIn;
	const epochMs = epochExpanded ? minEpoch : epochMsIn;
	const idealSlotMs = n <= 1 ? epochMs : epochMs / n;

	const rawTimes: number[] = [];
	for (let i = 0; i < n; i++) {
		const base = input.startMs + i * idealSlotMs;
		const jitterAmp = Math.min(maxJitterMs, idealSlotMs * jitterRatio);
		const jitter = n === 1 ? 0 : (random() * 2 - 1) * jitterAmp;
		rawTimes.push(base + jitter);
	}
	rawTimes.sort((a, b) => a - b);

	const endMs = input.startMs + epochMs;
	const at: number[] = [];
	for (let i = 0; i < n; i++) {
		let t = atIndex(rawTimes, i);
		t =
			i === 0
				? Math.max(input.startMs, Math.min(t, endMs))
				: Math.max(t, atIndex(at, i - 1) + minGapMs);
		at.push(t);
	}

	if (n > 1 && atIndex(at, n - 1) > endMs) {
		for (let i = 0; i < n; i++) at[i] = input.startMs + i * minGapMs;
	}

	return {
		slots: order.map((handle, index) => ({ handle, atMs: Math.round(atIndex(at, index)), index })),
		epochMs,
		minGapMs,
		idealSlotMs,
		epochExpanded,
		order,
	};
}

export function rateLimitPauseMs(input: {
	nowMs: number;
	epochEndMs: number;
	minMs?: number;
	maxMs?: number;
	random?: () => number;
}): number {
	const random = input.random ?? Math.random;
	const minMs = input.minMs ?? DEFAULT_429_PAUSE_MIN_MS;
	const maxMs = Math.max(minMs, input.maxMs ?? DEFAULT_429_PAUSE_MAX_MS);
	const remaining = input.epochEndMs - input.nowMs;
	if (remaining <= 0) return 0;
	return Math.round(Math.min(minMs + random() * (maxMs - minMs), remaining));
}

export function deferHandleInSchedule(input: {
	remaining: ScheduleSlot[];
	handle: string;
	notBeforeMs: number;
	minGapMs: number;
	epochEndMs: number;
}): ScheduleSlot[] {
	const minGap = Math.max(0, input.minGapMs);
	const rest = input.remaining.filter((s) => s.handle !== input.handle);
	let at = input.notBeforeMs;
	for (const s of rest) {
		if (s.atMs < at + minGap && s.atMs + minGap > at) {
			at = Math.max(at, s.atMs + minGap);
		}
	}
	if (at > input.epochEndMs) return rest;
	const next = [...rest, { handle: input.handle, atMs: Math.round(at), index: -1 }];
	next.sort((a, b) => a.atMs - b.atMs || a.handle.localeCompare(b.handle));
	return next.map((s, index) => ({ ...s, index }));
}

export function selectHandlesForEpoch(input: {
	allHandles: string[];
	mode: "full" | "incremental";
	lastSuccessMs?: Record<string, number>;
	maxAgeMs?: number;
	nowMs?: number;
}): string[] {
	const all = [...new Set(input.allHandles.map((h) => h.trim()).filter(Boolean))];
	if (input.mode === "full") return all;
	const now = input.nowMs ?? Date.now();
	const maxAge = input.maxAgeMs ?? 55 * 60_000;
	const last = input.lastSuccessMs ?? Object.create(null);
	return all.filter((h) => {
		if (!Object.hasOwn(last, h)) return true;
		const t = last[h];
		return typeof t !== "number" || !Number.isFinite(t) || now - t >= maxAge;
	});
}

export function rebaseScheduleQueue(input: {
	queue: ScheduleSlot[];
	nowMs: number;
	minGapMs: number;
	epochEndMs: number;
}): { queue: ScheduleSlot[]; dropped: string[] } {
	const minGap = Math.max(0, input.minGapMs);
	if (!input.queue.length) return { queue: [], dropped: [] };
	const out: ScheduleSlot[] = [];
	const dropped: string[] = [];
	let prevAt = input.nowMs - minGap;
	for (const s of input.queue) {
		const at = Math.max(s.atMs, prevAt + minGap, input.nowMs);
		if (at > input.epochEndMs) {
			dropped.push(s.handle);
			continue;
		}
		out.push({ handle: s.handle, atMs: Math.round(at), index: -1 });
		prevAt = at;
	}
	return { queue: out.map((s, index) => ({ ...s, index })), dropped };
}

export function filterItemsByWindow(
	items: CanonicalItem[],
	windowHours: number,
	nowMs: number = Date.now(),
): { kept: CanonicalItem[]; dropped: number } {
	const windowMs = windowHours * 3600_000;
	const kept: CanonicalItem[] = [];
	let dropped = 0;
	for (const it of items) {
		const ms = Date.parse(it.created_at);
		if (!Number.isFinite(ms) || ms > nowMs + FUTURE_SKEW_MS || nowMs - ms > windowMs) {
			dropped += 1;
			continue;
		}
		kept.push(it);
	}
	return { kept, dropped };
}
