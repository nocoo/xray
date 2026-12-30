import { afterEach, describe, expect, test, vi } from "bun:test";

import type { ItemTranslationWriteInput, ItemTranslationWriteResult } from "@xray/shared";
import { MockLanguageModelV4 } from "ai/test";

import type { Member, TimelineItem, Watchlist } from "@/api/watchlists";
import {
	DEFAULT_MAGPIE_GROUP,
	DEFAULT_MAGPIE_ORIGIN,
	MAGPIE_CONFIG_STORAGE_KEY,
	type StorageLike,
} from "@/translator";
import { resetSharedFlusherRegistryForTest } from "@/translator/batch-flusher";

import {
	createWatchlistDetailVm,
	extractMemberAvatars,
	filterMembers,
	itemToTweet,
	needsReferencedPostPreview,
	sourceCounts,
	timeRangeToDays,
	toTranslatableItem,
} from "./watchlist-detail-vm";

const wl: Watchlist = {
	id: 3,
	name: "WL",
	description: null,
	icon: "eye",
	translateEnabled: true,
	createdAtMs: 1,
	memberCount: 1,
};

const member: Member = {
	id: 1,
	watchlistId: 3,
	sourceType: "x.com",
	externalAuthorId: null,
	handle: "alice",
	displayName: "Alice",
	note: null,
	addedAtMs: 1,
	tags: [],
};

const item: TimelineItem = {
	id: 99,
	watchlistId: 3,
	sourceType: "x.com",
	externalId: "t1",
	memberId: 1,
	authorUsername: "alice",
	title: null,
	text: "hello world",
	createdAtMs: 1_700_000_000_000,
	ingestedAtMs: 1_700_000_000_000,
	payload: {
		body: { tweet: { id: "t1", text: "hello world", author_id: "u1" }, includes: { users: [] } },
		author: { id: "u1", username: "alice", display_name: "Alice" },
	},
	aiStatus: "succeeded",
	translatedText: null,
	summaryText: null,
	translationError: null,
	contentVersion: 1,
	translationVersion: 0,
};

describe("watchlist-detail pure helpers", () => {
	test("extractMemberAvatars indexes first avatar by memberId and lowercase handle", () => {
		const avatars = extractMemberAvatars([
			{ ...item, id: 1, sourceType: "custom" },
			{
				...item,
				id: 2,
				memberId: 7,
				payload: {
					body: {
						tweet: { id: "t2", text: "hi", author_id: "u2" },
						includes: {
							users: [
								{
									id: "u2",
									name: "Alice",
									username: "Alice",
									profile_image_url: "https://pbs.twimg.com/a1.jpg",
								},
							],
						},
					},
				},
			},
			{
				...item,
				id: 3,
				memberId: 7,
				payload: {
					body: {
						tweet: { id: "t3", text: "later", author_id: "u2" },
						includes: {
							users: [
								{
									id: "u2",
									name: "Alice",
									username: "alice",
									profile_image_url: "https://pbs.twimg.com/a2.jpg",
								},
							],
						},
					},
				},
			},
		]);
		expect(avatars.byId.get(7)).toBe("https://pbs.twimg.com/a1.jpg");
		expect(avatars.byHandle.get("alice")).toBe("https://pbs.twimg.com/a1.jpg");
	});

	test("itemToTweet + filters", () => {
		expect(itemToTweet({ ...item, sourceType: "custom" })).toBeNull();
		const tweet = itemToTweet(item);
		expect(tweet?.id).toBe("t1");
		expect(tweet?.author.username).toBe("alice");
		const bare = itemToTweet({
			...item,
			authorUsername: null,
			payload: null,
			externalId: "e9",
			text: "t",
		});
		expect(bare?.author.username).toBe("unknown");
		expect(bare?.url).toContain("/i/status/");
		const fromAuthor = itemToTweet({
			...item,
			payload: {
				author: {
					id: "u9",
					username: "bob",
					display_name: "Bob",
					avatar_url: "https://img",
				},
				body: { tweet: { id: "tid", text: "hi" } },
			},
		});
		expect(fromAuthor?.author.username).toBe("bob");
		expect(fromAuthor?.author.profile_image_url).toBe("https://img");
		const fromIncludes = itemToTweet({
			...item,
			payload: {
				body: {
					tweet: { id: "x", text: "y", author_id: "u1" },
					includes: { users: [{ id: "u1", username: "inc", name: "Inc" }] },
				},
			},
		});
		expect(fromIncludes?.author.username).toBe("inc");
		expect(filterMembers([member], "custom")).toEqual([]);
		expect(filterMembers([member], "x.com")).toHaveLength(1);
		expect(filterMembers([member], "all")).toHaveLength(1);
		expect(filterMembers([member], "all", "ali")).toHaveLength(1);
		expect(filterMembers([member], "all", "nope")).toEqual([]);
		expect(
			filterMembers(
				[{ ...member, note: "Founder", tags: [{ id: 1, name: "AI", color: "blue" }] }],
				"all",
				"ai",
			),
		).toHaveLength(1);
		expect(sourceCounts([item, { ...item, id: 2, sourceType: "custom" }])).toEqual({
			all: 2,
			"x.com": 1,
			custom: 1,
		});
	});

	test("itemToTweet keeps preview-only videos and gifs with dimensions", () => {
		const mapped = itemToTweet({
			...item,
			payload: {
				body: {
					tweet: {
						id: "2133291707957416059",
						text: "Gemini Live",
						attachments: { media_keys: ["v1", "g1", "p_bad", "v_empty"] },
						referenced_tweets: [{ type: "quoted", id: "q1" }],
					},
					includes: {
						tweets: [
							{
								id: "q1",
								text: "quoted",
								attachments: { media_keys: ["qv1"] },
							},
						],
						media: [
							{
								media_key: "v1",
								type: "video",
								preview_image_url: "https://pbs.twimg.com/amplify_video_thumb/1/img/a.jpg",
								width: 1920,
								height: 1080,
							},
							{
								media_key: "g1",
								type: "animated_gif",
								preview_image_url: "https://pbs.twimg.com/tweet_video_thumb/1.jpg",
								width: 480,
								height: 270,
							},
							{
								media_key: "p_bad",
								type: "photo",
								preview_image_url: "https://pbs.twimg.com/ignored.jpg",
							},
							{
								media_key: "v_empty",
								type: "video",
							},
							{
								media_key: "qv1",
								type: "video",
								preview_image_url: "https://pbs.twimg.com/amplify_video_thumb/2/img/b.jpg",
								width: 1280,
								height: 720,
							},
						],
					},
				},
			},
		});
		expect(mapped?.media).toEqual([
			{
				id: "v1",
				type: "VIDEO",
				thumbnail_url: "https://pbs.twimg.com/amplify_video_thumb/1/img/a.jpg",
				width: 1920,
				height: 1080,
			},
			{
				id: "g1",
				type: "GIF",
				thumbnail_url: "https://pbs.twimg.com/tweet_video_thumb/1.jpg",
				width: 480,
				height: 270,
			},
		]);
		expect(mapped?.quoted_tweet?.media).toEqual([
			{
				id: "qv1",
				type: "VIDEO",
				thumbnail_url: "https://pbs.twimg.com/amplify_video_thumb/2/img/b.jpg",
				width: 1280,
				height: 720,
			},
		]);
	});
});

