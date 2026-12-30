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
	supersededWalIds?: Set<string>;
	deferredParentWalIds?: Set<string>;
	fromRecovery: boolean;
	seq: number;
	createdAtMs: number;
	record: NormalizedTranslationWriteItem;
	attempts: number;
	firstQueuedAtMs: number;
	nextEligibleAtMs: number;
	persisted: boolean;
	persistedOk: boolean;
	paused: boolean;
};

type ItemLane = {
	inFlight: MutationEntry | null;
	pending: MutationEntry[];
};

function toPersisted(e: MutationEntry): PersistedMutationRecord {
	const supersedesMutationIds = e.supersededWalIds?.size ? [...e.supersededWalIds] : undefined;
	return {
		mutationId: e.mutationId,
		parentMutationId: e.parentMutationId,
		...(supersedesMutationIds ? { supersedesMutationIds } : {}),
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
	onIdle: (listener: () => void) => () => void;
	getSnapshot: () => FlusherSnapshot;
	getLatestMutationId: (itemId: number) => string | null;
	getConfirmedVersion: (
		mutationId: string,
		itemId: number,
		contentVersion?: number,
	) => number | null;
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
	resumePaused: () => number;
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
					onStorageError: (msg) => {
						lastError = msg;
						opts.onStorageError?.(msg);
						emit({ type: "error", message: msg, status: 0, itemIds: [], permanent: true });
					},
				})
			: null;

	const lanes = new Map<number, ItemLane>();
	const confirmedMutations = new Map<
		string,
		{ itemId: number; contentVersion: number; translationVersion: number }
	>();
	const listeners = new Set<FlusherListener>();
	const idleListeners = new Set<() => void>();
	const keepaliveDispatchedIds = new Set<string>();
	const keepaliveInFlightIds = new Set<string>();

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

	function recordConfirmedMutation(
		mutationId: string,
		itemId: number,
		contentVersion: number,
		translationVersion: number,
	) {
		confirmedMutations.set(mutationId, { itemId, contentVersion, translationVersion });
		while (confirmedMutations.size > MAX_CONFIRMED_MUTATIONS) {
			const oldest = confirmedMutations.keys().next().value;
			if (oldest === undefined) break;
			confirmedMutations.delete(oldest);
		}
	}

	function getConfirmedVersion(
		mutationId: string,
		itemId: number,
		contentVersion?: number,
	): number | null {
		const hit = confirmedMutations.get(mutationId);
		if (!hit || hit.itemId !== itemId) return null;
		if (contentVersion !== undefined && hit.contentVersion !== contentVersion) return null;
		return hit.translationVersion;
	}

	function notifyIdleIfQuiescent() {
		if (hasActiveWork()) return;
		clearTimer();
		if (idleListeners.size === 0) return;
		for (const listener of [...idleListeners]) {
			listener();
		}
	}

	function createEntry(
		record: NormalizedTranslationWriteItem,
		parentMutationId: string | null,
		currentMs: number,
		persisted: boolean,
		overrides?: {
			seq?: number;
			createdAtMs?: number;
			persistedOk?: boolean;
			fromRecovery?: boolean;
		},
	): MutationEntry {
		return {
			mutationId: record.mutationId,
			parentMutationId,
			fromRecovery: overrides?.fromRecovery ?? false,
			seq: overrides?.seq ?? ++seqCounter,
			createdAtMs: overrides?.createdAtMs ?? currentMs,
			record,
			attempts: 0,
			firstQueuedAtMs: currentMs,
			nextEligibleAtMs: currentMs,
			persisted,
			persistedOk: overrides?.persistedOk ?? persisted,
			paused: false,
		};
	}

	function addSupersededWalId(entry: MutationEntry, walId: string) {
		if (!walId || walId === entry.mutationId) return;
		entry.supersededWalIds ??= new Set();
		entry.supersededWalIds.add(walId);
	}

	function copySupersededWalIds(target: MutationEntry, from?: Set<string>) {
		if (!from?.size) return;
		for (const id of from) addSupersededWalId(target, id);
	}

	function addDeferredParentWalId(entry: MutationEntry, walId: string) {
		if (!walId || walId === entry.mutationId) return;
		entry.deferredParentWalIds ??= new Set();
		entry.deferredParentWalIds.add(walId);
	}

	function copyDeferredParentWalIds(target: MutationEntry, from?: Set<string>) {
		if (!from?.size) return;
		for (const id of from) addDeferredParentWalId(target, id);
	}

	function cleanupWalSet(ids?: Set<string>) {
		if (!ids?.size) return;
		for (const id of [...ids]) {
			if (!pendingStore || pendingStore.remove(id)) {
				ids.delete(id);
			}
		}
	}

	function cleanupStaleWalIds(entry: MutationEntry) {
		cleanupWalSet(entry.supersededWalIds);
		cleanupWalSet(entry.deferredParentWalIds);
	}

	function retireEntryWal(entry: MutationEntry, retainSelfWal = false) {
		cleanupWalSet(entry.supersededWalIds);
		cleanupWalSet(entry.deferredParentWalIds);
		if (retainSelfWal) return;
		if (entry.supersededWalIds?.size) {
			// A superseded WAL key failed removal: replace this entry with a non-executable tombstone
			// carrying the remaining supersedesMutationIds so a later reload still excludes the old key.
			pendingStore?.save({
				...toPersisted(entry),
				tombstone: true,
			});
			return;
		}
		pendingStore?.remove(entry.mutationId);
	}

	function saveEntry(entry: MutationEntry): boolean {
		entry.persisted = true;
		entry.persistedOk = pendingStore?.save(toPersisted(entry)) ?? false;
		if (entry.persistedOk) {
			cleanupStaleWalIds(entry);
		}
		return entry.persistedOk;
	}

	function resumeEntry(entry: MutationEntry | null, currentMs: number) {
		if (!entry?.paused) return;
		entry.paused = false;
		entry.attempts = 0;
		entry.nextEligibleAtMs = currentMs;
	}

	function getSnapshot(): FlusherSnapshot {
		let pendingCount = 0;
		let inFlightCount = 0;
		for (const lane of lanes.values()) {
			if (lane.inFlight) {
				pendingCount++;
				if (transportInFlight || keepaliveInFlightIds.has(lane.inFlight.mutationId)) {
					inFlightCount++;
				}
			}
			pendingCount += lane.pending.length;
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
		if (lane && !lane.inFlight && lane.pending.length === 0) {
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
				if (!lane.inFlight.paused && !keepaliveInFlightIds.has(lane.inFlight.mutationId)) {
					out.push(lane.inFlight);
				}
			} else {
				const head = lane.pending[0];
				if (
					head &&
					head.parentMutationId === null &&
					!head.paused &&
					!keepaliveInFlightIds.has(head.mutationId)
				) {
					out.push(head);
				}
			}
		}
		out.sort((a, b) => a.seq - b.seq);
		return out;
	}

	function collectAllPendingIds(): number[] {
		const ids = new Set<number>();
		for (const [id, lane] of lanes.entries()) {
			if (lane.inFlight || lane.pending.length > 0) ids.add(id);
		}
		return [...ids];
	}

	function settleFlushWaiters() {
		if (flushWaiters.size === 0 || transportInFlight || keepaliveInFlightCount > 0) return;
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
		retireEntryWal(entry);
		keepaliveDispatchedIds.delete(entry.mutationId);
		if (reason === "conflict") notifyWaiters("rejected", itemId);
		else notifyWaiters("failed", itemId);
		emit({ type: "rejected", itemId, mutationId: entry.mutationId, reason });
	}

	function cascadeParentFailure(itemId: number, lane: ItemLane, failedParent: MutationEntry) {
		let failed = failedParent;
		while (lane.pending[0]?.parentMutationId === failed.mutationId) {
			const child = lane.pending[0];
			const sameContent = child.record.contentVersion === failed.record.contentVersion;
			if (!sameContent && child.record.mode !== "quote_only") {
				lane.pending[0] = { ...child, parentMutationId: null };
				if (lane.pending[0].persisted) saveEntry(lane.pending[0]);
				break;
			}
			lane.pending.shift();
			failEntry(itemId, child, "parent_failed");
			failed = child;
		}
	}

	function handleConfirmed(itemId: number, expectedMutationId: string, translationVersion: number) {
		const lane = lanes.get(itemId);
		if (!lane) return;
		const head = lane.pending[0] ?? null;
		const active =
			lane.inFlight?.mutationId === expectedMutationId
				? lane.inFlight
				: head?.mutationId === expectedMutationId
					? head
					: null;
		if (!active) return;

		recordConfirmedMutation(
			active.mutationId,
			itemId,
			active.record.contentVersion,
			translationVersion,
		);

		// Crash-safe ordering: advance & persist next pending child BEFORE removing confirmed parent key.
		let retainParentWal = false;
		if (lane.inFlight === active && head?.parentMutationId === active.mutationId) {
			const sameContent = head.record.contentVersion === active.record.contentVersion;
			const nextHead: MutationEntry = {
				...head,
				parentMutationId: null,
				record: sameContent
					? { ...head.record, baseTranslationVersion: translationVersion }
					: head.record,
			};
			if (nextHead.persisted) {
				const saved = saveEntry(nextHead);
				if (!saved && sameContent) {
					retainParentWal = true;
					addDeferredParentWalId(nextHead, active.mutationId);
					copySupersededWalIds(nextHead, active.supersededWalIds);
				}
			}
			lane.pending[0] = nextHead;
		}

		if (lane.inFlight === active) lane.inFlight = null;
		else if (head === active) lane.pending.shift();
		cleanupLane(itemId);

		retireEntryWal(active, retainParentWal);
		keepaliveDispatchedIds.delete(active.mutationId);
		notifyWaiters("confirmed", itemId);
		emit({
			type: "confirmed",
			itemId,
			mutationId: active.mutationId,
			translationVersion,
			record: active.record,
		});
		notifyIdleIfQuiescent();
	}

	function handleRejectedConflict(itemId: number, expectedMutationId: string) {
		const lane = lanes.get(itemId);
		if (!lane || lane.inFlight?.mutationId !== expectedMutationId) return;
		const parent = lane.inFlight;
		lane.inFlight = null;

		const head = lane.pending[0];
		// If a recovered ancestor fails CAS and its recovered child carries the exact same
		// baseTranslationVersion, the child may already be committed on the server (lost ACK).
		// Probe the child idempotently without emitting a spurious conflict for the obsolete ancestor.
		if (
			parent.fromRecovery &&
			head?.fromRecovery &&
			head.parentMutationId === parent.mutationId &&
			head.record.contentVersion === parent.record.contentVersion &&
			head.record.baseTranslationVersion === parent.record.baseTranslationVersion
		) {
			keepaliveDispatchedIds.delete(parent.mutationId);
			const nextHead: MutationEntry = { ...head, parentMutationId: null };
			copyDeferredParentWalIds(nextHead, parent.deferredParentWalIds);
			copyDeferredParentWalIds(nextHead, parent.supersededWalIds);
			addDeferredParentWalId(nextHead, parent.mutationId);
			if (nextHead.persisted) saveEntry(nextHead);
			lane.pending[0] = nextHead;
			cleanupLane(itemId);
			notifyIdleIfQuiescent();
			return;
		}

		failEntry(itemId, parent, "conflict");
		cascadeParentFailure(itemId, lane, parent);
		cleanupLane(itemId);
		notifyIdleIfQuiescent();
	}

	function handlePermanentClientError(itemId: number, expectedMutationId: string, status: number) {
		const lane = lanes.get(itemId);
		if (!lane || lane.inFlight?.mutationId !== expectedMutationId) return;
		const parent = lane.inFlight;
		lane.inFlight = null;
		failEntry(itemId, parent, "client_error");

		const head = lane.pending[0];
		if (head?.parentMutationId === parent.mutationId) {
			const sameContent = head.record.contentVersion === parent.record.contentVersion;
			// Different contentVersion full writes keep their own base; same-version 400/413 never mutated D1.
			if (!sameContent && head.record.mode !== "quote_only") {
				lane.pending[0] = { ...head, parentMutationId: null };
				if (lane.pending[0].persisted) saveEntry(lane.pending[0]);
			} else if ((status === 400 || status === 413) && head.record.mode !== "quote_only") {
				lane.pending[0] = {
					...head,
					parentMutationId: null,
					record: {
						...head.record,
						baseTranslationVersion: parent.record.baseTranslationVersion,
					},
				};
				if (lane.pending[0].persisted) saveEntry(lane.pending[0]);
			} else {
				cascadeParentFailure(itemId, lane, parent);
			}
		}
		cleanupLane(itemId);
		notifyIdleIfQuiescent();
	}

	function applyBatchResponse(
		batch: ReadonlyArray<MutationEntry>,
		res: {
			updated: ReadonlyArray<{ id: number; translationVersion: number }>;
			rejectedIds: ReadonlyArray<number>;
		},
		treatOmittedAsConflict: boolean,
	) {
		const confirmedMap = new Map(res.updated.map((u) => [u.id, u.translationVersion]));
		const rejectedSet = new Set(res.rejectedIds);
		for (const entry of batch) {
			const confirmedVersion = confirmedMap.get(entry.record.id);
			if (confirmedVersion !== undefined) {
				handleConfirmed(entry.record.id, entry.mutationId, confirmedVersion);
			} else if (rejectedSet.has(entry.record.id) || treatOmittedAsConflict) {
				handleRejectedConflict(entry.record.id, entry.mutationId);
			}
		}
	}

	function scheduleNext(forceImmediate = false) {
		if (transportInFlight || keepaliveInFlightCount > 0) return;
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
					if (lane.pending[0] === entry) {
						lane.inFlight = entry;
						lane.pending.shift();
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
		if (keepaliveInFlightCount > 0) return undefined;

		const drain = (async () => {
			transportInFlight = true;
			clearTimer();
			try {
				for (;;) {
					const batch = sliceEligibleBatch();
					if (batch.length === 0) break;

					// Promote head pending entries into lane.inFlight BEFORE awaiting network.
					for (const entry of batch) {
						const lane = lanes.get(entry.record.id);
						if (lane && lane.pending[0] === entry) {
							lane.inFlight = entry;
							lane.pending.shift();
						}
					}

					const wire = batch.map((e) => toWireInput(e.record));
					try {
						const res = await opts.putBatch(wire);
						lastError = null;
						applyBatchResponse(batch, res, true);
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
									saveEntry(entry);
									for (const queuedEntry of lane.pending) {
										queuedEntry.paused = true;
										saveEntry(queuedEntry);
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
				notifyIdleIfQuiescent();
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

		// If the mutation was generated while its parent confirmed, advance strictly by matching mutationId + contentVersion.
		const depId = enqueueOpts?.dependsOnMutationId ?? null;
		if (depId) {
			const confirmedVersion = getConfirmedVersion(
				depId,
				workingRecord.id,
				workingRecord.contentVersion,
			);
			if (confirmedVersion !== null) {
				workingRecord = { ...workingRecord, baseTranslationVersion: confirmedVersion };
			}
		}

		let lane = lanes.get(workingRecord.id);
		if (!lane) {
			lane = { inFlight: null, pending: [] };
			lanes.set(workingRecord.id, lane);
		}

		// Resume paused entries on new activity for the same item.
		resumeEntry(lane.inFlight, currentMs);
		for (const p of lane.pending) resumeEntry(p, currentMs);

		let finalMutationId = workingRecord.mutationId;
		const lastIdx = lane.pending.length - 1;
		const lastPending = lastIdx >= 0 ? (lane.pending[lastIdx] ?? null) : null;

		if (
			workingRecord.mode === "quote_only" &&
			lastPending &&
			lastPending.record.contentVersion === workingRecord.contentVersion &&
			(lastPending.record.mode === "initial" || lastPending.record.mode === "force")
		) {
			// Merge quote supplement into unsent full body write so body is never lost.
			const prevId = lastPending.mutationId;
			const wasPersisted = lastPending.persisted;
			const prevSuperseded = lastPending.supersededWalIds;
			const prevDeferred = lastPending.deferredParentWalIds;
			finalMutationId = createMutationId();
			const merged: MutationEntry = {
				...lastPending,
				mutationId: finalMutationId,
				fromRecovery: false,
				seq: ++seqCounter,
				paused: false,
				attempts: 0,
				nextEligibleAtMs: currentMs,
				supersededWalIds: undefined,
				deferredParentWalIds: undefined,
				record: {
					...lastPending.record,
					mutationId: finalMutationId,
					quotedTranslatedText: workingRecord.quotedTranslatedText,
				},
			};
			copySupersededWalIds(merged, prevSuperseded);
			copyDeferredParentWalIds(merged, prevDeferred);
			if (wasPersisted) {
				addSupersededWalId(merged, prevId);
				saveEntry(merged);
			}
			lane.pending[lastIdx] = merged;
			keepaliveDispatchedIds.delete(prevId);
		} else if (lastPending) {
			// Replacing the latest unsent mutation inherits its causal parent only for matching contentVersion.
			const prevId = lastPending.mutationId;
			const predecessor = lastIdx > 0 ? lane.pending[lastIdx - 1] : lane.inFlight;
			const inheritedParent =
				lastPending.parentMutationId &&
				predecessor?.mutationId === lastPending.parentMutationId &&
				predecessor.record.contentVersion === workingRecord.contentVersion
					? lastPending.parentMutationId
					: null;
			const prevSuperseded = lastPending.supersededWalIds;
			const prevDeferred = lastPending.deferredParentWalIds;
			const wasPersisted = lastPending.persisted;
			const replaced = createEntry(workingRecord, inheritedParent, currentMs, wasPersisted);
			copySupersededWalIds(replaced, prevSuperseded);
			copyDeferredParentWalIds(replaced, prevDeferred);
			if (wasPersisted) {
				addSupersededWalId(replaced, prevId);
				saveEntry(replaced);
			}
			lane.pending[lastIdx] = replaced;
			keepaliveDispatchedIds.delete(prevId);
		} else {
			// Link causal parentMutationId only when in-flight write targets the same contentVersion.
			// Different contentVersions still serialize via lane.inFlight without failing on stale conflicts.
			const causalParent =
				lane.inFlight && lane.inFlight.record.contentVersion === workingRecord.contentVersion
					? lane.inFlight.mutationId
					: null;
			lane.pending.push(createEntry(workingRecord, causalParent, currentMs, false));
		}

		const latestEntry = lane.pending[lane.pending.length - 1];
		if (latestEntry) enqueueOpts?.onEnqueued?.(latestEntry.record);
		scheduleNext(false);
		return finalMutationId;
	}

	function recoverPendingOnce(): number {
		if (recovered || !pendingStore) return 0;
		recovered = true;
		const loaded = pendingStore.loadAll();
		if (loaded.length === 0) return 0;

		const currentMs = now();
		const byItem = new Map<number, PersistedMutationRecord[]>();
		for (const item of loaded) {
			seqCounter = Math.max(seqCounter, item.seq);
			const list = byItem.get(item.record.id) ?? [];
			list.push(item);
			byItem.set(item.record.id, list);
		}

		let restoredCount = 0;
		for (const [id, list] of byItem.entries()) {
			if (list.length === 0) continue;

			// 1. Exclude mutations explicitly superseded by a newer persisted replacement/merge or tombstone
			//    (guards crash windows and consecutive removeItem failures before old keys clear).
			const supersededIds = new Set<string>();
			for (const rec of list) {
				if (!rec.supersedesMutationIds) continue;
				for (const oldId of rec.supersedesMutationIds) {
					if (oldId !== rec.mutationId) supersededIds.add(oldId);
				}
			}
			const activeList = list.filter((r) => !r.tombstone && !supersededIds.has(r.mutationId));

			// 2. Build explicit causal chains while preserving ALL independent roots intact
			//    (e.g. concurrent tabs sharing localStorage with independent local seqCounters).
			const byId = new Map(activeList.map((r) => [r.mutationId, r]));
			const childByParent = new Map<string, PersistedMutationRecord>();
			const roots: PersistedMutationRecord[] = [];
			for (const rec of activeList) {
				if (rec.parentMutationId !== null && byId.has(rec.parentMutationId)) {
					const existing = childByParent.get(rec.parentMutationId);
					if (
						!existing ||
						rec.createdAtMs > existing.createdAtMs ||
						(rec.createdAtMs === existing.createdAtMs && rec.seq >= existing.seq)
					) {
						childByParent.set(rec.parentMutationId, rec);
					}
				} else {
					roots.push(rec);
				}
			}

			roots.sort(
				(a, b) =>
					a.record.contentVersion - b.record.contentVersion ||
					a.record.baseTranslationVersion - b.record.baseTranslationVersion ||
					a.createdAtMs - b.createdAtMs ||
					a.seq - b.seq,
			);

			const ordered: PersistedMutationRecord[] = [];
			const visited = new Set<string>();
			for (const root of roots) {
				let cursor: PersistedMutationRecord | undefined = root;
				while (cursor && !visited.has(cursor.mutationId)) {
					visited.add(cursor.mutationId);
					ordered.push(cursor);
					cursor = childByParent.get(cursor.mutationId);
				}
			}

			// Remove stale non-tombstone records first; remove tombstones only once all superseded keys clear.
			const failedStaleRemovals = new Set<string>();
			for (const stale of list) {
				if (stale.tombstone || visited.has(stale.mutationId)) continue;
				if (!pendingStore.remove(stale.mutationId)) {
					failedStaleRemovals.add(stale.mutationId);
				}
			}
			for (const rec of list) {
				if (!rec.tombstone) continue;
				const stillBlocked = rec.supersedesMutationIds?.some((oldId) =>
					failedStaleRemovals.has(oldId),
				);
				if (!stillBlocked) pendingStore.remove(rec.mutationId);
			}

			const entries = ordered.map((rec, idx) => {
				const prev = idx > 0 ? ordered[idx - 1] : undefined;
				const parentId =
					prev && rec.parentMutationId === prev.mutationId ? rec.parentMutationId : null;
				const entry = createEntry(rec.record, parentId, currentMs, true, {
					seq: rec.seq,
					createdAtMs: rec.createdAtMs,
					fromRecovery: true,
				});
				if (failedStaleRemovals.size > 0 && rec.supersedesMutationIds) {
					for (const oldId of rec.supersedesMutationIds) {
						if (failedStaleRemovals.has(oldId)) addSupersededWalId(entry, oldId);
					}
				}
				return entry;
			});
			const [first, ...rest] = entries;
			if (first) {
				lanes.set(id, { inFlight: first, pending: rest });
				restoredCount += entries.length;
			}
		}

		if (restoredCount > 0) scheduleNext(true);
		return restoredCount;
	}

	function removeItem(itemId: number): void {
		const lane = lanes.get(itemId);
		if (!lane) return;
		const entries = lane.inFlight ? [lane.inFlight, ...lane.pending] : lane.pending;
		for (const entry of entries) {
			retireEntryWal(entry);
			keepaliveDispatchedIds.delete(entry.mutationId);
			keepaliveInFlightIds.delete(entry.mutationId);
		}
		lanes.delete(itemId);
		settleFlushWaiters();
		notifyIdleIfQuiescent();
	}

	function resumePaused(): number {
		const currentMs = now();
		let resumed = 0;
		for (const lane of lanes.values()) {
			const entries = lane.inFlight ? [lane.inFlight, ...lane.pending] : lane.pending;
			for (const entry of entries) {
				if (entry.paused) {
					resumeEntry(entry, currentMs);
					resumed++;
				}
			}
		}
		if (resumed > 0) scheduleNext(false);
		return resumed;
	}

	function flush(flushOpts?: { waitForBackoff?: boolean }): Promise<FlushResult> {
		const currentMs = now();
		// Explicit flush resumes paused retry-exhausted entries.
		for (const lane of lanes.values()) {
			resumeEntry(lane.inFlight, currentMs);
			for (const entry of lane.pending) resumeEntry(entry, currentMs);
		}

		const waitForBackoff = flushOpts?.waitForBackoff ?? false;
		const candidates = collectRootCandidates();
		if (!transportInFlight && keepaliveInFlightCount === 0 && candidates.length === 0) {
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
			if (!transportInFlight && keepaliveInFlightCount === 0) {
				const eligible = candidates.some((e) => e.nextEligibleAtMs <= now());
				if (eligible) {
					void runDrain(true);
				} else if (!waitForBackoff) {
					settleFlushWaiters();
				} else if (candidates.length > 0) {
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
			for (const entry of lane.pending) allEntries.push(entry);
		}
		allEntries.sort((a, b) => a.seq - b.seq);
		for (const entry of allEntries) {
			saveEntry(entry);
		}

		// 2. Preserve global single-flight: never overlap normal PUT or another keepalive PUT.
		if (transportInFlight || keepaliveInFlightCount > 0) return 0;

		// 3. Deduplicate repeated unload events (hidden -> pagehide -> dispose).
		const rootCandidates = collectRootCandidates().filter(
			(e) => !keepaliveDispatchedIds.has(e.mutationId),
		);
		if (rootCandidates.length === 0) return 0;

		// 4. Pack a single bounded chunk respecting the shared page-wide 48 KiB keepalive budget;
		//    overflow entries remain persisted in WAL and drain once this transport settles.
		const budgetLeft = keepaliveBudgetBytes - pageKeepaliveInFlightBytes;
		if (budgetLeft <= 0) return 0;

		const chunk: MutationEntry[] = [];
		const wireChunk: ItemTranslationWriteInput[] = [];
		let chunkBytes = ITEMS_WRAPPER_BYTES;

		for (const entry of rootCandidates) {
			if (chunk.length >= batchSize) break;
			const wire = toWireInput(entry.record);
			const entryBytes = wireEntryByteLength(wire);
			const nextBytes =
				chunk.length === 0 ? ITEMS_WRAPPER_BYTES + entryBytes : chunkBytes + 1 + entryBytes;
			if (nextBytes <= budgetLeft) {
				chunk.push(entry);
				wireChunk.push(wire);
				chunkBytes = nextBytes;
			}
		}

		if (chunk.length === 0) return 0;

		pageKeepaliveInFlightBytes += chunkBytes;
		keepaliveInFlightCount += 1;

		for (const entry of chunk) {
			keepaliveDispatchedIds.add(entry.mutationId);
			keepaliveInFlightIds.add(entry.mutationId);
			const lane = lanes.get(entry.record.id);
			if (lane && lane.pending[0] === entry) {
				lane.inFlight = entry;
				lane.pending.shift();
			}
		}

		void opts
			.putBatch(wireChunk, { keepalive: true })
			.then((res) => {
				applyBatchResponse(chunk, res, false);
			})
			.catch(() => {
				// Already persisted in pending-store; leave for replay on next session.
			})
			.finally(() => {
				for (const entry of chunk) {
					keepaliveInFlightIds.delete(entry.mutationId);
				}
				pageKeepaliveInFlightBytes = Math.max(0, pageKeepaliveInFlightBytes - chunkBytes);
				keepaliveInFlightCount = Math.max(0, keepaliveInFlightCount - 1);
				settleFlushWaiters();
				if (collectRootCandidates().length > 0) {
					scheduleNext(false);
				}
				notifyIdleIfQuiescent();
			});

		return chunk.length;
	}

	function hasActiveWork(): boolean {
		if (transportInFlight || keepaliveInFlightCount > 0) return true;
		if (lanes.size === 0) return false;
		const pausedIds: string[] = [];
		for (const lane of lanes.values()) {
			const entries = lane.inFlight ? [lane.inFlight, ...lane.pending] : lane.pending;
			for (const entry of entries) {
				// Retain in memory whenever any entry is unpaused or not persisted.
				if (!entry.paused || !entry.persistedOk) return true;
				pausedIds.push(entry.mutationId);
			}
		}
		if (!pendingStore) return true;
		// Verify every paused entry is still present in WAL (guards against 50-record capacity eviction/expiry).
		const storedIds = new Set(pendingStore.loadAll().map((r) => r.mutationId));
		return pausedIds.some((id) => !storedIds.has(id));
	}

	function subscribe(listener: FlusherListener): () => void {
		listeners.add(listener);
		return () => {
			listeners.delete(listener);
		};
	}

	function onIdle(listener: () => void): () => void {
		idleListeners.add(listener);
		return () => {
			idleListeners.delete(listener);
		};
	}

	function getLatestMutationId(itemId: number): string | null {
		const lane = lanes.get(itemId);
		if (!lane) return null;
		return lane.pending[lane.pending.length - 1]?.mutationId ?? lane.inFlight?.mutationId ?? null;
	}

	return {
		subscribe,
		onIdle,
		getSnapshot,
		getLatestMutationId,
		getConfirmedVersion,
		recoverPendingOnce,
		enqueue,
		removeItem,
		flush,
		flushKeepalive,
		resumePaused,
		hasActiveWork,
	};
}

// Page-session shared pub/sub flusher registry keyed by `${dbScope}:${userId}:${watchlistId}`.
type RegistryEntry = {
	flusher: TranslationFlusher;
	subscriberCount: number;
	unsubIdle: () => void;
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
	let createdNew = false;
	if (!entry) {
		createdNew = true;
		const flusher = factory();
		const created: RegistryEntry = {
			flusher,
			subscriberCount: 0,
			unsubIdle: () => {},
		};
		const tryEvict = () => {
			if (
				sharedRegistry.get(scopeKey) === created &&
				created.subscriberCount <= 0 &&
				!created.flusher.hasActiveWork()
			) {
				created.unsubIdle();
				sharedRegistry.delete(scopeKey);
			}
		};
		// Single registry-level idle listener stays active after all subscribers release
		// until in-flight normal/keepalive PUTs finish their finally cleanup.
		created.unsubIdle = flusher.onIdle(() => {
			queueMicrotask(tryEvict);
		});
		sharedRegistry.set(scopeKey, created);
		entry = created;
	}
	const wasUnowned = !createdNew && entry.subscriberCount === 0;
	entry.subscriberCount += 1;
	// Re-entering a retained flusher with unpersisted paused entries resumes retrying immediately.
	if (wasUnowned) entry.flusher.resumePaused();

	let released = false;
	const ownedEntry = entry;
	return {
		flusher: ownedEntry.flusher,
		release() {
			if (released) return;
			released = true;
			ownedEntry.subscriberCount = Math.max(0, ownedEntry.subscriberCount - 1);
			if (
				sharedRegistry.get(scopeKey) === ownedEntry &&
				ownedEntry.subscriberCount <= 0 &&
				!ownedEntry.flusher.hasActiveWork()
			) {
				ownedEntry.unsubIdle();
				sharedRegistry.delete(scopeKey);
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
