import {
	type ItemTranslationWriteInput,
	type NormalizedTranslationWriteItem,
	TRANSLATIONS_BODY_MAX_BYTES,
} from "@xray/shared";

import { createPendingStore, type PendingStore } from "./pending-store";
import type {
	FlusherEvent,
	FlusherSnapshot,
	FlushResult,
	PersistedMutationRecord,
	PutTranslationsFn,
	StorageLike,
} from "./types";

export const DEFAULT_BATCH_SIZE = 10;
export const DEFAULT_DEBOUNCE_MS = 1_200;
export const DEFAULT_MAX_WAIT_MS = 5_000;
export const DEFAULT_MAX_RETRIES = 2;
export const FLUSHER_NORMAL_MAX_BYTES = 384 * 1024;
export const FLUSHER_KEEPALIVE_BUDGET_BYTES = 48 * 1024;
const DEFAULT_BACKOFF_MS = [500, 1_500] as const;
const MAX_CONFIRMED_MUTATIONS = 256;

const encoder = new TextEncoder();

export function utf8ByteLength(text: string): number {
	return encoder.encode(text).byteLength;
}

const ITEMS_WRAPPER_BYTES = utf8ByteLength('{"items":[]}');

function wireEntryByteLength(item: ItemTranslationWriteInput): number {
	return utf8ByteLength(JSON.stringify(item));
}

function entriesPayloadByteLength(entries: ReadonlyArray<MutationEntry>): number {
	let total = ITEMS_WRAPPER_BYTES;
	for (let i = 0; i < entries.length; i++) {
		const entry = entries[i];
		if (!entry) continue;
		if (i > 0) total += 1;
		total += wireEntryByteLength(toWireInput(entry.record));
	}
	return total;
}

function toWireInput(r: NormalizedTranslationWriteItem): ItemTranslationWriteInput {
	if (r.mode === "quote_only") {
		return {
			id: r.id,
			mutationId: r.mutationId,
			mode: r.mode,
			contentVersion: r.contentVersion,
			baseTranslationVersion: r.baseTranslationVersion,
			quotedTranslatedText: r.quotedTranslatedText,
		};
	}
	return {
		id: r.id,
		mutationId: r.mutationId,
		mode: r.mode,
		contentVersion: r.contentVersion,
		baseTranslationVersion: r.baseTranslationVersion,
		translatedText: r.translatedText,
		quotedTranslatedText: r.quotedTranslatedText,
		summaryText: r.summaryText,
	};
}

function errorStatusOf(err: unknown): number {
	if (err && typeof err === "object" && "status" in err) {
		const s = (err as { status?: unknown }).status;
		if (typeof s === "number" && Number.isFinite(s)) return s;
	}
	return 0;
}

function isRetryableStatus(status: number): boolean {
	return status === 0 || status === 408 || status === 429 || status >= 500;
}

type MutationEntry = {
	mutationId: string;
	parentMutationId: string | null;
	seq: number;
	createdAtMs: number;
	record: NormalizedTranslationWriteItem;
	attempts: number;
	firstQueuedAtMs: number;
	nextEligibleAtMs: number;
	persisted: boolean;
	paused: boolean;
};

type ItemLane = {
	inFlight: MutationEntry | null;
	queued: MutationEntry | null;
};

function toPersisted(e: MutationEntry): PersistedMutationRecord {
	return {
		mutationId: e.mutationId,
		parentMutationId: e.parentMutationId,
		seq: e.seq,
		createdAtMs: e.createdAtMs,
		record: e.record,
	};
}

// Page-wide keepalive byte counter shared across all active flushers.
let pageKeepaliveInFlightBytes = 0;

export function getPageKeepaliveInFlightBytes(): number {
	return pageKeepaliveInFlightBytes;
}

export function resetPageKeepaliveBudgetForTest(): void {
	pageKeepaliveInFlightBytes = 0;
}

export type FlusherOptions = {
	putBatch: PutTranslationsFn;
	storage?: StorageLike | null;
	dbScope?: string;
	userId?: string;
	watchlistId?: number;
	batchSize?: number;
	debounceMs?: number;
	maxWaitMs?: number;
	maxRetries?: number;
	backoffMs?: ReadonlyArray<number>;
	normalMaxBytes?: number;
	keepaliveBudgetBytes?: number;
	now?: () => number;
	createMutationId?: () => string;
	onStorageError?: (error: string) => void;
};

export type FlusherListener = (event: FlusherEvent, snapshot: FlusherSnapshot) => void;