describe("createWatchlistDetailVm", () => {
	test("load loadMore patch", async () => {
		const api = {
			fetchWatchlist: vi.fn().mockResolvedValue(wl),
			fetchMembers: vi.fn().mockResolvedValue([member]),
			fetchItems: vi
				.fn()
				.mockResolvedValueOnce({ items: [item], next_cursor: "c2" })
				.mockResolvedValueOnce({ items: [{ ...item, id: 100 }], next_cursor: null })
				.mockResolvedValueOnce({ items: [item], next_cursor: null })
				.mockResolvedValueOnce({ items: [item], next_cursor: null }),
			fetchWatchlistIngestLogs: vi.fn().mockResolvedValue([]),
			deleteMember: vi.fn().mockResolvedValue({ deleted: true }),
			deleteItem: vi.fn().mockResolvedValue({ deleted: true }),
			deleteWatchlist: vi.fn().mockResolvedValue({ deleted: true }),
			updateWatchlist: vi.fn().mockResolvedValue({ ...wl, translateEnabled: false }),
		};
		const vm = createWatchlistDetailVm(api, 3);
		await vm.load();
		expect(vm.getState().wl?.name).toBe("WL");
		expect(vm.getState().nextCursor).toBe("c2");
		await vm.loadMore();
		expect(vm.getState().items).toHaveLength(2);
		await vm.removeMember(1);
		expect(api.deleteMember).toHaveBeenCalledWith(3, 1);
		vm.setSourceFilter("x.com");
		await vi.waitFor(() => expect(api.fetchItems).toHaveBeenCalled());
		// filtered load more path
		api.fetchItems
			.mockResolvedValueOnce({ items: [item], next_cursor: "c3" })
			.mockResolvedValueOnce({ items: [{ ...item, id: 102 }], next_cursor: null });
		await vm.load();
		await vm.loadMore();
		expect(vm.getState().items.some((i) => i.id === 102)).toBe(true);
		// silent load
		await vm.load({ silent: true });
		// loadMore while already loadingMore is no-op when nextCursor null after last
		vm.getState();
		await vm.loadMore();
	});

	test("invalid id", async () => {
		const vm = createWatchlistDetailVm(
			{
				fetchWatchlist: vi.fn(),
				fetchMembers: vi.fn(),
				fetchItems: vi.fn(),
				fetchWatchlistIngestLogs: vi.fn(),
				deleteMember: vi.fn(),
				deleteItem: vi.fn().mockResolvedValue({ deleted: true }),
				deleteWatchlist: vi.fn().mockResolvedValue({ deleted: true }),
				updateWatchlist: vi.fn(),
			},
			0,
		);
		await vm.load();
		expect(vm.getState().error).toBe("invalid watchlist");
	});

	test("loadLogs handles success, error, and invalid id", async () => {
		const api = {
			fetchWatchlist: vi.fn().mockResolvedValue(wl),
			fetchMembers: vi.fn().mockResolvedValue([]),
			fetchItems: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
			fetchWatchlistIngestLogs: vi
				.fn()
				.mockResolvedValueOnce([])
				.mockResolvedValueOnce([
					{
						id: 1,
						watchlistId: 3,
						attempted: 2,
						accepted: 1,
						deduped: 1,
						rejected: 0,
						errorsJson: null,
						createdAtMs: 1,
					},
				])
				.mockRejectedValueOnce(new Error("logs down")),
			deleteMember: vi.fn(),
			deleteItem: vi.fn().mockResolvedValue({ deleted: true }),
			deleteWatchlist: vi.fn().mockResolvedValue({ deleted: true }),
			updateWatchlist: vi.fn().mockResolvedValue(wl),
		};
		const vm = createWatchlistDetailVm(api, 3);
		await vm.load();
		await vm.loadLogs();
		expect(vm.getState().logs).toHaveLength(1);
		expect(vm.getState().logsError).toBeNull();
		await vm.loadLogs();
		expect(vm.getState().logsError).toBe("logs down");
		// page-wide error must stay clear for panel-local log failures
		expect(vm.getState().error).toBeNull();

		const badId = createWatchlistDetailVm(api, 0);
		await badId.loadLogs();
	});

	test("stale loadLogs responses are ignored", async () => {
		let resolveSlowLogs: (v: unknown) => void = () => undefined;
		let rejectSlowLogs: (e: unknown) => void = () => undefined;
		const slowLogsOk = new Promise((resolve) => {
			resolveSlowLogs = resolve;
		});
		const slowLogsErr = new Promise((_, reject) => {
			rejectSlowLogs = reject;
		});
		const logRow = (id: number) => ({
			id,
			watchlistId: 3,
			attempted: 1,
			accepted: 1,
			deduped: 0,
			rejected: 0,
			errorsJson: null,
			createdAtMs: id,
		});
		const api = {
			fetchWatchlist: vi.fn().mockResolvedValue(wl),
			fetchMembers: vi.fn().mockResolvedValue([]),
			fetchItems: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
			fetchWatchlistIngestLogs: vi
				.fn()
				.mockResolvedValueOnce([])
				.mockReturnValueOnce(slowLogsOk)
				.mockResolvedValueOnce([logRow(9)])
				.mockReturnValueOnce(slowLogsErr)
				.mockResolvedValueOnce([logRow(10)]),
			deleteMember: vi.fn(),
			deleteItem: vi.fn().mockResolvedValue({ deleted: true }),
			deleteWatchlist: vi.fn().mockResolvedValue({ deleted: true }),
			updateWatchlist: vi.fn(),
		};
		const vm = createWatchlistDetailVm(api, 3);
		await vm.load();

		const firstLogs = vm.loadLogs();
		await vm.loadLogs();
		expect(vm.getState().logs[0]?.id).toBe(9);
		resolveSlowLogs([logRow(1)]);
		await firstLogs;
		expect(vm.getState().logs[0]?.id).toBe(9);

		const staleErrLogs = vm.loadLogs();
		await vm.loadLogs();
		expect(vm.getState().logs[0]?.id).toBe(10);
		rejectSlowLogs(new Error("stale logs fail"));
		await staleErrLogs.catch(() => undefined);
		expect(vm.getState().logsError).toBeNull();
		expect(vm.getState().logs[0]?.id).toBe(10);
	});

	test("itemToTweet more author branches", () => {
		const t = itemToTweet({
			...item,
			authorUsername: "from-item",
			payload: {
				body: {
					tweet: { text: "t" },
					includes: { users: [{ id: "x", username: "u" }] },
				},
			},
		});
		expect(t?.author.username).toBe("from-item");
		const t2 = itemToTweet({
			...item,
			sourceType: "x.com",
			payload: {
				body: { tweet: { id: "i", text: "x", author_id: "missing" }, includes: { users: [] } },
			},
		});
		expect(t2?.id).toBe("i");
	});

	test("itemToTweet maps media metrics and prefers post created_at", () => {
		const postIso = "2026-08-01T12:00:00.000Z";
		const t = itemToTweet({
			...item,
			// deliberate wrong column — payload tweet.created_at must win
			createdAtMs: Date.parse("2099-01-01T00:00:00.000Z"),
			ingestedAtMs: Date.parse("2099-01-01T00:00:00.000Z"),
			payload: {
				author: { id: "u1", username: "alice", display_name: "Alice" },
				body: {
					tweet: {
						id: "t1",
						text: "with media",
						author_id: "u1",
						created_at: postIso,
						public_metrics: {
							like_count: 12,
							retweet_count: 3,
							reply_count: 1,
							quote_count: 0,
							impression_count: 99,
							bookmark_count: 2,
						},
						attachments: { media_keys: ["m0", "m1", "m2"] },
						referenced_tweets: [{ type: "quoted", id: "q1" }],
					},
					includes: {
						users: [
							{
								id: "u1",
								username: "alice",
								name: "Alice",
								profile_image_url: "https://pbs.twimg.com/a.jpg",
								verified: true,
							},
							{ id: "u2", username: "bob", name: "Bob" },
						],
						media: [
							{ media_key: "m0", type: "photo", url: "https://pbs.twimg.com/media/a.jpg" },
							{
								media_key: "m1",
								type: "video",
								url: "https://video.twimg.com/v.mp4",
								preview_image_url: "https://pbs.twimg.com/media/v.jpg",
							},
							{
								media_key: "m2",
								type: "animated_gif",
								url: "https://video.twimg.com/g.mp4",
							},
						],
						tweets: [
							{
								id: "q1",
								text: "quoted",
								author_id: "u2",
								created_at: "2026-07-01T00:00:00.000Z",
								attachments: { media_keys: ["m0"] },
							},
						],
					},
				},
			},
		});
		expect(t?.created_at).toBe(postIso);
		expect(t?.metrics.like_count).toBe(12);
		expect(t?.metrics.view_count).toBe(99);
		expect(t?.media).toHaveLength(3);
		expect(t?.media?.[0]?.type).toBe("PHOTO");
		expect(t?.media?.[1]?.type).toBe("VIDEO");
		expect(t?.media?.[1]?.thumbnail_url).toContain("v.jpg");
		expect(t?.media?.[2]?.type).toBe("GIF");
		expect(t?.is_quote).toBe(true);
		expect(t?.quoted_tweet?.text).toBe("quoted");
		expect(t?.quoted_tweet?.author.username).toBe("bob");
		expect(t?.quoted_tweet?.media?.[0]?.type).toBe("PHOTO");
	});

	test("itemToTweet embeds replied_to tweet when no quote", () => {
		const t = itemToTweet({
			...item,
			payload: {
				body: {
					tweet: {
						id: "1",
						text: "reply",
						author_id: "u1",
						created_at: "2026-08-01T00:00:00.000Z",
						referenced_tweets: [{ type: "replied_to", id: "p1" }],
					},
					includes: {
						users: [
							{ id: "u1", username: "alice", name: "Alice" },
							{ id: "u2", username: "bob", name: "Bob" },
						],
						tweets: [
							{
								id: "p1",
								text: "parent post",
								author_id: "u2",
								created_at: "2026-07-01T00:00:00.000Z",
							},
						],
					},
				},
			},
		});
		expect(t?.is_reply).toBe(true);
		expect(t?.quoted_tweet?.text).toBe("parent post");
		expect(t?.quoted_tweet?.author.username).toBe("bob");
	});

	test("itemToTweet reads retweeted_by from meta when no retweeted ref", () => {
		const t = itemToTweet({
			...item,
			payload: {
				meta: { producer: "twitter-cli", is_retweet: true, retweeted_by: "wl_member" },
				author: { id: "o1", username: "orig", display_name: "Orig" },
				body: {
					tweet: {
						id: "orig1",
						text: "original body",
						author_id: "o1",
						created_at: "2026-08-01T00:00:00.000Z",
					},
					includes: {
						users: [{ id: "o1", username: "orig", name: "Orig" }],
					},
				},
			},
		});
		expect(t?.is_retweet).toBe(true);
		expect(t?.retweeted_by).toBe("wl_member");
		expect(t?.author.username).toBe("orig");

		// @-prefix stripped; is_retweet inferred from retweeted_by alone
		const t2 = itemToTweet({
			...item,
			payload: {
				meta: { retweeted_by: "@Alice" },
				body: {
					tweet: { id: "x", text: "t", created_at: "2026-08-01T00:00:00.000Z" },
				},
			},
		});
		expect(t2?.is_retweet).toBe(true);
		expect(t2?.retweeted_by).toBe("alice");

		// blank retweeted_by ignored; is_retweet flag alone still works
		const t3 = itemToTweet({
			...item,
			payload: {
				meta: { is_retweet: true, retweeted_by: "   " },
				body: {
					tweet: { id: "y", text: "t", created_at: "2026-08-01T00:00:00.000Z" },
				},
			},
		});
		expect(t3?.is_retweet).toBe(true);
		expect(t3?.retweeted_by).toBeUndefined();
	});

	test("itemToTweet quoted author from includes with avatar fallbacks", () => {
		const withAvatar = itemToTweet({
			...item,
			payload: {
				body: {
					tweet: {
						id: "p",
						text: "quote",
						created_at: "2026-08-01T00:00:00.000Z",
						referenced_tweets: [{ type: "quoted", id: "q1" }],
					},
					includes: {
						users: [
							{
								id: "u2",
								username: "bob",
								name: "Bob",
								profile_image_url: "https://pbs/b.jpg",
								verified: true,
								public_metrics: { followers_count: 9 },
							},
						],
						tweets: [{ id: "q1", text: "orig", author_id: "u2" }],
					},
				},
			},
		});
		expect(withAvatar?.quoted_tweet?.author).toMatchObject({
			username: "bob",
			name: "Bob",
			profile_image_url: "https://pbs/b.jpg",
			is_verified: true,
		});

		// no profile_image_url → letter fallback in the card, not a third-party avatar CDN
		const sparse = itemToTweet({
			...item,
			payload: {
				body: {
					tweet: {
						id: "p2",
						text: "q",
						created_at: "2026-08-01T00:00:00.000Z",
						referenced_tweets: [{ type: "quoted", id: "q2" }],
					},
					includes: {
						users: [{ id: "u3", username: "c" }],
						tweets: [{ id: "q2", text: "t", author_id: "u3" }],
					},
				},
			},
		});
		expect(sparse?.quoted_tweet?.author.username).toBe("c");
		expect(sparse?.quoted_tweet?.author.name).toBe("c");
		expect(sparse?.quoted_tweet?.author.profile_image_url).toBeUndefined();

		// author_id present but user missing from includes
		const miss = itemToTweet({
			...item,
			payload: {
				body: {
					tweet: {
						id: "p3",
						text: "q",
						created_at: "2026-08-01T00:00:00.000Z",
						referenced_tweets: [{ type: "quoted", id: "q3" }],
					},
					includes: {
						tweets: [{ id: "q3", text: "t", author_id: "ghost" }],
					},
				},
			},
		});
		expect(miss?.quoted_tweet?.author.username).toBe("unknown");
		expect(miss?.quoted_tweet?.author.id).toBe("ghost");
	});

	test("itemToTweet media edge cases and reply/retweet flags", () => {
		const t = itemToTweet({
			...item,
			createdAtMs: 0,
			payload: {
				body: {
					tweet: {
						id: "r1",
						text: "rt",
						created_at: "not-a-date",
						attachments: { media_keys: ["missing", "bad", "ok"] },
						referenced_tweets: [
							{ type: "retweeted", id: "orig" },
							{ type: "replied_to", id: "parent" },
						],
					},
					includes: {
						media: [
							{ media_key: "bad", type: "unknown", url: "https://x.com/a.jpg" },
							{ media_key: "ok", type: "PHOTO", url: "https://pbs.twimg.com/ok.jpg" },
							{ media_key: "nurl", type: "photo" },
						],
					},
				},
			},
		});
		expect(t?.is_retweet).toBe(true);
		expect(t?.is_reply).toBe(true);
		expect(t?.referenced_id).toBe("parent");
		// invalid tweet.created_at + createdAtMs<=0 → epoch 0
		expect(t?.created_at).toBe(new Date(0).toISOString());
		expect(t?.media).toHaveLength(1);
		expect(t?.media?.[0]?.type).toBe("PHOTO");

		const emptyMedia = itemToTweet({
			...item,
			payload: {
				body: {
					tweet: { id: "e", text: "e", attachments: { media_keys: ["x"] } },
					includes: { media: [] },
				},
			},
		});
		expect(emptyMedia?.media).toBeUndefined();

		const gifAlias = itemToTweet({
			...item,
			payload: {
				body: {
					tweet: {
						id: "g",
						text: "g",
						created_at: "2026-08-01T00:00:00.000Z",
						attachments: { media_keys: ["g0"] },
					},
					includes: {
						media: [{ media_key: "g0", type: "gif", url: "https://video.twimg.com/g.mp4" }],
					},
				},
			},
		});
		expect(gifAlias?.media?.[0]?.type).toBe("GIF");
	});

	test("itemToTweet quoted miss and video type aliases", () => {
		const t = itemToTweet({
			...item,
			payload: {
				body: {
					tweet: {
						id: "v1",
						text: "v",
						lang: "en",
						created_at: "2026-08-01T00:00:00.000Z",
						attachments: { media_keys: ["v0"] },
						referenced_tweets: [{ type: "quoted", id: "nope" }],
					},
					includes: {
						media: [
							{
								media_key: "v0",
								type: "VIDEO",
								url: "https://video.twimg.com/v.mp4",
								preview_image_url: "",
							},
						],
						tweets: [],
					},
				},
			},
		});
		expect(t?.is_quote).toBe(true);
		expect(t?.quoted_tweet).toBeUndefined();
		expect(t?.lang).toBe("en");
		expect(t?.media?.[0]?.type).toBe("VIDEO");
		expect(t?.media?.[0]?.thumbnail_url).toBeUndefined();

		// no media keys
		const bare = itemToTweet({
			...item,
			payload: { body: { tweet: { id: "b", text: "b", created_at: "2026-08-01T00:00:00.000Z" } } },
		});
		expect(bare?.media).toBeUndefined();

		// media entries without media_key skipped
		const skip = itemToTweet({
			...item,
			payload: {
				body: {
					tweet: {
						id: "s",
						text: "s",
						created_at: "2026-08-01T00:00:00.000Z",
						attachments: { media_keys: ["k"] },
					},
					includes: { media: [{ type: "photo", url: "https://pbs.twimg.com/x.jpg" }] },
				},
			},
		});
		expect(skip?.media).toBeUndefined();
	});

	test("itemToTweet quoted author unknown and missing quoted id", () => {
		const t = itemToTweet({
			...item,
			authorUsername: null,
			payload: {
				body: {
					tweet: {
						id: "p",
						text: "p",
						created_at: "2026-08-01T00:00:00.000Z",
						referenced_tweets: [{ type: "quoted", id: "q9" }],
					},
					includes: {
						// no users for quoted author → unknown username → i/status url
						tweets: [{ id: "q9", text: undefined as unknown as string }],
					},
				},
			},
		});
		expect(t?.quoted_tweet?.url).toContain("/i/status/q9");
		expect(t?.quoted_tweet?.text).toBe("");
		// missing quoted created_at → empty (do not fabricate parent time)
		expect(t?.quoted_tweet?.created_at).toBe("");

		// force quoted id fallback when qt.id missing
		const t2 = itemToTweet({
			...item,
			payload: {
				body: {
					tweet: {
						id: "p2",
						text: "p2",
						created_at: "2026-08-01T00:00:00.000Z",
						referenced_tweets: [{ type: "quoted", id: "only-ref" }],
					},
					includes: {
						users: [{ id: "u9", username: "qx", name: "QX" }],
						tweets: [{ author_id: "u9", text: "hi" }],
					},
				},
			},
		});
		// find by id fails (tweet has no id) → no quoted body
		expect(t2?.quoted_tweet).toBeUndefined();
	});

	test("load/loadMore/remove errors + filter reload", async () => {
		const api = {
			fetchWatchlist: vi.fn().mockRejectedValueOnce(new Error("L")).mockResolvedValue(wl),
			fetchMembers: vi.fn().mockResolvedValue([member]),
			fetchItems: vi.fn().mockResolvedValue({ items: [item], next_cursor: null }),
			fetchWatchlistIngestLogs: vi.fn().mockResolvedValue([]),
			deleteMember: vi.fn().mockRejectedValue(new Error("rm")),
			deleteItem: vi.fn().mockResolvedValue({ deleted: true }),
			deleteWatchlist: vi.fn().mockResolvedValue({ deleted: true }),
			updateWatchlist: vi.fn().mockResolvedValue(wl),
		};
		const vm = createWatchlistDetailVm(api, 3);
		await vm.load();
		expect(vm.getState().error).toBe("L");
		api.fetchWatchlist.mockResolvedValue(wl);
		await vm.load();
		await vm.removeMember(1);
		expect(vm.getState().error).toBe("rm");
		vm.setActiveTab("members");
		expect(vm.getState().activeTab).toBe("members");
		vm.setSourceFilter("custom");
		expect(vm.getState().sourceFilter).toBe("custom");
		// loadMore no-op without cursor
		await vm.loadMore();
		api.fetchItems
			.mockResolvedValueOnce({ items: [item], next_cursor: "n" })
			.mockRejectedValueOnce(new Error("more"));
		await vm.load();
		await vm.loadMore();
		expect(vm.getState().error).toBe("more");
	});
});

