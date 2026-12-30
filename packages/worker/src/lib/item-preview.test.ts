import { describe, expect, test } from "bun:test";

import type { ItemDto } from "@xray/shared";

import { externalBinding } from "../test/external-binding.js";
import {
	extractItemPrimaryUrl,
	extractMissingReferencedTweet,
	hasItemPreviewContent,
	parseFxStatusAsPost,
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
		contentVersion: 1,
		translationVersion: 0,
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
			post: {
				id: "",
				url: "https://x.com/github/status/2",
				text: "Today is Copilot Day!",
				authorName: "GitHub",
				authorHandle: "github",
				imageUrl: "https://pbs.twimg.com/media/q.jpg",
				relation: "quoted",
			},
		});

		const refPost = parseFxStatusAsPost(
			{
				tweet: {
					id: "2137911523716825435",
					url: "https://x.com/NancyMace/status/2137911523716825435",
					text: "Original quoted statement\nwith second line.",
					created_timestamp: 1798562119,
					author: {
						name: "Nancy Mace",
						screen_name: "NancyMace",
						avatar_url: "https://pbs.twimg.com/profile_images/1/a_200x200.jpg",
						verification: { verified: true },
					},
				},
			},
			"quoted",
			"2137911523716825435",
			"https://x.com/i/status/2137911523716825435",
		);
		expect(refPost?.post).toEqual({
			id: "2137911523716825435",
			url: "https://x.com/NancyMace/status/2137911523716825435",
			text: "Original quoted statement\nwith second line.",
			authorName: "Nancy Mace",
			authorHandle: "NancyMace",
			authorAvatarUrl: "https://pbs.twimg.com/profile_images/1/a_200x200.jpg",
			authorVerified: true,
			createdAt: new Date(1798562119 * 1000).toISOString(),
			relation: "quoted",
		});
	});

	test("extractMissingReferencedTweet and resolveItemPreview resolve missing quoted, replied, and status-url posts", async () => {
		const quotedMissing = makeXItem({
			externalId: "2137916996423655812",
			authorUsername: "tunguz",
			payload: {
				body: {
					tweet: {
						id: "2137916996423655812",
						text: "I would go even further. https://t.co/abc",
						referenced_tweets: [{ type: "quoted", id: "2137911523716825435" }],
					},
				},
			},
		});
		expect(extractMissingReferencedTweet(quotedMissing)).toEqual({
			id: "2137911523716825435",
			relation: "quoted",
		});

		const alreadyIncluded = makeXItem({
			payload: {
				body: {
					tweet: {
						id: "1",
						referenced_tweets: [{ type: "quoted", id: "2" }],
					},
					includes: { tweets: [{ id: "2", text: "already here" }] },
				},
			},
		});
		expect(extractMissingReferencedTweet(alreadyIncluded)).toBeNull();

		const statusLinkItem = makeXItem({
			externalId: "2138019660373413891",
			payload: {
				body: {
					tweet: {
						id: "2138019660373413891",
						entities: {
							urls: [
								{
									url: "https://t.co/q",
									expanded_url: "https://twitter.com/blueemi99/status/2137684460305018979",
								},
							],
						},
					},
				},
			},
		});
		expect(extractMissingReferencedTweet(statusLinkItem)).toEqual({
			id: "2137684460305018979",
			relation: "quoted",
			handle: "blueemi99",
		});

		const env = {
			XRAY_EXTERNAL: externalBinding(async (input) => {
				expect(String(input)).toBe("https://api.fxtwitter.com/i/status/2137911523716825435");
				return Response.json({
					code: 200,
					tweet: {
						id: "2137911523716825435",
						url: "https://x.com/NancyMace/status/2137911523716825435",
						text: "Americans shouldn't need a second job.",
						author: { name: "Nancy Mace", screen_name: "NancyMace" },
					},
				});
			}),
		};
		const resolved = await resolveItemPreview(quotedMissing, env);
		expect(resolved.kind).toBe("x_post");
		expect(resolved.post).toMatchObject({
			id: "2137911523716825435",
			authorHandle: "NancyMace",
			text: "Americans shouldn't need a second job.",
			relation: "quoted",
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