export type TranslationFlusher = {
	subscribe: (listener: FlusherListener) => () => void;
	getSnapshot: () => FlusherSnapshot;
	getLatestMutationId: (itemId: number) => string | null;
	getConfirmedVersion: (mutationId: string, itemId: number) => number | null;
	recoverPendingOnce: () => number;
	enqueue: (
		record: NormalizedTranslationWriteItem,
		opts?: {
			dependsOnMutationId?: string | null;
			onEnqueued?: (effective: NormalizedTranslationWriteItem) => void;
		},
	) => string;
	removeItem: (itemId: number) => void;
	flush: (opts?: { waitForBackoff?: boolean }) => Promise<FlushResult>;
	flushKeepalive: () => number;
	hasActiveWork: () => boolean;
};

export function createTranslationFlusher(opts: FlusherOptions): TranslationFlusher {
	const batchSize = opts.batchSize ?? DEFAULT_BATCH_SIZE;
	const debounceMs = opts.debounceMs ?? DEFAULT_DEBOUNCE_MS;
	const maxWaitMs = opts.maxWaitMs ?? DEFAULT_MAX_WAIT_MS;
	const maxRetries = opts.maxRetries ?? DEFAULT_MAX_RETRIES;
	const backoffMs = opts.backoffMs ?? DEFAULT_BACKOFF_MS;
	const normalMaxBytes = opts.normalMaxBytes ?? FLUSHER_NORMAL_MAX_BYTES;
	const keepaliveBudgetBytes = opts.keepaliveBudgetBytes ?? FLUSHER_KEEPALIVE_BUDGET_BYTES;
	const now = opts.now ?? (() => Date.now());
	const createMutationId = opts.createMutationId ?? (() => crypto.randomUUID());

	const pendingStore: PendingStore | null =
		opts.storage && opts.dbScope && opts.userId && opts.watchlistId != null
			? createPendingStore({
					storage: opts.storage,
					dbScope: opts.dbScope,
					userId: opts.userId,
					watchlistId: opts.watchlistId,
					now,
					onStorageError: opts.onStorageError,
				})
			: null;

	const lanes = new Map<number, ItemLane>();
	const confirmedMutations = new Map<string, { itemId: number; translationVersion: number }>();
	const listeners = new Set<FlusherListener>();
	const keepaliveDispatchedIds = new Set<string>();

	let seqCounter = 0;
	let recovered = false;
	let transportInFlight = false;
	let currentDrainPromise: Promise<void> | null = null;
	let keepaliveInFlightCount = 0;
	let timer: ReturnType<typeof setTimeout> | null = null;
	let lastEnqueueAtMs = 0;
	let lastError: string | null = null;

	// Accumulators for active explicit flush() callers.
	type FlushWaiter = {
		waitForBackoff: boolean;
		confirmedIds: Set<number>;
		rejectedIds: Set<number>;
		failedIds: Set<number>;
		resolve: (res: FlushResult) => void;
	};
	const flushWaiters = new Set<FlushWaiter>();

	function recordConfirmedMutation(mutationId: string, itemId: number, translationVersion: number) {
		confirmedMutations.set(mutationId, { itemId, translationVersion });
		while (confirmedMutations.size > MAX_CONFIRMED_MUTATIONS) {
			const oldest = confirmedMutations.keys().next().value;
			if (oldest === undefined) break;
			confirmedMutations.delete(oldest);
		}
	}

	function getConfirmedVersion(mutationId: string, itemId: number): number | null {
		const hit = confirmedMutations.get(mutationId);
		if (!hit || hit.itemId !== itemId) return null;
		return hit.translationVersion;
	}

	function getSnapshot(): FlusherSnapshot {
		let pendingCount = 0;
		let inFlightCount = 0;
		for (const lane of lanes.values()) {
			if (lane.inFlight) {
				pendingCount++;
				if (transportInFlight) inFlightCount++;
			}
			if (lane.queued) pendingCount++;
		}
		return { pendingCount, inFlightCount, lastError };
	}

	function emit(event: FlusherEvent) {
		const snap = getSnapshot();
		for (const listener of [...listeners]) {
			listener(event, snap);
		}
	}

	function cleanupLane(itemId: number) {
		const lane = lanes.get(itemId);
		if (lane && !lane.inFlight && !lane.queued) {
			lanes.delete(itemId);
		}
	}

	function clearTimer() {
		if (timer !== null) {
			clearTimeout(timer);
			timer = null;
		}
	}

	function collectRootCandidates(): MutationEntry[] {
		const out: MutationEntry[] = [];
		for (const lane of lanes.values()) {
			if (lane.inFlight) {
				if (!lane.inFlight.paused) out.push(lane.inFlight);
			} else if (lane.queued && lane.queued.parentMutationId === null && !lane.queued.paused) {
				out.push(lane.queued);
			}
		}
		out.sort((a, b) => a.seq - b.seq);
		return out;
	}

	function collectAllPendingIds(): number[] {
		const ids = new Set<number>();
		for (const [id, lane] of lanes.entries()) {
			if (lane.inFlight || lane.queued) ids.add(id);
		}
		return [...ids];
	}

	function settleFlushWaiters() {
		if (flushWaiters.size === 0 || transportInFlight) return;
		const currentMs = now();
		const candidates = collectRootCandidates();
		const hasImmediatelyEligible = candidates.some((e) => e.nextEligibleAtMs <= currentMs);
		if (hasImmediatelyEligible) return;
		const hasBackoffDeferred = candidates.some((e) => e.nextEligibleAtMs > currentMs);
		for (const waiter of [...flushWaiters]) {
			if (waiter.waitForBackoff && hasBackoffDeferred) continue;
			flushWaiters.delete(waiter);
			waiter.resolve({
				confirmedIds: [...waiter.confirmedIds],
				rejectedIds: [...waiter.rejectedIds],
				failedIds: [...waiter.failedIds],
				pendingIds: collectAllPendingIds(),
			});
		}
	}

	function notifyWaiters(kind: "confirmed" | "rejected" | "failed", itemId: number) {
		for (const waiter of flushWaiters) {
			if (kind === "confirmed") waiter.confirmedIds.add(itemId);
			else if (kind === "rejected") waiter.rejectedIds.add(itemId);
			else waiter.failedIds.add(itemId);
		}
	}

	function failEntry(
		itemId: number,
		entry: MutationEntry,
		reason: "conflict" | "client_error" | "parent_failed",
	) {
		pendingStore?.remove(entry.mutationId);
		keepaliveDispatchedIds.delete(entry.mutationId);
		if (reason === "conflict") notifyWaiters("rejected", itemId);
		else notifyWaiters("failed", itemId);
		emit({ type: "rejected", itemId, mutationId: entry.mutationId, reason });
	}

	function handleConfirmed(itemId: number, expectedMutationId: string, translationVersion: number) {
		const lane = lanes.get(itemId);
		if (!lane) return;
		const active =
			lane.inFlight?.mutationId === expectedMutationId
				? lane.inFlight
				: lane.queued?.mutationId === expectedMutationId
					? lane.queued
					: null;
		if (!active) return;

		recordConfirmedMutation(active.mutationId, itemId, translationVersion);

		// Crash-safe ordering: advance & persist queued child BEFORE removing confirmed parent key.
		if (lane.inFlight === active && lane.queued?.parentMutationId === active.mutationId) {
			lane.queued = {
				...lane.queued,
				parentMutationId: null,
				record: { ...lane.queued.record, baseTranslationVersion: translationVersion },
			};
			if (lane.queued.persisted) {
				pendingStore?.save(toPersisted(lane.queued));
			}
		}

		if (lane.inFlight === active) lane.inFlight = null;
		else if (lane.queued === active) lane.queued = null;
		cleanupLane(itemId);

		pendingStore?.remove(active.mutationId);
		keepaliveDispatchedIds.delete(active.mutationId);
		notifyWaiters("confirmed", itemId);
		emit({
			type: "confirmed",
			itemId,
			mutationId: active.mutationId,
			translationVersion,
			record: active.record,
		});
	}

	function handleRejectedConflict(itemId: number, expectedMutationId: string) {
		const lane = lanes.get(itemId);
		if (!lane || lane.inFlight?.mutationId !== expectedMutationId) return;
		const parent = lane.inFlight;
		lane.inFlight = null;
		failEntry(itemId, parent, "conflict");

		if (lane.queued?.parentMutationId === parent.mutationId) {
			const child = lane.queued;
			lane.queued = null;
			failEntry(itemId, child, "parent_failed");
		}
		cleanupLane(itemId);
	}

	function handlePermanentClientError(itemId: number, expectedMutationId: string, status: number) {
		const lane = lanes.get(itemId);
		if (!lane || lane.inFlight?.mutationId !== expectedMutationId) return;
		const parent = lane.inFlight;
		lane.inFlight = null;
		failEntry(itemId, parent, "client_error");

		if (lane.queued?.parentMutationId === parent.mutationId) {
			// Auth/not-found errors invalidate child too; 400/413 never mutated D1 so full child can unlink.
			if (status === 400 || status === 413) {
				if (lane.queued.record.mode === "quote_only") {
					const child = lane.queued;
					lane.queued = null;
					failEntry(itemId, child, "parent_failed");
				} else {
					lane.queued = {
						...lane.queued,
						parentMutationId: null,
						record: {
							...lane.queued.record,
							baseTranslationVersion: parent.record.baseTranslationVersion,
						},
					};
					if (lane.queued.persisted) pendingStore?.save(toPersisted(lane.queued));
				}
			} else {
				const child = lane.queued;
				lane.queued = null;
				failEntry(itemId, child, "parent_failed");
			}
		}
		cleanupLane(itemId);
	}

	function scheduleNext(forceImmediate = false) {
		if (transportInFlight) return;
		clearTimer();
		const candidates = collectRootCandidates();
		if (candidates.length === 0) {
			settleFlushWaiters();
			return;
		}
		const currentMs = now();
		const eligible = candidates.filter((e) => e.nextEligibleAtMs <= currentMs);
		const earliestBackoff = candidates
			.filter((e) => e.nextEligibleAtMs > currentMs)
			.reduce((min, e) => Math.min(min, e.nextEligibleAtMs), Number.POSITIVE_INFINITY);

		let delayMs: number;
		if (eligible.length === 0) {
			delayMs = Math.max(0, earliestBackoff - currentMs);
		} else {
			const totalBytes = entriesPayloadByteLength(eligible);
			const oldestFirstQueued = eligible.reduce(
				(min, e) => Math.min(min, e.firstQueuedAtMs),
				Number.POSITIVE_INFINITY,
			);
			const hitBatchOrWaiter =
				forceImmediate ||
				flushWaiters.size > 0 ||
				eligible.length >= batchSize ||
				totalBytes >= normalMaxBytes;
			if (hitBatchOrWaiter) {
				delayMs = 0;
			} else {
				const debounceDue = Math.max(0, lastEnqueueAtMs + debounceMs - currentMs);
				const maxWaitDue = Math.max(0, oldestFirstQueued + maxWaitMs - currentMs);
				delayMs = Math.min(debounceDue, maxWaitDue);
			}
		}

		if (delayMs === 0) {
			void runDrain(forceImmediate);
		} else {
			timer = setTimeout(() => {
				timer = null;
				void runDrain(false);
			}, delayMs);
		}
	}

	function sliceEligibleBatch(): MutationEntry[] {
		const currentMs = now();
		const eligible = collectRootCandidates().filter((e) => e.nextEligibleAtMs <= currentMs);
		const batch: MutationEntry[] = [];
		let batchBytes = ITEMS_WRAPPER_BYTES;

		for (const entry of eligible) {
			if (batch.length >= batchSize) break;
			const wire = toWireInput(entry.record);
			const entryBytes = wireEntryByteLength(wire);
			if (ITEMS_WRAPPER_BYTES + entryBytes > TRANSLATIONS_BODY_MAX_BYTES) {
				const lane = lanes.get(entry.record.id);
				if (lane) {
					if (lane.queued === entry) {
						lane.inFlight = entry;
						lane.queued = null;
					}
					handlePermanentClientError(entry.record.id, entry.mutationId, 413);
					lastError = "Translation payload exceeds 512 KiB server limit";
					emit({
						type: "error",
						message: lastError,
						status: 413,
						itemIds: [entry.record.id],
						permanent: true,
					});
				}
				continue;
			}
			const nextBytes =
				batch.length === 0 ? ITEMS_WRAPPER_BYTES + entryBytes : batchBytes + 1 + entryBytes;
			if (batch.length > 0 && nextBytes > normalMaxBytes) break;
			batch.push(entry);
			batchBytes = nextBytes;
		}
		return batch;
	}

	async function runDrain(explicitFlush: boolean): Promise<void> {
		if (transportInFlight) return currentDrainPromise ?? undefined;

		const drain = (async () => {
			transportInFlight = true;
			clearTimer();
			try {
				for (;;) {
					const batch = sliceEligibleBatch();
					if (batch.length === 0) break;

					// Promote queued entries into lane.inFlight BEFORE awaiting network.
					for (const entry of batch) {
						const lane = lanes.get(entry.record.id);
						if (lane && lane.queued === entry) {
							lane.inFlight = entry;
							lane.queued = null;
						}
					}

					const wire = batch.map((e) => toWireInput(e.record));
					try {
						const res = await opts.putBatch(wire);
						lastError = null;
						const confirmedMap = new Map(res.updated.map((u) => [u.id, u.translationVersion]));
						const rejectedSet = new Set(res.rejectedIds);

						for (const entry of batch) {
							const confirmedVersion = confirmedMap.get(entry.record.id);
							if (confirmedVersion !== undefined) {
								handleConfirmed(entry.record.id, entry.mutationId, confirmedVersion);
							} else if (rejectedSet.has(entry.record.id)) {
								handleRejectedConflict(entry.record.id, entry.mutationId);
							} else {
								// Defensive: treat omitted ID as conflict rather than hanging.
								handleRejectedConflict(entry.record.id, entry.mutationId);
							}
						}
					} catch (err) {
						const status = errorStatusOf(err);
						const message = err instanceof Error ? err.message : String(err);
						lastError = message;

						if (isRetryableStatus(status)) {
							const currentMs = now();
							const failedIds: number[] = [];
							let anyPermanent = false;
							for (const entry of batch) {
								const lane = lanes.get(entry.record.id);
								if (!lane || lane.inFlight?.mutationId !== entry.mutationId) continue;
								entry.attempts += 1;
								failedIds.push(entry.record.id);
								if (entry.attempts <= maxRetries) {
									const delay =
										backoffMs[Math.min(entry.attempts - 1, backoffMs.length - 1)] ?? 1_500;
									entry.nextEligibleAtMs = currentMs + delay;
								} else {
									anyPermanent = true;
									entry.paused = true;
									entry.persisted = true;
									pendingStore?.save(toPersisted(entry));
									if (lane.queued) {
										lane.queued.persisted = true;
										pendingStore?.save(toPersisted(lane.queued));
									}
									notifyWaiters("failed", entry.record.id);
								}
							}
							if (failedIds.length > 0) {
								emit({
									type: "error",
									message,
									status,
									itemIds: failedIds,
									permanent: anyPermanent,
								});
							}
						} else {
							const failedIds: number[] = [];
							for (const entry of batch) {
								const lane = lanes.get(entry.record.id);
								if (!lane || lane.inFlight?.mutationId !== entry.mutationId) continue;
								failedIds.push(entry.record.id);
								handlePermanentClientError(entry.record.id, entry.mutationId, status);
							}
							if (failedIds.length > 0) {
								emit({
									type: "error",
									message,
									status,
									itemIds: failedIds,
									permanent: true,
								});
							}
						}
					}

					// Continue draining immediately only when explicit flush, full batch, or waiters remain.
					const remainingEligible = collectRootCandidates().filter(
						(e) => e.nextEligibleAtMs <= now(),
					);
					if (remainingEligible.length === 0) break;
					const remBytes = entriesPayloadByteLength(remainingEligible);
					if (
						!explicitFlush &&
						flushWaiters.size === 0 &&
						remainingEligible.length < batchSize &&
						remBytes < normalMaxBytes
					) {
						break;
					}
				}
			} finally {
				transportInFlight = false;
				currentDrainPromise = null;
				settleFlushWaiters();
				if (collectRootCandidates().length > 0) {
					scheduleNext(false);
				}
			}
		})();

		currentDrainPromise = drain;
		return drain;
	}

	function enqueue(
		record: NormalizedTranslationWriteItem,
		enqueueOpts?: {
			dependsOnMutationId?: string | null;
			onEnqueued?: (effective: NormalizedTranslationWriteItem) => void;
		},
	): string {
		const currentMs = now();
		lastEnqueueAtMs = currentMs;
		let workingRecord = { ...record };

		// If the mutation was generated while its parent confirmed, advance strictly by matching mutationId.
		const depId = enqueueOpts?.dependsOnMutationId ?? null;
		if (depId) {
			const confirmedVersion = getConfirmedVersion(depId, workingRecord.id);
			if (confirmedVersion !== null) {
				workingRecord = { ...workingRecord, baseTranslationVersion: confirmedVersion };
			}
		}

		let lane = lanes.get(workingRecord.id);
		if (!lane) {
			lane = { inFlight: null, queued: null };
			lanes.set(workingRecord.id, lane);
		}

		// Resume paused in-flight entry if new activity occurs on the same item.
		if (lane.inFlight?.paused) {
			lane.inFlight.paused = false;
			lane.inFlight.attempts = 0;
			lane.inFlight.nextEligibleAtMs = currentMs;
		}

		let finalMutationId = workingRecord.mutationId;

		if (workingRecord.mode === "quote_only") {
			if (
				lane.queued &&
				lane.queued.record.contentVersion === workingRecord.contentVersion &&
				(lane.queued.record.mode === "initial" || lane.queued.record.mode === "force")
			) {
				// Merge quote supplement into unsent full body write so body is never lost.
				const prevId = lane.queued.mutationId;
				const wasPersisted = lane.queued.persisted;
				finalMutationId = createMutationId();
				lane.queued = {
					...lane.queued,
					mutationId: finalMutationId,
					seq: ++seqCounter,
					record: {
						...lane.queued.record,
						mutationId: finalMutationId,
						quotedTranslatedText: workingRecord.quotedTranslatedText,
					},
				};
				if (wasPersisted) pendingStore?.save(toPersisted(lane.queued));
				pendingStore?.remove(prevId);
				keepaliveDispatchedIds.delete(prevId);
			} else if (lane.queued) {
				const prevId = lane.queued.mutationId;
				const inheritedParent = lane.queued.parentMutationId;
				const wasPersisted = lane.queued.persisted;
				lane.queued = {
					mutationId: finalMutationId,
					parentMutationId: inheritedParent,
					seq: ++seqCounter,
					createdAtMs: currentMs,
					record: workingRecord,
					attempts: 0,
					firstQueuedAtMs: currentMs,
					nextEligibleAtMs: currentMs,
					persisted: wasPersisted,
					paused: false,
				};
				if (wasPersisted) pendingStore?.save(toPersisted(lane.queued));
				pendingStore?.remove(prevId);
				keepaliveDispatchedIds.delete(prevId);
			} else {
				lane.queued = {
					mutationId: finalMutationId,
					parentMutationId: lane.inFlight ? lane.inFlight.mutationId : null,
					seq: ++seqCounter,
					createdAtMs: currentMs,
					record: workingRecord,
					attempts: 0,
					firstQueuedAtMs: currentMs,
					nextEligibleAtMs: currentMs,
					persisted: false,
					paused: false,
				};
			}
		} else if (lane.queued) {
			// Replacing an unsent queued mutation inherits its parentMutationId (closes triple re-translate).
			const prevId = lane.queued.mutationId;
			const inheritedParent = lane.queued.parentMutationId;
			const wasPersisted = lane.queued.persisted;
			lane.queued = {
				mutationId: finalMutationId,
				parentMutationId: inheritedParent,
				seq: ++seqCounter,
				createdAtMs: currentMs,
				record: workingRecord,
				attempts: 0,
				firstQueuedAtMs: currentMs,
				nextEligibleAtMs: currentMs,
				persisted: wasPersisted,
				paused: false,
			};
			if (wasPersisted) pendingStore?.save(toPersisted(lane.queued));
			pendingStore?.remove(prevId);
			keepaliveDispatchedIds.delete(prevId);
		} else {
			lane.queued = {
				mutationId: finalMutationId,
				parentMutationId: lane.inFlight ? lane.inFlight.mutationId : null,
				seq: ++seqCounter,
				createdAtMs: currentMs,
				record: workingRecord,
				attempts: 0,
				firstQueuedAtMs: currentMs,
				nextEligibleAtMs: currentMs,
				persisted: false,
				paused: false,
			};
		}

		enqueueOpts?.onEnqueued?.(lane.queued.record);
		scheduleNext(false);
		return finalMutationId;
	}

	function recoverPendingOnce(): number {
		if (recovered || !pendingStore) return 0;
		recovered = true;
		const loaded = pendingStore.loadAll();
		if (loaded.length === 0) return 0;

		const currentMs = now();
		const loadedIds = new Set(loaded.map((r) => r.mutationId));
		let restoredCount = 0;

		for (const item of loaded) {
			seqCounter = Math.max(seqCounter, item.seq);
			const id = item.record.id;
			let lane = lanes.get(id);
			if (!lane) {
				lane = { inFlight: null, queued: null };
				lanes.set(id, lane);
			}

			const hasLoadedParent =
				item.parentMutationId !== null && loadedIds.has(item.parentMutationId);
			const entry: MutationEntry = {
				mutationId: item.mutationId,
				parentMutationId: hasLoadedParent ? item.parentMutationId : null,
				seq: item.seq,
				createdAtMs: item.createdAtMs,
				record: item.record,
				attempts: 0,
				firstQueuedAtMs: currentMs,
				nextEligibleAtMs: currentMs,
				persisted: true,
				paused: false,
			};

			if (!lane.inFlight && !lane.queued) {
				if (entry.parentMutationId === null) {
					lane.inFlight = entry;
				} else {
					lane.queued = entry;
				}
				restoredCount++;
			} else if (
				lane.inFlight &&
				!lane.queued &&
				entry.parentMutationId === lane.inFlight.mutationId
			) {
				lane.queued = entry;
				restoredCount++;
			} else if (!lane.queued) {
				lane.queued = entry;
				restoredCount++;
			} else {
				// Newer mutation supersedes older orphan for the same item.
				pendingStore.remove(lane.queued.mutationId);
				lane.queued = { ...entry, parentMutationId: lane.queued.parentMutationId };
				restoredCount++;
			}
		}

		if (restoredCount > 0) scheduleNext(true);
		return restoredCount;
	}

	function removeItem(itemId: number): void {
		const lane = lanes.get(itemId);
		if (!lane) return;
		if (lane.inFlight) {
			pendingStore?.remove(lane.inFlight.mutationId);
			keepaliveDispatchedIds.delete(lane.inFlight.mutationId);
		}
		if (lane.queued) {
			pendingStore?.remove(lane.queued.mutationId);
			keepaliveDispatchedIds.delete(lane.queued.mutationId);
		}
		lanes.delete(itemId);
		settleFlushWaiters();
	}

	function flush(flushOpts?: { waitForBackoff?: boolean }): Promise<FlushResult> {
		const currentMs = now();
		// Explicit flush resumes paused retry-exhausted entries.
		for (const lane of lanes.values()) {
			if (lane.inFlight?.paused) {
				lane.inFlight.paused = false;
				lane.inFlight.attempts = 0;
				lane.inFlight.nextEligibleAtMs = currentMs;
			}
			if (lane.queued?.paused) {
				lane.queued.paused = false;
				lane.queued.attempts = 0;
				lane.queued.nextEligibleAtMs = currentMs;
			}
		}

		const waitForBackoff = flushOpts?.waitForBackoff ?? false;
		const candidates = collectRootCandidates();
		if (!transportInFlight && candidates.length === 0) {
			return Promise.resolve({
				confirmedIds: [],
				rejectedIds: [],
				failedIds: [],
				pendingIds: collectAllPendingIds(),
			});
		}

		return new Promise<FlushResult>((resolve) => {
			const waiter: FlushWaiter = {
				waitForBackoff,
				confirmedIds: new Set(),
				rejectedIds: new Set(),
				failedIds: new Set(),
				resolve,
			};
			flushWaiters.add(waiter);
			if (!transportInFlight) {
				const eligible = candidates.some((e) => e.nextEligibleAtMs <= now());
				if (eligible) {
					void runDrain(true);
				} else if (!waitForBackoff) {
					settleFlushWaiters();
				} else {
					scheduleNext(false);
				}
			}
		});
	}

	function flushKeepalive(): number {
		// 1. Always persist ALL unconfirmed entries first (preserving causal parentMutationId + seq).
		const allEntries: MutationEntry[] = [];
		for (const lane of lanes.values()) {
			if (lane.inFlight) allEntries.push(lane.inFlight);
			if (lane.queued) allEntries.push(lane.queued);
		}
		allEntries.sort((a, b) => a.seq - b.seq);
		for (const entry of allEntries) {
			entry.persisted = true;
			pendingStore?.save(toPersisted(entry));
		}

		// 2. Preserve single-flight: never spawn a competing keepalive PUT while normal PUT is in flight.
		if (transportInFlight) return 0;

		// 3. Deduplicate repeated unload events (hidden -> pagehide -> dispose).
		const rootCandidates = collectRootCandidates().filter(
			(e) => !keepaliveDispatchedIds.has(e.mutationId),
		);
		if (rootCandidates.length === 0) return 0;

		// 4. Pack chunks respecting the shared page-wide 48 KiB keepalive budget.
		let dispatchedCount = 0;
		let remaining = [...rootCandidates];
		while (remaining.length > 0) {
			const budgetLeft = keepaliveBudgetBytes - pageKeepaliveInFlightBytes;
			if (budgetLeft <= 0) break;

			const chunk: MutationEntry[] = [];
			const wireChunk: ItemTranslationWriteInput[] = [];
			const nextRemaining: MutationEntry[] = [];
			let chunkBytes = ITEMS_WRAPPER_BYTES;

			for (const entry of remaining) {
				if (chunk.length >= batchSize) {
					nextRemaining.push(entry);
					continue;
				}
				const wire = toWireInput(entry.record);
				const entryBytes = wireEntryByteLength(wire);
				const nextBytes =
					chunk.length === 0 ? ITEMS_WRAPPER_BYTES + entryBytes : chunkBytes + 1 + entryBytes;
				if (nextBytes <= budgetLeft) {
					chunk.push(entry);
					wireChunk.push(wire);
					chunkBytes = nextBytes;
				} else {
					nextRemaining.push(entry);
				}
			}

			if (chunk.length === 0) break;

			pageKeepaliveInFlightBytes += chunkBytes;
			keepaliveInFlightCount += 1;
			dispatchedCount += chunk.length;

			for (const entry of chunk) {
				keepaliveDispatchedIds.add(entry.mutationId);
				const lane = lanes.get(entry.record.id);
				if (lane && lane.queued === entry) {
					lane.inFlight = entry;
					lane.queued = null;
				}
			}

			void opts
				.putBatch(wireChunk, { keepalive: true })
				.then((res) => {
					const confirmedMap = new Map(res.updated.map((u) => [u.id, u.translationVersion]));
					const rejectedSet = new Set(res.rejectedIds);
					for (const entry of chunk) {
						const v = confirmedMap.get(entry.record.id);
						if (v !== undefined) {
							handleConfirmed(entry.record.id, entry.mutationId, v);
						} else if (rejectedSet.has(entry.record.id)) {
							handleRejectedConflict(entry.record.id, entry.mutationId);
						}
					}
				})
				.catch(() => {
					// Already persisted in pending-store; leave for replay on next session.
				})
				.finally(() => {
					pageKeepaliveInFlightBytes = Math.max(0, pageKeepaliveInFlightBytes - chunkBytes);
					keepaliveInFlightCount = Math.max(0, keepaliveInFlightCount - 1);
				});

			remaining = nextRemaining;
		}

		return dispatchedCount;
	}

	function hasActiveWork(): boolean {
		return lanes.size > 0 || transportInFlight || keepaliveInFlightCount > 0;
	}

	function subscribe(listener: FlusherListener): () => void {
		listeners.add(listener);
		return () => {
			listeners.delete(listener);
		};
	}

	function getLatestMutationId(itemId: number): string | null {
		const lane = lanes.get(itemId);
		if (!lane) return null;
		return lane.queued?.mutationId ?? lane.inFlight?.mutationId ?? null;
	}

	return {
		subscribe,
		getSnapshot,
		getLatestMutationId,
		getConfirmedVersion,
		recoverPendingOnce,
		enqueue,
		removeItem,
		flush,
		flushKeepalive,
		hasActiveWork,
	};
}

