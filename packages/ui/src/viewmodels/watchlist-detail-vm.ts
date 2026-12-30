import type {
	ItemPreview,
	ItemTranslationWriteInput,
	ItemTranslationWriteResult,
	SettingsAiPrompts,
	SettingsDto,
	SourceType,
	TranslationWriteMode,
	XMedia,
	XTweet,
	XUser,
} from "@xray/shared";
import type { LanguageModel } from "ai";

import type { IngestLog, Member, TimelineItem, Watchlist } from "@/api/watchlists";
import {
	extractXStatusId,
	getTweetPresentation,
	referencedPostToTweet,
} from "@/lib/tweet-presentation";
import type { Tweet, TweetEntities, TweetMedia } from "@/lib/tweet-types";
import {
	acquireSharedFlusher,
	type CoordinatorOptions,
	type CoordinatorState,
	createMagpieModel,
	createTranslationCoordinator,
	createTranslationFlusher,
	type FetchLike,
	type FlusherEvent,
	type FlusherOptions,
	flusherScopeKey,
	type FlusherSnapshot,
	isMagpieConfigured,
	type LiveTranslationSnapshot,
	loadMagpieConfig,
	type MagpieConfig,
	type PromptsStatus,
	type StorageLike,
	type TranslatableItem,
	type TranslationCoordinator,
	type TranslationFlusher,
} from "@/translator";

import { createStore, errMsg } from "./store";

export const ITEMS_PAGE_LIMIT = 50;
const PREVIEW_PREFETCH_CONCURRENCY = 3;
const DEFAULT_PREVIEW_TIMEOUT_MS = 4_000;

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
};

export type WatchlistTranslationDeps = {
	storage?: StorageLike | null;
	fetchImpl?: FetchLike;
	dbScope?: string;
	userId?: string;
	fetchSettings?: () => Promise<SettingsDto>;
	putTranslations?: (
		watchlistId: number,
		items: ItemTranslationWriteInput[],
		opts?: { keepalive?: boolean; signal?: AbortSignal },
	) => Promise<ItemTranslationWriteResult>;
	requestPreview?: (watchlistId: number, itemId: number) => Promise<ItemPreview | null>;
	createModel?: (cfg: MagpieConfig) => LanguageModel;
	flusherOptions?: Partial<
		Pick<
			FlusherOptions,
			"batchSize" | "debounceMs" | "maxWaitMs" | "maxRetries" | "backoffMs" | "now"
		>
	>;
	coordinatorOptions?: Partial<
		Pick<
			CoordinatorOptions,
			| "runTimeoutMs"
			| "maxStepsPerRun"
			| "maxBatchItems"
			| "maxBatchChars"
			| "maxConcurrentLeased"
			| "maxRunInputChars"
			| "maxContinuations"
			| "maxNoProgressRuns"
		>
	>;
	previewTimeoutMs?: number;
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
	error: string | null;
	settingsSaving: boolean;
	settingsError: string | null;
	promptsStatus: PromptsStatus;
	translating: boolean;
	translatingIds: ReadonlySet<number>;
	translationCompleted: number;
	translationTotal: number;
	flushingCount: number;
	translateError: string | null;
	itemTranslateErrors: ReadonlyMap<number, string>;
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
		is_verified: fromIncludes?.verified,
	};
}

const tweetCache = new WeakMap<TimelineItem, Tweet | null>();

export function itemToTweet(item: TimelineItem): Tweet | null {
	if (tweetCache.has(item)) return tweetCache.get(item) ?? null;
	const result = convertItemToTweet(item);
	tweetCache.set(item, result);
	return result;
}

function convertItemToTweet(item: TimelineItem): Tweet | null {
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
	if (!quoted_tweet) {
		if (embedRef?.id) referenced_id = embedRef.id;
		else if (retweetRef?.id && !retweetedTarget) referenced_id = retweetRef.id;
	}

	const effectiveUsername = effectiveAuthor.username;
	const primaryMedia =
		mediaFromIncludes(effectiveTweet?.attachments?.media_keys, includesMedia) ??
		mediaFromIncludes(t?.attachments?.media_keys, includesMedia);

	const authoritativeText =
		item.contentVersion > 1 ? item.text : tweetFullText(effectiveTweet) || item.text;

	return {
		id: effectiveId,
		text: authoritativeText,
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
		...(referenced_id ? { referenced_id } : {}),
	};
}

