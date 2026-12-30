import { describe, expect, test, vi } from "bun:test";

import { MockLanguageModelV4 } from "ai/test";

import { createTranslationFlusher } from "./batch-flusher";
import { createTranslationCoordinator } from "./coordinator";
import type { LiveTranslationSnapshot, PromptsSnapshot, TranslatableItem } from "./types";

type MockGenerateResult = Awaited<ReturnType<MockLanguageModelV4["doGenerate"]>>;

const USAGE = {
	inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
	outputTokens: { total: 10, text: 10, reasoning: 0 },
} as const;

function toolCallResult(
	toolName: string,
	input: unknown,
	toolCallId = `tc-${Math.random().toString(36).slice(2, 8)}`,
): MockGenerateResult {
	return {
		content: [
			{
				type: "tool-call",
				toolCallId,
				toolName,
				input: JSON.stringify(input),
			},
		],
		finishReason: { unified: "tool-calls", raw: "tool_calls" },
		usage: USAGE,
		warnings: [],
	};
}

function textResult(text: string): MockGenerateResult {
	return {
		content: [{ type: "text", text }],
		finishReason: { unified: "stop", raw: "stop" },
		usage: USAGE,
		warnings: [],
	};
}

function makeItem(id: number, overrides: Partial<TranslatableItem> = {}): TranslatableItem {
	return {
		id,
		text: `Post body ${id}`,
		quotedText: null,
		hasTranslation: false,
		contentVersion: 1,
		translationVersion: 0,
		...overrides,
	};
}

function extractLastToolOutput(prompt: unknown): Record<string, unknown> | null {
	const messages = prompt as Array<{ role: string; content: unknown }>;
	for (let i = messages.length - 1; i >= 0; i--) {
		const msg = messages[i];
		if (msg?.role !== "tool" || !Array.isArray(msg.content)) continue;
		const part = msg.content.at(-1) as { output?: { value?: unknown } } | undefined;
		if (part?.output && typeof part.output === "object" && "value" in part.output) {
			return part.output.value as Record<string, unknown>;
		}
	}
	return null;
}

