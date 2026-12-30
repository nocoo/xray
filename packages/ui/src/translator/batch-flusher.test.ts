import { afterEach, describe, expect, test, vi } from "bun:test";

import {
	type ItemTranslationWriteInput,
	type NormalizedTranslationWriteItem,
	TRANSLATIONS_BODY_MAX_BYTES,
} from "@xray/shared";

import {
	acquireSharedFlusher,
	createTranslationFlusher,
	flusherScopeKey,
	getPageKeepaliveInFlightBytes,
	getSharedFlusherRegistrySizeForTest,
	resetPageKeepaliveBudgetForTest,
	resetSharedFlusherRegistryForTest,
	utf8ByteLength,
} from "./batch-flusher";
import { createPendingStore } from "./pending-store";
import type { FlusherEvent, StorageLike } from "./types";

function makeMemoryStorage(): StorageLike & { map: Map<string, string> } {
	const map = new Map<string, string>();
	return {
		map,
		get length() {
			return map.size;
		},
		key(index: number) {
			return [...map.keys()][index] ?? null;
		},
		getItem(k: string) {
			return map.get(k) ?? null;
		},
		setItem(k: string, v: string) {
			map.set(k, v);
		},
		removeItem(k: string) {
			map.delete(k);
		},
	};
}

function deferred<T>() {
	let resolve!: (v: T) => void;
	let reject!: (e: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

function rec(
	id: number,
	mutationId: string,
	overrides: Partial<NormalizedTranslationWriteItem> = {},
): NormalizedTranslationWriteItem {
	return {
		id,
		mutationId,
		mode: "initial",
		contentVersion: 1,
		baseTranslationVersion: 0,
		translatedText: `译文-${id}-${mutationId}`,
		quotedTranslatedText: null,
		summaryText: null,
		...overrides,
	};
}

class HttpError extends Error {
	constructor(
		readonly status: number,
		message: string,
	) {
		super(message);
	}
}

afterEach(() => {
	resetPageKeepaliveBudgetForTest();
	resetSharedFlusherRegistryForTest();
});

describe("translator/batch-flusher", () => {
	test("drains 25 items in strictly serial 10 + 10 + 5 batches (maxInFlight === 1)", async () => {
		const batchSizes: number[] = [];
		let inFlight = 0;
		let maxInFlight = 0;

		const flusher = createTranslationFlusher({
			debounceMs: 20,
			putBatch: async (items) => {
				inFlight++;
				maxInFlight = Math.max(maxInFlight, inFlight);
				batchSizes.push(items.length);
				await Promise.resolve();
				inFlight--;
				return {
					updated: items.map((it) => ({
						id: it.id,
						translationVersion: it.baseTranslationVersion + 1,
					})),
					rejectedIds: [],
				};
			},
		});

		for (let i = 1; i <= 25; i++) {
			flusher.enqueue(rec(i, `m-${i}`));
		}
		const res = await flusher.flush();
		expect(maxInFlight).toBe(1);
		expect(batchSizes).toEqual([10, 10, 5]);
		expect(res.confirmedIds).toHaveLength(25);
		expect(res.pendingIds).toEqual([]);
	});

	test("splits CJK/emoji batches by UTF-8 byte budget and rejects >512 KiB single item", async () => {
		const calls: ItemTranslationWriteInput[][] = [];
		const events: FlusherEvent[] = [];
		const flusher = createTranslationFlusher({
			normalMaxBytes: 1_000,
			debounceMs: 10,
			putBatch: async (items) => {
				calls.push(items);
				return {
					updated: items.map((it) => ({ id: it.id, translationVersion: 1 })),
					rejectedIds: [],
				};
			},
		});
		flusher.subscribe((e) => events.push(e));

		// Each CJK char is 3 UTF-8 bytes -> ~600 bytes per item, so 2 items exceed 1000-byte normalMaxBytes
		flusher.enqueue(rec(1, "m1", { translatedText: "汉🚀".repeat(80) }));
		flusher.enqueue(rec(2, "m2", { translatedText: "字🎯".repeat(80) }));
		// Single item exceeding 512 KiB server cap fails permanently without calling network
		flusher.enqueue(
			rec(3, "m3", {
				translatedText: "中".repeat(Math.ceil((TRANSLATIONS_BODY_MAX_BYTES + 200) / 3)),
			}),
		);

		const res = await flusher.flush();
		expect(calls.map((c) => c.map((x) => x.id))).toEqual([[1], [2]]);
		expect(res.confirmedIds).toEqual([1, 2]);
		expect(res.failedIds).toEqual([3]);
		expect(events.some((e) => e.type === "error" && e.status === 413 && e.permanent)).toBe(true);
	});

	test("O(B) incremental wire byte packing matches exact JSON UTF-8 size across ASCII, escapes, CJK, and emoji", async () => {
		const r1 = rec(1, "b1", {
			translatedText: 'ASCII "quoted"\nline\\path 中文 🚀',
			quotedTranslatedText: "引文🔥",
		});
		const r2 = rec(2, "b2", {
			translatedText: "Second \t entry 汉字 🎯",
			summaryText: "摘要\n总结",
		});
		const wirePair = [
			{
				id: r1.id,
				mutationId: r1.mutationId,
				mode: r1.mode,
				contentVersion: r1.contentVersion,
				baseTranslationVersion: r1.baseTranslationVersion,
				translatedText: r1.translatedText,
				quotedTranslatedText: r1.quotedTranslatedText,
				summaryText: r1.summaryText,
			},
			{
				id: r2.id,
				mutationId: r2.mutationId,
				mode: r2.mode,
				contentVersion: r2.contentVersion,
				baseTranslationVersion: r2.baseTranslationVersion,
				translatedText: r2.translatedText,
				quotedTranslatedText: r2.quotedTranslatedText,
				summaryText: r2.summaryText,
			},
		];
		const exactPairBytes = utf8ByteLength(JSON.stringify({ items: wirePair }));

		// Exact budget packs both items into one batch
		const exactBatches: number[][] = [];
		const fExact = createTranslationFlusher({
			normalMaxBytes: exactPairBytes,
			debounceMs: 5,
			putBatch: async (items) => {
				exactBatches.push(items.map((i) => i.id));
				return {
					updated: items.map((i) => ({ id: i.id, translationVersion: 1 })),
					rejectedIds: [],
				};
			},
		});
		fExact.enqueue(r1);
		fExact.enqueue(r2);
		await fExact.flush();
		expect(exactBatches).toEqual([[1, 2]]);

		// Exact budget - 1 byte splits into two single-item batches
		const splitBatches: number[][] = [];
		const fSplit = createTranslationFlusher({
			normalMaxBytes: exactPairBytes - 1,
			debounceMs: 5,
			putBatch: async (items) => {
				splitBatches.push(items.map((i) => i.id));
				return {
					updated: items.map((i) => ({ id: i.id, translationVersion: 1 })),
					rejectedIds: [],
				};
			},
		});
		fSplit.enqueue(r1);
		fSplit.enqueue(r2);
		await fSplit.flush();
		expect(splitBatches).toEqual([[1], [2]]);

		// Keepalive budget tracks the exact wire byte count too
		const kaDeferred = deferred<{
			updated: Array<{ id: number; translationVersion: number }>;
			rejectedIds: number[];
		}>();
		const fKa = createTranslationFlusher({
			debounceMs: 60_000,
			keepaliveBudgetBytes: exactPairBytes,
			putBatch: async () => kaDeferred.promise,
		});
		fKa.enqueue(r1);
		fKa.enqueue(r2);
		expect(fKa.flushKeepalive()).toBe(2);
		expect(getPageKeepaliveInFlightBytes()).toBe(exactPairBytes);
		kaDeferred.resolve({
			updated: [
				{ id: 1, translationVersion: 1 },
				{ id: 2, translationVersion: 1 },
			],
			rejectedIds: [],
		});
		await vi.waitFor(() => expect(getPageKeepaliveInFlightBytes()).toBe(0));
	});

	test("triple consecutive re-translate inherits parentMutationId and deletes superseded persisted key", async () => {
		const storage = makeMemoryStorage();
		const sent: ItemTranslationWriteInput[] = [];
		const firstCall = deferred<{
			updated: Array<{ id: number; translationVersion: number }>;
			rejectedIds: number[];
		}>();

		const flusher = createTranslationFlusher({
			storage,
			dbScope: "hosted",
			userId: "u1",
			watchlistId: 1,
			debounceMs: 10,
			putBatch: async (items) => {
				sent.push(...items);
				if (items[0]?.mutationId === "mut-a") return firstCall.promise;
				return {
					updated: items.map((it) => ({
						id: it.id,
						translationVersion: it.baseTranslationVersion + 1,
					})),
					rejectedIds: [],
				};
			},
		});

		flusher.enqueue(rec(7, "mut-a", { mode: "force", baseTranslationVersion: 3 }));
		const flushA = flusher.flush();
		await Promise.resolve();
		expect(sent.map((x) => x.mutationId)).toEqual(["mut-a"]);

		// While A is inFlight: B enters queued (parent=A), gets persisted, then C replaces B inheriting parent=A!
		flusher.enqueue(rec(7, "mut-b", { mode: "force", baseTranslationVersion: 3 }));
		flusher.flushKeepalive(); // persists A and B, does NOT compete with in-flight A
		expect([...storage.map.keys()].some((k) => k.endsWith("mut-b"))).toBe(true);

		flusher.enqueue(rec(7, "mut-c", { mode: "force", baseTranslationVersion: 3 }));
		expect([...storage.map.keys()].some((k) => k.endsWith("mut-b"))).toBe(false);
		expect([...storage.map.keys()].some((k) => k.endsWith("mut-c"))).toBe(true);

		// A confirms v4 -> C must inherit v4 (not stuck on removed B!) and commit v5
		firstCall.resolve({ updated: [{ id: 7, translationVersion: 4 }], rejectedIds: [] });
		await flushA;
		const res = await flusher.flush();

		expect(sent.map((x) => [x.mutationId, x.baseTranslationVersion])).toEqual([
			["mut-a", 3],
			["mut-c", 4],
		]);
		expect(res.pendingIds).toEqual([]);
		expect(storage.map.size).toBe(0);
	});

	test("quote_only merges into unsent initial/force in queued, or chains behind in-flight body", async () => {
		const sent: ItemTranslationWriteInput[] = [];
		const firstCall = deferred<{
			updated: Array<{ id: number; translationVersion: number }>;
			rejectedIds: number[];
		}>();
		let idSeq = 0;

		const flusher = createTranslationFlusher({
			debounceMs: 500,
			createMutationId: () => `merged-${++idSeq}`,
			putBatch: async (items) => {
				sent.push(...items);
				if (items[0]?.id === 2 && items[0]?.mode === "initial") return firstCall.promise;
				return {
					updated: items.map((it) => ({
						id: it.id,
						translationVersion: it.baseTranslationVersion + 1,
					})),
					rejectedIds: [],
				};
			},
		});

		// Case 1: unsent initial in queued -> quote_only merges into initial (no separate quote_only sent!)
		const eventsOrder: string[] = [];
		const initialId = flusher.enqueue(
			rec(1, "init-1", { mode: "initial", translatedText: "正文1" }),
			{ onEnqueued: (eff) => eventsOrder.push(`enq:${eff.mutationId}:${eff.mode}`) },
		);
		expect(initialId).toBe("init-1");
		const mergedSnapshots: NormalizedTranslationWriteItem[] = [];
		const mergedId = flusher.enqueue(
			rec(1, "quote-1", {
				mode: "quote_only",
				translatedText: null,
				quotedTranslatedText: "引文1",
			}),
			{
				onEnqueued: (eff) => {
					eventsOrder.push(`enq:${eff.mutationId}:${eff.mode}`);
					mergedSnapshots.push(eff);
				},
			},
		);
		expect(mergedId).toBe("merged-1");
		expect(mergedSnapshots).toEqual([
			expect.objectContaining({
				id: 1,
				mutationId: "merged-1",
				mode: "initial",
				translatedText: "正文1",
				quotedTranslatedText: "引文1",
			}),
		]);
		expect(eventsOrder).toEqual(["enq:init-1:initial", "enq:merged-1:initial"]);
		expect(sent).toHaveLength(0);
		await flusher.flush();
		expect(sent).toHaveLength(1);
		expect(sent[0]).toMatchObject({
			id: 1,
			mutationId: "merged-1",
			mode: "initial",
			translatedText: "正文1",
			quotedTranslatedText: "引文1",
		});

		// Case 2: initial is already inFlight -> quote_only chains with parentMutationId and advances base 0 -> 1
		sent.length = 0;
		flusher.enqueue(rec(2, "init-2", { mode: "initial", translatedText: "正文2" }));
		const p = flusher.flush();
		await Promise.resolve();
		flusher.enqueue(
			rec(2, "quote-2", {
				mode: "quote_only",
				translatedText: null,
				quotedTranslatedText: "引文2",
				baseTranslationVersion: 0,
			}),
		);
		firstCall.resolve({ updated: [{ id: 2, translationVersion: 1 }], rejectedIds: [] });
		await p;
		await flusher.flush();
		expect(sent.map((x) => [x.mode, x.baseTranslationVersion, x.quotedTranslatedText])).toEqual([
			["initial", 0, null],
			["quote_only", 1, "引文2"],
		]);
	});

	test("parent A lost response retries independently while child B waits, then advances B on idempotent ACK", async () => {
		const calls: Array<{ id: number; mutationId: string; base: number }> = [];
		let aAttempts = 0;
		const firstCall = deferred<never>();

		const flusher = createTranslationFlusher({
			debounceMs: 5,
			backoffMs: [10, 20],
			putBatch: async (items) => {
				for (const it of items) {
					calls.push({ id: it.id, mutationId: it.mutationId, base: it.baseTranslationVersion });
				}
				const first = items[0];
				if (first?.mutationId === "m-a") {
					aAttempts++;
					if (aAttempts === 1) return firstCall.promise;
					// Retry hits idempotent D1 match and returns committed v4
					return { updated: [{ id: 9, translationVersion: 4 }], rejectedIds: [] };
				}
				return {
					updated: items.map((it) => ({
						id: it.id,
						translationVersion: it.baseTranslationVersion + 1,
					})),
					rejectedIds: [],
				};
			},
		});

		flusher.enqueue(rec(9, "m-a", { mode: "force", baseTranslationVersion: 3 }));
		const p = flusher.flush({ waitForBackoff: true });
		await Promise.resolve();
		// B queues while A is in flight
		flusher.enqueue(rec(9, "m-b", { mode: "force", baseTranslationVersion: 3 }));
		// Simulate network drop after D1 committed A
		firstCall.reject(new HttpError(0, "Network lost"));

		const res = await p;
		expect(res.confirmedIds).toEqual([9]);
		expect(calls).toEqual([
			{ id: 9, mutationId: "m-a", base: 3 },
			{ id: 9, mutationId: "m-a", base: 3 },
			{ id: 9, mutationId: "m-b", base: 4 },
		]);
	});

	test("crash-safe reload recovery: (1) A lost response + B pending reload, (2) reload right after A ACK before B sends", async () => {
		const storage = makeMemoryStorage();

		// Scenario 1: A inFlight, B queued(parent=A), page unloads via flushKeepalive -> reload restores A -> B
		const f1 = createTranslationFlusher({
			storage,
			dbScope: "hosted",
			userId: "u1",
			watchlistId: 3,
			debounceMs: 500,
			putBatch: () => new Promise(() => {}), // hangs simulating unload mid-PUT
		});
		f1.enqueue(rec(11, "m-a", { mode: "force", baseTranslationVersion: 3 }));
		void f1.flush();
		await Promise.resolve();
		f1.enqueue(rec(11, "m-b", { mode: "force", baseTranslationVersion: 3 }));
		// Persists BOTH A and B with B.parentMutationId = m-a; does not spawn competing keepalive while normal PUT in flight
		expect(f1.flushKeepalive()).toBe(0);

		const replayCalls: Array<[string, number]> = [];
		const f2 = createTranslationFlusher({
			storage,
			dbScope: "hosted",
			userId: "u1",
			watchlistId: 3,
			debounceMs: 5,
			putBatch: async (items) => {
				for (const it of items) replayCalls.push([it.mutationId, it.baseTranslationVersion]);
				return {
					updated: items.map((it) => ({
						id: it.id,
						translationVersion: it.baseTranslationVersion + 1,
					})),
					rejectedIds: [],
				};
			},
		});
		expect(f2.recoverPendingOnce()).toBe(2);
		expect(f2.recoverPendingOnce()).toBe(0); // idempotent!
		await f2.flush();
		expect(replayCalls).toEqual([
			["m-a", 3],
			["m-b", 4],
		]);
		expect(storage.map.size).toBe(0);

		// Scenario 2: A confirms v4 (updates persisted B to base=4, parent=null BEFORE deleting A), then reload before B sends!
		const dA = deferred<{
			updated: Array<{ id: number; translationVersion: number }>;
			rejectedIds: number[];
		}>();
		const dB = deferred<{
			updated: Array<{ id: number; translationVersion: number }>;
			rejectedIds: number[];
		}>();
		const f3 = createTranslationFlusher({
			storage,
			dbScope: "hosted",
			userId: "u1",
			watchlistId: 4,
			debounceMs: 500,
			putBatch: async (items) => {
				if (items[0]?.mutationId === "m-p") return dA.promise;
				return dB.promise;
			},
		});
		f3.enqueue(rec(12, "m-p", { mode: "force", baseTranslationVersion: 3 }));
		void f3.flush();
		await Promise.resolve();
		f3.enqueue(rec(12, "m-c", { mode: "force", baseTranslationVersion: 3 }));
		f3.flushKeepalive(); // persists both m-p and m-c

		// A confirms v4; B starts sending (hangs on dB simulating reload before B completes)
		dA.resolve({ updated: [{ id: 12, translationVersion: 4 }], rejectedIds: [] });
		await Promise.resolve();
		await Promise.resolve();

		const persistedAfterAck = createPendingStore({
			storage,
			dbScope: "hosted",
			userId: "u1",
			watchlistId: 4,
		}).loadAll();
		expect(persistedAfterAck).toHaveLength(1);
		expect(persistedAfterAck[0]).toMatchObject({
			mutationId: "m-c",
			parentMutationId: null,
			record: { id: 12, baseTranslationVersion: 4 },
		});

		// Reload restores B directly at base=4 and commits v5!
		const postReloadCalls: Array<[string, number]> = [];
		const f4 = createTranslationFlusher({
			storage,
			dbScope: "hosted",
			userId: "u1",
			watchlistId: 4,
			putBatch: async (items) => {
				for (const it of items) postReloadCalls.push([it.mutationId, it.baseTranslationVersion]);
				return { updated: [{ id: 12, translationVersion: 5 }], rejectedIds: [] };
			},
		});
		expect(f4.recoverPendingOnce()).toBe(1);
		await f4.flush();
		expect(postReloadCalls).toEqual([["m-c", 4]]);
	});

	test("parent ACK during child LLM generation (lease B -> ACK A -> enqueue B) advances B strictly by dependsOnMutationId", async () => {
		const sent: Array<[string, string, number]> = [];
		const flusher = createTranslationFlusher({
			debounceMs: 5,
			putBatch: async (items) => {
				for (const it of items) sent.push([it.mutationId, it.mode, it.baseTranslationVersion]);
				return {
					updated: items.map((it) => ({
						id: it.id,
						translationVersion: it.baseTranslationVersion + 1,
					})),
					rejectedIds: [],
				};
			},
		});

		flusher.enqueue(rec(20, "m-a", { mode: "initial", baseTranslationVersion: 0 }));
		const depA = flusher.getLatestMutationId(20);
		expect(depA).toBe("m-a");

		// A confirms v1 while B is still in LLM (flusher lanes become empty)
		await flusher.flush();
		expect(flusher.getLatestMutationId(20)).toBeNull();

		// B (quote_only) finishes LLM with base=0 + dependsOnMutationId="m-a" -> advances to base=1!
		flusher.enqueue(
			rec(20, "m-q", {
				mode: "quote_only",
				translatedText: null,
				quotedTranslatedText: "引文",
				baseTranslationVersion: 0,
			}),
			{ dependsOnMutationId: depA },
		);
		await flusher.flush();

		// Independent stale record WITHOUT matching dependsOnMutationId keeps its original base=0 (no blind Math.max!)
		flusher.enqueue(rec(20, "m-stale", { mode: "force", baseTranslationVersion: 0 }));
		await flusher.flush();

		expect(sent).toEqual([
			["m-a", "initial", 0],
			["m-q", "quote_only", 1],
			["m-stale", "force", 0],
		]);
	});

	test("shared keepalive budget across two flushers and deduplicated hidden -> pagehide -> dispose", async () => {
		const storage = makeMemoryStorage();
		const ka1 = deferred<{
			updated: Array<{ id: number; translationVersion: number }>;
			rejectedIds: number[];
		}>();
		const ka2Calls: ItemTranslationWriteInput[][] = [];

		const flusher1 = createTranslationFlusher({
			storage,
			dbScope: "hosted",
			userId: "u1",
			watchlistId: 1,
			debounceMs: 60_000,
			keepaliveBudgetBytes: 500,
			putBatch: async () => ka1.promise,
		});
		const flusher2 = createTranslationFlusher({
			storage,
			dbScope: "hosted",
			userId: "u1",
			watchlistId: 2,
			debounceMs: 60_000,
			keepaliveBudgetBytes: 500,
			putBatch: async (items) => {
				ka2Calls.push(items);
				return {
					updated: items.map((i) => ({ id: i.id, translationVersion: 1 })),
					rejectedIds: [],
				};
			},
		});

		flusher1.enqueue(rec(1, "k1", { translatedText: "a".repeat(220) }));
		flusher2.enqueue(rec(2, "k2", { translatedText: "b".repeat(220) }));

		// First keepalive consumes ~340B of 500B shared page budget; duplicate unload events send 0
		expect(flusher1.flushKeepalive()).toBe(1);
		expect(flusher1.flushKeepalive()).toBe(0);
		expect(getPageKeepaliveInFlightBytes()).toBeGreaterThan(250);

		// Second watchlist cannot exceed shared 500B page budget, so its record stays safely persisted in pending-store!
		expect(flusher2.flushKeepalive()).toBe(0);
		expect(ka2Calls).toHaveLength(0);
		expect([...storage.map.keys()].some((k) => k.endsWith("k2"))).toBe(true);

		ka1.resolve({ updated: [{ id: 1, translationVersion: 1 }], rejectedIds: [] });
		await vi.waitFor(() => expect(getPageKeepaliveInFlightBytes()).toBe(0));
		expect(flusher2.flushKeepalive()).toBe(1);
		await vi.waitFor(() => expect(ka2Calls).toHaveLength(1));
	});

	test("HTTP classification (400 unlinks full child, 401/conflict fails child), retry exhaustion, backoff & shared registry GC", async () => {
		const events: FlusherEvent[] = [];
		const calls: string[] = [];
		let nowMs = 1_000;

		const flusher = createTranslationFlusher({
			debounceMs: 5,
			maxWaitMs: 20,
			maxRetries: 1,
			backoffMs: [100],
			now: () => nowMs,
			putBatch: async (items) => {
				for (const i of items) calls.push(i.mutationId);
				const first = items[0];
				if (first?.mutationId === "bad-400") throw new HttpError(400, "bad payload");
				if (first?.mutationId === "bad-401") throw new HttpError(401, "unauth");
				if (first?.mutationId === "conflict-1") return { updated: [], rejectedIds: [first.id] };
				if (first?.mutationId === "retry-500") throw new HttpError(500, "server error");
				return {
					updated: items.map((i) => ({
						id: i.id,
						translationVersion: i.baseTranslationVersion + 1,
					})),
					rejectedIds: [],
				};
			},
		});
		flusher.subscribe((e) => events.push(e));

		// 400 on parent unlinks full replacement child so child succeeds!
		const d400 = deferred<never>();
		const f400 = createTranslationFlusher({
			debounceMs: 5,
			putBatch: async (items) => {
				if (items[0]?.mutationId === "bad-400") return d400.promise;
				return {
					updated: items.map((i) => ({
						id: i.id,
						translationVersion: i.baseTranslationVersion + 1,
					})),
					rejectedIds: [],
				};
			},
		});
		f400.enqueue(rec(1, "bad-400", { mode: "force", baseTranslationVersion: 2 }));
		const p400 = f400.flush();
		await Promise.resolve();
		f400.enqueue(rec(1, "good-child", { mode: "force", baseTranslationVersion: 2 }));
		d400.reject(new HttpError(400, "bad"));
		const r400 = await p400;
		expect(r400.failedIds).toEqual([1]);
		expect(r400.confirmedIds).toEqual([1]);

		// 401 & conflict fail permanently (separate batches so 401 doesn't mask conflict)
		flusher.enqueue(rec(2, "bad-401"));
		const r401 = await flusher.flush();
		expect(r401.failedIds).toContain(2);

		flusher.enqueue(rec(3, "conflict-1"));
		const rConflict = await flusher.flush();
		expect(rConflict.rejectedIds).toContain(3);

		// 500 enters backoff (waitForBackoff: false reports pendingIds instead of bypassing backoff!)
		flusher.enqueue(rec(4, "retry-500"));
		const rBackoff = await flusher.flush({ waitForBackoff: false });
		expect(rBackoff.pendingIds).toEqual([4]);
		expect(calls.filter((m) => m === "retry-500")).toHaveLength(1);

		// Advance clock past backoff -> second attempt exhausts maxRetries=1 and pauses
		nowMs += 200;
		const rExhausted = await flusher.flush({ waitForBackoff: true });
		expect(rExhausted.failedIds).toContain(4);
		expect(events.some((e) => e.type === "error" && e.status === 500 && e.permanent)).toBe(true);

		// Shared pub/sub registry reuses scope across remounts and evicts cleanly when idle
		const key = flusherScopeKey("hosted", "u1", 99);
		const a = acquireSharedFlusher(key, () =>
			createTranslationFlusher({
				putBatch: async () => ({ updated: [], rejectedIds: [] }),
			}),
		);
		const b = acquireSharedFlusher(key, () => {
			throw new Error("should reuse existing flusher");
		});
		expect(a.flusher).toBe(b.flusher);
		expect(getSharedFlusherRegistrySizeForTest()).toBe(1);
		a.release();
		expect(getSharedFlusherRegistrySizeForTest()).toBe(1);
		b.release();
		expect(getSharedFlusherRegistrySizeForTest()).toBe(0);
	});

	test("contentVersion mismatch blocks stale baseTranslationVersion promotion across confirmed and queued children", async () => {
		const sent: Array<{ id: number; mutationId: string; cv: number; base: number }> = [];
		const d1 = deferred<{
			updated: Array<{ id: number; translationVersion: number }>;
			rejectedIds: number[];
		}>();
		const flusher = createTranslationFlusher({
			debounceMs: 5,
			putBatch: async (items) => {
				for (const it of items) {
					sent.push({
						id: it.id,
						mutationId: it.mutationId,
						cv: it.contentVersion,
						base: it.baseTranslationVersion,
					});
				}
				if (items[0]?.mutationId === "cv1-a") return d1.promise;
				return {
					updated: items.map((i) => ({
						id: i.id,
						translationVersion: i.baseTranslationVersion + 1,
					})),
					rejectedIds: [],
				};
			},
		});

		// Case 1: queued child for contentVersion=2 behind in-flight contentVersion=1 must keep base=0 (not inherit v1!)
		flusher.enqueue(rec(30, "cv1-a", { contentVersion: 1, baseTranslationVersion: 0 }));
		const p = flusher.flush();
		await Promise.resolve();
		flusher.enqueue(
			rec(30, "cv2-b", { mode: "force", contentVersion: 2, baseTranslationVersion: 0 }),
		);
		d1.resolve({ updated: [{ id: 30, translationVersion: 1 }], rejectedIds: [] });
		await p;
		await flusher.flush();

		// Case 2: confirmed mutation at cv=1 must NOT promote dependsOnMutationId for a cv=2 mutation
		expect(flusher.getConfirmedVersion("cv1-a", 30, 1)).toBe(1);
		expect(flusher.getConfirmedVersion("cv1-a", 30, 2)).toBeNull();
		flusher.enqueue(
			rec(30, "cv2-c", { mode: "force", contentVersion: 2, baseTranslationVersion: 0 }),
			{ dependsOnMutationId: "cv1-a" },
		);
		await flusher.flush();

		expect(sent).toEqual([
			{ id: 30, mutationId: "cv1-a", cv: 1, base: 0 },
			{ id: 30, mutationId: "cv2-b", cv: 2, base: 0 },
			{ id: 30, mutationId: "cv2-c", cv: 2, base: 0 },
		]);
	});

	test("shared registry evicts after normal PUT, keepalive-only PUT, supports reacquisition before idle, and broadcasts storage errors", async () => {
		// 1. Release last owner during normal PUT -> stays in registry while in-flight -> evicts once PUT settles
		const normalDeferred = deferred<{
			updated: Array<{ id: number; translationVersion: number }>;
			rejectedIds: number[];
		}>();
		const kNormal = flusherScopeKey("hosted", "u1", 101);
		const h1 = acquireSharedFlusher(kNormal, () =>
			createTranslationFlusher({
				debounceMs: 5,
				putBatch: () => normalDeferred.promise,
			}),
		);
		h1.flusher.enqueue(rec(1, "norm-1"));
		void h1.flusher.flush();
		await Promise.resolve();
		h1.release();
		expect(getSharedFlusherRegistrySizeForTest()).toBe(1);
		// Reacquisition before completion reuses the live flusher and keeps it pinned until re-released
		const h1Re = acquireSharedFlusher(kNormal, () => {
			throw new Error("must reuse active flusher");
		});
		expect(h1Re.flusher).toBe(h1.flusher);
		normalDeferred.resolve({ updated: [{ id: 1, translationVersion: 1 }], rejectedIds: [] });
		await vi.waitFor(() => expect(h1Re.flusher.hasActiveWork()).toBe(false));
		expect(getSharedFlusherRegistrySizeForTest()).toBe(1);
		h1Re.release();
		expect(getSharedFlusherRegistrySizeForTest()).toBe(0);

		// 2. Release last owner during normal PUT with NO reacquisition -> auto-evicts once PUT finishes
		const normal2 = deferred<{
			updated: Array<{ id: number; translationVersion: number }>;
			rejectedIds: number[];
		}>();
		const kNormal2 = flusherScopeKey("hosted", "u1", 102);
		const h2 = acquireSharedFlusher(kNormal2, () =>
			createTranslationFlusher({
				debounceMs: 5,
				putBatch: () => normal2.promise,
			}),
		);
		h2.flusher.enqueue(rec(2, "norm-2"));
		void h2.flusher.flush();
		await Promise.resolve();
		h2.release();
		expect(getSharedFlusherRegistrySizeForTest()).toBe(1);
		normal2.resolve({ updated: [{ id: 2, translationVersion: 1 }], rejectedIds: [] });
		await vi.waitFor(() => expect(getSharedFlusherRegistrySizeForTest()).toBe(0));

		// 3. Release last owner during keepalive-only PUT -> ACK fires before finally -> still evicts cleanly after finally!
		const kaDeferred = deferred<{
			updated: Array<{ id: number; translationVersion: number }>;
			rejectedIds: number[];
		}>();
		const kKa = flusherScopeKey("hosted", "u1", 103);
		const hKa = acquireSharedFlusher(kKa, () =>
			createTranslationFlusher({
				debounceMs: 60_000,
				putBatch: () => kaDeferred.promise,
			}),
		);
		hKa.flusher.enqueue(rec(3, "ka-only-1"));
		expect(hKa.flusher.flushKeepalive()).toBe(1);
		hKa.release();
		expect(getSharedFlusherRegistrySizeForTest()).toBe(1);
		kaDeferred.resolve({ updated: [{ id: 3, translationVersion: 1 }], rejectedIds: [] });
		await vi.waitFor(() => expect(getSharedFlusherRegistrySizeForTest()).toBe(0));

		// 4. Storage errors broadcast to current subscribers via pub/sub without pinning first VM
		const quotaStorage: StorageLike = {
			getItem: () => null,
			setItem: () => {
				throw new Error("QuotaExceededError");
			},
			removeItem: () => {},
		};
		const events: FlusherEvent[] = [];
		const fErr = createTranslationFlusher({
			storage: quotaStorage,
			dbScope: "hosted",
			userId: "u1",
			watchlistId: 104,
			debounceMs: 60_000,
			putBatch: async () => ({ updated: [], rejectedIds: [] }),
		});
		fErr.subscribe((ev) => events.push(ev));
		fErr.enqueue(rec(4, "quota-1"));
		fErr.flushKeepalive();
		expect(events).toContainEqual(
			expect.objectContaining({
				type: "error",
				message: "QuotaExceededError",
				permanent: true,
			}),
		);
	});

	test("cross-contentVersion conflict and 400 do not discard queued newer contentVersion write", async () => {
		const sent: Array<{ id: number; mutationId: string; cv: number; base: number }> = [];
		const events: FlusherEvent[] = [];
		const d1 = deferred<{
			updated: Array<{ id: number; translationVersion: number }>;
			rejectedIds: number[];
		}>();
		const flusher = createTranslationFlusher({
			debounceMs: 5,
			putBatch: async (items) => {
				for (const it of items) {
					sent.push({
						id: it.id,
						mutationId: it.mutationId,
						cv: it.contentVersion,
						base: it.baseTranslationVersion,
					});
				}
				if (items[0]?.mutationId === "cv1-conflict") return d1.promise;
				if (items[0]?.mutationId === "cv1-400") throw new HttpError(400, "stale schema");
				return {
					updated: items.map((i) => ({
						id: i.id,
						translationVersion: i.baseTranslationVersion + 1,
					})),
					rejectedIds: [],
				};
			},
		});
		flusher.subscribe((e) => events.push(e));

		// Case 1: cv=1 in-flight conflicts -> queued cv=2 MUST still send with its own base=0!
		flusher.enqueue(rec(41, "cv1-conflict", { contentVersion: 1, baseTranslationVersion: 2 }));
		const p1 = flusher.flush();
		await Promise.resolve();
		flusher.enqueue(
			rec(41, "cv2-fresh", { mode: "force", contentVersion: 2, baseTranslationVersion: 0 }),
		);
		d1.resolve({ updated: [], rejectedIds: [41] });
		await p1;
		await flusher.flush();

		expect(sent).toEqual([
			{ id: 41, mutationId: "cv1-conflict", cv: 1, base: 2 },
			{ id: 41, mutationId: "cv2-fresh", cv: 2, base: 0 },
		]);
		expect(events.some((e) => e.type === "rejected" && e.mutationId === "cv2-fresh")).toBe(false);
		expect(events.some((e) => e.type === "confirmed" && e.mutationId === "cv2-fresh")).toBe(true);

		// Case 2: cv=1 400 error -> queued cv=2 keeps base=0 (never inherits cv=1's base=5)
		sent.length = 0;
		const d400 = deferred<never>();
		const f2 = createTranslationFlusher({
			debounceMs: 5,
			putBatch: async (items) => {
				for (const it of items) {
					sent.push({
						id: it.id,
						mutationId: it.mutationId,
						cv: it.contentVersion,
						base: it.baseTranslationVersion,
					});
				}
				if (items[0]?.mutationId === "cv1-400") return d400.promise;
				return {
					updated: items.map((i) => ({
						id: i.id,
						translationVersion: i.baseTranslationVersion + 1,
					})),
					rejectedIds: [],
				};
			},
		});
		f2.enqueue(rec(42, "cv1-400", { contentVersion: 1, baseTranslationVersion: 5 }));
		const p2 = f2.flush();
		await Promise.resolve();
		f2.enqueue(
			rec(42, "cv2-after-400", { mode: "force", contentVersion: 2, baseTranslationVersion: 0 }),
		);
		d400.reject(new HttpError(400, "bad"));
		await p2;
		await f2.flush();
		expect(sent).toEqual([
			{ id: 42, mutationId: "cv1-400", cv: 1, base: 5 },
			{ id: 42, mutationId: "cv2-after-400", cv: 2, base: 0 },
		]);
	});

	test("keepalive resolves waitForBackoff flush waiters and blocks duplicate normal debounce PUTs", async () => {
		// 1. Backoff waiter settles cleanly when keepalive confirms (and when keepalive rejects)
		let attempts = 0;
		const fWait = createTranslationFlusher({
			debounceMs: 5,
			backoffMs: [40],
			putBatch: async (items, opts) => {
				attempts++;
				if (attempts === 1) throw new HttpError(500, "temp");
				if (opts?.keepalive) {
					return {
						updated: items.map((i) => ({ id: i.id, translationVersion: 1 })),
						rejectedIds: [],
					};
				}
				return { updated: [], rejectedIds: [] };
			},
		});
		fWait.enqueue(rec(51, "ka-wait-1"));
		const flushPromise = fWait.flush({ waitForBackoff: true });
		await vi.waitFor(() => expect(attempts).toBe(1));
		expect(fWait.flushKeepalive()).toBe(1);
		const waitRes = await flushPromise;
		expect(waitRes.confirmedIds).toEqual([51]);
		expect(waitRes.pendingIds).toEqual([]);

		// 2. While keepalive PUT is in-flight, normal debounce timer must NOT send a duplicate PUT
		const requests: Array<{ mutationId: string; keepalive: boolean }> = [];
		const kaSlow = deferred<{
			updated: Array<{ id: number; translationVersion: number }>;
			rejectedIds: number[];
		}>();
		const fSingle = createTranslationFlusher({
			debounceMs: 5,
			putBatch: async (items, opts) => {
				for (const it of items) {
					requests.push({ mutationId: it.mutationId, keepalive: Boolean(opts?.keepalive) });
				}
				if (opts?.keepalive) return kaSlow.promise;
				return {
					updated: items.map((i) => ({ id: i.id, translationVersion: 1 })),
					rejectedIds: [],
				};
			},
		});
		fSingle.enqueue(rec(52, "m-single"));
		expect(fSingle.flushKeepalive()).toBe(1);
		// Wait past debounceMs while keepalive is still in flight
		await new Promise((r) => setTimeout(r, 25));
		expect(requests).toEqual([{ mutationId: "m-single", keepalive: true }]);
		kaSlow.resolve({ updated: [{ id: 52, translationVersion: 1 }], rejectedIds: [] });
		await vi.waitFor(() => expect(fSingle.hasActiveWork()).toBe(false));
		expect(requests).toEqual([{ mutationId: "m-single", keepalive: true }]);
	});

	test("paused retry-exhausted flusher hands off to WAL on release, or resumes on reacquire when storage fails", async () => {
		// 1. With working storage: paused entry persists to WAL -> registry evicts on release -> next mount recovers & sends!
		const storage = makeMemoryStorage();
		let failServer = true;
		const kWal = flusherScopeKey("hosted", "u1", 201);
		const hWal = acquireSharedFlusher(kWal, () =>
			createTranslationFlusher({
				storage,
				dbScope: "hosted",
				userId: "u1",
				watchlistId: 201,
				debounceMs: 5,
				maxRetries: 0,
				putBatch: async (items) => {
					if (failServer) throw new HttpError(500, "down");
					return {
						updated: items.map((i) => ({ id: i.id, translationVersion: 1 })),
						rejectedIds: [],
					};
				},
			}),
		);
		hWal.flusher.enqueue(rec(61, "paused-wal"));
		await hWal.flusher.flush();
		hWal.release();
		// Evicted because paused entry is safely persisted in WAL
		expect(getSharedFlusherRegistrySizeForTest()).toBe(0);

		failServer = false;
		const replayed: string[] = [];
		const hWal2 = acquireSharedFlusher(kWal, () =>
			createTranslationFlusher({
				storage,
				dbScope: "hosted",
				userId: "u1",
				watchlistId: 201,
				debounceMs: 5,
				putBatch: async (items) => {
					replayed.push(...items.map((i) => i.mutationId));
					return {
						updated: items.map((i) => ({ id: i.id, translationVersion: 1 })),
						rejectedIds: [],
					};
				},
			}),
		);
		expect(hWal2.flusher.recoverPendingOnce()).toBe(1);
		await hWal2.flusher.flush();
		expect(replayed).toEqual(["paused-wal"]);
		hWal2.release();
		expect(getSharedFlusherRegistrySizeForTest()).toBe(0);

		// 2. Without storage (or quota error): stays retained in memory, and reacquiring automatically resumes paused work!
		let failNoStorage = true;
		const sentAfterReturn: string[] = [];
		const kMem = flusherScopeKey("hosted", "u1", 202);
		const hMem1 = acquireSharedFlusher(kMem, () =>
			createTranslationFlusher({
				debounceMs: 5,
				maxRetries: 0,
				putBatch: async (items) => {
					if (failNoStorage) throw new HttpError(500, "down");
					sentAfterReturn.push(...items.map((i) => i.mutationId));
					return {
						updated: items.map((i) => ({ id: i.id, translationVersion: 1 })),
						rejectedIds: [],
					};
				},
			}),
		);
		hMem1.flusher.enqueue(rec(62, "paused-mem"));
		await hMem1.flusher.flush();
		hMem1.release();
		expect(getSharedFlusherRegistrySizeForTest()).toBe(1);

		failNoStorage = false;
		const hMem2 = acquireSharedFlusher(kMem, () => {
			throw new Error("should reuse retained flusher");
		});
		expect(hMem2.flusher).toBe(hMem1.flusher);
		await vi.waitFor(() => expect(sentAfterReturn).toEqual(["paused-mem"]));
		hMem2.release();
		expect(getSharedFlusherRegistrySizeForTest()).toBe(0);
	});

	test("F2/F4/F5/F6: WAL overflow retains flusher, paused merge resumes, cross-item keepalive stays single-flight, and failed child WAL preserves parent", async () => {
		// F2: 51 paused items exceed 50-record WAL cap -> hasActiveWork stays true -> registry retains all 51 in memory!
		const overflowStorage = makeMemoryStorage();
		let overflowFail = true;
		const overflowFlushed = new Set<number>();
		const kOverflow = flusherScopeKey("hosted", "u1", 301);
		const hOver = acquireSharedFlusher(kOverflow, () =>
			createTranslationFlusher({
				storage: overflowStorage,
				dbScope: "hosted",
				userId: "u1",
				watchlistId: 301,
				debounceMs: 5,
				maxRetries: 0,
				putBatch: async (items) => {
					if (overflowFail) throw new HttpError(500, "offline");
					for (const it of items) overflowFlushed.add(it.id);
					return {
						updated: items.map((i) => ({ id: i.id, translationVersion: 1 })),
						rejectedIds: [],
					};
				},
			}),
		);
		for (let i = 1; i <= 51; i++) hOver.flusher.enqueue(rec(i, `ov-${i}`));
		await hOver.flusher.flush();
		hOver.flusher.flushKeepalive();
		expect(hOver.flusher.hasActiveWork()).toBe(true);
		hOver.release();
		expect(getSharedFlusherRegistrySizeForTest()).toBe(1);
		overflowFail = false;
		const hOver2 = acquireSharedFlusher(kOverflow, () => {
			throw new Error("must retain overflow flusher");
		});
		await hOver2.flusher.flush();
		expect(overflowFlushed.size).toBe(51);
		hOver2.release();
		expect(getSharedFlusherRegistrySizeForTest()).toBe(0);

		// F4: Merging quote_only into a paused queued child resumes both parent and merged child automatically!
		let f4Fail = true;
		const f4Sent: Array<[string, string | null]> = [];
		const f4First = deferred<never>();
		let f4Seq = 0;
		const f4 = createTranslationFlusher({
			debounceMs: 5,
			maxRetries: 0,
			createMutationId: () => `f4-merged-${++f4Seq}`,
			putBatch: async (items) => {
				for (const it of items) f4Sent.push([it.mutationId, it.quotedTranslatedText ?? null]);
				if (f4Fail && items[0]?.mutationId === "f4-a") return f4First.promise;
				return {
					updated: items.map((i) => ({
						id: i.id,
						translationVersion: i.baseTranslationVersion + 1,
					})),
					rejectedIds: [],
				};
			},
		});
		f4.enqueue(rec(71, "f4-a", { mode: "force", baseTranslationVersion: 0 }));
		const pF4 = f4.flush();
		await Promise.resolve();
		f4.enqueue(rec(71, "f4-b", { mode: "force", baseTranslationVersion: 0 }));
		f4First.reject(new HttpError(500, "down"));
		await pF4;
		// Network recovers and quote_only merges into paused f4-b -> both f4-a and merged f4-b drain automatically!
		f4Fail = false;
		f4.enqueue(
			rec(71, "f4-q", { mode: "quote_only", translatedText: null, quotedTranslatedText: "引文" }),
		);
		await vi.waitFor(() => expect(f4.getSnapshot().pendingCount).toBe(0));
		expect(f4Sent).toEqual([
			["f4-a", null],
			["f4-a", null],
			["f4-merged-1", "引文"],
		]);

		// F5: Global single-flight across keepalive item A and newly enqueued normal item B (maxInFlight === 1)
		let inFlight = 0;
		let maxInFlight = 0;
		const kaGate = deferred<{
			updated: Array<{ id: number; translationVersion: number }>;
			rejectedIds: number[];
		}>();
		const f5Order: Array<[number, boolean]> = [];
		const f5 = createTranslationFlusher({
			debounceMs: 5,
			putBatch: async (items, opts) => {
				inFlight++;
				maxInFlight = Math.max(maxInFlight, inFlight);
				for (const it of items) f5Order.push([it.id, Boolean(opts?.keepalive)]);
				try {
					if (opts?.keepalive) return await kaGate.promise;
					return {
						updated: items.map((i) => ({ id: i.id, translationVersion: 1 })),
						rejectedIds: [],
					};
				} finally {
					inFlight--;
				}
			},
		});
		f5.enqueue(rec(81, "sf-a"));
		expect(f5.flushKeepalive()).toBe(1);
		f5.enqueue(rec(82, "sf-b"));
		await new Promise((r) => setTimeout(r, 25));
		expect(maxInFlight).toBe(1);
		expect(f5Order).toEqual([[81, true]]);
		kaGate.resolve({ updated: [{ id: 81, translationVersion: 1 }], rejectedIds: [] });
		await vi.waitFor(() => expect(f5.getSnapshot().pendingCount).toBe(0));
		expect(maxInFlight).toBe(1);
		expect(f5Order).toEqual([
			[81, true],
			[82, false],
		]);

		// F6: If saving advanced child B to WAL fails on parent A ACK, keep parent A in WAL so crash reload replays A -> B!
		const backing = makeMemoryStorage();
		let failChildWrite = false;
		const flakyStorage: StorageLike = {
			get length() {
				return backing.length;
			},
			key: (i) => backing.key(i),
			getItem: (k) => backing.getItem(k),
			removeItem: (k) => backing.removeItem(k),
			setItem: (k, v) => {
				if (failChildWrite && k.endsWith("f6-b")) throw new Error("QuotaExceededError");
				backing.setItem(k, v);
			},
		};
		const dA = deferred<{
			updated: Array<{ id: number; translationVersion: number }>;
			rejectedIds: number[];
		}>();
		const dB = deferred<{
			updated: Array<{ id: number; translationVersion: number }>;
			rejectedIds: number[];
		}>();
		const f6 = createTranslationFlusher({
			storage: flakyStorage,
			dbScope: "hosted",
			userId: "u1",
			watchlistId: 306,
			debounceMs: 500,
			putBatch: async (items) => (items[0]?.mutationId === "f6-a" ? dA.promise : dB.promise),
		});
		f6.enqueue(rec(91, "f6-a", { mode: "force", baseTranslationVersion: 0 }));
		void f6.flush();
		await Promise.resolve();
		f6.enqueue(rec(91, "f6-b", { mode: "force", baseTranslationVersion: 0 }));
		f6.flushKeepalive();

		failChildWrite = true;
		dA.resolve({ updated: [{ id: 91, translationVersion: 1 }], rejectedIds: [] });
		await Promise.resolve();
		await Promise.resolve();

		// Both f6-a and f6-b (parent=f6-a) remain in WAL so reload replays f6-a -> advances f6-b to base=1!
		const persisted = createPendingStore({
			storage: backing,
			dbScope: "hosted",
			userId: "u1",
			watchlistId: 306,
		}).loadAll();
		expect(
			persisted.map((r) => [r.mutationId, r.parentMutationId, r.record.baseTranslationVersion]),
		).toEqual([
			["f6-a", null, 0],
			["f6-b", "f6-a", 0],
		]);
		// Once f6-b completes in the live session, deferred parent WAL key f6-a is also cleaned up!
		dB.resolve({ updated: [{ id: 91, translationVersion: 2 }], rejectedIds: [] });
		await vi.waitFor(() => expect(backing.map.size).toBe(0));
	});

	test("R3-01 & R3-02: deferred parent WAL cleans on subsequent save, and failed replacement/merge tracks superseded keys across abort & reload", async () => {
		// R3-01: A ACK -> B WAL advancement fails -> storage recovers -> B in-flight + C queued ->
		//        flushKeepalive saves B & C (purging stale A!) -> B commits v2 without ACK -> reload replays B -> advances C to base=2 -> confirms C!
		const backing1 = makeMemoryStorage();
		let failB = false;
		const storage1: StorageLike = {
			get length() {
				return backing1.length;
			},
			key: (i) => backing1.key(i),
			getItem: (k) => backing1.getItem(k),
			removeItem: (k) => backing1.removeItem(k),
			setItem: (k, v) => {
				if (failB && k.endsWith("r3-b")) throw new Error("QuotaExceededError");
				backing1.setItem(k, v);
			},
		};
		const dA = deferred<{
			updated: Array<{ id: number; translationVersion: number }>;
			rejectedIds: number[];
		}>();
		const f1 = createTranslationFlusher({
			storage: storage1,
			dbScope: "hosted",
			userId: "u1",
			watchlistId: 401,
			debounceMs: 500,
			putBatch: async (items) => {
				if (items[0]?.mutationId === "r3-a") return dA.promise;
				return new Promise(() => {}); // simulate lost ACK on B before reload
			},
		});
		f1.enqueue(rec(1, "r3-a", { mode: "force", baseTranslationVersion: 0 }));
		void f1.flush();
		await Promise.resolve();
		f1.enqueue(rec(1, "r3-b", { mode: "force", baseTranslationVersion: 0 }));
		f1.flushKeepalive();

		// A commits v1, B WAL save fails -> A stays retained for crash safety
		failB = true;
		dA.resolve({ updated: [{ id: 1, translationVersion: 1 }], rejectedIds: [] });
		await Promise.resolve();
		await Promise.resolve();

		// Storage recovers, B is in-flight, user creates C, flushKeepalive saves B & C -> stale A is purged!
		failB = false;
		f1.enqueue(rec(1, "r3-c", { mode: "force", baseTranslationVersion: 1 }));
		f1.flushKeepalive();

		const walBeforeReload = createPendingStore({
			storage: backing1,
			dbScope: "hosted",
			userId: "u1",
			watchlistId: 401,
		}).loadAll();
		expect(
			walBeforeReload.map((r) => [
				r.mutationId,
				r.parentMutationId,
				r.record.baseTranslationVersion,
			]),
		).toEqual([
			["r3-b", null, 1],
			["r3-c", "r3-b", 1],
		]);

		// Reload with simulated CAS server already at v2 (r3-b committed idempotently!)
		const replayed: Array<[string, number]> = [];
		const f1Reload = createTranslationFlusher({
			storage: backing1,
			dbScope: "hosted",
			userId: "u1",
			watchlistId: 401,
			debounceMs: 5,
			putBatch: async (items) => {
				for (const it of items) replayed.push([it.mutationId, it.baseTranslationVersion]);
				const first = items[0];
				if (first?.mutationId === "r3-b") {
					return { updated: [{ id: 1, translationVersion: 2 }], rejectedIds: [] };
				}
				if (first?.mutationId === "r3-c" && first.baseTranslationVersion === 2) {
					return { updated: [{ id: 1, translationVersion: 3 }], rejectedIds: [] };
				}
				return { updated: [], rejectedIds: [1] };
			},
		});
		expect(f1Reload.recoverPendingOnce()).toBe(2);
		const res1 = await f1Reload.flush();
		expect(replayed).toEqual([
			["r3-b", 1],
			["r3-c", 2],
		]);
		expect(res1.confirmedIds).toEqual([1]);
		expect(res1.rejectedIds).toEqual([]);
		expect(backing1.map.size).toBe(0);

		// R3-02: Replacement (and multi-replacement / quote_only merge) save failure tracks superseded keys ->
		//        cleaned up on 401 parent_failed abort so stale B NEVER replays on reload!
		const backing2 = makeMemoryStorage();
		let failWrite = false;
		const storage2: StorageLike = {
			get length() {
				return backing2.length;
			},
			key: (i) => backing2.key(i),
			getItem: (k) => backing2.getItem(k),
			removeItem: (k) => backing2.removeItem(k),
			setItem: (k, v) => {
				if (failWrite) throw new Error("QuotaExceededError");
				backing2.setItem(k, v);
			},
		};
		const d401 = deferred<never>();
		let mSeq = 0;
		const f2 = createTranslationFlusher({
			storage: storage2,
			dbScope: "hosted",
			userId: "u1",
			watchlistId: 402,
			debounceMs: 500,
			createMutationId: () => `r3-q-${++mSeq}`,
			putBatch: async () => d401.promise,
		});
		f2.enqueue(rec(2, "r32-a", { mode: "force", baseTranslationVersion: 0 }));
		void f2.flush();
		await Promise.resolve();
		f2.enqueue(rec(2, "r32-b", { mode: "force", baseTranslationVersion: 0 }));
		f2.flushKeepalive();

		// Replacement C and subsequent quote_only merge both fail to persist -> old r32-b stays tracked in staleWalIds!
		failWrite = true;
		f2.enqueue(rec(2, "r32-c", { mode: "force", baseTranslationVersion: 0 }));
		f2.enqueue(
			rec(2, "r32-q", { mode: "quote_only", translatedText: null, quotedTranslatedText: "引文" }),
		);

		// Storage recovers, then A fails permanently with 401 -> A + child abort AND stale r32-b is purged from WAL!
		failWrite = false;
		d401.reject(new HttpError(401, "unauth"));
		await vi.waitFor(() => expect(f2.getSnapshot().pendingCount).toBe(0));
		expect(backing2.map.size).toBe(0);

		const f2Reload = createTranslationFlusher({
			storage: backing2,
			dbScope: "hosted",
			userId: "u1",
			watchlistId: 402,
			putBatch: async () => {
				throw new Error("should not replay stale replaced mutation");
			},
		});
		expect(f2Reload.recoverPendingOnce()).toBe(0);
	});

	test("3-level WAL causal chain recovers intact when B fails two WAL writes (B uncommitted, B lost-ACK, external CAS conflict, and 401 cascade)", async () => {
		// Helper reproducing the exact 3-level WAL state:
		// A(parent=null, base=0) -> B(parent=A, base=0) -> C(parent=B, base=1)
		// after B fails WAL write on A ACK AND again on flushKeepalive, then storage recovers for C.
		async function buildThreeLevelWal(watchlistId: number) {
			const backing = makeMemoryStorage();
			let failBCount = 0;
			const storage: StorageLike = {
				get length() {
					return backing.length;
				},
				key: (i) => backing.key(i),
				getItem: (k) => backing.getItem(k),
				removeItem: (k) => backing.removeItem(k),
				setItem: (k, v) => {
					if (failBCount > 0 && k.endsWith("abc-b")) {
						failBCount--;
						throw new Error("QuotaExceededError");
					}
					backing.setItem(k, v);
				},
			};
			const dA = deferred<{
				updated: Array<{ id: number; translationVersion: number }>;
				rejectedIds: number[];
			}>();
			const f = createTranslationFlusher({
				storage,
				dbScope: "hosted",
				userId: "u1",
				watchlistId,
				debounceMs: 500,
				putBatch: async (items) => {
					if (items[0]?.mutationId === "abc-a") return dA.promise;
					return new Promise(() => {}); // B stays in-flight until reload
				},
			});
			f.enqueue(rec(1, "abc-a", { mode: "force", baseTranslationVersion: 0 }));
			void f.flush();
			await Promise.resolve();
			f.enqueue(rec(1, "abc-b", { mode: "force", baseTranslationVersion: 0 }));
			f.flushKeepalive();

			// Fail B's WAL write twice: once on A ACK advancement, once on flushKeepalive before C saves.
			failBCount = 2;
			dA.resolve({ updated: [{ id: 1, translationVersion: 1 }], rejectedIds: [] });
			await Promise.resolve();
			await Promise.resolve();

			f.enqueue(rec(1, "abc-c", { mode: "force", baseTranslationVersion: 1 }));
			f.flushKeepalive();

			const wal = createPendingStore({
				storage: backing,
				dbScope: "hosted",
				userId: "u1",
				watchlistId,
			}).loadAll();
			expect(
				wal.map((r) => [r.mutationId, r.parentMutationId, r.record.baseTranslationVersion]),
			).toEqual([
				["abc-a", null, 0],
				["abc-b", "abc-a", 0],
				["abc-c", "abc-b", 1],
			]);
			return backing;
		}

		// Simulated Worker CAS engine matching packages/worker/src/repos/item-translations.ts
		function makeCasServer(initialVersion: number, initialLastMutationId: string) {
			const state = { version: initialVersion, lastMutationId: initialLastMutationId };
			const sent: Array<[string, number]> = [];
			const putBatch: PutTranslationsFn = async (items) => {
				const updated: Array<{ id: number; translationVersion: number }> = [];
				const rejectedIds: number[] = [];
				for (const it of items) {
					sent.push([it.mutationId, it.baseTranslationVersion]);
					if (state.lastMutationId === it.mutationId) {
						updated.push({ id: it.id, translationVersion: state.version });
					} else if (state.version === it.baseTranslationVersion) {
						state.version += 1;
						state.lastMutationId = it.mutationId;
						updated.push({ id: it.id, translationVersion: state.version });
					} else {
						rejectedIds.push(it.id);
					}
				}
				return { updated, rejectedIds };
			};
			return { state, sent, putBatch };
		}

		// Branch 1: A committed (v1), B NOT yet committed -> replays A(0)->v1, B(1)->v2, C(2)->v3
		const wal1 = await buildThreeLevelWal(501);
		const srv1 = makeCasServer(1, "abc-a");
		const r1 = createTranslationFlusher({
			storage: wal1,
			dbScope: "hosted",
			userId: "u1",
			watchlistId: 501,
			debounceMs: 5,
			putBatch: srv1.putBatch,
		});
		expect(r1.recoverPendingOnce()).toBe(3);
		const res1 = await r1.flush();
		expect(srv1.sent).toEqual([
			["abc-a", 0],
			["abc-b", 1],
			["abc-c", 2],
		]);
		expect(srv1.state).toEqual({ version: 3, lastMutationId: "abc-c" });
		expect(res1).toEqual({ confirmedIds: [1], rejectedIds: [], failedIds: [], pendingIds: [] });
		expect(wal1.map.size).toBe(0);

		// Branch 2: B ALREADY committed (v2, lost ACK) -> A conflicts -> idempotent probe B(0)->v2 -> C(2)->v3
		const wal2 = await buildThreeLevelWal(502);
		const srv2 = makeCasServer(2, "abc-b");
		const events2: FlusherEvent[] = [];
		const r2 = createTranslationFlusher({
			storage: wal2,
			dbScope: "hosted",
			userId: "u1",
			watchlistId: 502,
			debounceMs: 5,
			putBatch: srv2.putBatch,
		});
		r2.subscribe((e) => events2.push(e));
		expect(r2.recoverPendingOnce()).toBe(3);
		const res2 = await r2.flush();
		expect(srv2.sent).toEqual([
			["abc-a", 0],
			["abc-b", 0],
			["abc-c", 2],
		]);
		expect(srv2.state).toEqual({ version: 3, lastMutationId: "abc-c" });
		expect(res2).toEqual({ confirmedIds: [1], rejectedIds: [], failedIds: [], pendingIds: [] });
		expect(events2.some((e) => e.type === "rejected")).toBe(false);
		expect(wal2.map.size).toBe(0);

		// Branch 3: External device X modified server to v1 -> A conflicts -> probe B(0) conflicts -> C(1) NEVER overwrites X!
		const wal3 = await buildThreeLevelWal(503);
		const srv3 = makeCasServer(1, "external-x");
		const r3 = createTranslationFlusher({
			storage: wal3,
			dbScope: "hosted",
			userId: "u1",
			watchlistId: 503,
			debounceMs: 5,
			putBatch: srv3.putBatch,
		});
		expect(r3.recoverPendingOnce()).toBe(3);
		const res3 = await r3.flush();
		expect(srv3.sent).toEqual([
			["abc-a", 0],
			["abc-b", 0],
		]);
		expect(srv3.state).toEqual({ version: 1, lastMutationId: "external-x" });
		expect(res3).toEqual({ confirmedIds: [], rejectedIds: [1], failedIds: [1], pendingIds: [] });
		expect(wal3.map.size).toBe(0);

		// Branch 4: 401 permanent error cascades cleanly across entire 3-level chain leaving lane & WAL empty
		const wal4 = await buildThreeLevelWal(504);
		const r4 = createTranslationFlusher({
			storage: wal4,
			dbScope: "hosted",
			userId: "u1",
			watchlistId: 504,
			debounceMs: 5,
			putBatch: async () => {
				throw new HttpError(401, "unauth");
			},
		});
		expect(r4.recoverPendingOnce()).toBe(3);
		const res4 = await r4.flush();
		expect(res4).toEqual({ confirmedIds: [], rejectedIds: [], failedIds: [1], pendingIds: [] });
		expect(r4.getSnapshot().pendingCount).toBe(0);
		expect(wal4.map.size).toBe(0);
	});

	test("dual-tab independent WAL roots stay intact across local seq counters while superseded same-parent siblings clean up", async () => {
		const sharedStorage = makeMemoryStorage();
		const baseNow = Date.now();
		let clock = baseNow;

		// Tab A already processed an earlier item (local seq=1), then persists stale old-a (seq=2, base=0)
		const tabA = createTranslationFlusher({
			storage: sharedStorage,
			dbScope: "hosted",
			userId: "u1",
			watchlistId: 601,
			debounceMs: 60_000,
			now: () => clock,
			putBatch: async () => new Promise(() => {}),
		});
		tabA.enqueue(rec(99, "other-item-seq1"));
		tabA.removeItem(99);
		clock = baseNow + 1_000;
		tabA.enqueue(rec(1, "old-a", { mode: "force", baseTranslationVersion: 0 }));
		tabA.flushKeepalive();

		// Tab B has a smaller local seq=1 but newer baseTranslationVersion=1 matching server v1
		const tabB = createTranslationFlusher({
			storage: sharedStorage,
			dbScope: "hosted",
			userId: "u1",
			watchlistId: 601,
			debounceMs: 60_000,
			now: () => clock,
			putBatch: async () => new Promise(() => {}),
		});
		clock = baseNow + 2_000;
		tabB.enqueue(rec(1, "new-b", { mode: "force", baseTranslationVersion: 1 }));
		tabB.flushKeepalive();

		const persisted = createPendingStore({
			storage: sharedStorage,
			dbScope: "hosted",
			userId: "u1",
			watchlistId: 601,
			now: () => clock,
		}).loadAll();
		expect(persisted.map((r) => [r.mutationId, r.seq, r.record.baseTranslationVersion])).toEqual([
			["new-b", 1, 1],
			["old-a", 2, 0],
		]);

		// Reload against CAS server currently at v1 -> old-a conflicts, new-b succeeds to v2!
		const srv = { version: 1, lastMutationId: "prior-v1" };
		const sent: Array<[string, number]> = [];
		const reload = createTranslationFlusher({
			storage: sharedStorage,
			dbScope: "hosted",
			userId: "u1",
			watchlistId: 601,
			debounceMs: 5,
			now: () => clock,
			putBatch: async (items) => {
				const updated: Array<{ id: number; translationVersion: number }> = [];
				const rejectedIds: number[] = [];
				for (const it of items) {
					sent.push([it.mutationId, it.baseTranslationVersion]);
					if (srv.lastMutationId === it.mutationId) {
						updated.push({ id: it.id, translationVersion: srv.version });
					} else if (srv.version === it.baseTranslationVersion) {
						srv.version += 1;
						srv.lastMutationId = it.mutationId;
						updated.push({ id: it.id, translationVersion: srv.version });
					} else {
						rejectedIds.push(it.id);
					}
				}
				return { updated, rejectedIds };
			},
		});
		expect(reload.recoverPendingOnce()).toBe(2);
		const res = await reload.flush();
		expect(sent).toEqual([
			["old-a", 0],
			["new-b", 1],
		]);
		expect(srv).toEqual({ version: 2, lastMutationId: "new-b" });
		expect(res.confirmedIds).toEqual([1]);
		expect(res.pendingIds).toEqual([]);
		expect(sharedStorage.map.size).toBe(0);

		// Same-parent superseded sibling (e.g. crash between saving replacement C and removing B) still purges B
		const siblingStorage = makeMemoryStorage();
		const store = createPendingStore({
			storage: siblingStorage,
			dbScope: "hosted",
			userId: "u1",
			watchlistId: 602,
			now: () => clock,
		});
		store.save({
			mutationId: "sib-a",
			parentMutationId: null,
			seq: 1,
			createdAtMs: baseNow,
			record: rec(2, "sib-a", { mode: "force", baseTranslationVersion: 0 }),
		});
		store.save({
			mutationId: "sib-b-old",
			parentMutationId: "sib-a",
			seq: 2,
			createdAtMs: baseNow + 1_000,
			record: rec(2, "sib-b-old", { mode: "force", baseTranslationVersion: 0 }),
		});
		store.save({
			mutationId: "sib-c-new",
			parentMutationId: "sib-a",
			seq: 3,
			createdAtMs: baseNow + 2_000,
			record: rec(2, "sib-c-new", { mode: "force", baseTranslationVersion: 0 }),
		});
		const sibSent: Array<[string, number]> = [];
		const sibReload = createTranslationFlusher({
			storage: siblingStorage,
			dbScope: "hosted",
			userId: "u1",
			watchlistId: 602,
			debounceMs: 5,
			now: () => clock,
			putBatch: async (items) => {
				for (const it of items) sibSent.push([it.mutationId, it.baseTranslationVersion]);
				return {
					updated: items.map((i) => ({
						id: i.id,
						translationVersion: i.baseTranslationVersion + 1,
					})),
					rejectedIds: [],
				};
			},
		});
		expect(sibReload.recoverPendingOnce()).toBe(2);
		await sibReload.flush();
		expect(sibSent).toEqual([
			["sib-a", 0],
			["sib-c-new", 1],
		]);
		expect(siblingStorage.map.size).toBe(0);

		// Root replacement crash window: persist unsent root B -> replace B with root C ->
		// persist C (with supersedesMutationIds: ["old-b"]) -> crash BEFORE deleting B ->
		// reload submits ONLY C (server translatedText === "new", WAL empty)!
		const crashBacking = makeMemoryStorage();
		let blockRemoveOldB = false;
		const crashStorage: StorageLike = {
			get length() {
				return crashBacking.length;
			},
			key: (i) => crashBacking.key(i),
			getItem: (k) => crashBacking.getItem(k),
			setItem: (k, v) => crashBacking.setItem(k, v),
			removeItem: (k) => {
				if (blockRemoveOldB && k.endsWith("old-b")) return; // simulate crash before old key deletion
				crashBacking.removeItem(k);
			},
		};
		const blocker = deferred<{
			updated: Array<{ id: number; translationVersion: number }>;
			rejectedIds: number[];
		}>();
		const fCrash = createTranslationFlusher({
			storage: crashStorage,
			dbScope: "hosted",
			userId: "u1",
			watchlistId: 603,
			debounceMs: 60_000,
			now: () => clock,
			putBatch: async () => blocker.promise,
		});
		// Item 99 occupies normal transport so item 1's root B stays unsent in WAL on flushKeepalive
		fCrash.enqueue(rec(99, "busy-99"));
		void fCrash.flush();
		await Promise.resolve();

		clock = baseNow + 3_000;
		fCrash.enqueue(
			rec(1, "old-b", { mode: "force", baseTranslationVersion: 0, translatedText: "old" }),
		);
		fCrash.flushKeepalive();

		blockRemoveOldB = true;
		clock = baseNow + 4_000;
		fCrash.enqueue(
			rec(1, "new-c", { mode: "force", baseTranslationVersion: 0, translatedText: "new" }),
		);
		// Simulate crash before removeItem("old-b") runs: both old-b and new-c exist in WAL!
		blockRemoveOldB = false;
		const walSnapshot = createPendingStore({
			storage: crashBacking,
			dbScope: "hosted",
			userId: "u1",
			watchlistId: 603,
			now: () => clock,
		})
			.loadAll()
			.filter((r) => r.record.id === 1);
		expect(walSnapshot.map((r) => [r.mutationId, r.supersedesMutationIds ?? []])).toEqual([
			["old-b", []],
			["new-c", ["old-b"]],
		]);

		// Reload against v0 CAS server -> ONLY new-c is submitted and wins with translatedText="new"!
		const crashSrv = { version: 0, lastMutationId: "", translatedText: "" };
		const crashSent: string[] = [];
		const fCrashReload = createTranslationFlusher({
			storage: crashBacking,
			dbScope: "hosted",
			userId: "u1",
			watchlistId: 603,
			debounceMs: 5,
			now: () => clock,
			putBatch: async (items) => {
				const updated: Array<{ id: number; translationVersion: number }> = [];
				const rejectedIds: number[] = [];
				for (const it of items) {
					if (it.id !== 1) {
						updated.push({ id: it.id, translationVersion: 1 });
						continue;
					}
					crashSent.push(it.mutationId);
					if (crashSrv.version === it.baseTranslationVersion) {
						crashSrv.version += 1;
						crashSrv.lastMutationId = it.mutationId;
						crashSrv.translatedText = it.mode === "quote_only" ? "" : (it.translatedText ?? "");
						updated.push({ id: it.id, translationVersion: crashSrv.version });
					} else {
						rejectedIds.push(it.id);
					}
				}
				return { updated, rejectedIds };
			},
		});
		expect(fCrashReload.recoverPendingOnce()).toBe(2); // busy-99 + new-c (old-b excluded!)
		const crashRes = await fCrashReload.flush();
		expect(crashSent).toEqual(["new-c"]);
		expect(crashSrv).toEqual({ version: 1, lastMutationId: "new-c", translatedText: "new" });
		expect(crashRes.rejectedIds).toEqual([]);
		expect(crashBacking.map.size).toBe(0);

		// Consecutive removeItem("old-b") failures across recovery + 401 terminal cleanup:
		// Persist B -> C supersedes B -> crash before deleting B -> reload (remove B fails #1) ->
		// C receives 401 (remove B fails #2 -> C persisted as terminal tombstone) ->
		// storage recovers -> reload submits ZERO PUTs and empties WAL!
		const tombBacking = makeMemoryStorage();
		let failRemoveOldBCount = 0;
		const tombStorage: StorageLike = {
			get length() {
				return tombBacking.length;
			},
			key: (i) => tombBacking.key(i),
			getItem: (k) => tombBacking.getItem(k),
			setItem: (k, v) => tombBacking.setItem(k, v),
			removeItem: (k) => {
				if (failRemoveOldBCount > 0 && k.endsWith("tomb-b")) {
					failRemoveOldBCount--;
					throw new Error("StorageRemoveFailed");
				}
				tombBacking.removeItem(k);
			},
		};
		const tombStore = createPendingStore({
			storage: tombStorage,
			dbScope: "hosted",
			userId: "u1",
			watchlistId: 604,
			now: () => clock,
		});
		tombStore.save({
			mutationId: "tomb-b",
			parentMutationId: null,
			seq: 1,
			createdAtMs: baseNow,
			record: rec(1, "tomb-b", { mode: "force", baseTranslationVersion: 0, translatedText: "old" }),
		});
		tombStore.save({
			mutationId: "tomb-c",
			parentMutationId: null,
			supersedesMutationIds: ["tomb-b"],
			seq: 2,
			createdAtMs: baseNow + 1_000,
			record: rec(1, "tomb-c", { mode: "force", baseTranslationVersion: 0, translatedText: "new" }),
		});

		// Recovery attempt #1: removeItem("tomb-b") throws on recovery AND again on 401 failEntry ->
		// tomb-c turns into a terminal tombstone protecting tomb-b from resurrection!
		failRemoveOldBCount = 2;
		const r401 = createTranslationFlusher({
			storage: tombStorage,
			dbScope: "hosted",
			userId: "u1",
			watchlistId: 604,
			debounceMs: 5,
			now: () => clock,
			putBatch: async () => {
				throw new HttpError(401, "unauth");
			},
		});
		expect(r401.recoverPendingOnce()).toBe(1);
		const r401Res = await r401.flush();
		expect(r401Res).toEqual({ confirmedIds: [], rejectedIds: [], failedIds: [1], pendingIds: [] });

		const after401Wal = createPendingStore({
			storage: tombBacking,
			dbScope: "hosted",
			userId: "u1",
			watchlistId: 604,
			now: () => clock,
		}).loadAll();
		expect(
			after401Wal.map((r) => [r.mutationId, Boolean(r.tombstone), r.supersedesMutationIds ?? []]),
		).toEqual([
			["tomb-b", false, []],
			["tomb-c", true, ["tomb-b"]],
		]);

		// Recovery attempt #2 (even if removeItem("tomb-b") fails a 3rd time!): zero PUTs, tombstone stays!
		failRemoveOldBCount = 1;
		const puts2: string[] = [];
		const rStillFlaky = createTranslationFlusher({
			storage: tombStorage,
			dbScope: "hosted",
			userId: "u1",
			watchlistId: 604,
			debounceMs: 5,
			now: () => clock,
			putBatch: async (items) => {
				puts2.push(...items.map((i) => i.mutationId));
				return { updated: [], rejectedIds: [] };
			},
		});
		expect(rStillFlaky.recoverPendingOnce()).toBe(0);
		await rStillFlaky.flush();
		expect(puts2).toEqual([]);
		expect(tombBacking.map.size).toBe(2);

		// Recovery attempt #3 (storage recovered): zero PUTs and WAL completely emptied!
		const puts3: string[] = [];
		const rRecovered = createTranslationFlusher({
			storage: tombStorage,
			dbScope: "hosted",
			userId: "u1",
			watchlistId: 604,
			debounceMs: 5,
			now: () => clock,
			putBatch: async (items) => {
				puts3.push(...items.map((i) => i.mutationId));
				return { updated: [], rejectedIds: [] };
			},
		});
		expect(rRecovered.recoverPendingOnce()).toBe(0);
		await rRecovered.flush();
		expect(puts3).toEqual([]);
		expect(tombBacking.map.size).toBe(0);
	});
});
