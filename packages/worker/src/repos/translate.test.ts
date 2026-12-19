import { describe, expect, test } from "bun:test";

import { translateAndSummarize } from "../lib/ai-client.js";
import { createSqliteD1, seedUsers } from "../test/sqlite-d1.js";
import { referencedCardText, resetStalePending, TRANSLATE_MAX } from "./translate.js";
import { createWatchlist } from "./watchlists.js";

describe("translate helpers", () => {
	test("TRANSLATE_MAX is 20", () => {
		expect(TRANSLATE_MAX).toBe(20);
	});

	test("translateAndSummarize posts chat completions", async () => {
		const orig = globalThis.fetch;
		globalThis.fetch = (async () =>
			new Response(JSON.stringify({ choices: [{ message: { content: " 你好 " } }] }), {
				status: 200,
				headers: { "content-type": "application/json" },
			})) as typeof fetch;
		try {
			const out = await translateAndSummarize({
				text: "hi",
				apiKey: "sk",
				model: "m",
				baseUrl: "https://api.example.com/v1",
				translationPrompt: null,
				summaryPrompt: null,
				signal: new AbortController().signal,
			});
			expect(out.translatedText).toBe("你好");
		} finally {
			globalThis.fetch = orig;
		}
	});

	test("translateAndSummarize fails on upstream error", async () => {
		const orig = globalThis.fetch;
		globalThis.fetch = (async () => new Response("nope", { status: 500 })) as typeof fetch;
		try {
			await expect(
				translateAndSummarize({
					text: "hi",
					apiKey: "sk",
					model: null,
					baseUrl: null,
					translationPrompt: null,
					summaryPrompt: null,
					signal: new AbortController().signal,
				}),
			).rejects.toThrow(/upstream 500/);
		} finally {
			globalThis.fetch = orig;
		}
	});

	test("referencedCardText reads quoted and replied posts", () => {
		expect(referencedCardText(null)).toBeNull();
		expect(
			referencedCardText(
				JSON.stringify({
					body: {
						tweet: { referenced_tweets: [{ type: "quoted", id: "q1" }] },
						includes: { tweets: [{ id: "q1", text: "  quoted body  " }] },
					},
				}),
			),
		).toBe("quoted body");
		expect(
			referencedCardText(
				JSON.stringify({
					body: {
						tweet: {
							referenced_tweets: [
								{ type: "quoted", id: "q1" },
								{ type: "replied_to", id: "r1" },
							],
						},
						includes: {
							tweets: [
								{ id: "q1", text: "quote" },
								{ id: "r1", text: "parent" },
							],
						},
					},
				}),
			),
		).toBe("quote\n\nparent");
	});

	test("resetStalePending runs update", async () => {
		const db = createSqliteD1();
		await seedUsers(db, "u1");
		const wl = await createWatchlist(db, "u1", { name: "WL" });
		await db
			.prepare(
				"INSERT INTO items (user_id, watchlist_id, source_type, external_id, text, created_at_ms, ingested_at_ms, payload_json, ai_status, ai_status_updated_at_ms) VALUES ('u1', ?, 'custom', 'e1', 'x', 1, 1, '{}', 'pending', 1), ('u1', ?, 'custom', 'e2', 'y', 2, 2, '{}', 'pending', 2)",
			)
			.bind(wl.id, wl.id)
			.run();
		const n = await resetStalePending(db, "u1", wl.id, Date.now());
		expect(n).toBe(2);
	});
});