test("refresh retains the feed while source changes discard stale loads and pagination", async () => {
	const api = {
		fetchWatchlist: vi.fn().mockResolvedValue({ ...wl, translateEnabled: false }),
		fetchMembers: vi.fn().mockResolvedValue([member]),
		fetchItems: vi.fn().mockResolvedValue({ items: [item], next_cursor: "next" }),
		fetchWatchlistIngestLogs: vi.fn().mockResolvedValue([]),
		deleteMember: vi.fn(),
		deleteItem: vi.fn().mockResolvedValue({ deleted: true }),
		deleteWatchlist: vi.fn().mockResolvedValue({ deleted: true }),
		updateWatchlist: vi.fn(),
	};
	const vm = createWatchlistDetailVm(api, 3);
	await vm.load();
	let finishPage = (_page: { items: TimelineItem[]; next_cursor: string | null }) => {};
	api.fetchItems.mockImplementationOnce(
		() =>
			new Promise((resolve) => {
				finishPage = resolve;
			}),
	);
	const page = vm.loadMore();
	let failRefresh = (_error: Error) => {};
	api.fetchItems.mockImplementationOnce(
		() =>
			new Promise((_, reject) => {
				failRefresh = reject;
			}),
	);
	const refresh = vm.load();
	expect(vm.getState()).toMatchObject({ loading: true, items: [item] });
	await vm.loadMore();
	const custom = { ...item, id: 100, sourceType: "custom" };
	api.fetchItems.mockResolvedValueOnce({ items: [custom], next_cursor: "custom-next" });
	vm.setSourceFilter("custom");
	expect(vm.getState()).toMatchObject({ loading: true, items: [], nextCursor: null });
	await vi.waitFor(() => expect(vm.getState().loading).toBe(false));
	finishPage({ items: [item], next_cursor: null });
	failRefresh(new Error("Old feed failed"));
	await Promise.all([page, refresh]);
	expect(vm.getState()).toMatchObject({ items: [custom], nextCursor: "custom-next", error: null });
	let failPage = (_error: Error) => {};
	api.fetchItems.mockImplementationOnce(
		() =>
			new Promise((_, reject) => {
				failPage = reject;
			}),
	);
	const outdatedPage = vm.loadMore();
	await vm.load();
	failPage(new Error("Old page failed"));
	await outdatedPage;
	expect(vm.getState()).toMatchObject({ error: null, loadingMore: false });
	let finishLoad = (_page: { items: TimelineItem[]; next_cursor: string | null }) => {};
	api.fetchItems.mockImplementationOnce(
		() =>
			new Promise((resolve) => {
				finishLoad = resolve;
			}),
	);
	const outdatedLoad = vm.load();
	api.fetchItems.mockResolvedValueOnce({ items: [custom], next_cursor: null });
	await vm.load();
	finishLoad({ items: [item], next_cursor: null });
	await outdatedLoad;
	expect(vm.getState().items).toEqual([custom]);
});

test("timeRangeToDays, setTimeRange, loadMore with days, and resetFilters", async () => {
	expect(timeRangeToDays("all")).toBeUndefined();
	expect(timeRangeToDays("1d")).toBe(1);
	expect(timeRangeToDays("7d")).toBe(7);
	expect(timeRangeToDays("30d")).toBe(30);

	const api = {
		fetchWatchlist: vi.fn().mockResolvedValue({ ...wl, translateEnabled: false }),
		fetchMembers: vi.fn().mockResolvedValue([member]),
		fetchItems: vi.fn().mockResolvedValue({ items: [item], next_cursor: "c1" }),
		fetchWatchlistIngestLogs: vi.fn().mockResolvedValue([]),
		deleteMember: vi.fn(),
		deleteItem: vi.fn().mockResolvedValue({ deleted: true }),
		deleteWatchlist: vi.fn().mockResolvedValue({ deleted: true }),
		updateWatchlist: vi.fn(),
	};
	const vm = createWatchlistDetailVm(api, 3);
	await vm.load();
	expect(vm.getState().timeRange).toBe("all");
	expect(api.fetchItems).toHaveBeenLastCalledWith(3, { limit: 50 });

	vm.setTimeRange("7d");
	await vi.waitFor(() => expect(vm.getState().loading).toBe(false));
	expect(vm.getState().timeRange).toBe("7d");
	expect(api.fetchItems).toHaveBeenLastCalledWith(3, { limit: 50, days: 7 });

	vm.setSourceFilter("x.com");
	await vi.waitFor(() => expect(vm.getState().loading).toBe(false));
	expect(api.fetchItems).toHaveBeenLastCalledWith(3, { limit: 50, source_type: "x.com", days: 7 });

	await vm.loadMore();
	expect(api.fetchItems).toHaveBeenLastCalledWith(3, {
		limit: 50,
		source_type: "x.com",
		days: 7,
		cursor: "c1",
	});

	let resolve1d = (_page: { items: TimelineItem[]; next_cursor: string | null }) => {};
	api.fetchItems.mockImplementationOnce(
		() =>
			new Promise((resolve) => {
				resolve1d = resolve;
			}),
	);
	vm.setTimeRange("1d");
	const d30Item = { ...item, id: 777 };
	api.fetchItems.mockResolvedValueOnce({ items: [d30Item], next_cursor: null });
	vm.setTimeRange("30d");
	await vi.waitFor(() => expect(vm.getState().loading).toBe(false));
	resolve1d({ items: [item], next_cursor: null });
	expect(vm.getState().items).toEqual([d30Item]);
	expect(vm.getState().timeRange).toBe("30d");

	vm.resetFilters();
	await vi.waitFor(() => expect(vm.getState().loading).toBe(false));
	expect(vm.getState().sourceFilter).toBe("all");
	expect(vm.getState().timeRange).toBe("all");
	expect(api.fetchItems).toHaveBeenLastCalledWith(3, { limit: 50 });
});

