import { describe, expect, test } from "bun:test";

import {
	canonicalText,
	canonicalTitle,
	parseCanonicalItem,
	resolveAuthorAvatar,
	resolveAuthorId,
	resolveAuthorUsername,
} from "./canonical-item.js";

describe("parseCanonicalItem", () => {
	test("accepts valid x.com item with includes", () => {
		const r = parseCanonicalItem({
			source_type: "x.com",
			external_id: "123",
			created_at: "2026-08-10T12:00:00.000Z",
			author: { id: "u1", username: "alice", avatar_url: "https://cdn.example/a.png" },
			meta: { k: 1 },
			body: {
				kind: "x.post",
				tweet: { id: "123", text: "hi", author_id: "u1" },
				includes: { users: [{ id: "u1", name: "Alice", username: "alice" }] },
			},
		});
		expect(r.ok).toBe(true);
		if (!r.ok) return;
		expect(canonicalText(r.value)).toBe("hi");
		expect(canonicalTitle(r.value)).toBeNull();
		expect(resolveAuthorId(r.value)).toBe("u1");
		expect(resolveAuthorUsername(r.value)).toBe("alice");
	});

	test("accepts custom item with tags/title/url", () => {
		const r = parseCanonicalItem({
			source_type: "custom",
			external_id: "c1",
			created_at: "2026-08-10T12:00:00.000Z",
			author: { display_name: "Bot" },
			body: {
				kind: "custom",
				title: "T",
				text: "hello world",
				url: "https://example.com/x",
				tags: ["a", "b"],
			},
		});
		expect(r.ok).toBe(true);
		if (!r.ok) return;
		expect(canonicalText(r.value)).toBe("hello world");
		expect(canonicalTitle(r.value)).toBe("T");
		expect(resolveAuthorId(r.value)).toBeNull();
		expect(resolveAuthorUsername(r.value)).toBe("Bot");
	});

	test("rejects html in custom text", () => {
		const r = parseCanonicalItem({
			source_type: "custom",
			external_id: "c1",
			created_at: "2026-08-10T12:00:00.000Z",
			body: { kind: "custom", text: "<script>x</script>" },
		});
		expect(r.ok).toBe(false);
	});

	test("rejects non-Z created_at", () => {
		const r = parseCanonicalItem({
			source_type: "custom",
			external_id: "c1",
			created_at: "2026-08-10T12:00:00+00:00",
			body: { kind: "custom", text: "ok" },
		});
		expect(r.ok).toBe(false);
	});

	test("rejects bad external_id and source", () => {
		expect(
			parseCanonicalItem({
				source_type: "nope",
				external_id: "1",
				created_at: "2026-08-10T12:00:00Z",
				body: { kind: "custom", text: "x" },
			}).ok,
		).toBe(false);
		expect(
			parseCanonicalItem({
				source_type: "custom",
				external_id: "bad id!",
				created_at: "2026-08-10T12:00:00Z",
				body: { kind: "custom", text: "x" },
			}).ok,
		).toBe(false);
	});

	test("rejects non-https url and oversized meta", () => {
		expect(
			parseCanonicalItem({
				source_type: "custom",
				external_id: "c1",
				created_at: "2026-08-10T12:00:00Z",
				body: { kind: "custom", text: "x", url: "http://insecure.example" },
			}).ok,
		).toBe(false);
		expect(
			parseCanonicalItem({
				source_type: "custom",
				external_id: "c1",
				created_at: "2026-08-10T12:00:00Z",
				meta: { blob: "x".repeat(9000) },
				body: { kind: "custom", text: "x" },
			}).ok,
		).toBe(false);
	});

	test("rejects wrong body kinds", () => {
		expect(
			parseCanonicalItem({
				source_type: "x.com",
				external_id: "1",
				created_at: "2026-08-10T12:00:00Z",
				body: { kind: "custom", text: "x" },
			}).ok,
		).toBe(false);
		expect(
			parseCanonicalItem({
				source_type: "x.com",
				external_id: "1",
				created_at: "2026-08-10T12:00:00Z",
				body: { kind: "x.post", tweet: { id: "1", text: "" } },
			}).ok,
		).toBe(false);
	});

	test("rejects non-object", () => {
		expect(parseCanonicalItem(null).ok).toBe(false);
		expect(parseCanonicalItem("x").ok).toBe(false);
	});

	test("rejects bad entities shape", () => {
		const r = parseCanonicalItem({
			source_type: "x.com",
			external_id: "1",
			created_at: "2026-08-10T12:00:00.000Z",
			body: {
				kind: "x.post",
				tweet: { id: "1", text: "hi", entities: { urls: "nope" } },
			},
		});
		expect(r.ok).toBe(false);
	});

	test("accepts full x.post payload (metrics, entities, attachments, includes) and resolves author", () => {
		const r = parseCanonicalItem({
			source_type: "x.com",
			external_id: "200",
			created_at: "2026-08-10T12:00:00.000Z",
			author: { id: "fallback-u", username: "fallback", display_name: "Alice" },
			body: {
				kind: "x.post",
				tweet: {
					id: "200",
					text: "hello https://t.co/x @bob #ai",
					author_id: "u1",
					created_at: "2026-08-10T12:00:00Z",
					lang: "en",
					public_metrics: { like_count: 5, retweet_count: 2 },
					entities: {
						urls: [
							{ start: 6, end: 18, url: "https://t.co/x", expanded_url: "https://example.com" },
						],
						mentions: [{ start: 19, end: 23, username: "bob", id: "u2" }],
						hashtags: [{ start: 24, end: 27, tag: "ai" }],
					},
					attachments: { media_keys: ["m1"] },
					referenced_tweets: [{ type: "quoted", id: "199" }],
				},
				includes: {
					tweets: [{ id: "199", text: "quoted post", author_id: "u2" }],
					users: [{ id: "u1", name: "Alice", username: "alice_real", verified: true }],
					media: [
						{ media_key: "m1", type: "photo", url: "https://pbs.twimg.com/a.jpg", width: 800 },
					],
				},
			},
		});
		expect(r.ok).toBe(true);
		if (!r.ok) return;
		expect(resolveAuthorId(r.value)).toBe("u1");
		expect(resolveAuthorUsername(r.value)).toBe("alice_real");

		// Empty includes.users[].username falls back to top-level author.username
		const fallback = parseCanonicalItem({
			source_type: "x.com",
			external_id: "201",
			created_at: "2026-08-10T12:00:00Z",
			author: { id: "u1", username: "alice", display_name: "Alice" },
			body: {
				kind: "x.post",
				tweet: { id: "201", text: "hi", author_id: "u1" },
				includes: {
					users: [{ id: "u1", name: "Alice", username: "" }],
				},
			},
		});
		expect(fallback.ok).toBe(true);
		if (fallback.ok) {
			expect(resolveAuthorUsername(fallback.value)).toBe("alice");
		}
	});

	test("rejects insecure avatar/media urls and invalid tags", () => {
		expect(
			parseCanonicalItem({
				source_type: "custom",
				external_id: "c1",
				created_at: "2026-08-10T12:00:00Z",
				author: { avatar_url: "http://insecure.example/a.png" },
				body: { kind: "custom", text: "x" },
			}).ok,
		).toBe(false);
		expect(
			parseCanonicalItem({
				source_type: "x.com",
				external_id: "1",
				created_at: "2026-08-10T12:00:00Z",
				body: {
					kind: "x.post",
					tweet: { id: "1", text: "hi" },
					includes: { media: [{ media_key: "m1", type: "photo", url: "http://insecure/a.jpg" }] },
				},
			}).ok,
		).toBe(false);
		expect(
			parseCanonicalItem({
				source_type: "custom",
				external_id: "c2",
				created_at: "2026-08-10T12:00:00Z",
				body: { kind: "custom", text: "x", tags: [""] },
			}).ok,
		).toBe(false);
	});

	test("rejects malformed author, tweet fields, includes, and custom title/tags", () => {
		const baseX = (tweet: unknown, includes?: unknown) =>
			parseCanonicalItem({
				source_type: "x.com",
				external_id: "1",
				created_at: "2026-08-10T12:00:00Z",
				body: { kind: "x.post", tweet, ...(includes !== undefined ? { includes } : {}) },
			}).ok;
		expect(
			parseCanonicalItem({
				source_type: "custom",
				external_id: "c1",
				created_at: "2026-08-10T12:00:00Z",
				author: "bad",
				body: { kind: "custom", text: "x" },
			}).ok,
		).toBe(false);
		expect(
			parseCanonicalItem({
				source_type: "custom",
				external_id: "c1",
				created_at: "2026-08-10T12:00:00Z",
				author: { id: " " },
				body: { kind: "custom", text: "x" },
			}).ok,
		).toBe(false);
		expect(
			parseCanonicalItem({
				source_type: "custom",
				external_id: "c1",
				created_at: "2026-08-10T12:00:00Z",
				author: { username: 1 },
				body: { kind: "custom", text: "x" },
			}).ok,
		).toBe(false);
		expect(
			parseCanonicalItem({
				source_type: "custom",
				external_id: "c1",
				created_at: "2026-08-10T12:00:00Z",
				author: { display_name: 1 },
				body: { kind: "custom", text: "x" },
			}).ok,
		).toBe(false);
		expect(
			parseCanonicalItem({
				source_type: "custom",
				external_id: "c1",
				created_at: "2026-08-10T12:00:00Z",
				meta: "bad",
				body: { kind: "custom", text: "x" },
			}).ok,
		).toBe(false);
		expect(
			parseCanonicalItem({
				source_type: "custom",
				external_id: "c1",
				created_at: "2026-08-10T12:00:00Z",
				body: null,
			}).ok,
		).toBe(false);
		expect(
			parseCanonicalItem({
				source_type: "custom",
				external_id: "c1",
				created_at: "2026-08-10T12:00:00Z",
				body: { kind: "custom", text: "x", title: 123 },
			}).ok,
		).toBe(false);
		expect(
			parseCanonicalItem({
				source_type: "custom",
				external_id: "c1",
				created_at: "2026-08-10T12:00:00Z",
				body: { kind: "custom", text: "x", tags: "bad" },
			}).ok,
		).toBe(false);
		expect(baseX(null)).toBe(false);
		expect(baseX({ id: " ", text: "x" })).toBe(false);
		expect(baseX({ id: "1", text: "x", created_at: "bad" })).toBe(false);
		expect(baseX({ id: "1", text: "x", author_id: 1 })).toBe(false);
		expect(baseX({ id: "1", text: "x", lang: 1 })).toBe(false);
		expect(baseX({ id: "1", text: "x", public_metrics: "bad" })).toBe(false);
		expect(baseX({ id: "1", text: "x", public_metrics: { like_count: "bad" } })).toBe(false);
		expect(baseX({ id: "1", text: "x", entities: "bad" })).toBe(false);
		expect(baseX({ id: "1", text: "x", entities: { urls: [{ start: 0, end: 1, url: 1 }] } })).toBe(
			false,
		);
		expect(
			baseX({ id: "1", text: "x", entities: { mentions: [{ start: 0, end: 1, username: 1 }] } }),
		).toBe(false);
		expect(
			baseX({ id: "1", text: "x", entities: { hashtags: [{ start: 0, end: 1, tag: 1 }] } }),
		).toBe(false);
		expect(baseX({ id: "1", text: "x", attachments: "bad" })).toBe(false);
		expect(baseX({ id: "1", text: "x", attachments: { media_keys: [1] } })).toBe(false);
		expect(baseX({ id: "1", text: "x", referenced_tweets: "bad" })).toBe(false);
		expect(baseX({ id: "1", text: "x", referenced_tweets: [{ type: "bad", id: "2" }] })).toBe(
			false,
		);
		expect(baseX({ id: "1", text: "x" }, "bad")).toBe(false);
		expect(baseX({ id: "1", text: "x" }, { tweets: "bad" })).toBe(false);
		expect(baseX({ id: "1", text: "x" }, { users: [null] })).toBe(false);
		expect(
			baseX(
				{ id: "1", text: "x" },
				{ users: [{ id: "1", name: "a", username: "a", verified: "yes" }] },
			),
		).toBe(false);
		expect(
			baseX(
				{ id: "1", text: "x" },
				{ users: [{ id: "1", name: "a", username: "a", profile_image_url: "http://x" }] },
			),
		).toBe(false);
		expect(baseX({ id: "1", text: "x" }, { media: [{ media_key: "m", type: "bad" }] })).toBe(false);
		expect(
			baseX(
				{ id: "1", text: "x" },
				{ media: [{ media_key: "m", type: "photo", preview_image_url: "http://x" }] },
			),
		).toBe(false);
		expect(
			baseX({ id: "1", text: "x" }, { media: [{ media_key: "m", type: "photo", width: "bad" }] }),
		).toBe(false);
	});

	test("resolveAuthorAvatar prefers includes.users profile_image_url then author.avatar_url", () => {
		const fromIncludes = parseCanonicalItem({
			source_type: "x.com",
			external_id: "1",
			created_at: "2026-08-10T12:00:00.000Z",
			author: { id: "u1", avatar_url: "https://pbs.twimg.com/profile_images/old.jpg" },
			body: {
				kind: "x.post",
				tweet: { id: "1", text: "hi", author_id: "u1" },
				includes: {
					users: [
						{
							id: "u1",
							name: "Alice",
							username: "alice",
							profile_image_url: "https://pbs.twimg.com/profile_images/new.jpg",
						},
					],
				},
			},
		});
		expect(fromIncludes.ok).toBe(true);
		if (fromIncludes.ok) {
			expect(resolveAuthorAvatar(fromIncludes.value)).toBe(
				"https://pbs.twimg.com/profile_images/new.jpg",
			);
		}

		const fallback = parseCanonicalItem({
			source_type: "custom",
			external_id: "2",
			created_at: "2026-08-10T12:00:00.000Z",
			author: { username: "bob", avatar_url: "https://cdn.example/b.png" },
			body: { kind: "custom", text: "note" },
		});
		expect(fallback.ok).toBe(true);
		if (fallback.ok) {
			expect(resolveAuthorAvatar(fallback.value)).toBe("https://cdn.example/b.png");
		}
	});
});
