import { describe, expect, test } from "bun:test";

import {
	compactPostText,
	decodeTweetEntities,
	dedupeConsecutiveUrls,
	extractFallbackArticle,
	extractXStatusId,
	getTweetPresentation,
	hasRawTweetUrl,
	isArticleBodyDuplicate,
	isRedundantPreviewTitle,
	looksLikeMarkdown,
	normalizeDetailText,
	parseTweetLink,
	prepareArticleMarkdown,
	referencedPostToTweet,
	splitTextTokens,
	stripDuplicateArticleHeading,
	stripTrailingMediaTco,
} from "./tweet-presentation";

describe("tweet-presentation", () => {
	test("stripTrailingMediaTco removes trailing t.co links only", () => {
		expect(stripTrailingMediaTco("hello https://t.co/abc123")).toBe("hello");
		expect(stripTrailingMediaTco("hello https://t.co/a1 https://t.co/b2")).toBe("hello");
		expect(stripTrailingMediaTco("check https://t.co/a1 for details")).toBe(
			"check https://t.co/a1 for details",
		);
		expect(stripTrailingMediaTco("https://t.co/only")).toBe("https://t.co/only");
		expect(extractXStatusId("https://x.com/alice/status/123456")).toBe("123456");
		expect(extractXStatusId("https://mobile.twitter.com/i/web/status/789/")).toBe("789");
		expect(extractXStatusId("https://x.com/alice/status/123/photo/1")).toBeNull();
		expect(extractXStatusId("https://example.com/alice/status/123")).toBeNull();
		expect(extractXStatusId("not-a-url")).toBeNull();
	});

	test("parseTweetLink classifies external links, X articles, and filters self media/quotes", () => {
		expect(parseTweetLink({ url: "not-a-url" })).toBeNull();
		expect(parseTweetLink({ url: "javascript:alert(1)" })).toBeNull();
		expect(parseTweetLink({ url: "https://t.co/short" })).toBeNull();
		expect(parseTweetLink({ url: "https://pic.twitter.com/xyz" })).toBeNull();
		expect(parseTweetLink({ url: "https://pic.x.com/xyz" })).toBeNull();
		expect(
			parseTweetLink({
				url: "https://t.co/m",
				expanded_url: "https://x.com/alice/status/123/photo/1",
			}),
		).toBeNull();
		expect(
			parseTweetLink(
				{ url: "https://t.co/q", expanded_url: "https://x.com/bob/status/999" },
				{ quotedTweetId: "999" },
			),
		).toBeNull();
		expect(
			parseTweetLink(
				{ url: "https://t.co/s", expanded_url: "https://twitter.com/alice/status/111" },
				{ selfTweetId: "111" },
			),
		).toBeNull();

		expect(
			parseTweetLink({
				url: "https://t.co/art",
				expanded_url: "https://x.com/i/article/190823481273",
			}),
		).toEqual({
			url: "https://x.com/i/article/190823481273",
			hostname: "x.com",
			displayLabel: "Read X Article",
			isXArticle: true,
			isArticle: true,
		});

		expect(
			parseTweetLink({
				url: "https://t.co/ext",
				expanded_url: "https://www.stripe.dev/blog/calm-ui/",
				display_url: "stripe.dev/blog/calm-ui",
			}),
		).toEqual({
			url: "https://www.stripe.dev/blog/calm-ui/",
			hostname: "stripe.dev",
			displayLabel: "stripe.dev/blog/calm-ui",
			isXArticle: false,
			isArticle: true,
		});

		expect(
			parseTweetLink({
				url: "https://mobile.example.com/",
			}),
		).toEqual({
			url: "https://mobile.example.com/",
			hostname: "example.com",
			displayLabel: "example.com",
			isXArticle: false,
			isArticle: true,
		});

		expect(
			parseTweetLink({
				url: "https://x.com/other/status/555",
			}),
		).toEqual({
			url: "https://x.com/other/status/555",
			hostname: "x.com",
			displayLabel: "x.com/other/status/555",
			isXArticle: false,
			isArticle: false,
		});
	});

	test("getTweetPresentation strips redundant suffixes, deduplicates links, and maps inline URLs", () => {
		const withMediaAndLink = getTweetPresentation({
			id: "100",
			text: "Great read https://t.co/doc1 more text https://t.co/doc2 https://t.co/img1",
			entities: {
				hashtags: [],
				mentioned_users: [],
				urls: [
					{
						url: "https://t.co/doc1",
						expanded_url: "https://basaltui.com/tokens",
						display_url: "basaltui.com/tokens",
					},
					{
						url: "https://t.co/doc2",
						expanded_url: "https://basaltui.com/tokens",
						display_url: "basaltui.com/tokens",
					},
					{
						url: "https://t.co/img1",
						expanded_url: "https://x.com/a/status/100/photo/1",
					},
				],
			},
			media: [{ id: "m1", type: "PHOTO", url: "https://pbs.twimg.com/media/1.jpg" }],
		});

		expect(withMediaAndLink.text).toBe("Great read https://t.co/doc1 more text");
		expect(withMediaAndLink.links).toHaveLength(1);
		expect(withMediaAndLink.urlReplacements.get("https://t.co/doc1")).toEqual({
			href: "https://basaltui.com/tokens",
			label: "basaltui.com/tokens",
		});

		// Standalone URL tweet suppresses redundant text
		const standalone = getTweetPresentation({
			id: "101",
			text: "https://t.co/only",
			entities: {
				hashtags: [],
				mentioned_users: [],
				urls: [
					{
						url: "https://t.co/only",
						expanded_url: "https://example.com/post",
						display_url: "example.com/post",
					},
				],
			},
		});
		expect(standalone.text).toBe("");
		expect(standalone.links).toHaveLength(1);

		// Standalone expanded URL without matching short url token still collapses
		const standaloneExpanded = getTweetPresentation({
			id: "102",
			text: "https://t.co/rawonly",
			entities: {
				hashtags: [],
				mentioned_users: [],
				urls: [{ url: "https://example.com/article" }],
			},
		});
		expect(standaloneExpanded.text).toBe("");
		expect(standaloneExpanded.links).toHaveLength(1);

		// Media tweet without entities still strips trailing t.co
		const mediaNoEntities = getTweetPresentation({
			id: "103",
			text: "Look at this photo https://t.co/pic99",
			media: [{ id: "m2", type: "PHOTO", url: "https://pbs.twimg.com/media/2.jpg" }],
		});
		expect(mediaNoEntities.text).toBe("Look at this photo");
		expect(mediaNoEntities.links).toEqual([]);
	});

	test("splitTextTokens extracts URLs, hashtags, and mentions cleanly", () => {
		expect(splitTextTokens("")).toEqual([]);
		const map = new Map([
			["https://t.co/a", { href: "https://example.com/a", label: "example.com/a" }],
		]);
		const tokens = splitTextTokens(
			"Read https://t.co/a and https://raw.dev/ with #Design and @alice_1 (no email a@b.com)!",
			map,
		);
		expect(tokens).toEqual([
			{ kind: "text", value: "Read " },
			{ kind: "url", href: "https://example.com/a", label: "example.com/a" },
			{ kind: "text", value: " and " },
			{ kind: "url", href: "https://raw.dev/", label: "raw.dev" },
			{ kind: "text", value: " with " },
			{ kind: "hashtag", tag: "Design", href: "https://x.com/hashtag/Design" },
			{ kind: "text", value: " and " },
			{ kind: "mention", username: "alice_1", href: "https://x.com/alice_1" },
			{ kind: "text", value: " (no email a@b.com)!" },
		]);
	});

	test("decodes HTML entities, collapses blank lines, detects fallback articles and title duplication", () => {
		expect(decodeTweetEntities("A &amp; B &lt;C&gt;")).toBe("A & B <C>");

		const withEntities = getTweetPresentation({
			id: "200",
			text: "Visit https://t.co/a &amp; apply mitigations",
		});
		expect(withEntities.text).toBe("Visit https://t.co/a & apply mitigations");

		expect(compactPostText("Title\n\n  \nFirst line\n\n\nSecond line\r\n")).toBe(
			"Title\nFirst line\nSecond line",
		);
		expect(normalizeDetailText("Title\r\n\r\n\r\nBody   \n\n\n\nEnd")).toBe("Title\n\nBody\n\nEnd");

		expect(extractFallbackArticle("Short post\n\nNot an article", false)).toBeNull();
		const fallback = extractFallbackArticle(
			"From Billionaire, To Broke\n\n*For those of you who only read headlines, I am not broke and here is the full story.",
			true,
		);
		expect(fallback).toEqual({
			title: "From Billionaire, To Broke",
			lead: "*For those of you who only read headlines, I am not broke and here is the full story.",
		});

		expect(
			isRedundantPreviewTitle(
				"PaperCut patches seven flaws exploited in zero-day attacks",
				"PaperCut patches seven flaws exploited in zero-day attacks",
			),
		).toBe(true);
		expect(isRedundantPreviewTitle("Different comment", "Article title")).toBe(false);

		expect(
			isArticleBodyDuplicate(
				"How to hand Claude Code bigger work\n\nI've written before about how I use Claude Code",
				"How to hand Claude Code bigger work",
			),
		).toBe(true);
		expect(isArticleBodyDuplicate("中文翻译内容", "How to hand Claude Code bigger work")).toBe(
			false,
		);

		// Quote tweet without includes still strips trailing t.co
		const unresolvedQuote = getTweetPresentation({
			id: "201",
			text: "I would go even further. https://t.co/GKi9gVwWr9",
			is_quote: true,
		});
		expect(unresolvedQuote.text).toBe("I would go even further.");

		// Duplicate consecutive t.co URLs collapse to a single URL and still trigger preview resolution
		const dupTco = getTweetPresentation({
			id: "202",
			text: "Fake IT support hackers moved 44 GB of data to the cloud in 80 minutes\nhttps://t.co/2h3bTmKq5k\nhttps://t.co/2h3bTmKq5k",
		});
		expect(dupTco.text).toBe(
			"Fake IT support hackers moved 44 GB of data to the cloud in 80 minutes\nhttps://t.co/2h3bTmKq5k",
		);
		expect(hasRawTweetUrl(dupTco.text)).toBe(true);
		expect(stripTrailingMediaTco(dupTco.text)).toBe(
			"Fake IT support hackers moved 44 GB of data to the cloud in 80 minutes",
		);
		expect(dedupeConsecutiveUrls("No links here")).toBe("No links here");
		expect(hasRawTweetUrl("Plain text only")).toBe(false);

		const mapped = referencedPostToTweet({
			id: "2137911523716825435",
			url: "https://x.com/NancyMace/status/2137911523716825435",
			text: "Original post",
			authorName: "Nancy Mace",
			authorHandle: "NancyMace",
			authorAvatarUrl: "https://pbs.twimg.com/profile_images/1/a.jpg",
			authorVerified: true,
			createdAt: "2026-12-29T14:00:02.000Z",
			imageUrl: "https://pbs.twimg.com/media/p.jpg",
			relation: "quoted",
		});
		expect(mapped.author).toMatchObject({
			username: "NancyMace",
			name: "Nancy Mace",
			profile_image_url: "https://pbs.twimg.com/profile_images/1/a.jpg",
			is_verified: true,
		});
		expect(mapped.media).toEqual([
			{ id: "ref-2137911523716825435", type: "PHOTO", url: "https://pbs.twimg.com/media/p.jpg" },
		]);
	});

	test("detects Markdown articles, strips duplicate headings, and expands bare URLs safely", () => {
		const mdFallback = extractFallbackArticle(
			"# Calm Fullscreen Reader\n\nA long-form **Markdown** essay about typography and reading ergonomics.",
			true,
		);
		expect(mdFallback).toEqual({
			title: "Calm Fullscreen Reader",
			lead: "A long-form **Markdown** essay about typography and reading ergonomics.",
		});

		expect(
			stripDuplicateArticleHeading(
				"# Calm Fullscreen Reader\n\n## Section 1\nBody",
				"Calm Fullscreen Reader",
			),
		).toBe("## Section 1\nBody");
		expect(
			stripDuplicateArticleHeading("Calm Fullscreen Reader\n\nBody", "Calm Fullscreen Reader"),
		).toBe("Body");
		expect(stripDuplicateArticleHeading("Different line\n\nBody", "Calm Fullscreen Reader")).toBe(
			"Different line\n\nBody",
		);
		expect(stripDuplicateArticleHeading("Body", null)).toBe("Body");

		expect(looksLikeMarkdown("## Heading\n\nParagraph")).toBe(true);
		expect(looksLikeMarkdown("A **bold** statement")).toBe(true);
		expect(looksLikeMarkdown("- item one\n- item two")).toBe(true);
		expect(looksLikeMarkdown("> Quoted thought")).toBe(true);
		expect(looksLikeMarkdown("See [docs](https://example.com/docs)")).toBe(true);
		expect(looksLikeMarkdown("```ts\nconst x = 1;\n```")).toBe(true);
		expect(looksLikeMarkdown("Just a normal tweet with #hashtag and @alice!")).toBe(false);
		expect(looksLikeMarkdown("")).toBe(false);

		const map = new Map([
			["https://t.co/a", { href: "https://example.com/a", label: "example.com/a" }],
		]);
		expect(
			prepareArticleMarkdown(
				"Bare https://t.co/a and https://t.co/a, existing [doc](https://t.co/a), angle <https://t.co/a>, raw https://other.dev/",
				map,
			),
		).toBe(
			"Bare [example.com/a](https://example.com/a) and [example.com/a](https://example.com/a), existing [doc](https://t.co/a), angle <https://t.co/a>, raw https://other.dev/",
		);
		expect(prepareArticleMarkdown("No map")).toBe("No map");
	});
});
