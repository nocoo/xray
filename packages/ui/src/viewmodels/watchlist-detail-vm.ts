import type { ItemPreview, SourceType, XMedia, XTweet, XUser } from "@xray/shared";

import type { TranslateResult } from "@/api/ai";
import type { IngestLog, Member, TimelineItem, Watchlist } from "@/api/watchlists";
import type { Tweet, TweetEntities, TweetMedia } from "@/lib/tweet-types";

import { createStore, errMsg } from "./store";

export const ITEMS_PAGE_LIMIT = 50;

export type SourceFilterValue = "all" | SourceType;
export type TimeRangeValue = "all" | "1d" | "7d" | "30d";

const TIME_RANGE_DAYS: Record<TimeRangeValue, number | undefined> = {
	all: undefined,
	"1d": 1,
	"7d": 7,
	"30d": 30,
};

export function timeRangeToDays(range: TimeRangeValue): number | undefined {
	return TIME_RANGE_DAYS[range];
}

function buildItemOpts(
	sourceFilter: SourceFilterValue,
	timeRange: TimeRangeValue,
	cursor?: string,
) {
	const days = timeRangeToDays(timeRange);
	return {
		limit: ITEMS_PAGE_LIMIT,
		...(sourceFilter !== "all" ? { source_type: sourceFilter as SourceType } : {}),
		...(days !== undefined ? { days } : {}),
		...(cursor ? { cursor } : {}),
	};
}

function itemNeedsTranslate(item: TimelineItem): boolean {
	return (
		item.aiStatus === "not_requested" || item.aiStatus === "failed" || item.aiStatus === "pending"
	);
}

export type WatchlistDetailApi = {
	fetchWatchlist: (id: number) => Promise<Watchlist>;
	fetchMembers: (id: number) => Promise<Member[]>;
	fetchItems: (
		id: number,
		opts?: { source_type?: SourceType; limit?: number; cursor?: string; days?: number },
	) => Promise<{ items: TimelineItem[]; next_cursor: string | null }>;
	fetchWatchlistIngestLogs: (id: number, limit?: number) => Promise<IngestLog[]>;
	deleteMember: (watchlistId: number, memberId: number) => Promise<unknown>;
	deleteItem: (itemId: number) => Promise<unknown>;
	deleteWatchlist: (id: number) => Promise<unknown>;
	updateWatchlist: (
		id: number,
		input: Partial<{
			name: string;
			description: string | null;
			icon: string;
			translateEnabled: boolean;
		}>,
	) => Promise<Watchlist>;
	translateWatchlist: (
		watchlistId: number,
		body?: { limit?: number; item_ids?: number[] },
	) => Promise<TranslateResult>;
};

export type WatchlistDetailState = {
	watchlistId: number;
	activeTab: "members" | "posts";
	sourceFilter: SourceFilterValue;
	timeRange: TimeRangeValue;
	wl: Watchlist | null;
	members: Member[];
	items: TimelineItem[];
	nextCursor: string | null;
	logs: IngestLog[];
	logsLoading: boolean;
	logsError: string | null;
	loading: boolean;
	loadingMore: boolean;
	translating: boolean;
	error: string | null;
	settingsSaving: boolean;
	settingsError: string | null;
};

type PayloadTweet = Partial<XTweet> & { note_tweet?: { text?: unknown } };
type PayloadMedia = Partial<Omit<XMedia, "type">> & { type?: string };
type PayloadUser = Partial<XUser>;

const RT_PREFIX_HANDLE_RE = /^RT\s+@([A-Za-z0-9_]{1,15}):/i;

function tweetFullText(t: PayloadTweet | undefined): string | undefined {
	const note = typeof t?.note_tweet?.text === "string" && t.note_tweet.text.trim();
	if (note) return note;
	return typeof t?.text === "string" && t.text ? t.text : undefined;
}

/** Prefer post `created_at` (RFC3339); never fall back to ingest/collection time here. */
function postCreatedAtIso(item: TimelineItem, tweetCreatedAt?: string): string {
	if (typeof tweetCreatedAt === "string" && Number.isFinite(Date.parse(tweetCreatedAt))) {
		return new Date(tweetCreatedAt).toISOString();
	}
	// API column createdAtMs is the post timestamp written at ingest (not ingestedAtMs).
	if (Number.isFinite(item.createdAtMs) && item.createdAtMs > 0) {
		return new Date(item.createdAtMs).toISOString();
	}
	return new Date(0).toISOString();
}

function mapMediaType(t: string | undefined): TweetMedia["type"] | null {
	if (t === "photo" || t === "PHOTO") return "PHOTO";
	if (t === "video" || t === "VIDEO") return "VIDEO";
	if (t === "animated_gif" || t === "GIF" || t === "gif") return "GIF";
	return null;
}