// Page-session shared pub/sub flusher registry keyed by `${dbScope}:${userId}:${watchlistId}`.
type RegistryEntry = {
	flusher: TranslationFlusher;
	subscriberCount: number;
};

const sharedRegistry = new Map<string, RegistryEntry>();

export function flusherScopeKey(dbScope: string, userId: string, watchlistId: number): string {
	return `${dbScope}:${userId}:${watchlistId}`;
}

export function acquireSharedFlusher(
	scopeKey: string,
	factory: () => TranslationFlusher,
): { flusher: TranslationFlusher; release: () => void } {
	let entry = sharedRegistry.get(scopeKey);
	if (!entry) {
		entry = { flusher: factory(), subscriberCount: 0 };
		sharedRegistry.set(scopeKey, entry);
	}
	entry.subscriberCount += 1;

	let released = false;
	const tryEvict = () => {
		const cur = sharedRegistry.get(scopeKey);
		if (cur && cur.subscriberCount <= 0 && !cur.flusher.hasActiveWork()) {
			sharedRegistry.delete(scopeKey);
		}
	};

	const unsubEvict = entry.flusher.subscribe(() => {
		queueMicrotask(tryEvict);
	});

	return {
		flusher: entry.flusher,
		release() {
			if (released) return;
			released = true;
			unsubEvict();
			const cur = sharedRegistry.get(scopeKey);
			if (cur) {
				cur.subscriberCount = Math.max(0, cur.subscriberCount - 1);
				tryEvict();
			}
		},
	};
}

export function getSharedFlusherRegistrySizeForTest(): number {
	return sharedRegistry.size;
}

export function resetSharedFlusherRegistryForTest(): void {
	sharedRegistry.clear();
}