function hasPreviewContent(preview: ItemPreview | null | undefined): boolean {
	return Boolean(
		preview && (preview.title || preview.description || preview.imageUrl || preview.post),
	);
}

/** Detect X posts referencing another tweet whose body is not yet embedded or previewed. */
export function needsReferencedPostPreview(item: TimelineItem): boolean {
	if (item.sourceType !== "x.com" || item.preview != null) return false;
	const tweet = itemToTweet(item);
	if (!tweet || tweet.quoted_tweet) return false;
	if (tweet.referenced_id) return true;
	const presentation = getTweetPresentation(tweet);
	for (const link of presentation.links) {
		const statusId = extractXStatusId(link.url);
		if (statusId && statusId !== tweet.id) return true;
	}
	return false;
}

/** Extract translatable content matching card presentation parity (including contentVersion > 1). */
export function toTranslatableItem(item: TimelineItem): TranslatableItem {
	const hasTranslation = Boolean(item.translatedText?.trim());
	if (item.sourceType === "x.com") {
		const tweet = itemToTweet(item);
		const quoted =
			tweet?.quoted_tweet ??
			(item.preview?.post ? referencedPostToTweet(item.preview.post) : undefined);
		const quotedText = quoted?.text?.trim() || null;
		const quoteKey = quoted?.id || item.preview?.post?.id || null;
		return {
			id: item.id,
			text: tweet?.text ?? item.text,
			quotedText,
			quoteKey,
			hasTranslation,
			contentVersion: item.contentVersion,
			translationVersion: item.translationVersion,
		};
	}
	return {
		id: item.id,
		text: item.text || item.title || "",
		quotedText: null,
		quoteKey: null,
		hasTranslation,
		contentVersion: item.contentVersion,
		translationVersion: item.translationVersion,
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

export function extractMemberAvatars(items: ReadonlyArray<TimelineItem>): {
	byId: Map<number, string>;
	byHandle: Map<string, string>;
} {
	const byId = new Map<number, string>();
	const byHandle = new Map<string, string>();
	for (const item of items) {
		if (item.sourceType !== "x.com") continue;
		const tweet = itemToTweet(item);
		const raw = tweet?.author.profile_image_url;
		if (!raw) continue;
		if (item.memberId != null && !byId.has(item.memberId)) byId.set(item.memberId, raw);
		const handle = tweet.author.username.toLowerCase();
		if (handle && !byHandle.has(handle)) byHandle.set(handle, raw);
	}
	return { byId, byHandle };
}

type PendingOverlay = {
	mutationId: string;
	mode: TranslationWriteMode;
	contentVersion: number;
	translatedText: string | null;
	quotedTranslatedText: string | null;
	summaryText: string | null;
};

type ServerTranslationSnapshot = {
	contentVersion: number;
	translationVersion: number;
	quoteOnly: boolean;
	translatedText: string | null;
	quotedTranslatedText: string | null;
	summaryText: string | null;
};

function isBehindVersion(
	a: { contentVersion: number; translationVersion: number },
	b: { contentVersion: number; translationVersion: number },
): boolean {
	return (
		a.contentVersion < b.contentVersion ||
		(a.contentVersion === b.contentVersion && a.translationVersion < b.translationVersion)
	);
}

type TranslationPatch = {
	quoteOnly: boolean;
	translatedText?: string | null;
	quotedTranslatedText: string | null;
	summaryText?: string | null;
	translationVersion?: number;
};

function applyTranslationPatch(item: TimelineItem, patch: TranslationPatch): TimelineItem {
	return {
		...item,
		...(patch.translationVersion !== undefined
			? { translationVersion: patch.translationVersion }
			: {}),
		...(patch.quoteOnly
			? {}
			: {
					translatedText: patch.translatedText ?? null,
					summaryText: patch.summaryText ?? null,
				}),
		quotedTranslatedText: patch.quotedTranslatedText,
		aiStatus: "succeeded",
		translationError: null,
	};
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T | null> {
	if (timeoutMs <= 0) return promise;
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		return await Promise.race([
			promise,
			new Promise<null>((resolve) => {
				timer = setTimeout(() => resolve(null), timeoutMs);
			}),
		]);
	} catch {
		return null;
	} finally {
		if (timer !== undefined) clearTimeout(timer);
	}
}

export function createWatchlistDetailVm(
	api: WatchlistDetailApi,
	watchlistId: number,
	deps?: WatchlistTranslationDeps,
) {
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
		error: null,
		settingsSaving: false,
		settingsError: null,
		promptsStatus: deps?.fetchSettings ? "loading" : "loaded",
		translating: false,
		translatingIds: new Set<number>(),
		translationCompleted: 0,
		translationTotal: 0,
		flushingCount: 0,
		translateError: null,
		itemTranslateErrors: new Map<number, string>(),
	});

	let logsLoadSeq = 0;
	let loadSeq = 0;
	let settingsMutationSeq = 0;
	let promptsLoadSeq = 0;

	let mounted = false;
	let promptsStatus: PromptsStatus = deps?.fetchSettings ? "loading" : "loaded";
	let prompts: SettingsAiPrompts = { translationPrompt: null, summaryPrompt: null };

	let flusherHandle: { flusher: TranslationFlusher; release: () => void } | null = null;
	let unsubFlusher: (() => void) | null = null;
	let coordinator: TranslationCoordinator | null = null;
	let unsubCoordinator: (() => void) | null = null;

	const pendingOverlays = new Map<number, PendingOverlay>();
	const serverHighWater = new Map<number, ServerTranslationSnapshot>();
	const deletedItemIds = new Set<number>();

	let manualError: string | null = null;
	let flusherError: string | null = null;
	let coordinatorState: CoordinatorState = {
		running: false,
		activeIds: new Set<number>(),
		completedCount: 0,
		totalCount: 0,
		error: null,
		itemErrors: new Map<number, string>(),
	};
	const manualItemErrors = new Map<number, string>();
	const flusherItemErrors = new Map<number, string>();

	const previewTimeoutMs = deps?.previewTimeoutMs ?? DEFAULT_PREVIEW_TIMEOUT_MS;
	const fetchImpl: FetchLike = deps?.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));

	function syncTranslationState(flusherSnap?: FlusherSnapshot) {
		const mergedItemErrors = new Map<number, string>();
		for (const [id, msg] of flusherItemErrors) mergedItemErrors.set(id, msg);
		for (const [id, msg] of coordinatorState.itemErrors) mergedItemErrors.set(id, msg);
		for (const [id, msg] of manualItemErrors) mergedItemErrors.set(id, msg);

		store.setState({
			promptsStatus,
			translating: coordinatorState.running,
			translatingIds: coordinatorState.activeIds,
			translationCompleted: coordinatorState.completedCount,
			translationTotal: coordinatorState.totalCount,
			flushingCount:
				flusherSnap?.pendingCount ?? flusherHandle?.flusher.getSnapshot().pendingCount ?? 0,
			translateError: manualError ?? coordinatorState.error ?? flusherError,
			itemTranslateErrors: mergedItemErrors,
		});
	}

	function recordServerSnapshot(itemId: number, snap: ServerTranslationSnapshot) {
		const prev = serverHighWater.get(itemId);
		if (!prev || !isBehindVersion(snap, prev)) {
			serverHighWater.set(itemId, snap);
		}
	}

	function mergeIncomingItem(incoming: TimelineItem): TimelineItem {
		const existing = store.getState().items.find((it) => it.id === incoming.id);
		if (existing && incoming.contentVersion < existing.contentVersion) {
			return existing;
		}

		const known = serverHighWater.get(incoming.id);
		let base = incoming;
		if (!known || !isBehindVersion(incoming, known)) {
			// Record authoritative server snapshot so later stale GETs or delayed ACKs cannot downgrade it.
			recordServerSnapshot(incoming.id, {
				contentVersion: incoming.contentVersion,
				translationVersion: incoming.translationVersion,
				quoteOnly: false,
				translatedText: incoming.translatedText ?? null,
				quotedTranslatedText: incoming.quotedTranslatedText ?? null,
				summaryText: incoming.summaryText ?? null,
			});
		} else if (
			incoming.contentVersion === known.contentVersion &&
			incoming.translationVersion < known.translationVersion
		) {
			base = applyTranslationPatch(incoming, known);
		}

		const pending = pendingOverlays.get(incoming.id);
		if (!pending) return base;
		if (incoming.contentVersion > pending.contentVersion) {
			pendingOverlays.delete(incoming.id);
			return base;
		}
		if (incoming.contentVersion < pending.contentVersion) {
			return base;
		}
		if (pending.mode === "quote_only") {
			// Preserve optimistic body from an in-flight initial write if incoming is still untranslated.
			const preserveBody = !base.translatedText && pending.translatedText != null;
			return applyTranslationPatch(base, {
				quoteOnly: !preserveBody,
				translatedText: pending.translatedText,
				quotedTranslatedText: pending.quotedTranslatedText,
				summaryText: pending.summaryText,
			});
		}
		return applyTranslationPatch(base, {
			quoteOnly: false,
			translatedText: pending.translatedText,
			quotedTranslatedText: pending.quotedTranslatedText,
			summaryText: pending.summaryText,
		});
	}

	function handleLiveTranslated(snapshot: LiveTranslationSnapshot) {
		if (deletedItemIds.has(snapshot.itemId)) return;
		const curItems = store.getState().items;
		const existing = curItems.find((it) => it.id === snapshot.itemId);
		const prevOverlay = pendingOverlays.get(snapshot.itemId);
		const prevConfirmed = serverHighWater.get(snapshot.itemId);

		const isQuoteOnly = snapshot.mode === "quote_only";
		const resolvedTranslated = isQuoteOnly
			? (existing?.translatedText ??
				prevOverlay?.translatedText ??
				prevConfirmed?.translatedText ??
				null)
			: snapshot.translatedText;
		const resolvedSummary = isQuoteOnly
			? (existing?.summaryText ?? prevOverlay?.summaryText ?? prevConfirmed?.summaryText ?? null)
			: snapshot.summaryText;

		pendingOverlays.set(snapshot.itemId, {
			mutationId: snapshot.mutationId,
			mode: snapshot.mode,
			contentVersion: snapshot.contentVersion,
			translatedText: resolvedTranslated,
			quotedTranslatedText: snapshot.quotedTranslatedText,
			summaryText: resolvedSummary,
		});

		flusherItemErrors.delete(snapshot.itemId);
		manualItemErrors.delete(snapshot.itemId);

		if (existing && existing.contentVersion === snapshot.contentVersion) {
			store.setState({
				items: curItems.map((it) =>
					it.id === snapshot.itemId
						? applyTranslationPatch(it, {
								quoteOnly: isQuoteOnly,
								translatedText: snapshot.translatedText,
								quotedTranslatedText: snapshot.quotedTranslatedText,
								summaryText: snapshot.summaryText,
							})
						: it,
				),
			});
		}
		syncTranslationState();
	}

	function handleFlusherEvent(event: FlusherEvent, snap: FlusherSnapshot) {
		if (event.type === "confirmed") {
			const { itemId, mutationId, translationVersion, record } = event;
			if (deletedItemIds.has(itemId)) {
				syncTranslationState(snap);
				return;
			}
			const curItems = store.getState().items;
			const existingItem = curItems.find((it) => it.id === itemId);
			const activeOverlay = pendingOverlays.get(itemId);
			const prevConfirmed = serverHighWater.get(itemId);

			const isQuoteOnly = record.mode === "quote_only";
			const ackVer = { contentVersion: record.contentVersion, translationVersion };
			const isStaleAck =
				(prevConfirmed !== undefined && isBehindVersion(ackVer, prevConfirmed)) ||
				(existingItem !== undefined && isBehindVersion(ackVer, existingItem));

			const confirmedTranslated = isQuoteOnly
				? (prevConfirmed?.translatedText ?? existingItem?.translatedText ?? null)
				: record.translatedText;
			const confirmedSummary = isQuoteOnly
				? (prevConfirmed?.summaryText ?? existingItem?.summaryText ?? null)
				: record.summaryText;

			if (!isStaleAck) {
				recordServerSnapshot(itemId, {
					contentVersion: record.contentVersion,
					translationVersion,
					quoteOnly: isQuoteOnly && confirmedTranslated === null,
					translatedText: confirmedTranslated,
					quotedTranslatedText: record.quotedTranslatedText,
					summaryText: confirmedSummary,
				});
			}

			const matchedOverlay = activeOverlay?.mutationId === mutationId;
			const overlayMatches = !activeOverlay || matchedOverlay;
			if (matchedOverlay) {
				pendingOverlays.delete(itemId);
			}
			flusherItemErrors.delete(itemId);
			if (flusherItemErrors.size === 0) flusherError = null;

			if (existingItem && existingItem.contentVersion === record.contentVersion) {
				if (!isStaleAck) {
					store.setState({
						items: curItems.map((it) => {
							if (it.id !== itemId) return it;
							const nextVersion = Math.max(it.translationVersion, translationVersion);
							// Preserve a newer optimistic overlay (e.g. re-translate B finished before A ACKed).
							if (!overlayMatches) {
								return { ...it, translationVersion: nextVersion };
							}
							return applyTranslationPatch(it, {
								quoteOnly: isQuoteOnly,
								translationVersion: nextVersion,
								translatedText: record.translatedText,
								quotedTranslatedText: record.quotedTranslatedText,
								summaryText: record.summaryText,
							});
						}),
					});
				} else if (matchedOverlay) {
					// Stale ACK retired the last pending overlay on this VM: restore authoritative server snapshot.
					const authoritative = serverHighWater.get(itemId);
					if (authoritative && authoritative.contentVersion === existingItem.contentVersion) {
						store.setState({
							items: curItems.map((it) =>
								it.id === itemId ? applyTranslationPatch(it, authoritative) : it,
							),
						});
					}
				}
			}
			syncTranslationState(snap);
			return;
		}

		if (event.type === "rejected") {
			if (deletedItemIds.has(event.itemId)) {
				syncTranslationState(snap);
				return;
			}
			const activeOverlay = pendingOverlays.get(event.itemId);
			if (activeOverlay?.mutationId === event.mutationId) {
				pendingOverlays.delete(event.itemId);
			}
			if (event.reason === "conflict") {
				flusherItemErrors.set(
					event.itemId,
					"Post changed in another session — refreshed latest state",
				);
				syncTranslationState(snap);
				if (mounted) void vm.load({ silent: true });
				return;
			}
			flusherItemErrors.set(
				event.itemId,
				event.reason === "parent_failed"
					? "Previous translation failed to save"
					: "Server rejected translation write",
			);
			syncTranslationState(snap);
			return;
		}

		if (event.type === "error") {
			if (event.permanent) {
				flusherError = event.message;
				for (const id of event.itemIds) {
					if (!deletedItemIds.has(id)) flusherItemErrors.set(id, event.message);
				}
			}
			syncTranslationState(snap);
		}
	}

	async function loadPrompts(): Promise<PromptsStatus> {
		if (!deps?.fetchSettings) {
			promptsStatus = "loaded";
			prompts = { translationPrompt: null, summaryPrompt: null };
			syncTranslationState();
			return promptsStatus;
		}
		const seq = ++promptsLoadSeq;
		const capturedStopEpoch = coordinator?.getStopEpoch() ?? 0;
		promptsStatus = "loading";
		syncTranslationState();
		try {
			const s = await deps.fetchSettings();
			if (seq !== promptsLoadSeq) return promptsStatus;
			prompts = {
				translationPrompt: s.ai.translationPrompt ?? null,
				summaryPrompt: s.ai.summaryPrompt ?? null,
			};
			promptsStatus = "loaded";
			syncTranslationState();
			if (mounted && store.getState().wl?.translateEnabled) {
				void maybeAutoTranslate(store.getState().items, capturedStopEpoch);
			}
			return promptsStatus;
		} catch {
			if (seq !== promptsLoadSeq) return promptsStatus;
			promptsStatus = "unavailable";
			syncTranslationState();
			return promptsStatus;
		}
	}

	async function preResolvePreviewsAndEnqueue(
		candidates: TimelineItem[],
		opts: { origin: "auto" | "manual"; priority: boolean; force: boolean; stopEpoch: number },
	) {
		const coord = coordinator;
		if (!coord || candidates.length === 0) return;

		const requestPreview = deps?.requestPreview;
		if (!requestPreview) {
			if (coord.getStopEpoch() !== opts.stopEpoch) return;
			coord.enqueue(candidates.map(toTranslatableItem), {
				origin: opts.origin,
				priority: opts.priority,
				force: opts.force,
			});
			return;
		}

		const queue = [...candidates];
		const workerCount = Math.min(PREVIEW_PREFETCH_CONCURRENCY, queue.length);
		await Promise.all(
			Array.from({ length: workerCount }, async () => {
				while (queue.length > 0) {
					const candidate = queue.shift();
					if (!candidate) break;
					if (!mounted || coordinator !== coord || coord.getStopEpoch() !== opts.stopEpoch) {
						return;
					}
					if (opts.origin === "auto" && !store.getState().wl?.translateEnabled) {
						return;
					}

					const preview = await withTimeout(
						requestPreview(watchlistId, candidate.id),
						previewTimeoutMs,
					);

					if (!mounted || coordinator !== coord || coord.getStopEpoch() !== opts.stopEpoch) {
						return;
					}
					if (opts.origin === "auto" && !store.getState().wl?.translateEnabled) {
						return;
					}

					if (preview && hasPreviewContent(preview)) {
						const cur = store.getState().items;
						if (cur.some((it) => it.id === candidate.id)) {
							store.setState({
								items: cur.map((it) => (it.id === candidate.id ? { ...it, preview } : it)),
							});
						}
					}

					const latest = store.getState().items.find((it) => it.id === candidate.id);
					if (!latest) continue;
					if (!opts.force && latest.translatedText?.trim()) continue;
					coord.enqueue([toTranslatableItem(latest)], {
						origin: opts.origin,
						priority: opts.priority,
						force: opts.force,
					});
				}
			}),
		);
	}

	function dispatchTranslation(
		targets: TimelineItem[],
		opts: {
			origin: "auto" | "manual";
			priority: boolean;
			force: boolean;
			stopEpoch: number;
			awaitPreviews?: boolean;
		},
	): Promise<void> | undefined {
		const coord = coordinator;
		if (!coord || targets.length === 0) return;
		const readyNow: TimelineItem[] = [];
		const needPreview: TimelineItem[] = [];
		for (const it of targets) {
			if (needsReferencedPostPreview(it)) needPreview.push(it);
			else readyNow.push(it);
		}
		if (readyNow.length > 0) {
			coord.enqueue(readyNow.map(toTranslatableItem), {
				origin: opts.origin,
				priority: opts.priority,
				force: opts.force,
			});
		}
		if (needPreview.length > 0) {
			const pending = preResolvePreviewsAndEnqueue(needPreview, opts);
			if (opts.awaitPreviews) return pending;
			void pending;
		}
	}

	function maybeAutoTranslate(items: TimelineItem[], capturedStopEpoch: number) {
		if (!mounted || !coordinator) return;
		if (!store.getState().wl?.translateEnabled) return;
		if (promptsStatus !== "loaded") return;
		if (coordinator.getStopEpoch() !== capturedStopEpoch) return;
		if (!isMagpieConfigured(loadMagpieConfig(deps?.storage))) return;

		const untranslated = items.filter((it) => !it.translatedText?.trim());
		dispatchTranslation(untranslated, {
			origin: "auto",
			priority: false,
			force: false,
			stopEpoch: capturedStopEpoch,
		});
	}

	async function runSingleItemTranslation(itemId: number, force: boolean) {
		if (!(await ensureManualReady(itemId))) return;
		const coord = coordinator;
		if (!coord) return;
		const target = store.getState().items.find((it) => it.id === itemId);
		if (!target) return;
		await dispatchTranslation([target], {
			origin: "manual",
			priority: true,
			force,
			stopEpoch: coord.getStopEpoch(),
			awaitPreviews: true,
		});
	}

	async function ensureManualReady(targetItemId?: number): Promise<boolean> {
		if (!coordinator) return false;
		const cfg = loadMagpieConfig(deps?.storage);
		if (!isMagpieConfigured(cfg)) {
			const msg = "Configure your local Magpie gateway key in Settings to translate posts.";
			if (targetItemId != null) manualItemErrors.set(targetItemId, msg);
			manualError = msg;
			syncTranslationState();
			return false;
		}
		if (promptsStatus !== "loaded") {
			const nextStatus = await loadPrompts();
			if (nextStatus !== "loaded") {
				const msg = "Failed to load translation prompts from Settings. Please retry.";
				if (targetItemId != null) manualItemErrors.set(targetItemId, msg);
				manualError = msg;
				syncTranslationState();
				return false;
			}
		}
		manualError = null;
		flusherError = null;
		if (targetItemId != null) {
			manualItemErrors.delete(targetItemId);
			flusherItemErrors.delete(targetItemId);
		}
		syncTranslationState();
		return true;
	}

	const vm = {
		...store,
		mount() {
			const putTranslations = deps?.putTranslations;
			if (mounted || !putTranslations || !Number.isInteger(watchlistId) || watchlistId <= 0) {
				return;
			}
			mounted = true;
			const dbScope = deps.dbScope ?? "hosted";
			const userId = deps.userId ?? "anonymous";
			const scopeKey = flusherScopeKey(dbScope, userId, watchlistId);
			flusherHandle = acquireSharedFlusher(scopeKey, () =>
				createTranslationFlusher({
					putBatch: (items, opts) => putTranslations(watchlistId, items, opts),
					storage: deps.storage,
					dbScope,
					userId,
					watchlistId,
					...deps.flusherOptions,
				}),
			);
			unsubFlusher = flusherHandle.flusher.subscribe(handleFlusherEvent);

			coordinator = createTranslationCoordinator({
				flusher: flusherHandle.flusher,
				createModel: () => {
					const cfg = loadMagpieConfig(deps.storage);
					if (!isMagpieConfigured(cfg)) {
						throw new Error(
							"Configure your local Magpie gateway key in Settings to translate posts.",
						);
					}
					return deps.createModel ? deps.createModel(cfg) : createMagpieModel(cfg, { fetchImpl });
				},
				getPrompts: () => ({ status: promptsStatus, prompts }),
				getItemOrder: (itemId) => {
					const idx = store.getState().items.findIndex((it) => it.id === itemId);
					return idx >= 0 ? idx : Number.MAX_SAFE_INTEGER;
				},
				onTranslated: handleLiveTranslated,
				...deps.coordinatorOptions,
			});
			unsubCoordinator = coordinator.subscribe((state) => {
				coordinatorState = state;
				syncTranslationState();
			});
			coordinatorState = coordinator.getState();

			flusherHandle.flusher.recoverPendingOnce();
			syncTranslationState(flusherHandle.flusher.getSnapshot());
			void loadPrompts();
		},
		unmount() {
			if (!mounted) return;
			mounted = false;
			unsubCoordinator?.();
			unsubCoordinator = null;
			coordinator?.dispose();
			coordinator = null;
			unsubFlusher?.();
			unsubFlusher = null;
			flusherHandle?.release();
			flusherHandle = null;
		},
		flushKeepalive() {
			flusherHandle?.flusher.flushKeepalive();
		},
		setActiveTab(tab: "members" | "posts") {
			store.setState({ activeTab: tab });
		},
		setSourceFilter(filter: SourceFilterValue) {
			void coordinator?.cancel({ flushMode: "normal" });
			store.setState({ sourceFilter: filter, items: [], nextCursor: null });
			// Reload items when filter changes (View stays free of orchestration).
			void vm.load();
		},
		setTimeRange(range: TimeRangeValue) {
			void coordinator?.cancel({ flushMode: "normal" });
			store.setState({ timeRange: range, items: [], nextCursor: null });
			void vm.load();
		},
		resetFilters() {
			void coordinator?.cancel({ flushMode: "normal" });
			store.setState({ sourceFilter: "all", timeRange: "all", items: [], nextCursor: null });
			void vm.load();
		},
		async load(opts?: { silent?: boolean }) {
			const seq = ++loadSeq;
			const capturedStopEpoch = coordinator?.getStopEpoch() ?? 0;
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
				const merged = it.items.filter((row) => !deletedItemIds.has(row.id)).map(mergeIncomingItem);
				store.setState({
					wl: w,
					members: m,
					items: merged,
					nextCursor: it.next_cursor,
					loading: false,
				});
				void vm.loadLogs();
				maybeAutoTranslate(merged, capturedStopEpoch);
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
		async setTranslateEnabled(enabled: boolean) {
			const curWl = store.getState().wl;
			if (!curWl) return false;
			const id = store.getState().watchlistId;
			const seq = ++settingsMutationSeq;
			const prev = curWl.translateEnabled;
			store.setState({
				wl: { ...curWl, translateEnabled: enabled },
				settingsSaving: true,
				settingsError: null,
			});
			if (!enabled) {
				coordinator?.cancelAutoItems();
			}
			try {
				const updated = await api.updateWatchlist(id, { translateEnabled: enabled });
				if (seq !== settingsMutationSeq) return false;
				store.setState({ wl: updated, settingsSaving: false, settingsError: null });
				if (enabled) {
					maybeAutoTranslate(store.getState().items, coordinator?.getStopEpoch() ?? 0);
				}
				return true;
			} catch (e) {
				if (seq !== settingsMutationSeq) return false;
				const latestWl = store.getState().wl;
				store.setState({
					wl: latestWl ? { ...latestWl, translateEnabled: prev } : null,
					settingsSaving: false,
					settingsError: errMsg(e),
				});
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
		onItemPreview(itemId: number, preview: ItemPreview) {
			const { items, wl } = store.getState();
			let updatedItem: TimelineItem | undefined;
			const nextItems = items.map((it) => {
				if (it.id !== itemId) return it;
				updatedItem = { ...it, preview };
				return updatedItem;
			});
			store.setState({ items: nextItems });

			const quotedText = preview.post?.text?.trim();
			if (!updatedItem || !quotedText || !coordinator) return;
			const quoteKey = preview.post?.id || preview.url || "ref";

			if (coordinator.getState().activeIds.has(itemId)) {
				coordinator.updateItemQuote(itemId, quotedText, quoteKey);
				return;
			}

			if (
				updatedItem.translatedText?.trim() &&
				!updatedItem.quotedTranslatedText?.trim() &&
				wl?.translateEnabled &&
				promptsStatus === "loaded" &&
				isMagpieConfigured(loadMagpieConfig(deps?.storage))
			) {
				const dependsOnMutationId =
					flusherHandle?.flusher.getLatestMutationId(itemId) ??
					pendingOverlays.get(itemId)?.mutationId ??
					null;
				coordinator.enqueueQuoteSupplement({
					item: toTranslatableItem(updatedItem),
					quoteKey,
					quotedText,
					dependsOnMutationId,
				});
			}
		},
		async translateAll() {
			if (!(await ensureManualReady())) return;
			const coord = coordinator;
			if (!coord) return;
			const untranslated = store.getState().items.filter((it) => !it.translatedText?.trim());
			dispatchTranslation(untranslated, {
				origin: "manual",
				priority: true,
				force: false,
				stopEpoch: coord.getStopEpoch(),
			});
		},
		async stopTranslate() {
			await coordinator?.cancel({ flushMode: "normal" });
		},
		async translateItem(itemId: number) {
			await runSingleItemTranslation(itemId, false);
		},
		async retranslateItem(itemId: number) {
			await runSingleItemTranslation(itemId, true);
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
			const capturedStopEpoch = coordinator?.getStopEpoch() ?? 0;
			store.setState({ loadingMore: true, error: null });
			try {
				const itemOpts = buildItemOpts(sourceFilter, timeRange, nextCursor);
				const it = await api.fetchItems(id, itemOpts);
				if (seq !== loadSeq) return;
				const mergedNew = it.items
					.filter((row) => !deletedItemIds.has(row.id))
					.map(mergeIncomingItem);
				const existingIds = new Set(store.getState().items.map((row) => row.id));
				const uniqueNew = mergedNew.filter((row) => !existingIds.has(row.id));
				store.setState({
					items: [...store.getState().items, ...uniqueNew],
					nextCursor: it.next_cursor,
					loadingMore: false,
				});
				maybeAutoTranslate(uniqueNew, capturedStopEpoch);
			} catch (e) {
				if (seq !== loadSeq) return;
				store.setState({ error: errMsg(e), loadingMore: false });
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
				deletedItemIds.add(itemId);
				coordinator?.removeItem(itemId);
				pendingOverlays.delete(itemId);
				serverHighWater.delete(itemId);
				flusherItemErrors.delete(itemId);
				manualItemErrors.delete(itemId);
				await onBeforeRemove?.();
				store.setState({
					items: store.getState().items.filter((it) => it.id !== itemId),
				});
				syncTranslationState();
				return true;
			} catch (e) {
				store.setState({ error: errMsg(e) });
				return false;
			}
		},
	};

	return vm;
}