function posInt(v: unknown): number | undefined {
	return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : undefined;
}

function mediaFromIncludes(
	keys: string[] | undefined,
	includesMedia: PayloadMedia[] | undefined,
): TweetMedia[] | undefined {
	if (!keys?.length || !includesMedia?.length) return undefined;
	const byKey = new Map<string, PayloadMedia>();
	for (const m of includesMedia) {
		if (m.media_key) byKey.set(m.media_key, m);
	}
	const out: TweetMedia[] = [];
	for (const key of keys) {
		const m = byKey.get(key);
		if (!m) continue;
		const type = mapMediaType(m.type);
		if (!type) continue;
		const url = typeof m.url === "string" && m.url ? m.url : undefined;
		const thumbnailUrl =
			typeof m.preview_image_url === "string" && m.preview_image_url
				? m.preview_image_url
				: undefined;
		if (type === "PHOTO" ? !url : !url && !thumbnailUrl) continue;
		const width = posInt(m.width);
		const height = posInt(m.height);
		const row: TweetMedia = {
			id: key,
			type,
			...(url && { url }),
			...(thumbnailUrl && { thumbnail_url: thumbnailUrl }),
			...(width !== undefined && { width }),
			...(height !== undefined && { height }),
		};
		out.push(row);
	}
	return out.length ? out : undefined;
}

function entitiesFromTweet(t: PayloadTweet | undefined): TweetEntities | undefined {
	const raw = t?.entities;
	if (!raw) return undefined;
	const urls = (raw.urls ?? [])
		.filter((u) => typeof u.url === "string" && u.url.trim().length > 0)
		.map((u) => ({
			url: u.url.trim(),
			...(typeof u.expanded_url === "string" && u.expanded_url.trim()
				? { expanded_url: u.expanded_url.trim() }
				: {}),
			...(typeof u.display_url === "string" && u.display_url.trim()
				? { display_url: u.display_url.trim() }
				: {}),
		}));
	const hashtags = (raw.hashtags ?? [])
		.map((h) => h.tag?.trim())
		.filter((tag): tag is string => Boolean(tag));
	const mentioned_users = (raw.mentions ?? [])
		.map((m) => m.username?.trim().replace(/^@/, ""))
		.filter((user): user is string => Boolean(user));
	if (!urls.length && !hashtags.length && !mentioned_users.length) return undefined;
	return { urls, hashtags, mentioned_users };
}

function metricsFromTweet(t: PayloadTweet | undefined): Tweet["metrics"] {
	const pm = t?.public_metrics;
	return {
		retweet_count: pm?.retweet_count ?? 0,
		like_count: pm?.like_count ?? 0,
		reply_count: pm?.reply_count ?? 0,
		quote_count: pm?.quote_count ?? 0,
		view_count: pm?.impression_count ?? 0,
		bookmark_count: pm?.bookmark_count ?? 0,
	};
}

function resolveAuthor(
	authorId: string | undefined,
	users: PayloadUser[],
	payloadAuthor:
		{ id?: string; username?: string; display_name?: string; avatar_url?: string } | undefined,
	item: TimelineItem,
): Tweet["author"] {
	const fromIncludes = authorId ? users.find((u) => u.id === authorId) : undefined;
	const username =
		fromIncludes?.username || payloadAuthor?.username || item.authorUsername || "unknown";
	const displayName = fromIncludes?.name || payloadAuthor?.display_name || username;
	const avatar = fromIncludes?.profile_image_url || payloadAuthor?.avatar_url;
	return {
		id: authorId || fromIncludes?.id || username,
		username,
		name: displayName,
		profile_image_url: avatar,
		followers_count: fromIncludes?.public_metrics?.followers_count,
		is_verified: fromIncludes?.verified,
	};
}

