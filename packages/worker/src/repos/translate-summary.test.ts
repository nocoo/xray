import { describe, expect, test } from "bun:test";

import { translateAndSummarize } from "../lib/ai-client.js";
import { createSqliteD1, seedUsers } from "../test/sqlite-d1.js";
import {
	loadExistingTranslations,
	markTranslateResult,
	resetStalePending,
	runTranslateBatch,
	selectTranslateCandidates,
	TRANSLATE_MAX,
} from "./translate.js";
import { createWatchlist } from "./watchlists.js";

describe("translateAndSummarize summary", () => {
	test("fills summaryText when summaryPrompt set", async () => {
		let calls = 0;
		const orig = globalThis.fetch;
		globalThis.fetch = (async () => {
			calls += 1;
			return new Response(
				JSON.stringify({
					choices: [{ message: { content: calls === 1 ? "译文" : "摘要内容" } }],
				}),
				{ status: 200 },
			);
		}) as typeof fetch;
		try {
			const out = await translateAndSummarize({
				text: "hello",
				apiKey: "k",
				provider: "openai",
				model: "m",
				baseUrl: "https://api.example/v1",
				translationPrompt: "tr",
				summaryPrompt: "sum",
				signal: new AbortController().signal,
			});
			expect(out.translatedText).toBe("译文");
			expect(out.summaryText).toBe("摘要内容");
			expect(calls).toBe(2);
		} finally {
			globalThis.fetch = orig;
		}
	});

	test("summary null when no summary prompt", async () => {
		const orig = globalThis.fetch;
		globalThis.fetch = (async () =>
			new Response(JSON.stringify({ choices: [{ message: { content: "t" } }] }), {
				status: 200,
			})) as typeof fetch;
		try {
			const out = await translateAndSummarize({
				text: "hello",
				apiKey: "k",
				provider: "openai",
				model: "m",
				baseUrl: null,
				translationPrompt: null,
				summaryPrompt: null,
				signal: new AbortController().signal,
			});
			expect(out.summaryText).toBeNull();
		} finally {
			globalThis.fetch = orig;
		}
	});

	test("upstream error body read failure still throws", async () => {
		const orig = globalThis.fetch;
		globalThis.fetch = (async () =>
			({
				ok: false,
				status: 500,
				text: async () => {
					throw new Error("read fail");
				},
			}) as unknown as Response) as typeof fetch;
		try {
			await expect(
				translateAndSummarize({
					text: "hello",
					apiKey: "k",
					provider: "openai",
					model: "m",
					baseUrl: "https://api.example/v1",
					translationPrompt: null,
					summaryPrompt: null,
					signal: new AbortController().signal,
				}),
			).rejects.toThrow(/upstream 500/);
		} finally {
			globalThis.fetch = orig;
		}
	});

	test("summary non-2xx fails whole translate", async () => {
		let calls = 0;
		const orig = globalThis.fetch;
		globalThis.fetch = (async () => {
			calls += 1;
			if (calls === 1) {
				return new Response(JSON.stringify({ choices: [{ message: { content: "译" } }] }), {
					status: 200,
				});
			}
			return new Response("nope", { status: 503 });
		}) as typeof fetch;
		try {
			await expect(
				translateAndSummarize({
					text: "hello",
					apiKey: "k",
					provider: "openai",
					model: "m",
					baseUrl: "https://api.example/v1",
					translationPrompt: "tr",
					summaryPrompt: "sum",
					signal: new AbortController().signal,
				}),
			).rejects.toThrow(/upstream 503/);
		} finally {
			globalThis.fetch = orig;
		}
	});

	test("empty summary fails", async () => {
		let calls = 0;
		const orig = globalThis.fetch;
		globalThis.fetch = (async () => {
			calls += 1;
			return new Response(
				JSON.stringify({
					choices: [{ message: { content: calls === 1 ? "译" : "   " } }],
				}),
				{ status: 200 },
			);
		}) as typeof fetch;
		try {
			await expect(
				translateAndSummarize({
					text: "hello",
					apiKey: "k",
					provider: "openai",
					model: "m",
					baseUrl: "https://api.example/v1",
					translationPrompt: null,
					summaryPrompt: "sum",
					signal: new AbortController().signal,
				}),
			).rejects.toThrow(/empty model response/);
		} finally {
			globalThis.fetch = orig;
		}
	});
});