test("itemToTweet maps entities for main and quoted tweets", () => {
	const mapped = itemToTweet({
		...item,
		payload: {
			author: { id: "u1", username: "alice", display_name: "Alice" },
			body: {
				tweet: {
					id: "t-ent",
					text: "Read https://t.co/a #Design @bob",
					author_id: "u1",
					entities: {
						urls: [
							{
								start: 5,
								end: 19,
								url: "https://t.co/a",
								expanded_url: "https://basaltui.com/tokens",
								display_url: "basaltui.com/tokens",
							},
							{ start: 0, end: 0, url: "   " },
						],
						hashtags: [{ start: 20, end: 27, tag: "Design" }],
						mentions: [{ start: 28, end: 32, username: "@bob" }],
					},
					referenced_tweets: [{ type: "quoted", id: "q-ent" }],
				},
				includes: {
					users: [{ id: "u2", username: "bob", name: "Bob" }],
					tweets: [
						{
							id: "q-ent",
							text: "Quoted https://t.co/q",
							author_id: "u2",
							entities: {
								urls: [{ start: 7, end: 21, url: "https://t.co/q" }],
							},
						},
					],
				},
			},
		},
	});
	expect(mapped?.entities).toEqual({
		urls: [
			{
				url: "https://t.co/a",
				expanded_url: "https://basaltui.com/tokens",
				display_url: "basaltui.com/tokens",
			},
		],
		hashtags: ["Design"],
		mentioned_users: ["bob"],
	});
	expect(mapped?.quoted_tweet?.entities).toEqual({
		urls: [{ url: "https://t.co/q" }],
		hashtags: [],
		mentioned_users: [],
	});

	const emptyEntities = itemToTweet({
		...item,
		payload: {
			body: {
				tweet: {
					id: "t-empty-ent",
					text: "plain",
					entities: { urls: [], hashtags: [], mentions: [] },
				},
			},
		},
	});
	expect(emptyEntities?.entities).toBeUndefined();
});

test("removeItem deletes via API, awaits exit hook, evicts item, and handles failures", async () => {
	const order: string[] = [];
	const deleteItem = vi.fn().mockImplementation(async () => {
		order.push("api");
		return { deleted: true };
	});
	const vm = createWatchlistDetailVm(
		{
			fetchWatchlist: vi.fn().mockResolvedValue(wl),
			fetchMembers: vi.fn().mockResolvedValue([member]),
			fetchItems: vi.fn().mockResolvedValue({
				items: [item, { ...item, id: 100 }],
				next_cursor: null,
			}),
			fetchWatchlistIngestLogs: vi.fn().mockResolvedValue([]),
			deleteMember: vi.fn(),
			deleteItem,
			deleteWatchlist: vi.fn().mockResolvedValue({ deleted: true }),
			updateWatchlist: vi.fn(),
		},
		3,
	);
	await vm.load();
	expect(vm.getState().items.map((it) => it.id)).toEqual([99, 100]);

	const ok = await vm.removeItem(99, async () => {
		order.push("animate");
		expect(vm.getState().items.map((it) => it.id)).toEqual([99, 100]);
	});
	expect(ok).toBe(true);
	expect(deleteItem).toHaveBeenCalledWith(99);
	expect(order).toEqual(["api", "animate"]);
	expect(vm.getState().items.map((it) => it.id)).toEqual([100]);

	deleteItem.mockRejectedValueOnce(new Error("boom"));
	const failed = await vm.removeItem(100);
	expect(failed).toBe(false);
	expect(vm.getState().error).toBe("boom");
	expect(vm.getState().items.map((it) => it.id)).toEqual([100]);
});

test("updateDetails and deleteCurrentWatchlist handle success and error paths", async () => {
	const updateWatchlist = vi
		.fn()
		.mockResolvedValueOnce({ ...wl, name: "Renamed", description: "Desc", icon: "flame" })
		.mockRejectedValueOnce(new Error("save failed"));
	const deleteWatchlist = vi
		.fn()
		.mockResolvedValueOnce({ deleted: true })
		.mockRejectedValueOnce(new Error("del failed"));
	const vm = createWatchlistDetailVm(
		{
			fetchWatchlist: vi.fn().mockResolvedValue(wl),
			fetchMembers: vi.fn().mockResolvedValue([member]),
			fetchItems: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
			fetchWatchlistIngestLogs: vi.fn().mockResolvedValue([]),
			deleteMember: vi.fn(),
			deleteItem: vi.fn(),
			deleteWatchlist,
			updateWatchlist,
		},
		3,
	);
	expect(await vm.updateDetails({ name: "Before load", description: null, icon: "eye" })).toBe(
		false,
	);
	await vm.load();
	expect(await vm.updateDetails({ name: "Renamed", description: "Desc", icon: "flame" })).toBe(
		true,
	);
	expect(vm.getState().wl).toMatchObject({ name: "Renamed", description: "Desc", icon: "flame" });
	expect(await vm.updateDetails({ name: "Fail", description: null, icon: "eye" })).toBe(false);
	expect(vm.getState().settingsError).toBe("save failed");

	expect(await vm.deleteCurrentWatchlist()).toBe(true);
	expect(deleteWatchlist).toHaveBeenCalledWith(3);
	expect(await vm.deleteCurrentWatchlist()).toBe(false);
	expect(vm.getState().settingsError).toBe("del failed");
});

test("onItemPreview updates matching item preview in store", async () => {
	const vm = createWatchlistDetailVm(
		{
			fetchWatchlist: vi.fn().mockResolvedValue(wl),
			fetchMembers: vi.fn().mockResolvedValue([]),
			fetchItems: vi.fn().mockResolvedValue({ items: [item], next_cursor: null }),
			fetchWatchlistIngestLogs: vi.fn().mockResolvedValue([]),
			deleteMember: vi.fn(),
			deleteItem: vi.fn(),
			deleteWatchlist: vi.fn(),
			updateWatchlist: vi.fn(),
		},
		3,
	);
	await vm.load();
	const preview = {
		kind: "x_article" as const,
		url: "https://x.com/i/article/1",
		title: "Long Read",
		description: "Summary",
		imageUrl: "https://pbs.twimg.com/media/cover.jpg",
		siteName: "X Article",
	};
	vm.onItemPreview(item.id, preview);
	expect(vm.getState().items[0]?.preview).toEqual(preview);
});

test("itemToTweet unwraps retweets from includes and marks missing referenced tweets", () => {
	const unwrapped = itemToTweet({
		...item,
		authorUsername: "WhiteHouse",
		payload: {
			body: {
				tweet: {
					id: "rt-1",
					text: "RT @SecMullinDHS: 365 days per year, truncated...",
					author_id: "u-wh",
					referenced_tweets: [{ type: "retweeted", id: "orig-1" }],
				},
				includes: {
					users: [
						{ id: "u-wh", username: "WhiteHouse", name: "The White House" },
						{ id: "u-sec", username: "SecMullinDHS", name: "Sec Mullin" },
					],
					tweets: [
						{
							id: "orig-1",
							text: "short text",
							note_tweet: { text: "Full untruncated retweet original post body" },
							author_id: "u-sec",
							created_at: "2026-11-04T19:48:28.000Z",
							attachments: { media_keys: ["m-rt"] },
						},
					],
					media: [{ media_key: "m-rt", type: "photo", url: "https://pbs.twimg.com/media/rt.jpg" }],
				},
			},
		},
	});
	expect(unwrapped?.is_retweet).toBe(true);
	expect(unwrapped?.retweeted_by).toBe("whitehouse");
	expect(unwrapped?.author.username).toBe("SecMullinDHS");
	expect(unwrapped?.text).toBe("Full untruncated retweet original post body");
	expect(unwrapped?.media?.[0]?.url).toBe("https://pbs.twimg.com/media/rt.jpg");
	expect(unwrapped?.referenced_id).toBeUndefined();

	const missingQuote = itemToTweet({
		...item,
		payload: {
			body: {
				tweet: {
					id: "q-outer",
					text: "Short comment https://t.co/abc",
					referenced_tweets: [{ type: "quoted", id: "2137911523716825435" }],
				},
			},
		},
	});
	expect(missingQuote?.is_quote).toBe(true);
	expect(missingQuote?.quoted_tweet).toBeUndefined();
	expect(missingQuote?.referenced_id).toBe("2137911523716825435");

	// Edited X items (contentVersion > 1) use authoritative item.text over raw payload text.
	const editedX = itemToTweet({
		...item,
		text: "Authoritative edited body",
		contentVersion: 2,
		payload: {
			body: {
				tweet: { id: "t1", text: "Stale payload body", note_tweet: { text: "Stale note body" } },
			},
		},
	});
	expect(editedX?.text).toBe("Authoritative edited body");

	// WeakMap cache returns identical reference for same immutable snapshot, including null hits.
	expect(itemToTweet(item)).toBe(itemToTweet(item));
	const customSnapshot = { ...item, sourceType: "custom" as const };
	expect(itemToTweet(customSnapshot)).toBeNull();
	expect(itemToTweet(customSnapshot)).toBeNull();
	expect(itemToTweet({ ...item, text: "Updated copy" })).not.toBe(itemToTweet(item));
});