export function itemToTweet(item: TimelineItem): Tweet | null {
	if (item.sourceType !== "x.com") return null;
	const payload = item.payload as {
		body?: {
			tweet?: PayloadTweet;
			includes?: {
				users?: PayloadUser[];
				media?: PayloadMedia[];
				tweets?: PayloadTweet[];
			};
		};
		author?: { id?: string; username?: string; display_name?: string; avatar_url?: string };
		meta?: { is_retweet?: unknown; retweeted_by?: unknown };
	} | null;
	const t = payload?.body?.tweet;
	const users = payload?.body?.includes?.users ?? [];
	const includesMedia = payload?.body?.includes?.media ?? [];
	const includesTweets = payload?.body?.includes?.tweets ?? [];
	const authorId = t?.author_id || payload?.author?.id;
	const author = resolveAuthor(authorId, users, payload?.author, item);
	const username = author.username;
	const id = (typeof t?.id === "string" && t.id) || item.externalId;
	const refs = t?.referenced_tweets ?? [];
	const metaRtBy =
		typeof payload?.meta?.retweeted_by === "string" && payload.meta.retweeted_by.trim()
			? payload.meta.retweeted_by.trim().replace(/^@/, "").toLowerCase()
			: undefined;
	const retweetRef = refs.find((r) => r.type === "retweeted" && r.id);
	const retweetedTarget = retweetRef?.id
		? includesTweets.find((x) => x.id === retweetRef.id)
		: undefined;
	const is_retweet = Boolean(retweetRef) || payload?.meta?.is_retweet === true || Boolean(metaRtBy);

	// Unwrap retweets whose original tweet already sits in includes.tweets (recovers full text + media).
	let effectiveTweet = t;
	let effectiveAuthor = author;
	let effectiveId = id;
	let retweeted_by = metaRtBy;
	if (retweetedTarget) {
		retweeted_by = metaRtBy || (username !== "unknown" ? username.toLowerCase() : undefined);
		const rtHandleFallback =
			typeof t?.text === "string" ? (RT_PREFIX_HANDLE_RE.exec(t.text)?.[1] ?? null) : null;
		effectiveAuthor = resolveAuthor(retweetedTarget.author_id, users, undefined, {
			...item,
			authorUsername: rtHandleFallback,
		});
		effectiveTweet = retweetedTarget;
		effectiveId = retweetedTarget.id || retweetRef?.id || id;
	}

	const activeRefs = effectiveTweet?.referenced_tweets ?? refs;
	const is_quote = activeRefs.some((r) => r.type === "quoted");
	const replyRef = activeRefs.find((r) => r.type === "replied_to");
	const is_reply = Boolean(replyRef);

	let quoted_tweet: Tweet | undefined;
	const quotedRef = activeRefs.find((r) => r.type === "quoted" && r.id);
	const replyEmbedRef = activeRefs.find((r) => r.type === "replied_to" && r.id);
	const embedRef = quotedRef ?? replyEmbedRef;
	if (embedRef?.id) {
		const qt = includesTweets.find((x) => x.id === embedRef.id);
		if (qt) {
			// Isolate from parent item author so missing quote user stays "unknown".
			const qAuthor = resolveAuthor(qt.author_id, users, undefined, {
				...item,
				authorUsername: null,
			});
			// Only use the quoted tweet's own created_at — never fabricate from parent post.
			const qCreated =
				typeof qt.created_at === "string" && Number.isFinite(Date.parse(qt.created_at))
					? new Date(qt.created_at).toISOString()
					: "";
			quoted_tweet = {
				id: qt.id || embedRef.id,
				text: tweetFullText(qt) ?? (typeof qt.text === "string" ? qt.text : ""),
				author: qAuthor,
				created_at: qCreated,
				url:
					qAuthor.username !== "unknown"
						? `https://x.com/${qAuthor.username}/status/${qt.id || embedRef.id}`
						: `https://x.com/i/status/${qt.id || embedRef.id}`,
				metrics: metricsFromTweet(qt),
				is_retweet: false,
				is_quote: false,
				is_reply: false,
				entities: entitiesFromTweet(qt),
				media: mediaFromIncludes(qt.attachments?.media_keys, includesMedia),
			};
		}
	}

	let referenced_id: string | undefined;
	let referenced_relation: Tweet["referenced_relation"];
	if (!quoted_tweet) {
		if (embedRef?.id) {
			referenced_id = embedRef.id;
			referenced_relation = quotedRef ? "quoted" : "replied_to";
		} else if (retweetRef?.id && !retweetedTarget) {
			referenced_id = retweetRef.id;
			referenced_relation = "retweeted";
		}
	}

	const effectiveUsername = effectiveAuthor.username;
	const primaryMedia =
		mediaFromIncludes(effectiveTweet?.attachments?.media_keys, includesMedia) ??
		mediaFromIncludes(t?.attachments?.media_keys, includesMedia);

	return {
		id: effectiveId,
		text: tweetFullText(effectiveTweet) || item.text,
		author: effectiveAuthor,
		// Relative UI time = now − post time (payload tweet.created_at / createdAtMs).
		created_at: postCreatedAtIso(item, effectiveTweet?.created_at ?? t?.created_at),
		url:
			effectiveUsername !== "unknown"
				? `https://x.com/${effectiveUsername}/status/${effectiveId}`
				: `https://x.com/i/status/${effectiveId}`,
		metrics: metricsFromTweet(effectiveTweet),
		is_retweet,
		is_quote,
		is_reply,
		retweeted_by,
		lang: typeof effectiveTweet?.lang === "string" ? effectiveTweet.lang : undefined,
		entities: entitiesFromTweet(effectiveTweet) ?? entitiesFromTweet(t),
		media: primaryMedia,
		quoted_tweet,
		reply_to_id: replyRef?.id,
		...(referenced_id ? { referenced_id, referenced_relation } : {}),
	};
}

