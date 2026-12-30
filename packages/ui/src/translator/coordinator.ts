import {
	normalizeTranslationWriteItem,
	type SettingsAiPrompts,
	type TranslationWriteMode,
} from "@xray/shared";
import type { LanguageModel } from "ai";

import { type AgentWorkspaceBridge, MAX_STEPS_PER_RUN, runTranslationAgent } from "./agent-runner";
import type { TranslationFlusher } from "./batch-flusher";
import { classifyMagpieError, combineAbortSignals } from "./magpie-client";
import type {
	CoordinatorState,
	FlushResult,
	LiveTranslationSnapshot,
	PromptsSnapshot,
	TranslatableItem,
} from "./types";

export const MAX_BATCH_ITEMS = 8;
export const MAX_BATCH_CHARS = 12_000;
export const MAX_CONCURRENT_LEASED = 12;
export const MAX_RUN_INPUT_CHARS = 36_000;
export const MAX_ITEM_ATTEMPTS = 2;
export const MAX_NO_PROGRESS_RUNS = 2;
export const MAX_CONTINUATIONS = 8;
export const RUN_TIMEOUT_MS = 180_000;

type ActiveLease = {
	leaseId: string;
	runId: number;
	generation: number;
	contentVersion: number;
	baseTranslationVersion: number;
	dependsOnMutationId: string | null;
	mode: TranslationWriteMode;
	quotedTextFingerprint: string;
};

type QueueEntry = {
	item: TranslatableItem;
	origin: "auto" | "manual";
	mode: TranslationWriteMode;
	priority: boolean;
	generation: number;
	attemptCount: number;
	activeLease: ActiveLease | null;
	dependsOnMutationId: string | null;
	pendingQuoteSupplement: { quoteKey: string; quotedText: string } | null;
};

type ActiveRun = {
	runId: number;
	epoch: number;
	controller: AbortController;
	writtenCount: number;
	leasedChars: number;
	enqueuedAfterStart: boolean;
};

export type CoordinatorOptions = {
	flusher: TranslationFlusher;
	createModel: () => LanguageModel;
	getPrompts: () => PromptsSnapshot;
	getItemOrder?: (itemId: number) => number;
	onTranslated: (snapshot: LiveTranslationSnapshot) => void;
	createMutationId?: () => string;
	runTimeoutMs?: number;
	maxStepsPerRun?: number;
	maxBatchItems?: number;
	maxBatchChars?: number;
	maxConcurrentLeased?: number;
	maxRunInputChars?: number;
	maxContinuations?: number;
	maxNoProgressRuns?: number;
};

export type CoordinatorListener = (state: CoordinatorState) => void;

export type TranslationCoordinator = {
	subscribe: (listener: CoordinatorListener) => () => void;
	getState: () => CoordinatorState;
	getStopEpoch: () => number;
	enqueue: (
		items: ReadonlyArray<TranslatableItem>,
		opts?: { origin?: "auto" | "manual"; priority?: boolean; force?: boolean },
	) => number;
	enqueueQuoteSupplement: (input: {
		item: TranslatableItem;
		quoteKey: string;
		quotedText: string;
		dependsOnMutationId?: string | null;
	}) => boolean;
	updateItemQuote: (itemId: number, quotedText: string, quoteKey: string) => void;
	removeItem: (itemId: number) => void;
	cancelAutoItems: () => void;
	cancel: (opts?: { flushMode?: "normal" | "keepalive" | "none" }) => Promise<FlushResult | null>;
	dispose: () => void;
};