describe("watchlist-detail translation orchestration", () => {
	afterEach(() => {
		resetSharedFlusherRegistryForTest();
	});

	function makeMemoryStorage(configured = true): StorageLike {
		const map = new Map<string, string>();
		if (configured) {
			map.set(
				MAGPIE_CONFIG_STORAGE_KEY,
				JSON.stringify({
					baseUrl: DEFAULT_MAGPIE_ORIGIN,
					apiKey: "mgp_test_key",
					group: DEFAULT_MAGPIE_GROUP,
				}),
			);
		}
		return {
			getItem: (k) => map.get(k) ?? null,
			setItem: (k, v) => {
				map.set(k, v);
			},
			removeItem: (k) => {
				map.delete(k);
			},
			get length() {
				return map.size;
			},
			key: (i) => [...map.keys()][i] ?? null,
		};
	}

	type GenerateResult = Awaited<ReturnType<MockLanguageModelV4["doGenerate"]>>;
	const usage: GenerateResult["usage"] = {
		inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
		outputTokens: { total: 10, text: 5, reasoning: 5 },
	};

	function toolCallStep(toolCallId: string, toolName: string, args: unknown): GenerateResult {
		return {
			content: [
				{
					type: "tool-call",
					toolCallId,
					toolName,
					input: JSON.stringify(args),
				},
			],
			finishReason: { unified: "tool-calls", raw: "tool_calls" },
			usage,
			warnings: [],
		};
	}

	function textDoneStep(): GenerateResult {
		return {
			content: [{ type: "text", text: "done" }],
			finishReason: { unified: "stop", raw: "stop" },
			usage,
			warnings: [],
		};
	}

	function extractListedPosts(call: {
		prompt: ReadonlyArray<{ role: string; content: unknown }>;
	}): Array<{ lease_id: string; id: number; text?: string; quoted_text?: string; mode: string }> {
		for (let i = call.prompt.length - 1; i >= 0; i--) {
			const msg = call.prompt[i];
			if (msg?.role !== "tool" || !Array.isArray(msg.content)) continue;
			for (const part of msg.content) {
				if (
					part &&
					typeof part === "object" &&
					"toolName" in part &&
					(part as { toolName?: string }).toolName === "list_pending_posts"
				) {
					const output = (part as { output?: { value?: { posts?: unknown[] } } }).output;
					const posts = output?.value?.posts;
					if (Array.isArray(posts)) {
						return posts as Array<{
							lease_id: string;
							id: number;
							text?: string;
							quoted_text?: string;
							mode: string;
						}>;
					}
				}
			}
		}
		return [];
	}

	function makeAutoTranslatingModel(opts?: {
		prefix?: string;
		summary?: string | null;
		onList?: (posts: Array<{ id: number; quoted_text?: string; mode: string }>) => void;
	}) {
		const prefix = opts?.prefix ?? "ZH:";
		let seq = 0;
		return new MockLanguageModelV4({
			doGenerate: async (call) => {
				const last = call.prompt[call.prompt.length - 1];
				if (last?.role === "tool") {
					const posts = extractListedPosts(call);
					if (posts.length > 0) {
						opts?.onList?.(posts);
						return toolCallStep(`tc-${++seq}`, "write_translations", {
							items: posts.map((p) => ({
								lease_id: p.lease_id,
								id: p.id,
								...(p.mode === "quote_only"
									? { quoted_translated_text: `${prefix}Q:${p.quoted_text ?? ""}` }
									: {
											translated_text: `${prefix}${p.text ?? ""}`,
											...(p.quoted_text
												? { quoted_translated_text: `${prefix}Q:${p.quoted_text}` }
												: {}),
											...(opts?.summary !== undefined ? { summary_text: opts.summary } : {}),
										}),
							})),
						});
					}
					return textDoneStep();
				}
				return toolCallStep(`tc-${++seq}`, "list_pending_posts", { limit: 8 });
			},
		});
	}

	test("toTranslatableItem and needsReferencedPostPreview cover X status URLs, quotes, and custom items", () => {
		const xWithStatusUrl: TimelineItem = {
			...item,
			id: 11,
			payload: {
				body: {
					tweet: {
						id: "100",
						text: "Look at https://t.co/ref",
						entities: {
							urls: [{ url: "https://t.co/ref", expanded_url: "https://x.com/bob/status/200" }],
						},
					},
				},
			},
		};
		expect(needsReferencedPostPreview(xWithStatusUrl)).toBe(true);
		expect(
			needsReferencedPostPreview({
				...xWithStatusUrl,
				preview: {
					kind: "link",
					url: "u",
					title: null,
					description: null,
					imageUrl: null,
					siteName: null,
				},
			}),
		).toBe(false);

		const xWithPreviewPost: TimelineItem = {
			...item,
			id: 12,
			preview: {
				kind: "x_post",
				url: "https://x.com/bob/status/200",
				title: "Bob",
				description: "Quoted via fx",
				imageUrl: null,
				siteName: "X",
				post: {
					id: "200",
					url: "https://x.com/bob/status/200",
					text: "Quoted via fx",
					authorName: "Bob",
					authorHandle: "bob",
					relation: "quoted",
				},
			},
		};
		expect(toTranslatableItem(xWithPreviewPost)).toMatchObject({
			id: 12,
			text: "hello world",
			quotedText: "Quoted via fx",
			quoteKey: "200",
			hasTranslation: false,
		});

		const customItem: TimelineItem = {
			...item,
			id: 13,
			sourceType: "custom",
			title: "Custom Title",
			text: "Custom Body",
		};
		expect(needsReferencedPostPreview(customItem)).toBe(false);
		expect(toTranslatableItem(customItem)).toMatchObject({
			id: 13,
			text: "Custom Body",
			quotedText: null,
		});
	});

	test("auto-translates on load() and loadMore(), updates UI live, and confirms translationVersion", async () => {
		const item2: TimelineItem = {
			...item,
			id: 100,
			externalId: "t2",
			text: "second post",
			payload: { body: { tweet: { id: "t2", text: "second post" } } },
		};
		const putCalls: ItemTranslationWriteInput[][] = [];
		const putTranslations = vi.fn(
			async (
				_wlId: number,
				batch: ItemTranslationWriteInput[],
			): Promise<ItemTranslationWriteResult> => {
				putCalls.push(batch);
				return {
					updated: batch.map((b) => ({
						id: b.id,
						translationVersion: b.baseTranslationVersion + 1,
					})),
					skipped: [],
					rejected: [],
				};
			},
		);

		const api = {
			fetchWatchlist: vi.fn().mockResolvedValue({ ...wl, translateEnabled: true }),
			fetchMembers: vi.fn().mockResolvedValue([member]),
			fetchItems: vi
				.fn()
				.mockResolvedValueOnce({ items: [item], next_cursor: "c2" })
				.mockResolvedValueOnce({ items: [item2], next_cursor: null }),
			fetchWatchlistIngestLogs: vi.fn().mockResolvedValue([]),
			deleteMember: vi.fn(),
			deleteItem: vi.fn().mockResolvedValue({ deleted: true }),
			deleteWatchlist: vi.fn(),
			updateWatchlist: vi.fn(),
		};

		const vm = createWatchlistDetailVm(api, 3, {
			storage: makeMemoryStorage(true),
			dbScope: "e2e:test-1",
			userId: "u1",
			fetchSettings: vi.fn().mockResolvedValue({
				email: "a@b.c",
				name: null,
				image: null,
				ingest: { windowHours: 24 },
				ai: { translationPrompt: null, summaryPrompt: "Summarize" },
			}),
			putTranslations,
			createModel: () => makeAutoTranslatingModel({ summary: "Insight!" }),
			flusherOptions: { debounceMs: 5, maxWaitMs: 20 },
		});

		vm.mount();
		await vm.load();
		await vi.waitFor(() => expect(vm.getState().items[0]?.translationVersion).toBe(1));
		expect(vm.getState().items[0]).toMatchObject({
			translatedText: "ZH:hello world",
			summaryText: "Insight!",
			translationVersion: 1,
		});

		// Infinite scroll loadMore auto-translates newly loaded page too.
		await vm.loadMore();
		await vi.waitFor(() => expect(vm.getState().items[1]?.translationVersion).toBe(1));
		expect(vm.getState().items[1]?.translatedText).toBe("ZH:second post");
		expect(putCalls.flat().map((c) => c.id)).toEqual([99, 100]);
		vm.unmount();
	});

	test("silently skips auto-translate without Magpie key, but manual translate surfaces guidance", async () => {
		const api = {
			fetchWatchlist: vi.fn().mockResolvedValue({ ...wl, translateEnabled: true }),
			fetchMembers: vi.fn().mockResolvedValue([]),
			fetchItems: vi.fn().mockResolvedValue({ items: [item], next_cursor: null }),
			fetchWatchlistIngestLogs: vi.fn().mockResolvedValue([]),
			deleteMember: vi.fn(),
			deleteItem: vi.fn(),
			deleteWatchlist: vi.fn(),
			updateWatchlist: vi.fn(),
		};
		const putTranslations = vi.fn();
		const vm = createWatchlistDetailVm(api, 3, {
			storage: makeMemoryStorage(false),
			dbScope: "e2e:nokey",
			userId: "u1",
			fetchSettings: vi.fn().mockResolvedValue({
				email: "a@b.c",
				name: null,
				image: null,
				ingest: { windowHours: 24 },
				ai: { translationPrompt: null, summaryPrompt: null },
			}),
			putTranslations,
		});

		vm.mount();
		await vm.load();
		expect(vm.getState().translating).toBe(false);
		expect(vm.getState().translateError).toBeNull();

		await vm.translateAll();
		expect(vm.getState().translateError).toMatch(/Settings/i);

		await vm.translateItem(item.id);
		expect(vm.getState().itemTranslateErrors.get(item.id)).toMatch(/Settings/i);
		expect(putTranslations).not.toHaveBeenCalled();
		vm.unmount();
	});

	test("prompts unavailable blocks auto-translate and manual translate retries once before erroring", async () => {
		const fetchSettings = vi
			.fn()
			.mockRejectedValueOnce(new Error("settings 500"))
			.mockRejectedValueOnce(new Error("settings still down"))
			.mockResolvedValueOnce({
				email: "a@b.c",
				name: null,
				image: null,
				ingest: { windowHours: 24 },
				ai: { translationPrompt: null, summaryPrompt: null },
			});
		const api = {
			fetchWatchlist: vi.fn().mockResolvedValue({ ...wl, translateEnabled: true }),
			fetchMembers: vi.fn().mockResolvedValue([]),
			fetchItems: vi.fn().mockResolvedValue({ items: [item], next_cursor: null }),
			fetchWatchlistIngestLogs: vi.fn().mockResolvedValue([]),
			deleteMember: vi.fn(),
			deleteItem: vi.fn(),
			deleteWatchlist: vi.fn(),
			updateWatchlist: vi.fn(),
		};
		const vm = createWatchlistDetailVm(api, 3, {
			storage: makeMemoryStorage(true),
			dbScope: "e2e:prompts",
			userId: "u1",
			fetchSettings,
			putTranslations: vi.fn(async (_wlId, batch) => ({
				updated: batch.map((b) => ({ id: b.id, translationVersion: b.baseTranslationVersion + 1 })),
				skipped: [],
				rejected: [],
			})),
			createModel: () => makeAutoTranslatingModel(),
			flusherOptions: { debounceMs: 5, maxWaitMs: 20 },
		});

		vm.mount();
		await vm.load();
		await vi.waitFor(() => expect(vm.getState().promptsStatus).toBe("unavailable"));
		// Posts still loaded immediately even though settings failed.
		expect(vm.getState().items).toHaveLength(1);
		expect(vm.getState().error).toBeNull();
		expect(vm.getState().translating).toBe(false);

		// Manual translate retries fetchSettings once -> still fails -> explicit error.
		await vm.translateAll();
		expect(vm.getState().translateError).toMatch(/prompts/i);

		// Next manual retry succeeds after settings recovers.
		await vm.translateAll();
		await vi.waitFor(() => expect(vm.getState().items[0]?.translationVersion).toBe(1));
		expect(vm.getState().translateError).toBeNull();
		vm.unmount();
	});

	test("high-water version merge prevents stale GET rollback and drops stale state on contentVersion bump", async () => {
		const api = {
			fetchWatchlist: vi.fn().mockResolvedValue({ ...wl, translateEnabled: false }),
			fetchMembers: vi.fn().mockResolvedValue([]),
			fetchItems: vi
				.fn()
				.mockResolvedValueOnce({ items: [item], next_cursor: null })
				// Stale GET with translationVersion 0 after confirmation of v1
				.mockResolvedValueOnce({
					items: [{ ...item, translationVersion: 0, translatedText: null }],
					next_cursor: null,
				})
				// Edited item with contentVersion 2
				.mockResolvedValueOnce({
					items: [
						{
							...item,
							contentVersion: 2,
							text: "Edited text",
							translationVersion: 0,
							translatedText: null,
						},
					],
					next_cursor: null,
				}),
			fetchWatchlistIngestLogs: vi.fn().mockResolvedValue([]),
			deleteMember: vi.fn(),
			deleteItem: vi.fn(),
			deleteWatchlist: vi.fn(),
			updateWatchlist: vi.fn(),
		};

		const vm = createWatchlistDetailVm(api, 3, {
			storage: makeMemoryStorage(true),
			dbScope: "e2e:hwm",
			userId: "u1",
			fetchSettings: vi.fn().mockResolvedValue({
				email: "a@b.c",
				name: null,
				image: null,
				ingest: { windowHours: 24 },
				ai: { translationPrompt: null, summaryPrompt: null },
			}),
			putTranslations: vi.fn(async (_wlId, batch) => ({
				updated: batch.map((b) => ({ id: b.id, translationVersion: 1 })),
				skipped: [],
				rejected: [],
			})),
			createModel: () => makeAutoTranslatingModel(),
			flusherOptions: { debounceMs: 5, maxWaitMs: 20 },
		});

		vm.mount();
		await vm.load();
		await vi.waitFor(() => expect(vm.getState().promptsStatus).toBe("loaded"));
		await vm.translateItem(item.id);
		await vi.waitFor(() => expect(vm.getState().items[0]?.translationVersion).toBe(1));

		// Stale GET must not roll back confirmed v1 translation.
		await vm.load({ silent: true });
		expect(vm.getState().items[0]).toMatchObject({
			translatedText: "ZH:hello world",
			translationVersion: 1,
		});

		// Edited post (contentVersion 2) discards stale confirmed translation cleanly.
		await vm.load({ silent: true });
		expect(vm.getState().items[0]).toMatchObject({
			contentVersion: 2,
			text: "Edited text",
			translatedText: null,
			translationVersion: 0,
		});
		vm.unmount();
	});

	test("StrictMode double mount receives in-flight shared flusher confirmation", async () => {
		let resolvePut!: (v: ItemTranslationWriteResult) => void;
		const putTranslations = vi.fn(
			() =>
				new Promise<ItemTranslationWriteResult>((resolve) => {
					resolvePut = resolve;
				}),
		);
		const api = {
			fetchWatchlist: vi.fn().mockResolvedValue({ ...wl, translateEnabled: false }),
			fetchMembers: vi.fn().mockResolvedValue([]),
			fetchItems: vi.fn().mockResolvedValue({ items: [item], next_cursor: null }),
			fetchWatchlistIngestLogs: vi.fn().mockResolvedValue([]),
			deleteMember: vi.fn(),
			deleteItem: vi.fn(),
			deleteWatchlist: vi.fn(),
			updateWatchlist: vi.fn(),
		};

		const vm = createWatchlistDetailVm(api, 3, {
			storage: makeMemoryStorage(true),
			dbScope: "e2e:strict",
			userId: "u1",
			fetchSettings: vi.fn().mockResolvedValue({
				email: "a@b.c",
				name: null,
				image: null,
				ingest: { windowHours: 24 },
				ai: { translationPrompt: null, summaryPrompt: null },
			}),
			putTranslations,
			createModel: () => makeAutoTranslatingModel(),
			flusherOptions: { debounceMs: 5, maxWaitMs: 20 },
		});

		vm.mount();
		await vm.load();
		await vi.waitFor(() => expect(vm.getState().promptsStatus).toBe("loaded"));
		await vm.translateItem(item.id);
		await vi.waitFor(() => expect(putTranslations).toHaveBeenCalledTimes(1));

		// Simulate React StrictMode unmount -> remount while PUT is still in flight.
		vm.unmount();
		vm.mount();

		resolvePut({ updated: [{ id: item.id, translationVersion: 1 }], skipped: [], rejected: [] });
		await vi.waitFor(() => expect(vm.getState().items[0]?.translationVersion).toBe(1));
		vm.unmount();
	});

	test("retranslateItem overwrites translation, clears stale summary, and setTranslateEnabled rolls back on error", async () => {
		const translatedItem: TimelineItem = {
			...item,
			translatedText: "Old ZH",
			summaryText: "Stale summary",
			translationVersion: 1,
		};
		const updateWatchlist = vi
			.fn()
			.mockRejectedValueOnce(new Error("toggle failed"))
			.mockResolvedValueOnce({ ...wl, translateEnabled: false });

		const api = {
			fetchWatchlist: vi.fn().mockResolvedValue({ ...wl, translateEnabled: true }),
			fetchMembers: vi.fn().mockResolvedValue([]),
			fetchItems: vi.fn().mockResolvedValue({ items: [translatedItem], next_cursor: null }),
			fetchWatchlistIngestLogs: vi.fn().mockResolvedValue([]),
			deleteMember: vi.fn(),
			deleteItem: vi.fn(),
			deleteWatchlist: vi.fn(),
			updateWatchlist,
		};

		const vm = createWatchlistDetailVm(api, 3, {
			storage: makeMemoryStorage(true),
			dbScope: "e2e:retranslate",
			userId: "u1",
			fetchSettings: vi.fn().mockResolvedValue({
				email: "a@b.c",
				name: null,
				image: null,
				ingest: { windowHours: 24 },
				ai: { translationPrompt: null, summaryPrompt: null },
			}),
			putTranslations: vi.fn(async (_wlId, batch) => ({
				updated: batch.map((b) => ({ id: b.id, translationVersion: b.baseTranslationVersion + 1 })),
				skipped: [],
				rejected: [],
			})),
			createModel: () =>
				makeAutoTranslatingModel({ prefix: "NEW:", summary: "Should be stripped" }),
			flusherOptions: { debounceMs: 5, maxWaitMs: 20 },
		});

		vm.mount();
		await vm.load();
		await vi.waitFor(() => expect(vm.getState().promptsStatus).toBe("loaded"));

		// Failed toggle rolls back translateEnabled optimistically.
		expect(await vm.setTranslateEnabled(false)).toBe(false);
		expect(vm.getState().wl?.translateEnabled).toBe(true);
		expect(vm.getState().settingsError).toBe("toggle failed");

		expect(await vm.setTranslateEnabled(false)).toBe(true);
		expect(vm.getState().wl?.translateEnabled).toBe(false);

		// Explicit retranslate overwrites and clears stale summary because summaryPrompt is null.
		await vm.retranslateItem(translatedItem.id);
		await vi.waitFor(() => expect(vm.getState().items[0]?.translationVersion).toBe(2));
		expect(vm.getState().items[0]).toMatchObject({
			translatedText: "NEW:hello world",
			summaryText: null,
			translationVersion: 2,
		});
		vm.unmount();
	});

	test("pre-resolves quote preview before auto-translate and handles late quote_only supplement", async () => {
		const quoteItem: TimelineItem = {
			...item,
			id: 50,
			payload: {
				body: {
					tweet: {
						id: "q-outer",
						text: "Great point!",
						referenced_tweets: [{ type: "quoted", id: "q-inner" }],
					},
				},
			},
		};
		const alreadyTranslated: TimelineItem = {
			...item,
			id: 51,
			translatedText: "Main ZH",
			quotedTranslatedText: null,
			translationVersion: 1,
		};
		const listedSeen: Array<{ id: number; quoted_text?: string; mode: string }> = [];
		const requestPreview = vi.fn().mockResolvedValue({
			kind: "x_post" as const,
			url: "https://x.com/bob/status/q-inner",
			title: "Bob",
			description: "Original quote body",
			imageUrl: null,
			siteName: "X",
			post: {
				id: "q-inner",
				url: "https://x.com/bob/status/q-inner",
				text: "Original quote body",
				authorName: "Bob",
				authorHandle: "bob",
				relation: "quoted" as const,
			},
		});

		const api = {
			fetchWatchlist: vi.fn().mockResolvedValue({ ...wl, translateEnabled: true }),
			fetchMembers: vi.fn().mockResolvedValue([]),
			fetchItems: vi
				.fn()
				.mockResolvedValue({ items: [quoteItem, alreadyTranslated], next_cursor: null }),
			fetchWatchlistIngestLogs: vi.fn().mockResolvedValue([]),
			deleteMember: vi.fn(),
			deleteItem: vi.fn(),
			deleteWatchlist: vi.fn(),
			updateWatchlist: vi.fn(),
		};

		const vm = createWatchlistDetailVm(api, 3, {
			storage: makeMemoryStorage(true),
			dbScope: "e2e:quote",
			userId: "u1",
			fetchSettings: vi.fn().mockResolvedValue({
				email: "a@b.c",
				name: null,
				image: null,
				ingest: { windowHours: 24 },
				ai: { translationPrompt: null, summaryPrompt: null },
			}),
			putTranslations: vi.fn(async (_wlId, batch) => ({
				updated: batch.map((b) => ({ id: b.id, translationVersion: b.baseTranslationVersion + 1 })),
				skipped: [],
				rejected: [],
			})),
			requestPreview,
			createModel: () =>
				makeAutoTranslatingModel({
					onList: (posts) => listedSeen.push(...posts),
				}),
			flusherOptions: { debounceMs: 5, maxWaitMs: 20 },
		});

		vm.mount();
		await vm.load();
		await vi.waitFor(() => expect(vm.getState().items[0]?.translationVersion).toBe(1));
		expect(requestPreview).toHaveBeenCalledWith(3, 50);
		expect(vm.getState().items[0]).toMatchObject({
			translatedText: "ZH:Great point!",
			quotedTranslatedText: "ZH:Q:Original quote body",
		});

		// Late fxtwitter preview on an already-translated item triggers bounded quote_only supplement.
		vm.onItemPreview(51, {
			kind: "x_post",
			url: "https://x.com/carol/status/q-late",
			title: "Carol",
			description: "Late quote",
			imageUrl: null,
			siteName: "X",
			post: {
				id: "q-late",
				url: "https://x.com/carol/status/q-late",
				text: "Late quote",
				authorName: "Carol",
				authorHandle: "carol",
				relation: "quoted",
			},
		});
		await vi.waitFor(() => expect(vm.getState().items[1]?.translationVersion).toBe(2));
		expect(vm.getState().items[1]).toMatchObject({
			translatedText: "Main ZH",
			quotedTranslatedText: "ZH:Q:Late quote",
			translationVersion: 2,
		});
		expect(listedSeen.some((p) => p.id === 51 && p.mode === "quote_only")).toBe(true);
		vm.flushKeepalive();
		await vm.stopTranslate();
		vm.unmount();
	});

	test("quote_only merged into unsent initial clears pendingOverlay on ACK, survives stale reload, and preserves newer force write", async () => {
		const sentBatches: ItemTranslationWriteInput[][] = [];
		let resolveMergedPut!: (res: ItemTranslationWriteResult) => void;
		const putTranslations = vi.fn(
			async (
				_wlId: number,
				batch: ItemTranslationWriteInput[],
			): Promise<ItemTranslationWriteResult> => {
				sentBatches.push(batch);
				if (sentBatches.length === 1) {
					return new Promise<ItemTranslationWriteResult>((resolve) => {
						resolveMergedPut = resolve;
					});
				}
				return {
					updated: batch.map((b) => ({
						id: b.id,
						translationVersion: b.baseTranslationVersion + 1,
					})),
					skipped: [],
					rejected: [],
				};
			},
		);

		const api = {
			fetchWatchlist: vi.fn().mockResolvedValue({ ...wl, translateEnabled: false }),
			fetchMembers: vi.fn().mockResolvedValue([]),
			fetchItems: vi
				.fn()
				.mockResolvedValueOnce({ items: [item], next_cursor: null })
				// Stale reload before merged PUT ACKs (server still has v0 / null)
				.mockResolvedValueOnce({
					items: [
						{ ...item, translatedText: null, quotedTranslatedText: null, translationVersion: 0 },
					],
					next_cursor: null,
				})
				// Post-ACK reload returning server-side updated copy at v1 to verify overlay was cleared
				.mockResolvedValueOnce({
					items: [
						{
							...item,
							translatedText: "Server canonical v1",
							quotedTranslatedText: "Server canonical Q1",
							translationVersion: 1,
						},
					],
					next_cursor: null,
				}),
			fetchWatchlistIngestLogs: vi.fn().mockResolvedValue([]),
			deleteMember: vi.fn(),
			deleteItem: vi.fn(),
			deleteWatchlist: vi.fn(),
			updateWatchlist: vi.fn(),
		};

		let step = 0;
		const vmRef: { current?: ReturnType<typeof createWatchlistDetailVm> } = {};
		const model = new MockLanguageModelV4({
			doGenerate: async (call) => {
				step++;
				const posts = extractListedPosts(call);
				if (step === 1) return toolCallStep("t1", "list_pending_posts", { limit: 8 });
				if (step === 2) {
					// Late preview arrives while initial is leased -> schedules quote_only while initial sits in debounce
					vmRef.current?.onItemPreview(item.id, {
						kind: "x_post",
						url: "https://x.com/bob/status/q1",
						title: "Bob",
						description: "Quoted",
						imageUrl: null,
						siteName: "X",
						post: {
							id: "q1",
							url: "https://x.com/bob/status/q1",
							text: "Quoted",
							authorName: "Bob",
							authorHandle: "bob",
							relation: "quoted",
						},
					});
					return toolCallStep("t2", "write_translations", {
						items: [{ lease_id: posts[0]?.lease_id, id: item.id, translated_text: "ZH body" }],
					});
				}
				if (step === 3) return toolCallStep("t3", "list_pending_posts", { limit: 8 });
				if (step === 4) {
					return toolCallStep("t4", "write_translations", {
						items: [
							{ lease_id: posts[0]?.lease_id, id: item.id, quoted_translated_text: "ZH quote" },
						],
					});
				}
				if (posts.length === 0)
					return toolCallStep(`t-${step}`, "list_pending_posts", { limit: 8 });
				return toolCallStep(`t-${step}`, "write_translations", {
					items: posts.map((p) => ({
						lease_id: p.lease_id,
						id: p.id,
						translated_text: "Forced body v2",
						quoted_translated_text: "Forced quote v2",
					})),
				});
			},
		});

		const vm = createWatchlistDetailVm(api, 3, {
			storage: makeMemoryStorage(true),
			dbScope: "e2e:quote-merge-p0",
			userId: "u1",
			fetchSettings: vi.fn().mockResolvedValue({
				email: "a@b.c",
				name: null,
				image: null,
				ingest: { windowHours: 24 },
				ai: { translationPrompt: null, summaryPrompt: null },
			}),
			putTranslations,
			createModel: () => model,
			flusherOptions: { debounceMs: 50, maxWaitMs: 200 },
		});
		vmRef.current = vm;

		vm.mount();
		await vm.load();
		await vi.waitFor(() => expect(vm.getState().promptsStatus).toBe("loaded"));

		await vm.translateItem(item.id);
		await vi.waitFor(() => expect(vm.getState().translating).toBe(false));
		expect(vm.getState().items[0]).toMatchObject({
			translatedText: "ZH body",
			quotedTranslatedText: "ZH quote",
		});

		// Stale reload before merged PUT ACKs preserves BOTH body and quote from the merged overlay!
		await vm.load({ silent: true });
		expect(vm.getState().items[0]).toMatchObject({
			translatedText: "ZH body",
			quotedTranslatedText: "ZH quote",
		});

		// Wait for single merged PUT to go in-flight, then ACK it
		await vi.waitFor(() => expect(sentBatches).toHaveLength(1));
		expect(sentBatches[0]).toEqual([
			expect.objectContaining({
				id: item.id,
				mode: "initial",
				translatedText: "ZH body",
				quotedTranslatedText: "ZH quote",
			}),
		]);
		resolveMergedPut({
			updated: [{ id: item.id, translationVersion: 1 }],
			skipped: [],
			rejected: [],
		});
		await vi.waitFor(() => expect(vm.getState().items[0]?.translationVersion).toBe(1));

		// Because pendingOverlay matched merged mutationId and was cleared on ACK, server v1 reload takes effect!
		await vm.load({ silent: true });
		expect(vm.getState().items[0]).toMatchObject({
			translatedText: "Server canonical v1",
			quotedTranslatedText: "Server canonical Q1",
			translationVersion: 1,
		});

		// Newer force write commits cleanly at v2
		await vm.retranslateItem(item.id);
		await vi.waitFor(() => expect(vm.getState().items[0]?.translationVersion).toBe(2));
		expect(vm.getState().items[0]).toMatchObject({
			translatedText: "Forced body v2",
			quotedTranslatedText: "Forced quote v2",
		});
		vm.unmount();
	});

	test("stale reload with confirmed body + pending quote_only preserves body, and late ACK never resurrects deleted item", async () => {
		let resolveQuotePut!: (res: ItemTranslationWriteResult) => void;
		let resolveDeleteItemPut!: (res: ItemTranslationWriteResult) => void;
		let putCount = 0;
		const putTranslations = vi.fn(
			async (
				_wlId: number,
				batch: ItemTranslationWriteInput[],
			): Promise<ItemTranslationWriteResult> => {
				putCount++;
				if (putCount === 1) {
					return {
						updated: batch.map((b) => ({
							id: b.id,
							translationVersion: b.baseTranslationVersion + 1,
						})),
						skipped: [],
						rejected: [],
					};
				}
				if (putCount === 2) {
					return new Promise<ItemTranslationWriteResult>((resolve) => {
						resolveQuotePut = resolve;
					});
				}
				return new Promise<ItemTranslationWriteResult>((resolve) => {
					resolveDeleteItemPut = resolve;
				});
			},
		);

		const itemB: TimelineItem = {
			...item,
			id: 105,
			externalId: "t105",
			text: "to be deleted",
			payload: { body: { tweet: { id: "t105", text: "to be deleted" } } },
		};
		const api = {
			fetchWatchlist: vi.fn().mockResolvedValue({ ...wl, translateEnabled: true }),
			fetchMembers: vi.fn().mockResolvedValue([]),
			fetchItems: vi
				.fn()
				.mockResolvedValueOnce({ items: [item], next_cursor: null })
				// Stale reload returning v0 untranslated while item 99 has confirmed v1 body + pending quote_only!
				.mockResolvedValueOnce({
					items: [
						{
							...item,
							translatedText: null,
							quotedTranslatedText: null,
							summaryText: null,
							translationVersion: 0,
						},
					],
					next_cursor: null,
				})
				// Next load introduces itemB
				.mockResolvedValueOnce({ items: [itemB], next_cursor: null }),
			fetchWatchlistIngestLogs: vi.fn().mockResolvedValue([]),
			deleteMember: vi.fn(),
			deleteItem: vi.fn().mockResolvedValue({ deleted: true }),
			deleteWatchlist: vi.fn(),
			updateWatchlist: vi.fn(),
		};

		const vm = createWatchlistDetailVm(api, 3, {
			storage: makeMemoryStorage(true),
			dbScope: "e2e:stale-quote-and-delete",
			userId: "u1",
			fetchSettings: vi.fn().mockResolvedValue({
				email: "a@b.c",
				name: null,
				image: null,
				ingest: { windowHours: 24 },
				ai: { translationPrompt: null, summaryPrompt: "Summary" },
			}),
			putTranslations,
			createModel: () => makeAutoTranslatingModel({ summary: "Body summary" }),
			flusherOptions: { debounceMs: 5, maxWaitMs: 20 },
		});

		vm.mount();
		await vm.load();
		// Wait for initial body + summary to confirm at v1
		await vi.waitFor(() => expect(vm.getState().items[0]?.translationVersion).toBe(1));
		expect(vm.getState().items[0]).toMatchObject({
			translatedText: "ZH:hello world",
			summaryText: "Body summary",
		});

		// Trigger quote_only supplement (stays pending on putCount === 2)
		vm.onItemPreview(item.id, {
			kind: "x_post",
			url: "https://x.com/carol/status/q9",
			title: "Carol",
			description: "Late quote body",
			imageUrl: null,
			siteName: "X",
			post: {
				id: "q9",
				url: "https://x.com/carol/status/q9",
				text: "Late quote body",
				authorName: "Carol",
				authorHandle: "carol",
				relation: "quoted",
			},
		});
		await vi.waitFor(() => expect(putCount).toBe(2));

		// Stale reload returning v0 null must retain BOTH confirmed v1 body/summary AND pending quote!
		await vm.load({ silent: true });
		expect(vm.getState().items[0]).toMatchObject({
			translationVersion: 1,
			translatedText: "ZH:hello world",
			summaryText: "Body summary",
			quotedTranslatedText: "ZH:Q:Late quote body",
		});

		resolveQuotePut({
			updated: [{ id: item.id, translationVersion: 2 }],
			skipped: [],
			rejected: [],
		});
		await vi.waitFor(() => expect(vm.getState().items[0]?.translationVersion).toBe(2));

		// Load itemB -> auto-translate puts in-flight -> delete itemB -> late ACK must not resurrect it!
		await vm.load({ silent: true });
		await vi.waitFor(() => expect(putCount).toBe(3));
		expect(await vm.removeItem(itemB.id)).toBe(true);
		expect(vm.getState().items).toEqual([]);

		resolveDeleteItemPut({
			updated: [{ id: itemB.id, translationVersion: 1 }],
			skipped: [],
			rejected: [],
		});
		await Promise.resolve();
		await Promise.resolve();
		expect(vm.getState().items).toEqual([]);
		vm.unmount();
	});

	test("delayed ACK v1 never overwrites newer server v2, and stale contentVersion=1 GET never receives v2 translation", async () => {
		let resolveDelayedAck!: (res: ItemTranslationWriteResult) => void;
		let putCalls = 0;
		const putTranslations = vi.fn(
			async (
				_wlId: number,
				batch: ItemTranslationWriteInput[],
			): Promise<ItemTranslationWriteResult> => {
				putCalls++;
				if (putCalls === 1) {
					return new Promise<ItemTranslationWriteResult>((resolve) => {
						resolveDelayedAck = resolve;
					});
				}
				return {
					updated: batch.map((b) => ({
						id: b.id,
						translationVersion: b.baseTranslationVersion + 1,
					})),
					skipped: [],
					rejected: [],
				};
			},
		);

		const api = {
			fetchWatchlist: vi.fn().mockResolvedValue({ ...wl, translateEnabled: false }),
			fetchMembers: vi.fn().mockResolvedValue([]),
			fetchItems: vi
				.fn()
				// 1. Initial load: contentVersion 1, untranslated
				.mockResolvedValueOnce({ items: [item], next_cursor: null })
				// 2. Cross-tab reload arrives BEFORE local v1 ACK: server already at v2!
				.mockResolvedValueOnce({
					items: [
						{
							...item,
							contentVersion: 1,
							translationVersion: 2,
							translatedText: "Newer tab v2",
							summaryText: "Newer summary v2",
						},
					],
					next_cursor: null,
				})
				// 3. Post edited to contentVersion 2 (untranslated)
				.mockResolvedValueOnce({
					items: [
						{
							...item,
							contentVersion: 2,
							text: "Edited v2 body",
							translationVersion: 0,
							translatedText: null,
							summaryText: null,
						},
					],
					next_cursor: null,
				})
				// 4. Stale GET returning old contentVersion 1 after v2 was translated
				.mockResolvedValueOnce({
					items: [
						{
							...item,
							contentVersion: 1,
							text: "Old v1 body",
							translationVersion: 0,
							translatedText: null,
						},
					],
					next_cursor: null,
				}),
			fetchWatchlistIngestLogs: vi.fn().mockResolvedValue([]),
			deleteMember: vi.fn(),
			deleteItem: vi.fn(),
			deleteWatchlist: vi.fn(),
			updateWatchlist: vi.fn(),
		};

		const vm = createWatchlistDetailVm(api, 3, {
			storage: makeMemoryStorage(true),
			dbScope: "e2e:cross-tab-ack-and-cv",
			userId: "u1",
			fetchSettings: vi.fn().mockResolvedValue({
				email: "a@b.c",
				name: null,
				image: null,
				ingest: { windowHours: 24 },
				ai: { translationPrompt: null, summaryPrompt: null },
			}),
			putTranslations,
			createModel: () => makeAutoTranslatingModel({ prefix: "LOCAL:" }),
			flusherOptions: { debounceMs: 5, maxWaitMs: 20 },
		});

		vm.mount();
		await vm.load();
		await vi.waitFor(() => expect(vm.getState().promptsStatus).toBe("loaded"));

		// Local translation starts PUT (in-flight, delayed)
		await vm.translateItem(item.id);
		await vi.waitFor(() => expect(putCalls).toBe(1));

		// Simulate reload/remount sharing the in-flight flusher while another tab already committed v2
		vm.unmount();
		const vm2 = createWatchlistDetailVm(api, 3, {
			storage: makeMemoryStorage(true),
			dbScope: "e2e:cross-tab-ack-and-cv",
			userId: "u1",
			fetchSettings: vi.fn().mockResolvedValue({
				email: "a@b.c",
				name: null,
				image: null,
				ingest: { windowHours: 24 },
				ai: { translationPrompt: null, summaryPrompt: null },
			}),
			putTranslations,
			createModel: () => makeAutoTranslatingModel({ prefix: "LOCAL:" }),
			flusherOptions: { debounceMs: 5, maxWaitMs: 20 },
		});
		vm2.mount();
		await vm2.load();
		await vi.waitFor(() => expect(vm2.getState().promptsStatus).toBe("loaded"));
		expect(vm2.getState().items[0]).toMatchObject({
			contentVersion: 1,
			translationVersion: 2,
			translatedText: "Newer tab v2",
			summaryText: "Newer summary v2",
		});

		// Delayed v1 ACK arrives after v2 reload — must NOT overwrite v2 text or summary!
		resolveDelayedAck({
			updated: [{ id: item.id, translationVersion: 1 }],
			skipped: [],
			rejected: [],
		});
		await vi.waitFor(() => expect(vm2.getState().flushingCount).toBe(0));
		expect(vm2.getState().items[0]).toMatchObject({
			contentVersion: 1,
			translationVersion: 2,
			translatedText: "Newer tab v2",
			summaryText: "Newer summary v2",
		});

		// Now item advances to contentVersion 2 and gets translated & confirmed at cv=2, tv=1
		await vm2.load({ silent: true });
		await vm2.translateItem(item.id);
		await vi.waitFor(() =>
			expect(vm2.getState().items[0]).toMatchObject({
				contentVersion: 2,
				translationVersion: 1,
				translatedText: "LOCAL:Edited v2 body",
			}),
		);

		// Stale GET with old contentVersion 1 must NOT paste cv=2 translation onto cv=1 text!
		await vm2.load({ silent: true });
		expect(vm2.getState().items[0]).toMatchObject({
			contentVersion: 2,
			text: "Edited v2 body",
			translationVersion: 1,
			translatedText: "LOCAL:Edited v2 body",
		});
		vm2.unmount();
	});

	test("F1/F7: single mounted VM restores authoritative v2 after delayed v1 ACK and blocks same-contentVersion GET downgrade", async () => {
		let resolveDelayedPut!: (res: ItemTranslationWriteResult) => void;
		let putCalls = 0;
		const putTranslations = vi.fn(async (): Promise<ItemTranslationWriteResult> => {
			putCalls++;
			return new Promise<ItemTranslationWriteResult>((resolve) => {
				resolveDelayedPut = resolve;
			});
		});

		const api = {
			fetchWatchlist: vi.fn().mockResolvedValue({ ...wl, translateEnabled: false }),
			fetchMembers: vi.fn().mockResolvedValue([]),
			fetchItems: vi
				.fn()
				// 1. Initial load: cv=1, tv=0
				.mockResolvedValueOnce({ items: [item], next_cursor: null })
				// 2. Same VM reloads while PUT is in-flight: server already at cv=1, tv=2 ("newer")
				.mockResolvedValueOnce({
					items: [
						{
							...item,
							contentVersion: 1,
							translationVersion: 2,
							translatedText: "newer",
							summaryText: "newer-summary",
						},
					],
					next_cursor: null,
				})
				// 3. Subsequent stale GET returns cv=1, tv=1 ("older") -> must NOT downgrade v2!
				.mockResolvedValueOnce({
					items: [
						{
							...item,
							contentVersion: 1,
							translationVersion: 1,
							translatedText: "older",
							summaryText: "older-summary",
						},
					],
					next_cursor: null,
				}),
			fetchWatchlistIngestLogs: vi.fn().mockResolvedValue([]),
			deleteMember: vi.fn(),
			deleteItem: vi.fn(),
			deleteWatchlist: vi.fn(),
			updateWatchlist: vi.fn(),
		};

		const vm = createWatchlistDetailVm(api, 3, {
			storage: makeMemoryStorage(true),
			dbScope: "e2e:f1-f7-same-vm",
			userId: "u1",
			fetchSettings: vi.fn().mockResolvedValue({
				email: "a@b.c",
				name: null,
				image: null,
				ingest: { windowHours: 24 },
				ai: { translationPrompt: null, summaryPrompt: null },
			}),
			putTranslations,
			createModel: () => makeAutoTranslatingModel({ prefix: "LOCAL:" }),
			flusherOptions: { debounceMs: 5, maxWaitMs: 20 },
		});

		vm.mount();
		await vm.load();
		await vi.waitFor(() => expect(vm.getState().promptsStatus).toBe("loaded"));

		// F1: Local translation writes optimistic overlay and PUT hangs in flight (same VM stays mounted!)
		await vm.translateItem(item.id);
		await vi.waitFor(() => expect(putCalls).toBe(1));
		expect(vm.getState().items[0]?.translatedText).toBe("LOCAL:hello world");

		// Server v2 arrives on the SAME mounted VM while local PUT is still pending
		await vm.load({ silent: true });

		// Delayed v1 ACK arrives -> retires local pending overlay and restores authoritative server v2 ("newer")!
		resolveDelayedPut({
			updated: [{ id: item.id, translationVersion: 1 }],
			skipped: [],
			rejected: [],
		});
		await vi.waitFor(() => expect(vm.getState().flushingCount).toBe(0));
		expect(vm.getState().items[0]).toMatchObject({
			contentVersion: 1,
			translationVersion: 2,
			translatedText: "newer",
			summaryText: "newer-summary",
		});

		// F7: Consecutive stale GET (cv=1, tv=1, "older") on the same VM must NOT downgrade v2 ("newer")!
		await vm.load({ silent: true });
		expect(vm.getState().items[0]).toMatchObject({
			contentVersion: 1,
			translationVersion: 2,
			translatedText: "newer",
			summaryText: "newer-summary",
		});
		vm.unmount();
	});
});