export function filterMembers(
	members: Member[],
	sourceFilter: SourceFilterValue,
	query = "",
): Member[] {
	const needle = query.trim().toLocaleLowerCase();
	return members.filter((m) => {
		if (sourceFilter !== "all" && m.sourceType !== sourceFilter) return false;
		if (!needle) return true;
		return [m.handle, m.displayName ?? "", m.note ?? "", ...m.tags.map((t) => t.name)]
			.join(" ")
			.toLocaleLowerCase()
			.includes(needle);
	});
}

export function sourceCounts(items: ReadonlyArray<{ sourceType: SourceType }>) {
	const all = items.length;
	const x = items.filter((p) => p.sourceType === "x.com").length;
	const custom = items.filter((p) => p.sourceType === "custom").length;
	return { all, "x.com": x, custom } as const;
}

export function createWatchlistDetailVm(api: WatchlistDetailApi, watchlistId: number) {
	const store = createStore<WatchlistDetailState>({
		watchlistId,
		activeTab: "posts",
		sourceFilter: "all",
		timeRange: "all",
		wl: null,
		members: [],
		items: [],
		nextCursor: null,
		logs: [],
		logsLoading: false,
		logsError: null,
		loading: false,
		loadingMore: false,
		translating: false,
		error: null,
		settingsSaving: false,
		settingsError: null,
	});

	/** Monotonic token so late translate failures only roll back their own optimistic flip. */
	let translateMutationSeq = 0;
	/** Monotonic token so late loadLogs responses cannot clobber fresher results. */
	let logsLoadSeq = 0;
	let loadSeq = 0;

	const vm = {
		...store,
		setActiveTab(tab: "members" | "posts") {
			store.setState({ activeTab: tab });
		},
		setSourceFilter(filter: SourceFilterValue) {
			store.setState({ sourceFilter: filter, items: [], nextCursor: null });
			// Reload items when filter changes (View stays free of orchestration).
			void vm.load();
		},
		setTimeRange(range: TimeRangeValue) {
			store.setState({ timeRange: range, items: [], nextCursor: null });
			void vm.load();
		},
		resetFilters() {
			store.setState({ sourceFilter: "all", timeRange: "all", items: [], nextCursor: null });
			void vm.load();
		},
		async load(opts?: { silent?: boolean }) {
			const seq = ++loadSeq;
			const id = store.getState().watchlistId;
			if (!Number.isInteger(id) || id <= 0) {
				store.setState({ error: "invalid watchlist", loading: false });
				return;
			}
			if (!opts?.silent) store.setState({ loading: true });
			store.setState({ error: null, loadingMore: false });
			try {
				const { sourceFilter, timeRange } = store.getState();
				const itemOpts = buildItemOpts(sourceFilter, timeRange);
				// Core data only — logs go through sequenced loadLogs so a logs outage
				// cannot wipe a successful watchlist/members/items load.
				const [w, m, it] = await Promise.all([
					api.fetchWatchlist(id),
					api.fetchMembers(id),
					api.fetchItems(id, itemOpts),
				]);
				if (seq !== loadSeq) return;
				store.setState({
					wl: w,
					members: m,
					items: it.items,
					nextCursor: it.next_cursor,
					loading: false,
				});
				void vm.loadLogs();
				if (!opts?.silent && w.translateEnabled && it.items.some(itemNeedsTranslate)) {
					void vm.translate();
				}
			} catch (e) {
				if (seq !== loadSeq) return;
				store.setState({ error: errMsg(e), loading: false });
			}
		},
		async loadLogs() {
			const id = store.getState().watchlistId;
			if (!Number.isInteger(id) || id <= 0) return;
			const seq = ++logsLoadSeq;
			store.setState({ logsLoading: true, logsError: null });
			try {
				const logRows = await api.fetchWatchlistIngestLogs(id, 30);
				if (seq !== logsLoadSeq) return;
				store.setState({ logs: logRows, logsLoading: false, logsError: null });
			} catch (e) {
				if (seq !== logsLoadSeq) return;
				store.setState({ logsLoading: false, logsError: errMsg(e) });
			}
		},
		async setTranslateEnabled(enabled: boolean) {
			const id = store.getState().watchlistId;
			const prev = store.getState().wl;
			if (!prev) return;
			const seq = ++translateMutationSeq;
			const prevEnabled = prev.translateEnabled;
			store.setState({
				settingsSaving: true,
				settingsError: null,
				wl: { ...prev, translateEnabled: enabled },
			});
			try {
				const w = await api.updateWatchlist(id, { translateEnabled: enabled });
				if (seq !== translateMutationSeq) return;
				store.setState({ wl: w, settingsSaving: false });
				if (enabled && store.getState().items.some(itemNeedsTranslate)) {
					void vm.translate();
				}
			} catch (e) {
				if (seq !== translateMutationSeq) return;
				const current = store.getState().wl;
				store.setState({
					// Roll back only the toggled field so concurrent reloads keep fresher name/counts.
					wl: current ? { ...current, translateEnabled: prevEnabled } : current,
					settingsSaving: false,
					settingsError: errMsg(e),
				});
			}
		},
		async updateDetails(input: { name: string; description: string | null; icon: string }) {
			const id = store.getState().watchlistId;
			if (!store.getState().wl) return false;
			store.setState({ settingsSaving: true, settingsError: null });
			try {
				const w = await api.updateWatchlist(id, input);
				store.setState({ wl: w, settingsSaving: false });
				return true;
			} catch (e) {
				store.setState({ settingsSaving: false, settingsError: errMsg(e) });
				return false;
			}
		},
		async deleteCurrentWatchlist() {
			const id = store.getState().watchlistId;
			store.setState({ settingsSaving: true, settingsError: null });
			try {
				await api.deleteWatchlist(id);
				store.setState({ settingsSaving: false });
				return true;
			} catch (e) {
				store.setState({ settingsSaving: false, settingsError: errMsg(e) });
				return false;
			}
		},
		onItemTranslated(
			itemId: number,
			patch: {
				translatedText: string;
				quotedTranslatedText?: string | null;
				summaryText?: string | null;
			},
		) {
			const { items } = store.getState();
			store.setState({
				items: items.map((it) =>
					it.id === itemId
						? {
								...it,
								translatedText: patch.translatedText,
								quotedTranslatedText: patch.quotedTranslatedText ?? it.quotedTranslatedText,
								summaryText: patch.summaryText ?? null,
							}
						: it,
				),
			});
		},
		onItemPreview(itemId: number, preview: ItemPreview) {
			const { items } = store.getState();
			store.setState({
				items: items.map((it) => (it.id === itemId ? { ...it, preview } : it)),
			});
		},
		async loadMore() {
			const {
				nextCursor,
				loadingMore,
				loading,
				sourceFilter,
				timeRange,
				watchlistId: id,
			} = store.getState();
			if (!nextCursor || loadingMore || loading) return;
			const seq = loadSeq;
			store.setState({ loadingMore: true, error: null });
			try {
				const itemOpts = buildItemOpts(sourceFilter, timeRange, nextCursor);
				const it = await api.fetchItems(id, itemOpts);
				if (seq !== loadSeq) return;
				store.setState({
					items: [...store.getState().items, ...it.items],
					nextCursor: it.next_cursor,
					loadingMore: false,
				});
			} catch (e) {
				if (seq !== loadSeq) return;
				store.setState({ error: errMsg(e), loadingMore: false });
			}
		},
		async translate() {
			if (store.getState().translating) return;
			const id = store.getState().watchlistId;
			store.setState({ translating: true, error: null });
			try {
				const r = await api.translateWatchlist(id, { limit: 20 });
				await vm.load({ silent: true });
				if (r.timed_out) store.setState({ error: "Translate timed out (partial results applied)" });
			} catch (e) {
				store.setState({ error: errMsg(e) });
			} finally {
				store.setState({ translating: false });
			}
		},
		async removeMember(memberId: number) {
			const id = store.getState().watchlistId;
			try {
				await api.deleteMember(id, memberId);
				await vm.load();
			} catch (e) {
				store.setState({ error: errMsg(e) });
			}
		},
		async removeItem(itemId: number, onBeforeRemove?: () => Promise<void> | void) {
			try {
				await api.deleteItem(itemId);
				await onBeforeRemove?.();
				store.setState({
					items: store.getState().items.filter((it) => it.id !== itemId),
				});
				return true;
			} catch (e) {
				store.setState({ error: errMsg(e) });
				return false;
			}
		},
	};

	return vm;
}

export type WatchlistDetailVm = ReturnType<typeof createWatchlistDetailVm>;
