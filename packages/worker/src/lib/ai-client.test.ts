import { afterEach, describe, expect, test, vi } from "bun:test";

import { chatCompletion, parseCardTranslation, translateAndSummarize } from "./ai-client.js";

const origFetch = globalThis.fetch;
afterEach(() => {
	globalThis.fetch = origFetch;
	vi.restoreAllMocks();
});

describe("chatCompletion", () => {
	test("returns content from OpenAI-shaped JSON", async () => {
		globalThis.fetch = vi.fn(
			async () =>
				new Response(JSON.stringify({ choices: [{ message: { content: "  hi  " } }] }), {
					status: 200,
				}),
		) as unknown as typeof fetch;

		const out = await chatCompletion({
			apiKey: "sk",
			baseUrl: "https://api.example.com/v1",
			messages: [{ role: "user", content: "ping" }],
			maxTokens: 8,
		});
		expect(out.content).toBe("hi");
	});

	test("rejects private baseUrl", async () => {
		await expect(
			chatCompletion({
				apiKey: "sk",
				baseUrl: "https://127.0.0.1/v1",
				messages: [{ role: "user", content: "x" }],
			}),
		).rejects.toThrow(/not allowed|https/i);
	});

	test("upstream errors", async () => {
		globalThis.fetch = vi.fn(async () => new Response("nope", { status: 500 })) as never;
		await expect(
			chatCompletion({
				apiKey: "sk",
				baseUrl: "https://api.example.com/v1",
				messages: [{ role: "user", content: "x" }],
			}),
		).rejects.toThrow(/upstream 500/);

		globalThis.fetch = vi.fn(async () => new Response("not-json", { status: 200 })) as never;
		await expect(
			chatCompletion({
				apiKey: "sk",
				baseUrl: "https://api.example.com/v1",
				messages: [{ role: "user", content: "x" }],
			}),
		).rejects.toThrow(/not JSON/);

		globalThis.fetch = vi.fn(
			async () =>
				new Response(JSON.stringify({ choices: [{ message: { content: "  " } }] }), {
					status: 200,
				}),
		) as never;
		await expect(
			chatCompletion({
				apiKey: "sk",
				baseUrl: "https://api.example.com/v1",
				messages: [{ role: "user", content: "x" }],
			}),
		).rejects.toThrow(/empty model/);
	});
});

describe("parseCardTranslation", () => {
	test("splits post and referenced translations", () => {
		expect(parseCardTranslation("[翻译]\n主帖译文\n[引用翻译]\n引用译文")).toEqual({
			translatedText: "主帖译文",
			quotedTranslatedText: "引用译文",
		});
	});

	test("falls back to whole text without markers", () => {
		expect(parseCardTranslation("整段译文")).toEqual({
			translatedText: "整段译文",
			quotedTranslatedText: null,
		});
	});
});

describe("translateAndSummarize", () => {
	test("two calls when summary prompt set", async () => {
		let n = 0;
		globalThis.fetch = vi.fn(async () => {
			n += 1;
			return new Response(
				JSON.stringify({
					choices: [{ message: { content: n === 1 ? "译文" : "摘要" } }],
				}),
				{ status: 200 },
			);
		}) as unknown as typeof fetch;

		const out = await translateAndSummarize({
			text: "hello",
			apiKey: "sk",
			baseUrl: "https://api.example.com/v1",
			translationPrompt: "tr",
			summaryPrompt: "sum",
		});
		expect(out.translatedText).toBe("译文");
		expect(out.summaryText).toBe("摘要");
		expect(n).toBe(2);
	});

	test("summary null without prompt", async () => {
		globalThis.fetch = vi.fn(
			async () =>
				new Response(JSON.stringify({ choices: [{ message: { content: "译" } }] }), {
					status: 200,
				}),
		) as unknown as typeof fetch;

		const out = await translateAndSummarize({
			text: "hello",
			apiKey: "sk",
			baseUrl: "https://api.example.com/v1",
			summaryPrompt: null,
		});
		expect(out.summaryText).toBeNull();
	});

	test("parses referenced translation when quotedText set", async () => {
		globalThis.fetch = vi.fn(
			async () =>
				new Response(
					JSON.stringify({
						choices: [{ message: { content: "[翻译]\n主译\n[引用翻译]\n引译" } }],
					}),
					{ status: 200 },
				),
		) as unknown as typeof fetch;

		const out = await translateAndSummarize({
			text: "hello",
			quotedText: "quoted",
			apiKey: "sk",
			baseUrl: "https://api.example.com/v1",
		});
		expect(out.translatedText).toBe("主译");
		expect(out.quotedTranslatedText).toBe("引译");
	});
});

describe("translation marker fallbacks", () => {
	test.each([
		["[翻译]正文", "正文", null],
		["[翻译]   ", "[翻译]", null],
		["[翻译] [引用翻译] 引文", "[翻译] [引用翻译] 引文", "引文"],
		["[翻译] 正文 [引用翻译]   ", "正文", null],
	] as const)("preserves useful text in %s", (input, translatedText, quotedTranslatedText) => {
		expect(parseCardTranslation(input)).toEqual({ translatedText, quotedTranslatedText });
	});
});