describe("runTranslateBatch persists summary_text", () => {
	test("successful item stores non-null summary via markTranslateResult path", async () => {
		const db = createSqliteD1();
		await seedUsers(db, "u1");
		const wl = await createWatchlist(db, "u1", { name: "WL" });
		const inserted = await db
			.prepare(
				"INSERT INTO items (user_id, watchlist_id, source_type, external_id, text, created_at_ms, ingested_at_ms, payload_json, ai_status, ai_status_updated_at_ms) VALUES ('u1', ?, 'custom', 'e1', 'hello world', 1, 1, '{}', 'not_requested', 0) RETURNING id",
			)
			.bind(wl.id)
			.first<{ id: number }>();
		const itemId = inserted?.id ?? 1;

		const out = await runTranslateBatch(db, "u1", wl.id, {
			config: {
				user_id: "u1",
				provider: "openai",
				model: "m",
				base_url: null,
				api_key_ciphertext: new ArrayBuffer(0),
				api_key_key_version: 1,
				translation_prompt: null,
				summary_prompt: "summarize",
				updated_at_ms: 0,
			},
			apiKey: "sk",
			translateFn: async () => ({ translatedText: "你好", summaryText: "摘要一句" }),
			nowMs: Date.now(),
			deadlineMs: 60_000,
		});

		expect(out.timed_out).toBe(false);
		expect(out.results).toHaveLength(1);
		expect(out.results[0]).toMatchObject({
			id: itemId,
			ai_status: "succeeded",
			translatedText: "你好",
			summaryText: "摘要一句",
		});
		const row = await db
			.prepare("SELECT translated_text, summary_text FROM items WHERE id = ?")
			.bind(itemId)
			.first<{ translated_text: string; summary_text: string }>();
		expect(row).toEqual({ translated_text: "你好", summary_text: "摘要一句" });
	});

	test("markTranslateResult writes succeeded and failed paths", async () => {
		const db = createSqliteD1();
		await seedUsers(db, "u1");
		const wl = await createWatchlist(db, "u1", { name: "WL" });
		const row1 = await db
			.prepare(
				"INSERT INTO items (user_id, watchlist_id, source_type, external_id, text, created_at_ms, ingested_at_ms, payload_json, ai_status, ai_status_updated_at_ms) VALUES ('u1', ?, 'custom', 'e1', 'x', 1, 1, '{}', 'pending', 456) RETURNING id",
			)
			.bind(wl.id)
			.first<{ id: number }>();
		const id1 = row1?.id ?? 1;
		await markTranslateResult(
			db,
			"u1",
			id1,
			{ ok: true, translatedText: "t", summaryText: "s" },
			123,
			456,
		);
		expect(
			await db
				.prepare("SELECT ai_status, translated_text, summary_text FROM items WHERE id = ?")
				.bind(id1)
				.first(),
		).toEqual({ ai_status: "succeeded", translated_text: "t", summary_text: "s" });

		await db
			.prepare("UPDATE items SET ai_status = 'pending', ai_status_updated_at_ms = 1 WHERE id = ?")
			.bind(id1)
			.run();
		await markTranslateResult(db, "u1", id1, { ok: false, error: "x" }, 2, 1);
		expect(
			await db
				.prepare("SELECT ai_status, translation_error FROM items WHERE id = ?")
				.bind(id1)
				.first(),
		).toEqual({ ai_status: "failed", translation_error: "x" });
	});

	test("selectTranslateCandidates with itemIds and empty", async () => {
		const db = createSqliteD1();
		await seedUsers(db, "u1");
		const wl = await createWatchlist(db, "u1", { name: "WL" });
		const r1 = await db
			.prepare(
				"INSERT INTO items (user_id, watchlist_id, source_type, external_id, text, created_at_ms, ingested_at_ms, payload_json, ai_status) VALUES ('u1', ?, 'custom', 'e1', 'a', 1, 1, '{}', 'not_requested') RETURNING id",
			)
			.bind(wl.id)
			.first<{ id: number }>();
		const rows = await selectTranslateCandidates(db, "u1", wl.id, {
			limit: TRANSLATE_MAX,
			itemIds: [r1?.id ?? 1, 999],
		});
		expect(rows).toHaveLength(1);
		expect(await selectTranslateCandidates(db, "u1", wl.id, { limit: 5 })).toHaveLength(1);
	});

	test("runTranslateBatch returns existing succeeded for item_ids and resetStalePending", async () => {
		const db = createSqliteD1();
		await seedUsers(db, "u1");
		const wl = await createWatchlist(db, "u1", { name: "WL" });
		const r9 = await db
			.prepare(
				"INSERT INTO items (user_id, watchlist_id, source_type, external_id, text, created_at_ms, ingested_at_ms, payload_json, ai_status, translated_text, summary_text, ai_status_updated_at_ms) VALUES ('u1', ?, 'custom', 'e9', 'hi', 1, 1, '{}', 'succeeded', '已译', '摘要', 10) RETURNING id",
			)
			.bind(wl.id)
			.first<{ id: number }>();
		const id9 = r9?.id ?? 9;

		expect(await loadExistingTranslations(db, "u1", wl.id, [id9])).toEqual([
			{
				id: id9,
				ai_status: "succeeded",
				translatedText: "已译",
				quotedTranslatedText: null,
				summaryText: "摘要",
			},
		]);

		const out = await runTranslateBatch(db, "u1", wl.id, {
			itemIds: [id9],
			limit: 1,
			config: {
				user_id: "u1",
				provider: "openai",
				model: "m",
				base_url: null,
				api_key_ciphertext: new ArrayBuffer(0),
				api_key_key_version: 1,
				translation_prompt: null,
				summary_prompt: null,
				updated_at_ms: 0,
			},
			apiKey: "sk",
			translateFn: async () => {
				throw new Error("should not call");
			},
		});
		expect(out.results).toHaveLength(1);
		expect(out.results[0]?.translatedText).toBe("已译");

		await db
			.prepare(
				"INSERT INTO items (user_id, watchlist_id, source_type, external_id, text, created_at_ms, ingested_at_ms, payload_json, ai_status, ai_status_updated_at_ms) VALUES ('u1', ?, 'custom', 'p1', 'x', 1, 1, '{}', 'pending', 1), ('u1', ?, 'custom', 'p2', 'y', 2, 2, '{}', 'pending', 2), ('u1', ?, 'custom', 'p3', 'z', 3, 3, '{}', 'pending', 3)",
			)
			.bind(wl.id, wl.id, wl.id)
			.run();
		expect(await resetStalePending(db, "u1", wl.id, Date.now())).toBe(3);
	});
});
