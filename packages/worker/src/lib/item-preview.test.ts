import { describe, expect, test } from "bun:test";

import type { ItemDto } from "@xray/shared";

import { externalBinding } from "../test/external-binding.js";
import {
	extractItemPrimaryUrl,
	hasItemPreviewContent,
	parseFxTweetPreview,
	resolveItemPreview,
	unavailableItemPreview,
} from "./item-preview.js";

function makeXItem(overrides: Partial<ItemDto> = {}): ItemDto {
	return {
		id: 1,
		watchlistId: 10,
		sourceType: "x.com",
		externalId: "2136723307953262903",
		memberId: 1,
		authorUsername: "addyosmani",
		title: null,
		text: "How to hand Claude Code bigger work\n\nBody...",
		createdAtMs: 1700000000000,
		ingestedAtMs: 1700000000000,
		payload: {
			body: {
				kind: "x.post",
				tweet: { id: "2136723307953262903", text: "How to hand Claude Code bigger work" },
			},
		},
		aiStatus: "not_requested",
		translatedText: null,
		summaryText: null,
		translationError: null,
		...overrides,
	};
}

describe("item-preview", () => {
	test("extractItemPrimaryUrl skips media/t.co and extracts external or custom HTTPS URLs", () => {
		expect(
			extractItemPrimaryUrl(
				makeXItem({
					payload: {
						body: {
							tweet: {
								entities: {
									urls: [
										{
											url: "https://t.co/a",
											expanded_url: "https://x.com/u/status/1/photo/1",
										},
										{ url: "https://t.co/b" },
										{
											url: "https://t.co/c",
											expanded_url: "https://www.bleepingcomputer.com/news/post/",
										},
									],
								},
							},
						},
					},
				}),
			),
		).toBe("https://www.bleepingcomputer.com/news/post/");

		expect(
			extractItemPrimaryUrl(
				makeXItem({
					sourceType: "custom",
					payload: { body: { url: "https://developers.cloudflare.com/workers/" } },
				}),
			),
		).toBe("https://developers.cloudflare.com/workers/");

		expect(
			extractItemPrimaryUrl(
				makeXItem({
					sourceType: "custom",
					payload: { body: { url: "http://insecure.example/x" } },
				}),
			),
		).toBeNull();
	});

	test("parseFxTweetPreview extracts x_article, link card, and x_post quote", () => {
		expect(parseFxTweetPreview(null, "https://x.com/u/status/1")).toBeNull();
		expect(parseFxTweetPreview({ tweet: {} }, "https://x.com/u/status/1")).toBeNull();

		const article = parseFxTweetPreview(
			{
				tweet: {
					url: "https://x.com/addyosmani/status/1",
					text: "https://x.com/i/article/99",
					article: {
						title: "How to hand Claude Code bigger work",
						preview_text: "I've written before\nabout Claude Code.",
						cover_media: {
							media_info: {
								original_img_url: "https://pbs.twimg.com/media/HaSWAmIaMAAZPOC.jpg",
							},
						},
					},
				},
			},
			"https://x.com/addyosmani/status/1",
		);
		expect(article).toEqual({
			kind: "x_article",
			url: "https://x.com/i/article/99",
			title: "How to hand Claude Code bigger work",
			description: "I've written before about Claude Code.",
			imageUrl: "https://pbs.twimg.com/media/HaSWAmIaMAAZPOC.jpg",
			siteName: "X Article",
		});

		const card = parseFxTweetPreview(
			{
				tweet: {
					card: {
						url: "https://bit.ly/4gyHFXT",
						title: "Tour of Hacktivism",
						description: "Dark Reading episode.",
						domain: "www.darkreading.com",
						image: { url: "https://pbs.twimg.com/card_img/1/a?format=jpg" },
					},
				},
			},
			"https://bit.ly/4gyHFXT",
		);
		expect(card).toEqual({
			kind: "link",
			url: "https://bit.ly/4gyHFXT",
			title: "Tour of Hacktivism",
			description: "Dark Reading episode.",
			imageUrl: "https://pbs.twimg.com/card_img/1/a?format=jpg",
			siteName: "darkreading.com",
		});

		const quote = parseFxTweetPreview(
			{
				tweet: {
					quote: {
						url: "https://x.com/github/status/2",
						text: "Today is Copilot Day!",
						author: { name: "GitHub", screen_name: "github" },
						media: { photos: [{ url: "https://pbs.twimg.com/media/q.jpg" }] },
					},
				},
			},
			"https://x.com/github/status/2",
		);
		expect(quote).toEqual({
			kind: "x_post",
			url: "https://x.com/github/status/2",
			title: "GitHub (@github)",
			description: "Today is Copilot Day!",
			imageUrl: "https://pbs.twimg.com/media/q.jpg",
			siteName: "X",
		});
	});

	test("resolveItemPreview handles x_article, fxtwitter card + HTML fallback merge, and custom URLs", async () => {
		const articleEnv = {
			XRAY_EXTERNAL: externalBinding(async (input) => {
				expect(String(input)).toBe(
					"https://api.fxtwitter.com/addyosmani/status/2136723307953262903",
				);
				return Response.json({
					tweet: {
						article: {
							title: "Claude Code Guide",
							preview_text: "Lead summary.",
							cover_media: {
								media_info: { original_img_url: "https://pbs.twimg.com/media/cover.jpg" },
							},
						},
					},
				});
			}),
		};
		const articleRes = await resolveItemPreview(makeXItem(), articleEnv);
		expect(articleRes.kind).toBe("x_article");
		expect(articleRes.title).toBe("Claude Code Guide");
		expect(articleRes.imageUrl).toBe("https://pbs.twimg.com/media/cover.jpg");
		expect(hasItemPreviewContent(articleRes)).toBe(true);

		// When fxtwitter returns card without image, falls back to shared fetchLinkPreview HTML OG tags
		const mergedEnv = {
			XRAY_EXTERNAL: externalBinding(async (input) => {
				const u = String(input);
				if (u.startsWith("https://api.fxtwitter.com/")) {
					return Response.json({
						tweet: {
							card: {
								url: "https://example.org/post",
								title: "Card Title",
								description: "Card desc",
								domain: "example.org",
							},
						},
					});
				}
				if (u.startsWith("https://cloudflare-dns.com/dns-query")) {
					return Response.json({ Status: 0, Answer: [{ type: 1, data: "93.184.216.34" }] });
				}
				return new Response(
					'<html><head><meta property="og:image" content="https://example.org/og.jpg"><meta property="og:site_name" content="Example"></head></html>',
					{ headers: { "content-type": "text/html; charset=utf-8" } },
				);
			}),
		};
		const mergedItem = makeXItem({
			externalId: "999",
			authorUsername: "reader",
			payload: {
				body: {
					tweet: {
						id: "999",
						entities: {
							urls: [{ url: "https://t.co/x", expanded_url: "https://example.org/post" }],
						},
					},
				},
			},
		});
		const merged = await resolveItemPreview(mergedItem, mergedEnv);
		expect(merged).toEqual({
			kind: "link",
			url: "https://example.org/post",
			title: "Card Title",
			description: "Card desc",
			imageUrl: "https://example.org/og.jpg",
			siteName: "example.org",
		});

		// When fxtwitter errors out, external link falls back to fetchLinkPreview cleanly
		const htmlOnlyEnv = {
			XRAY_EXTERNAL: externalBinding(async (input) => {
				const u = String(input);
				if (u.startsWith("https://api.fxtwitter.com/")) throw new Error("timeout");
				if (u.startsWith("https://cloudflare-dns.com/dns-query")) {
					return Response.json({ Status: 0, Answer: [{ type: 1, data: "93.184.216.34" }] });
				}
				return new Response(
					'<html><head><title>HTML Fallback</title><meta name="description" content="Fallback desc"></head></html>',
					{ headers: { "content-type": "text/html" } },
				);
			}),
		};
		const htmlFallback = await resolveItemPreview(mergedItem, htmlOnlyEnv);
		expect(htmlFallback.title).toBe("HTML Fallback");
		expect(htmlFallback.description).toBe("Fallback desc");

		// Custom item with URL uses fetchLinkPreview; without URL returns unavailable
		const customItem = makeXItem({
			sourceType: "custom",
			payload: { body: { url: "https://example.org/custom" } },
		});
		expect((await resolveItemPreview(customItem, htmlOnlyEnv)).title).toBe("HTML Fallback");
		const emptyCustom = await resolveItemPreview(
			makeXItem({ sourceType: "custom", payload: { body: { text: "no link" } } }),
			htmlOnlyEnv,
		);
		expect(hasItemPreviewContent(emptyCustom)).toBe(false);
		expect(unavailableItemPreview("https://example.org")).toMatchObject({
			kind: "link",
			title: null,
		});
	});
});