export function createTranslationCoordinator(opts: CoordinatorOptions): TranslationCoordinator {
	const createMutationId = opts.createMutationId ?? (() => crypto.randomUUID());
	const runTimeoutMs = opts.runTimeoutMs ?? RUN_TIMEOUT_MS;
	const maxStepsPerRun = opts.maxStepsPerRun ?? MAX_STEPS_PER_RUN;
	const maxBatchItems = opts.maxBatchItems ?? MAX_BATCH_ITEMS;
	const maxBatchChars = opts.maxBatchChars ?? MAX_BATCH_CHARS;
	const maxConcurrentLeased = opts.maxConcurrentLeased ?? MAX_CONCURRENT_LEASED;
	const maxRunInputChars = opts.maxRunInputChars ?? MAX_RUN_INPUT_CHARS;
	const maxContinuations = opts.maxContinuations ?? MAX_CONTINUATIONS;
	const maxNoProgressRuns = opts.maxNoProgressRuns ?? MAX_NO_PROGRESS_RUNS;

	const entries = new Map<number, QueueEntry>();
	const itemErrors = new Map<number, string>();
	const quoteSupplementedKeys = new Set<string>();
	const listeners = new Set<CoordinatorListener>();

	let runSeq = 0;
	let leaseSeq = 0;
	let epoch = 0;
	let stopEpoch = 0;
	let activeRun: ActiveRun | null = null;
	let completedCount = 0;
	let totalCount = 0;
	let error: string | null = null;
	let noProgressRuns = 0;
	let continuations = 0;

	function getState(): CoordinatorState {
		return {
			running: activeRun !== null,
			activeIds: new Set(entries.keys()),
			completedCount,
			totalCount,
			error,
			itemErrors: new Map(itemErrors),
		};
	}

	function notify() {
		const snap = getState();
		for (const l of [...listeners]) l(snap);
	}

	function abortActiveRun() {
		if (!activeRun) return;
		const run = activeRun;
		epoch += 1;
		activeRun = null;
		run.controller.abort();
	}

	function orderedQueuedEntries(): QueueEntry[] {
		const prio: QueueEntry[] = [];
		const norm: QueueEntry[] = [];
		for (const entry of entries.values()) {
			if (entry.activeLease !== null) continue;
			if (entry.priority) prio.push(entry);
			else norm.push(entry);
		}
		const getOrder = opts.getItemOrder;
		if (getOrder) {
			const byFeedOrder = (a: QueueEntry, b: QueueEntry) =>
				getOrder(a.item.id) - getOrder(b.item.id);
			if (prio.length > 1) prio.sort(byFeedOrder);
			if (norm.length > 1) norm.sort(byFeedOrder);
		}
		return [...prio, ...norm];
	}

	function countLeased(): number {
		let c = 0;
		for (const entry of entries.values()) {
			if (entry.activeLease !== null) c++;
		}
		return c;
	}

	function remainingCount(): number {
		return entries.size;
	}

	function scheduleQuoteSupplement(
		baseItem: TranslatableItem,
		quoteKey: string,
		quotedText: string,
		baseTranslationVersion: number,
		dependsOnMutationId: string | null = null,
	): boolean {
		const trimmed = quotedText.trim();
		if (!trimmed) return false;
		const guardKey = `${baseItem.id}:${baseItem.contentVersion}:${quoteKey}`;
		if (quoteSupplementedKeys.has(guardKey)) return false;
		const existing = entries.get(baseItem.id);
		if (existing && existing.origin === "manual" && existing.mode === "force") return false;

		quoteSupplementedKeys.add(guardKey);
		const generation = (existing?.generation ?? 0) + 1;
		entries.set(baseItem.id, {
			item: {
				...baseItem,
				quotedText: trimmed,
				quoteKey,
				hasTranslation: true,
				translationVersion: baseTranslationVersion,
			},
			origin: "auto",
			mode: "quote_only",
			priority: false,
			generation,
			attemptCount: 0,
			activeLease: null,
			dependsOnMutationId,
			pendingQuoteSupplement: null,
		});
		if (!existing) totalCount += 1;
		if (activeRun) activeRun.enqueuedAfterStart = true;
		noProgressRuns = 0;
		notify();
		if (!activeRun) startRun();
		return true;
	}

	function buildBridge(run: ActiveRun, prompts: SettingsAiPrompts): AgentWorkspaceBridge {
		return {
			listPendingPosts(requestedLimit?: number) {
				if (activeRun !== run || epoch !== run.epoch || run.controller.signal.aborted) {
					return { posts: [], remaining_count: 0 };
				}
				const currentLeased = countLeased();
				const leaseSlots = Math.max(0, maxConcurrentLeased - currentLeased);
				if (leaseSlots === 0) {
					return {
						posts: [],
						remaining_count: remainingCount(),
						message: "Max leased posts active; write current translations before leasing more.",
					};
				}
				if (run.leasedChars >= maxRunInputChars) {
					return {
						posts: [],
						remaining_count: remainingCount(),
						message: "Run input budget reached; finish leased translations.",
					};
				}

				const limit = Math.min(
					Math.max(1, Math.floor(requestedLimit ?? maxBatchItems)),
					maxBatchItems,
					leaseSlots,
				);
				const queued = orderedQueuedEntries();
				const posts: ReturnType<AgentWorkspaceBridge["listPendingPosts"]>["posts"] = [];
				let batchChars = 0;

				for (const entry of queued) {
					if (posts.length >= limit) break;
					const textPart = entry.mode === "quote_only" ? "" : entry.item.text;
					const quotePart = entry.item.quotedText ?? "";
					const itemChars = textPart.length + quotePart.length;

					if (posts.length > 0 && batchChars + itemChars > maxBatchChars) break;
					if (posts.length > 0 && run.leasedChars + itemChars > maxRunInputChars) break;

					const leaseId = `L${run.runId}-${++leaseSeq}`;
					const dependsOnMutationId =
						opts.flusher.getLatestMutationId(entry.item.id) ?? entry.dependsOnMutationId;
					entry.activeLease = {
						leaseId,
						runId: run.runId,
						generation: entry.generation,
						contentVersion: entry.item.contentVersion,
						baseTranslationVersion: entry.item.translationVersion,
						dependsOnMutationId,
						mode: entry.mode,
						quotedTextFingerprint: quotePart,
					};

					posts.push({
						lease_id: leaseId,
						id: entry.item.id,
						mode: entry.mode,
						...(entry.mode !== "quote_only" ? { text: textPart } : {}),
						...(quotePart ? { quoted_text: quotePart } : {}),
					});
					batchChars += itemChars;
					run.leasedChars += itemChars;
				}

				notify();
				return {
					posts,
					remaining_count: remainingCount(),
				};
			},

			writeTranslations(rawItems: unknown[]) {
				const savedIds: number[] = [];
				const rejectedLeases: string[] = [];
				const rejectedItems: Array<{ index: number; error: string }> = [];

				if (activeRun !== run || epoch !== run.epoch || run.controller.signal.aborted) {
					return {
						saved_ids: [],
						rejected_leases: [],
						rejected_items: [{ index: 0, error: "run inactive" }],
						remaining_count: 0,
					};
				}

				const summaryEnabled = Boolean(prompts.summaryPrompt?.trim());

				// Synchronous validation, lease consumption, and queue update per item.
				for (let index = 0; index < rawItems.length; index++) {
					const raw = rawItems[index];
					if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
						rejectedItems.push({ index, error: "entry must be an object" });
						continue;
					}
					const obj = raw as Record<string, unknown>;
					const leaseId = typeof obj.lease_id === "string" ? obj.lease_id.trim() : "";
					const itemId = typeof obj.id === "number" && Number.isSafeInteger(obj.id) ? obj.id : -1;
					if (!leaseId || itemId <= 0) {
						rejectedItems.push({ index, error: "lease_id and positive integer id required" });
						continue;
					}

					const entry = entries.get(itemId);
					const lease = entry?.activeLease;
					if (
						!entry ||
						!lease ||
						lease.leaseId !== leaseId ||
						lease.runId !== run.runId ||
						lease.generation !== entry.generation
					) {
						rejectedLeases.push(leaseId);
						continue;
					}

					// Generate mutationId BEFORE calling shared normalizeTranslationWriteItem.
					const mutationId = createMutationId();
					const candidateDto = {
						id: itemId,
						mutationId,
						mode: lease.mode,
						contentVersion: lease.contentVersion,
						baseTranslationVersion: lease.baseTranslationVersion,
						translatedText:
							lease.mode === "quote_only"
								? null
								: obj.translated_text === undefined
									? null
									: obj.translated_text,
						quotedTranslatedText:
							obj.quoted_translated_text === undefined ? null : obj.quoted_translated_text,
						summaryText:
							lease.mode === "quote_only" || !summaryEnabled
								? null
								: obj.summary_text === undefined
									? null
									: obj.summary_text,
					};

					const normalized = normalizeTranslationWriteItem(candidateDto);
					if (!normalized.ok) {
						rejectedItems.push({ index, error: normalized.error });
						continue;
					}

					// Consume lease and complete item synchronously.
					entries.delete(itemId);
					itemErrors.delete(itemId);
					completedCount += 1;
					run.writtenCount += 1;
					savedIds.push(itemId);

					const writeRecord = normalized.value;
					const effectiveMutationId = opts.flusher.enqueue(writeRecord, {
						dependsOnMutationId: lease.dependsOnMutationId,
						onEnqueued: (effective) => {
							opts.onTranslated({
								itemId,
								mutationId: effective.mutationId,
								mode: effective.mode,
								contentVersion: effective.contentVersion,
								translatedText: effective.translatedText,
								quotedTranslatedText: effective.quotedTranslatedText,
								summaryText: effective.summaryText,
							});
						},
					});

					// If a referenced post preview arrived while this item was leased, schedule bounded quote_only supplement.
					if (
						entry.pendingQuoteSupplement &&
						!writeRecord.quotedTranslatedText &&
						writeRecord.mode !== "quote_only"
					) {
						scheduleQuoteSupplement(
							entry.item,
							entry.pendingQuoteSupplement.quoteKey,
							entry.pendingQuoteSupplement.quotedText,
							entry.item.translationVersion,
							effectiveMutationId,
						);
					}
				}

				notify();
				return {
					saved_ids: savedIds,
					rejected_leases: rejectedLeases,
					rejected_items: rejectedItems,
					remaining_count: remainingCount(),
				};
			},

			remainingCount,
		};
	}

	function releaseRunLeases(runId: number) {
		for (const [itemId, entry] of [...entries.entries()]) {
			if (entry.activeLease?.runId !== runId) continue;
			entry.activeLease = null;
			entry.attemptCount += 1;
			if (entry.attemptCount >= MAX_ITEM_ATTEMPTS) {
				entries.delete(itemId);
				itemErrors.set(itemId, "Translation model skipped this post");
			}
		}
	}

	function failAllRemaining(message: string) {
		for (const id of [...entries.keys()]) {
			entries.delete(id);
			itemErrors.set(id, message);
		}
		error = message;
	}

	function startRun() {
		if (activeRun || entries.size === 0) return;

		const promptSnap = opts.getPrompts();
		if (promptSnap.status !== "loaded") {
			if (promptSnap.status === "unavailable") {
				failAllRemaining("Failed to load translation prompts from Settings");
				notify();
			}
			return;
		}

		let model: LanguageModel;
		try {
			model = opts.createModel();
		} catch (e) {
			const msg = e instanceof Error ? e.message : String(e);
			failAllRemaining(msg);
			notify();
			return;
		}

		const run: ActiveRun = {
			runId: ++runSeq,
			epoch,
			controller: new AbortController(),
			writtenCount: 0,
			leasedChars: 0,
			enqueuedAfterStart: false,
		};
		activeRun = run;
		error = null;
		notify();

		const bridge = buildBridge(run, promptSnap.prompts);
		const timeoutSignal = runTimeoutMs > 0 ? AbortSignal.timeout(runTimeoutMs) : undefined;
		const abortSignal = combineAbortSignals([run.controller.signal, timeoutSignal]);

		void runTranslationAgent({
			model,
			workspace: bridge,
			translationPrompt: promptSnap.prompts.translationPrompt,
			summaryPrompt: promptSnap.prompts.summaryPrompt,
			abortSignal,
			maxSteps: maxStepsPerRun,
		})
			.then(() => {
				if (activeRun !== run || epoch !== run.epoch) return;
				activeRun = null;

				// Always release unfulfilled leases owned by this run BEFORE exit classification.
				releaseRunLeases(run.runId);

				const rem = remainingCount();
				if (rem === 0) {
					noProgressRuns = 0;
					continuations = 0;
					notify();
					return;
				}

				if (run.writtenCount > 0) {
					noProgressRuns = 0;
					if (run.enqueuedAfterStart) continuations = 0;
					if (continuations < maxContinuations) {
						continuations += 1;
						notify();
						startRun();
						return;
					}
					failAllRemaining("Translation batch reached continuation limit");
					notify();
					return;
				}

				// Stalled with zero progress.
				noProgressRuns += 1;
				if (noProgressRuns < maxNoProgressRuns && orderedQueuedEntries().length > 0) {
					notify();
					startRun();
					return;
				}
				failAllRemaining("Translation model stopped before completing all posts");
				notify();
			})
			.catch((e) => {
				if (activeRun !== run || epoch !== run.epoch) return;
				activeRun = null;
				releaseRunLeases(run.runId);
				if (run.controller.signal.aborted) {
					notify();
					return;
				}
				failAllRemaining(classifyMagpieError(e, { timeoutMessage: "Translation run timed out" }));
				notify();
			});
	}

	function enqueue(
		items: ReadonlyArray<TranslatableItem>,
		enqueueOpts?: { origin?: "auto" | "manual"; priority?: boolean; force?: boolean },
	): number {
		const origin = enqueueOpts?.origin ?? "manual";
		const priority = enqueueOpts?.priority ?? origin === "manual";
		const force = enqueueOpts?.force ?? false;

		let added = 0;
		for (const item of items) {
			if (!force && item.hasTranslation) continue;
			itemErrors.delete(item.id);

			const existing = entries.get(item.id);
			if (existing) {
				if (force) {
					existing.item = item;
					existing.origin = "manual";
					existing.mode = "force";
					existing.priority = true;
					existing.generation += 1;
					existing.attemptCount = 0;
					existing.activeLease = null;
					existing.dependsOnMutationId = null;
					existing.pendingQuoteSupplement = null;
					added++;
				} else if (origin === "manual") {
					// Promote auto -> manual so cancelAutoItems preserves user's explicit request.
					existing.origin = "manual";
					if (existing.activeLease === null) {
						existing.priority = true;
						existing.item = item;
					}
					added++;
				}
				continue;
			}

			if (!activeRun && entries.size === 0) {
				completedCount = 0;
				totalCount = 0;
			}
			entries.set(item.id, {
				item,
				origin,
				mode: force ? "force" : "initial",
				priority,
				generation: 1,
				attemptCount: 0,
				activeLease: null,
				dependsOnMutationId: null,
				pendingQuoteSupplement: null,
			});
			totalCount += 1;
			added++;
		}

		if (added > 0) {
			error = null;
			noProgressRuns = 0;
			if (origin === "manual" || !activeRun) continuations = 0;
			if (activeRun) activeRun.enqueuedAfterStart = true;
			notify();
			if (!activeRun) startRun();
		}
		return added;
	}

	function updateItemQuote(itemId: number, quotedText: string, quoteKey: string) {
		const trimmed = quotedText.trim();
		if (!trimmed) return;
		const entry = entries.get(itemId);
		if (!entry) return;
		if (entry.activeLease === null) {
			entry.item = { ...entry.item, quotedText: trimmed, quoteKey };
		} else if (entry.activeLease.quotedTextFingerprint !== trimmed) {
			entry.pendingQuoteSupplement = { quoteKey, quotedText: trimmed };
		}
	}

	function enqueueQuoteSupplement(input: {
		item: TranslatableItem;
		quoteKey: string;
		quotedText: string;
		dependsOnMutationId?: string | null;
	}): boolean {
		const dep = input.dependsOnMutationId ?? opts.flusher.getLatestMutationId(input.item.id);
		return scheduleQuoteSupplement(
			input.item,
			input.quoteKey,
			input.quotedText,
			input.item.translationVersion,
			dep,
		);
	}

	function removeItem(itemId: number) {
		entries.delete(itemId);
		itemErrors.delete(itemId);
		opts.flusher.removeItem(itemId);
		if (entries.size === 0) abortActiveRun();
		notify();
	}

	function cancelAutoItems() {
		let hasManual = false;
		for (const [id, entry] of [...entries.entries()]) {
			if (entry.origin === "auto") {
				entries.delete(id);
			} else {
				hasManual = true;
			}
		}
		if (!hasManual) abortActiveRun();
		notify();
	}

	async function cancel(cancelOpts?: {
		flushMode?: "normal" | "keepalive" | "none";
	}): Promise<FlushResult | null> {
		const flushMode = cancelOpts?.flushMode ?? "normal";
		stopEpoch += 1;
		entries.clear();
		noProgressRuns = 0;
		continuations = 0;
		if (activeRun) abortActiveRun();
		else epoch += 1;
		notify();

		if (flushMode === "keepalive") {
			opts.flusher.flushKeepalive();
			return null;
		}
		if (flushMode === "normal") {
			return opts.flusher.flush();
		}
		return null;
	}

	function dispose() {
		void cancel({ flushMode: "keepalive" });
	}

	function subscribe(listener: CoordinatorListener): () => void {
		listeners.add(listener);
		return () => {
			listeners.delete(listener);
		};
	}

	return {
		subscribe,
		getState,
		getStopEpoch: () => stopEpoch,
		enqueue,
		enqueueQuoteSupplement,
		updateItemQuote,
		removeItem,
		cancelAutoItems,
		cancel,
		dispose,
	};
}