describe("translator/coordinator", () => {
	test("drains 18 items in 6 tool steps (3 list + 3 write), streams live updates per batch, and executes 0 extra summary calls", async () => {
		const liveWrites: LiveTranslationSnapshot[] = [];
		const persistedBatches: number[][] = [];
		let modelCalls = 0;

		const model = new MockLanguageModelV4({
			doGenerate: async ({ prompt }) => {
				modelCalls++;
				const last = extractLastToolOutput(prompt);
				if (last && Array.isArray(last.posts) && last.posts.length > 0) {
					const posts = last.posts as Array<{ lease_id: string; id: number }>;
					// Verify previous batch already fired live UI callbacks BEFORE next batch starts!
					if (modelCalls === 4) {
						expect(liveWrites.length).toBe(8);
					}
					return toolCallResult("write_translations", {
						items: posts.map((p) => ({
							lease_id: p.lease_id,
							id: p.id,
							translated_text: `译文 ${p.id}`,
							summary_text: `摘要 ${p.id}`,
						})),
					});
				}
				return toolCallResult("list_pending_posts", { limit: 8 });
			},
		});

		const flusher = createTranslationFlusher({
			debounceMs: 5,
			putBatch: async (items) => {
				persistedBatches.push(items.map((i) => i.id));
				return {
					updated: items.map((i) => ({ id: i.id, translationVersion: 1 })),
					rejectedIds: [],
				};
			},
		});

		const coord = createTranslationCoordinator({
			flusher,
			createModel: () => model,
			getPrompts: () => ({
				status: "loaded",
				prompts: { translationPrompt: null, summaryPrompt: "One sentence" },
			}),
			onTranslated: (snap) => liveWrites.push(snap),
		});

		const items = Array.from({ length: 18 }, (_, i) => makeItem(i + 1));
		coord.enqueue(items, { origin: "auto" });

		await vi.waitFor(() => expect(coord.getState().running).toBe(false));
		expect(modelCalls).toBe(6); // 3 list + 3 write, ZERO extra summary turn!
		expect(liveWrites).toHaveLength(18);
		expect(liveWrites[0]?.summaryText).toBe("摘要 1");

		await flusher.flush();
		expect(persistedBatches.flat()).toHaveLength(18);
		coord.dispose();
	});

	test("5-step out-of-order lease race rejects stale gen=1 write while preserving gen=2 forced re-translate", async () => {
		const liveWrites: LiveTranslationSnapshot[] = [];
		let leaseGen1 = "";
		let leaseGen2 = "";
		let step = 0;

		const flusher = createTranslationFlusher({
			debounceMs: 5,
			putBatch: async (items) => ({
				updated: items.map((i) => ({ id: i.id, translationVersion: i.baseTranslationVersion + 1 })),
				rejectedIds: [],
			}),
		});

		const coordRef: { current?: ReturnType<typeof createTranslationCoordinator> } = {};
		const model = new MockLanguageModelV4({
			doGenerate: async ({ prompt }) => {
				step++;
				const last = extractLastToolOutput(prompt);
				if (step === 1) {
					return toolCallResult("list_pending_posts", { limit: 8 });
				}
				if (step === 2) {
					const posts = (last?.posts ?? []) as Array<{ lease_id: string; id: number }>;
					leaseGen1 = posts[0]?.lease_id ?? "";
					// Step 2: User triggers force Re-translate while gen=1 is leased -> bumps gen=2 and invalidates leaseGen1!
					coordRef.current?.enqueue(
						[makeItem(7, { hasTranslation: true, translationVersion: 1 })],
						{
							origin: "manual",
							priority: true,
							force: true,
						},
					);
					// Step 3: Agent leases gen=2
					return toolCallResult("list_pending_posts", { limit: 8 });
				}
				if (step === 3) {
					const posts = (last?.posts ?? []) as Array<{ lease_id: string; id: number }>;
					leaseGen2 = posts[0]?.lease_id ?? "";
					expect(leaseGen2).not.toBe(leaseGen1);
					// Step 4: Stale gen=1 result arrives FIRST with old lease_id!
					return toolCallResult("write_translations", {
						items: [{ lease_id: leaseGen1, id: 7, translated_text: "过期旧译文" }],
					});
				}
				// Step 5: Verify stale lease was rejected and gen=2 is STILL pending, then write gen=2 cleanly!
				expect(last?.rejected_leases).toEqual([leaseGen1]);
				expect(last?.remaining_count).toBe(1);
				return toolCallResult("write_translations", {
					items: [{ lease_id: leaseGen2, id: 7, translated_text: "最新重译" }],
				});
			},
		});

		const coord = createTranslationCoordinator({
			flusher,
			createModel: () => model,
			getPrompts: () => ({
				status: "loaded",
				prompts: { translationPrompt: null, summaryPrompt: null },
			}),
			onTranslated: (snap) => liveWrites.push(snap),
		});
		coordRef.current = coord;

		coord.enqueue([makeItem(7)], { origin: "auto" });
		await vi.waitFor(() => expect(coord.getState().running).toBe(false));

		expect(liveWrites).toHaveLength(1);
		expect(liveWrites[0]).toMatchObject({
			itemId: 7,
			mode: "force",
			translatedText: "最新重译",
		});
		coord.dispose();
	});

	test("mixed malformed + valid entries in write_translations saves valid siblings without rejecting whole batch", async () => {
		const liveWrites: LiveTranslationSnapshot[] = [];
		let lastWriteOutput: Record<string, unknown> | null = null;
		let step = 0;

		const flusher = createTranslationFlusher({
			debounceMs: 5,
			putBatch: async (items) => ({
				updated: items.map((i) => ({ id: i.id, translationVersion: 1 })),
				rejectedIds: [],
			}),
		});

		const model = new MockLanguageModelV4({
			doGenerate: async ({ prompt }) => {
				step++;
				const last = extractLastToolOutput(prompt);
				if (step === 1) return toolCallResult("list_pending_posts", { limit: 8 });
				if (step === 2) {
					const posts = (last?.posts ?? []) as Array<{ lease_id: string; id: number }>;
					const p1 = posts[0];
					const p2 = posts[1];
					const p3 = posts[2];
					return toolCallResult("write_translations", {
						items: [
							null,
							{ lease_id: p1?.lease_id, id: "not-a-number", translated_text: "bad" },
							{ lease_id: p1?.lease_id, id: p1?.id, translated_text: 12345 },
							{ lease_id: p1?.lease_id, id: p1?.id, translated_text: "   " },
							{
								lease_id: p2?.lease_id,
								id: p2?.id,
								translated_text: "合法译文2",
								summary_text: "ignored",
							},
							{ lease_id: p3?.lease_id, id: p3?.id, translated_text: "合法译文3" },
						],
					});
				}
				lastWriteOutput = last;
				// Finish remaining p1 on next step
				return toolCallResult("write_translations", {
					items: [{ lease_id: "L1-1", id: 1, translated_text: "补全译文1" }],
				});
			},
		});

		const coord = createTranslationCoordinator({
			flusher,
			createModel: () => model,
			getPrompts: () => ({
				status: "loaded",
				prompts: { translationPrompt: null, summaryPrompt: null },
			}),
			onTranslated: (snap) => liveWrites.push(snap),
		});

		coord.enqueue([makeItem(1), makeItem(2), makeItem(3)], { origin: "manual" });
		await vi.waitFor(() => expect(coord.getState().running).toBe(false));

		expect(lastWriteOutput?.saved_ids).toEqual([2, 3]);
		expect((lastWriteOutput?.rejected_items as unknown[]).length).toBe(4);
		expect(liveWrites.map((w) => [w.itemId, w.translatedText, w.summaryText])).toEqual([
			[2, "合法译文2", null],
			[3, "合法译文3", null],
			[1, "补全译文1", null],
		]);
		coord.dispose();
	});

	test("partial run releases unfulfilled leases so continuation completes remaining posts", async () => {
		const liveWrites: LiveTranslationSnapshot[] = [];
		let runCalls = 0;

		const flusher = createTranslationFlusher({
			debounceMs: 5,
			putBatch: async (items) => ({
				updated: items.map((i) => ({ id: i.id, translationVersion: 1 })),
				rejectedIds: [],
			}),
		});

		const model = new MockLanguageModelV4({
			doGenerate: async ({ prompt }) => {
				runCalls++;
				const last = extractLastToolOutput(prompt);
				if (runCalls === 1) return toolCallResult("list_pending_posts", { limit: 8 });
				if (runCalls === 2) {
					const posts = (last?.posts ?? []) as Array<{ lease_id: string; id: number }>;
					// Write ONLY 2 of 4 leased posts, then stop early with text!
					return toolCallResult("write_translations", {
						items: posts.slice(0, 2).map((p) => ({
							lease_id: p.lease_id,
							id: p.id,
							translated_text: `译 ${p.id}`,
						})),
					});
				}
				if (runCalls === 3) return textResult("Stopping early after 2 items");
				// Continuation run must see the remaining 2 released back to queued!
				if (runCalls === 4) return toolCallResult("list_pending_posts", { limit: 8 });
				const posts = (last?.posts ?? []) as Array<{ lease_id: string; id: number }>;
				expect(posts.map((p) => p.id)).toEqual([3, 4]);
				return toolCallResult("write_translations", {
					items: posts.map((p) => ({
						lease_id: p.lease_id,
						id: p.id,
						translated_text: `译 ${p.id}`,
					})),
				});
			},
		});

		const coord = createTranslationCoordinator({
			flusher,
			createModel: () => model,
			getPrompts: () => ({
				status: "loaded",
				prompts: { translationPrompt: null, summaryPrompt: null },
			}),
			onTranslated: (snap) => liveWrites.push(snap),
		});

		coord.enqueue([makeItem(1), makeItem(2), makeItem(3), makeItem(4)], { origin: "auto" });
		await vi.waitFor(() => expect(coord.getState().running).toBe(false));
		expect(liveWrites.map((w) => w.itemId)).toEqual([1, 2, 3, 4]);
		expect(coord.getState().error).toBeNull();
		coord.dispose();
	});

	test("cancel -> immediate restart isolates old run, and cancelAutoItems preserves promoted manual item", async () => {
		const liveWrites: LiveTranslationSnapshot[] = [];
		let resolveOld!: (v: MockGenerateResult) => void;
		let callCount = 0;

		const flusher = createTranslationFlusher({
			debounceMs: 5,
			putBatch: async (items) => ({
				updated: items.map((i) => ({ id: i.id, translationVersion: 1 })),
				rejectedIds: [],
			}),
		});

		const model = new MockLanguageModelV4({
			doGenerate: async ({ prompt }) => {
				callCount++;
				if (callCount === 1) {
					return new Promise<MockGenerateResult>((res) => {
						resolveOld = res;
					});
				}
				const last = extractLastToolOutput(prompt);
				if (last && Array.isArray(last.posts) && last.posts.length > 0) {
					const posts = last.posts as Array<{ lease_id: string; id: number }>;
					return toolCallResult("write_translations", {
						items: posts.map((p) => ({
							lease_id: p.lease_id,
							id: p.id,
							translated_text: `新跑 ${p.id}`,
						})),
					});
				}
				return toolCallResult("list_pending_posts", { limit: 8 });
			},
		});

		const coord = createTranslationCoordinator({
			flusher,
			createModel: () => model,
			getPrompts: () => ({
				status: "loaded",
				prompts: { translationPrompt: null, summaryPrompt: null },
			}),
			onTranslated: (snap) => liveWrites.push(snap),
		});

		const initialStopEpoch = coord.getStopEpoch();
		coord.enqueue([makeItem(1)], { origin: "auto" });
		expect(coord.getState().running).toBe(true);
		await vi.waitFor(() => expect(callCount).toBe(1));

		// Cancel immediately bumps stopEpoch and clears running; restart immediately with item 2
		await coord.cancel({ flushMode: "none" });
		expect(coord.getStopEpoch()).toBeGreaterThan(initialStopEpoch);
		expect(coord.getState().running).toBe(false);

		coord.enqueue([makeItem(2)], { origin: "manual" });
		// Resolve old hung promise AFTER new run started — must NOT clobber new run!
		resolveOld(textResult("stale old response"));

		await vi.waitFor(() => expect(coord.getState().running).toBe(false));
		expect(liveWrites.map((w) => w.itemId)).toEqual([2]);

		// Verify auto -> manual promotion survives cancelAutoItems
		const model2 = new MockLanguageModelV4({
			doGenerate: async ({ prompt }) => {
				const last = extractLastToolOutput(prompt);
				if (last && Array.isArray(last.posts) && last.posts.length > 0) {
					const posts = last.posts as Array<{ lease_id: string; id: number }>;
					return toolCallResult("write_translations", {
						items: posts.map((p) => ({
							lease_id: p.lease_id,
							id: p.id,
							translated_text: `保活 ${p.id}`,
						})),
					});
				}
				return toolCallResult("list_pending_posts", { limit: 8 });
			},
		});
		const kept: number[] = [];
		const coord2 = createTranslationCoordinator({
			flusher,
			createModel: () => model2,
			getPrompts: () => ({
				status: "loaded",
				prompts: { translationPrompt: null, summaryPrompt: null },
			}),
			onTranslated: (snap) => kept.push(snap.itemId),
		});
		coord2.enqueue([makeItem(10), makeItem(11)], { origin: "auto" });
		// Promote item 11 to manual, then cancelAutoItems
		coord2.enqueue([makeItem(11)], { origin: "manual" });
		coord2.cancelAutoItems();
		await vi.waitFor(() => expect(coord2.getState().running).toBe(false));
		expect(kept).toEqual([11]);
		coord.dispose();
		coord2.dispose();
	});

	test("stagnation guard, double list_pending_posts, prompts unavailable, and leased quote_only supplement", async () => {
		const flusher = createTranslationFlusher({
			debounceMs: 5,
			putBatch: async (items) => ({
				updated: items.map((i) => ({ id: i.id, translationVersion: i.baseTranslationVersion + 1 })),
				rejectedIds: [],
			}),
		});

		// Prompts unavailable refuses to run so summaries are never wiped
		let promptSnap: PromptsSnapshot = {
			status: "unavailable",
			prompts: { translationPrompt: null, summaryPrompt: null },
		};
		const unavailableCoord = createTranslationCoordinator({
			flusher,
			createModel: () => new MockLanguageModelV4({ doGenerate: async () => textResult("nope") }),
			getPrompts: () => promptSnap,
			onTranslated: vi.fn(),
		});
		unavailableCoord.enqueue([makeItem(1)], { origin: "manual" });
		expect(unavailableCoord.getState().running).toBe(false);
		expect(unavailableCoord.getState().error).toMatch(/prompts/i);
		unavailableCoord.dispose();

		// Plain-text stalled model stops cleanly within MAX_NO_PROGRESS_RUNS
		let stallCalls = 0;
		const stalledCoord = createTranslationCoordinator({
			flusher,
			createModel: () =>
				new MockLanguageModelV4({
					doGenerate: async () => {
						stallCalls++;
						return textResult("I refuse to call tools");
					},
				}),
			getPrompts: () => ({
				status: "loaded",
				prompts: { translationPrompt: null, summaryPrompt: null },
			}),
			onTranslated: vi.fn(),
			maxNoProgressRuns: 2,
		});
		stalledCoord.enqueue([makeItem(5)], { origin: "manual" });
		await vi.waitFor(() => expect(stalledCoord.getState().running).toBe(false));
		expect(stallCalls).toBe(2);
		expect(stalledCoord.getState().error).toMatch(/stopped before completing/i);
		expect(stalledCoord.getState().itemErrors.get(5)).toBeTruthy();
		stalledCoord.dispose();

		// Leased item receiving late preview.post triggers bounded quote_only supplement!
		const liveSnaps: LiveTranslationSnapshot[] = [];
		let qStep = 0;
		const qCoordRef: { current?: ReturnType<typeof createTranslationCoordinator> } = {};
		const quoteModel = new MockLanguageModelV4({
			doGenerate: async ({ prompt }) => {
				qStep++;
				const last = extractLastToolOutput(prompt);
				if (qStep === 1) return toolCallResult("list_pending_posts", { limit: 8 });
				if (qStep === 2) {
					// Double list_pending_posts while already leased returns empty posts and does NOT burn attemptCount
					return toolCallResult("list_pending_posts", { limit: 8 });
				}
				if (qStep === 3) {
					expect(last?.posts).toEqual([]);
					// Late preview.post arrives while item 40 is LEASED!
					qCoordRef.current?.updateItemQuote(40, "Late quoted tweet text", "q-40");
					return toolCallResult("write_translations", {
						items: [{ lease_id: "L1-1", id: 40, translated_text: "主文译文40" }],
					});
				}
				if (qStep === 4) {
					// quote_only follow-up queued automatically!
					return toolCallResult("list_pending_posts", { limit: 8 });
				}
				const posts = (last?.posts ?? []) as Array<{
					lease_id: string;
					id: number;
					mode: string;
					quoted_text?: string;
				}>;
				expect(posts).toEqual([
					{
						lease_id: posts[0]?.lease_id ?? "",
						id: 40,
						mode: "quote_only",
						quoted_text: "Late quoted tweet text",
					},
				]);
				return toolCallResult("write_translations", {
					items: [
						{ lease_id: posts[0]?.lease_id ?? "", id: 40, quoted_translated_text: "补译引文40" },
					],
				});
			},
		});

		promptSnap = { status: "loaded", prompts: { translationPrompt: null, summaryPrompt: null } };
		const qCoord = createTranslationCoordinator({
			flusher,
			createModel: () => quoteModel,
			getPrompts: () => promptSnap,
			onTranslated: (s) => liveSnaps.push(s),
		});
		qCoordRef.current = qCoord;
		qCoord.enqueue([makeItem(40)], { origin: "auto" });
		await vi.waitFor(() => expect(qCoord.getState().running).toBe(false));
		expect(liveSnaps.map((s) => [s.mode, s.translatedText, s.quotedTranslatedText])).toEqual([
			["initial", "主文译文40", null],
			["initial", "主文译文40", "补译引文40"],
		]);
		// Merged quote_only emits the effective flusher mutationId so VM overlay matches server ACK.
		expect(liveSnaps[1]?.mutationId).not.toBe(liveSnaps[0]?.mutationId);
		const latestQueuedId = flusher.getLatestMutationId(40);
		if (latestQueuedId) {
			expect(liveSnaps[1]?.mutationId).toBe(latestQueuedId);
		}

		// dispose() triggers flushKeepalive (NOT normal flush)
		const flushSpy = vi.spyOn(flusher, "flush");
		const kaSpy = vi.spyOn(flusher, "flushKeepalive");
		qCoord.dispose();
		expect(flushSpy).not.toHaveBeenCalled();
		expect(kaSpy).toHaveBeenCalledOnce();
	});

	test("quote_only emits merged mutationId when queued behind unsent initial and own mutationId when initial is in-flight", async () => {
		const mergedSent: Array<{ mutationId: string; mode: string; quoted: string | null }> = [];
		const mergedSnaps: LiveTranslationSnapshot[] = [];
		let mergeIdSeq = 0;
		const longDebounceFlusher = createTranslationFlusher({
			debounceMs: 60_000,
			createMutationId: () => `merged-id-${++mergeIdSeq}`,
			putBatch: async (items) => {
				for (const it of items) {
					mergedSent.push({
						mutationId: it.mutationId,
						mode: it.mode,
						quoted: it.quotedTranslatedText ?? null,
					});
				}
				return {
					updated: items.map((i) => ({
						id: i.id,
						translationVersion: i.baseTranslationVersion + 1,
					})),
					rejectedIds: [],
				};
			},
		});

		let mStep = 0;
		const mCoordRef: { current?: ReturnType<typeof createTranslationCoordinator> } = {};
		const mergedModel = new MockLanguageModelV4({
			doGenerate: async ({ prompt }) => {
				mStep++;
				const last = extractLastToolOutput(prompt);
				if (mStep === 1) return toolCallResult("list_pending_posts", { limit: 8 });
				if (mStep === 2) {
					mCoordRef.current?.updateItemQuote(70, "Quoted text", "q-70");
					return toolCallResult("write_translations", {
						items: [{ lease_id: "L1-1", id: 70, translated_text: "正文70" }],
					});
				}
				if (mStep === 3) return toolCallResult("list_pending_posts", { limit: 8 });
				const posts = (last?.posts ?? []) as Array<{ lease_id: string }>;
				return toolCallResult("write_translations", {
					items: [{ lease_id: posts[0]?.lease_id ?? "", id: 70, quoted_translated_text: "引文70" }],
				});
			},
		});

		let cMutSeq = 0;
		const mCoord = createTranslationCoordinator({
			flusher: longDebounceFlusher,
			createModel: () => mergedModel,
			createMutationId: () => `coord-mut-${++cMutSeq}`,
			getPrompts: () => ({
				status: "loaded",
				prompts: { translationPrompt: null, summaryPrompt: null },
			}),
			onTranslated: (s) => mergedSnaps.push(s),
		});
		mCoordRef.current = mCoord;
		mCoord.enqueue([makeItem(70)], { origin: "manual" });
		await vi.waitFor(() => expect(mCoord.getState().running).toBe(false));
		await longDebounceFlusher.flush();

		expect(mergedSent).toEqual([{ mutationId: "merged-id-1", mode: "initial", quoted: "引文70" }]);
		expect(mergedSnaps[1]).toMatchObject({
			itemId: 70,
			mutationId: "merged-id-1",
			mode: "initial",
			translatedText: "正文70",
			quotedTranslatedText: "引文70",
		});
		mCoord.dispose();
	});

	test("quote supplement preserves body mutation dependency even when body ACKs before quote lease", async () => {
		const sent: Array<{ mode: string; base: number; mutationId: string }> = [];
		const fastFlusher = createTranslationFlusher({
			debounceMs: 1,
			putBatch: async (items) => {
				for (const it of items) {
					sent.push({
						mode: it.mode,
						base: it.baseTranslationVersion,
						mutationId: it.mutationId,
					});
				}
				return {
					updated: items.map((i) => ({
						id: i.id,
						translationVersion: i.baseTranslationVersion + 1,
					})),
					rejectedIds: [],
				};
			},
		});

		let step = 0;
		const coordRef: { current?: ReturnType<typeof createTranslationCoordinator> } = {};
		const model = new MockLanguageModelV4({
			doGenerate: async ({ prompt }) => {
				step++;
				const last = extractLastToolOutput(prompt);
				if (step === 1) return toolCallResult("list_pending_posts", { limit: 8 });
				if (step === 2) {
					coordRef.current?.updateItemQuote(80, "Late quote text", "q-80");
					return toolCallResult("write_translations", {
						items: [{ lease_id: "L1-1", id: 80, translated_text: "正文80" }],
					});
				}
				if (step === 3) {
					// Flush and confirm body BEFORE list_pending_posts leases the queued quote_only!
					await fastFlusher.flush();
					expect(fastFlusher.getLatestMutationId(80)).toBeNull();
					return toolCallResult("list_pending_posts", { limit: 8 });
				}
				const posts = (last?.posts ?? []) as Array<{ lease_id: string }>;
				return toolCallResult("write_translations", {
					items: [{ lease_id: posts[0]?.lease_id ?? "", id: 80, quoted_translated_text: "引文80" }],
				});
			},
		});

		let seq = 0;
		const coord = createTranslationCoordinator({
			flusher: fastFlusher,
			createModel: () => model,
			createMutationId: () => `dep-mut-${++seq}`,
			getPrompts: () => ({
				status: "loaded",
				prompts: { translationPrompt: null, summaryPrompt: null },
			}),
			onTranslated: () => {},
		});
		coordRef.current = coord;
		coord.enqueue([makeItem(80)], { origin: "manual" });
		await vi.waitFor(() => expect(coord.getState().running).toBe(false));
		await fastFlusher.flush();

		expect(sent).toEqual([
			{ mode: "initial", base: 0, mutationId: "dep-mut-1" },
			{ mode: "quote_only", base: 1, mutationId: "dep-mut-2" },
		]);
		coord.dispose();
	});

	test("F3: direct enqueueQuoteSupplement captures in-flight body mutationId even if body ACKs before quote lease", async () => {
		const sent: Array<{ mode: string; base: number; mutationId: string }> = [];
		let resolveBodyPut!: (res: {
			updated: Array<{ id: number; translationVersion: number }>;
			rejectedIds: number[];
		}) => void;
		const flusher = createTranslationFlusher({
			debounceMs: 5,
			putBatch: async (items) => {
				for (const it of items) {
					sent.push({
						mode: it.mode,
						base: it.baseTranslationVersion,
						mutationId: it.mutationId,
					});
				}
				if (items[0]?.mode === "initial") {
					return new Promise((resolve) => {
						resolveBodyPut = resolve;
					});
				}
				return {
					updated: items.map((i) => ({
						id: i.id,
						translationVersion: i.baseTranslationVersion + 1,
					})),
					rejectedIds: [],
				};
			},
		});

		// Body finished LLM and is currently in-flight in flusher (coordinator activeIds is empty)
		flusher.enqueue({
			id: 85,
			mutationId: "body-inflight-1",
			mode: "initial",
			contentVersion: 1,
			baseTranslationVersion: 0,
			translatedText: "正文85",
			quotedTranslatedText: null,
			summaryText: null,
		});
		const bodyFlush = flusher.flush();
		await Promise.resolve();

		let step = 0;
		const model = new MockLanguageModelV4({
			doGenerate: async ({ prompt }) => {
				step++;
				const last = extractLastToolOutput(prompt);
				if (step === 1) {
					// Body confirms v1 BEFORE list_pending_posts leases the queued quote_only!
					resolveBodyPut({ updated: [{ id: 85, translationVersion: 1 }], rejectedIds: [] });
					await bodyFlush;
					expect(flusher.getLatestMutationId(85)).toBeNull();
					return toolCallResult("list_pending_posts", { limit: 8 });
				}
				const posts = (last?.posts ?? []) as Array<{ lease_id: string }>;
				return toolCallResult("write_translations", {
					items: [{ lease_id: posts[0]?.lease_id ?? "", id: 85, quoted_translated_text: "引文85" }],
				});
			},
		});

		const coord = createTranslationCoordinator({
			flusher,
			createModel: () => model,
			createMutationId: () => "quote-mut-2",
			getPrompts: () => ({
				status: "loaded",
				prompts: { translationPrompt: null, summaryPrompt: null },
			}),
			onTranslated: () => {},
		});

		// Direct enqueueQuoteSupplement while body PUT is still in flight
		expect(
			coord.enqueueQuoteSupplement({
				item: makeItem(85, { hasTranslation: true, translationVersion: 0 }),
				quoteKey: "q-85",
				quotedText: "Quoted 85",
			}),
		).toBe(true);

		await vi.waitFor(() => expect(coord.getState().running).toBe(false));
		await flusher.flush();
		expect(sent).toEqual([
			{ mode: "initial", base: 0, mutationId: "body-inflight-1" },
			{ mode: "quote_only", base: 1, mutationId: "quote-mut-2" },
		]);
		coord.dispose();
	});

	test("getItemOrder keeps batches in strict top-to-bottom feed order even when earlier items arrive late", async () => {
		const flusher = createTranslationFlusher({
			debounceMs: 5,
			putBatch: async (items) => ({
				updated: items.map((i) => ({
					id: i.id,
					translationVersion: i.baseTranslationVersion + 1,
				})),
				rejectedIds: [],
			}),
		});
		const feedOrder = new Map<number, number>([
			[101, 0],
			[102, 1],
			[103, 2],
			[104, 3],
		]);
		const listedBatches: number[][] = [];
		let step = 0;
		const model = new MockLanguageModelV4({
			doGenerate: async ({ prompt }) => {
				step++;
				const last = extractLastToolOutput(prompt);
				if (step % 2 === 1) return toolCallResult("list_pending_posts", { limit: 2 });
				const posts = (last?.posts ?? []) as Array<{ lease_id: string; id: number }>;
				listedBatches.push(posts.map((p) => p.id));
				return toolCallResult("write_translations", {
					items: posts.map((p) => ({
						lease_id: p.lease_id,
						id: p.id,
						translated_text: `译文 ${p.id}`,
					})),
				});
			},
		});

		const coord = createTranslationCoordinator({
			flusher,
			createModel: () => model,
			maxBatchItems: 2,
			getItemOrder: (id) => feedOrder.get(id) ?? Number.MAX_SAFE_INTEGER,
			getPrompts: () => ({
				status: "loaded",
				prompts: { translationPrompt: null, summaryPrompt: null },
			}),
			onTranslated: () => {},
		});

		// Enqueue out of feed order (104, 102, 103, then 101) — coordinator must still translate 101, 102 then 103, 104!
		coord.enqueue([makeItem(104), makeItem(102), makeItem(103), makeItem(101)], {
			origin: "auto",
			priority: false,
		});
		await vi.waitFor(() => expect(coord.getState().running).toBe(false));
		expect(listedBatches).toEqual([
			[101, 102],
			[103, 104],
		]);
		coord.dispose();
	});
});
