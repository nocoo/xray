import {
	isRecord,
	type ItemDto,
	type ItemPreview,
	type ItemPreviewKind,
	normalizeHandle,
	type ReferencedPostPreview,
	type ReferencedPostRelation,
} from "@xray/shared";

import { type ExternalEnv, externalFetch } from "./external.js";
import { publicPreviewUrl } from "./link-preview-url.js";
import { fetchLinkPreview } from "./link-preview.js";

const TWEET_ID_RE = /^\d{1,30}$/;
const X_HANDLE_RE = /^[a-z0-9_]{1,15}$/;
const X_MEDIA_PATH_RE = /\/(?:photo|video)\/\d+\/?$/i;
const X_STATUS_PATH_RE = /^\/([A-Za-z0-9_]{1,15}|i\/web)\/status\/(\d{1,30})\/?$/i;
const X_ARTICLE_URL_RE = /https?:\/\/(?:x|twitter)\.com\/(?:i\/)?article\/\d+/i;
const FX_TIMEOUT_MS = 6_000;

export function unavailableItemPreview(url: string, kind: ItemPreviewKind = "link"): ItemPreview {
	return { kind, url, title: null, description: null, imageUrl: null, siteName: null };
}

export function hasItemPreviewContent(preview: ItemPreview | null | undefined): boolean {
	return Boolean(
		preview && (preview.title || preview.description || preview.imageUrl || preview.post),
	);
}

function publicUrl(raw: unknown): string | null {
	return typeof raw === "string" ? (publicPreviewUrl(raw)?.href ?? null) : null;
}

function cleanStr(raw: unknown, maxLen: number, multiline = false): string | null {
	if (typeof raw !== "string") return null;
	const normalized = multiline ? raw.replace(/\r\n/g, "\n") : raw.replace(/\s+/g, " ");
	const cleaned = normalized.trim().slice(0, maxLen);
	return cleaned || null;
}

function cleanDomain(raw: unknown): string | null {
	if (typeof raw !== "string") return null;
	const cleaned = raw
		.trim()
		.replace(/^https?:\/\//i, "")
		.replace(/^(www|mobile)\./i, "")
		.replace(/\/.*$/, "")
		.toLowerCase();
	return cleaned || null;
}

function normalizedHost(hostname: string): string {
	return hostname.replace(/^(www|mobile)\./i, "").toLowerCase();
}

function isXHost(hostname: string): boolean {
	const h = normalizedHost(hostname);
	return (
		h === "x.com" ||
		h === "twitter.com" ||
		h === "t.co" ||
		h === "pic.twitter.com" ||
		h === "pic.x.com"
	);
}

function extractTweetHandle(item: ItemDto): string | null {
	const payload = item.payload as {
		author?: { username?: unknown };
		body?: {
			tweet?: { author_id?: unknown };
			includes?: { users?: Array<{ id?: unknown; username?: unknown }> };
		};
	} | null;
	const users = Array.isArray(payload?.body?.includes?.users) ? payload.body.includes.users : [];
	const aid =
		typeof payload?.body?.tweet?.author_id === "string" ? payload.body.tweet.author_id : null;
	const fromUsers = aid ? users.find((u) => u?.id === aid)?.username : undefined;
	const candidate =
		(typeof fromUsers === "string" ? fromUsers : null) ??
		(typeof payload?.author?.username === "string" ? payload.author.username : null) ??
		item.authorUsername;
	if (!candidate) return null;
	const clean = normalizeHandle(candidate);
	return X_HANDLE_RE.test(clean) ? clean : null;
}

function extractTweetId(item: ItemDto): string | null {
	const payload = item.payload as { body?: { tweet?: { id?: unknown } } } | null;
	const raw =
		(typeof payload?.body?.tweet?.id === "string" ? payload.body.tweet.id : null) ??
		item.externalId;
	return raw && TWEET_ID_RE.test(raw) ? raw : null;
}

function tweetEntityUrls(item: ItemDto): URL[] {
	const payload = item.payload as {
		body?: {
			tweet?: {
				entities?: { urls?: Array<{ url?: unknown; expanded_url?: unknown }> };
			};
		};
	} | null;
	const urls = payload?.body?.tweet?.entities?.urls;
	if (!Array.isArray(urls)) return [];
	const out: URL[] = [];
	for (const entry of urls) {
		const raw =
			(typeof entry?.expanded_url === "string" && entry.expanded_url.trim()) ||
			(typeof entry?.url === "string" && entry.url.trim()) ||
			"";
		if (!raw) continue;
		const parsed = publicPreviewUrl(raw);
		if (parsed) out.push(parsed);
	}
	return out;
}

export function extractMissingReferencedTweet(
	item: ItemDto,
): { id: string; relation: ReferencedPostRelation; handle?: string } | null {
	if (item.sourceType !== "x.com") return null;
	const payload = item.payload as {
		body?: {
			tweet?: {
				id?: unknown;
				referenced_tweets?: Array<{ type?: unknown; id?: unknown }>;
			};
			includes?: { tweets?: Array<{ id?: unknown }> };
		};
	} | null;
	const selfId = extractTweetId(item);
	const includedIds = new Set(
		(payload?.body?.includes?.tweets ?? [])
			.map((t) => (typeof t?.id === "string" ? t.id : null))
			.filter((id): id is string => Boolean(id)),
	);
	const refs = payload?.body?.tweet?.referenced_tweets ?? [];
	const priority: ReferencedPostRelation[] = ["quoted", "replied_to", "retweeted"];
	for (const relation of priority) {
		const ref = refs.find((r) => r?.type === relation && typeof r.id === "string");
		if (ref && typeof ref.id === "string" && TWEET_ID_RE.test(ref.id)) {
			if (includedIds.has(ref.id)) return null;
			return { id: ref.id, relation };
		}
	}

	for (const parsed of tweetEntityUrls(item)) {
		const host = normalizedHost(parsed.hostname);
		if (host !== "x.com" && host !== "twitter.com") continue;
		if (X_MEDIA_PATH_RE.test(parsed.pathname)) continue;
		const match = X_STATUS_PATH_RE.exec(parsed.pathname);
		if (!match) continue;
		const handlePart = match[1]?.toLowerCase();
		const statusId = match[2];
		if (!statusId || statusId === selfId || includedIds.has(statusId)) continue;
		return {
			id: statusId,
			relation: "quoted",
			...(handlePart && handlePart !== "i/web" && X_HANDLE_RE.test(handlePart)
				? { handle: handlePart }
				: {}),
		};
	}
	return null;
}

const TEXT_URL_RE = /https?:\/\/[^\s<>"')\]]+/gu;

export function extractItemPrimaryUrl(item: ItemDto): string | null {
	if (item.sourceType === "custom") {
		const payload = item.payload as { body?: { url?: unknown } } | null;
		return publicUrl(payload?.body?.url);
	}
	for (const parsed of tweetEntityUrls(item)) {
		const host = normalizedHost(parsed.hostname);
		if (host === "t.co" || host === "pic.twitter.com" || host === "pic.x.com") continue;
		if ((host === "x.com" || host === "twitter.com") && X_MEDIA_PATH_RE.test(parsed.pathname)) {
			continue;
		}
		return parsed.href;
	}
	for (const match of item.text.matchAll(TEXT_URL_RE)) {
		const parsed = publicPreviewUrl(match[0]);
		if (!parsed) continue;
		const host = normalizedHost(parsed.hostname);
		if (isXHost(host)) continue;
		return parsed.href;
	}
	return null;
}

function firstMediaImage(media: unknown): string | null {
	if (!isRecord(media)) return null;
	const m = media as {
		photos?: Array<{ url?: unknown }>;
		videos?: Array<{ thumbnail_url?: unknown }>;
		all?: Array<{ url?: unknown; thumbnail_url?: unknown }>;
	};
	for (const c of [
		m.photos?.[0]?.url,
		m.videos?.[0]?.thumbnail_url,
		m.all?.[0]?.thumbnail_url,
		m.all?.[0]?.url,
	]) {
		const href = publicUrl(c);
		if (href) return href;
	}
	return null;
}

function parseFxCreatedAt(rawTs: unknown, rawStr: unknown): string | null {
	if (typeof rawTs === "number" && Number.isFinite(rawTs) && rawTs > 0) {
		return new Date(rawTs * 1000).toISOString();
	}
	if (typeof rawStr === "string" && Number.isFinite(Date.parse(rawStr))) {
		return new Date(rawStr).toISOString();
	}
	return null;
}

type FxTweetShape = {
	id?: unknown;
	url?: unknown;
	text?: unknown;
	created_at?: unknown;
	created_timestamp?: unknown;
	author?: {
		name?: unknown;
		screen_name?: unknown;
		avatar_url?: unknown;
		verification?: { verified?: unknown } | null;
	} | null;
	article?: {
		title?: unknown;
		preview_text?: unknown;
		cover_media?: { media_info?: { original_img_url?: unknown } };
	} | null;
	card?: {
		url?: unknown;
		title?: unknown;
		description?: unknown;
		domain?: unknown;
		image?: { url?: unknown } | null;
	} | null;
	media?: unknown;
	quote?: FxTweetShape | null;
};

function extractFxTweet(raw: unknown): FxTweetShape | null {
	if (!isRecord(raw) || !isRecord(raw.tweet)) return null;
	return raw.tweet as FxTweetShape;
}

function buildReferencedPostPreview(
	t: FxTweetShape,
	relation: ReferencedPostRelation,
	fallbackId: string,
	fallbackUrl: string,
): ItemPreview | null {
	const id = typeof t.id === "string" && TWEET_ID_RE.test(t.id) ? t.id : fallbackId;
	const authorName = cleanStr(t.author?.name, 120);
	const rawScreen = cleanStr(t.author?.screen_name, 60)?.replace(/^@+/, "") ?? null;
	const authorHandle = rawScreen || "unknown";
	const authorAvatarUrl = publicUrl(t.author?.avatar_url);
	const authorVerified = Boolean(t.author?.verification?.verified);
	const createdAt = parseFxCreatedAt(t.created_timestamp, t.created_at);

	const articleTitle = cleanStr(t.article?.title, 300);
	const articleLead = cleanStr(t.article?.preview_text, 600);
	const articleImage = publicUrl(t.article?.cover_media?.media_info?.original_img_url);

	const rawText =
		cleanStr(t.text, 2000, true) ??
		(articleTitle && articleLead
			? `${articleTitle}\n${articleLead}`
			: (articleTitle ?? articleLead));
	const imageUrl = firstMediaImage(t.media) ?? articleImage;
	const url =
		publicUrl(t.url) ?? (rawScreen ? `https://x.com/${rawScreen}/status/${id}` : fallbackUrl);

	if (!rawText && !imageUrl && !authorName && !rawScreen) return null;

	const post: ReferencedPostPreview = {
		id,
		url,
		text: rawText ?? "",
		authorName: authorName ?? rawScreen ?? "Unknown",
		authorHandle,
		...(authorAvatarUrl ? { authorAvatarUrl } : {}),
		...(authorVerified ? { authorVerified } : {}),
		...(createdAt ? { createdAt } : {}),
		...(imageUrl ? { imageUrl } : {}),
		relation,
	};
	const title =
		authorName && rawScreen
			? `${authorName} (@${rawScreen})`
			: rawScreen
				? `@${rawScreen}`
				: authorName;

	return {
		kind: "x_post",
		url,
		title,
		description: cleanStr(rawText, 600),
		imageUrl,
		siteName: "X",
		post,
	};
}

export function parseFxStatusAsPost(
	raw: unknown,
	relation: ReferencedPostRelation,
	fallbackId: string,
	fallbackUrl: string,
): ItemPreview | null {
	const t = extractFxTweet(raw);
	return t ? buildReferencedPostPreview(t, relation, fallbackId, fallbackUrl) : null;
}

export function parseFxTweetPreview(raw: unknown, fallbackUrl: string): ItemPreview | null {
	const t = extractFxTweet(raw);
	if (!t) return null;
	const tweetUrl = publicUrl(t.url) ?? fallbackUrl;

	if (isRecord(t.article)) {
		const title = cleanStr(t.article.title, 300);
		const description = cleanStr(t.article.preview_text, 600);
		const imageUrl = publicUrl(t.article.cover_media?.media_info?.original_img_url);
		const articleMatch = typeof t.text === "string" ? X_ARTICLE_URL_RE.exec(t.text) : null;
		const url = publicUrl(articleMatch?.[0]) ?? tweetUrl;
		if (title || description || imageUrl) {
			return { kind: "x_article", url, title, description, imageUrl, siteName: "X Article" };
		}
	}

	if (isRecord(t.card)) {
		const title = cleanStr(t.card.title, 300);
		const description = cleanStr(t.card.description, 600);
		const imageUrl = publicUrl(t.card.image?.url);
		const siteName = cleanDomain(t.card.domain);
		const cardUrl = publicUrl(t.card.url) ?? fallbackUrl;
		if (title || description || imageUrl) {
			return { kind: "link", url: cardUrl, title, description, imageUrl, siteName };
		}
	}

	if (isRecord(t.quote)) {
		const qid = typeof t.quote.id === "string" ? t.quote.id : "";
		return buildReferencedPostPreview(t.quote, "quoted", qid, fallbackUrl);
	}

	return null;
}

async function fetchFxJson(env: ExternalEnv, path: string): Promise<unknown> {
	try {
		const res = await externalFetch(env, `https://api.fxtwitter.com${path}`, {
			headers: {
				Accept: "application/json",
				"User-Agent": "Mozilla/5.0 (compatible; XRay/2.0)",
			},
			redirect: "manual",
			signal: AbortSignal.timeout(FX_TIMEOUT_MS),
		});
		if (!res.ok) return null;
		return await res.json();
	} catch {
		return null;
	}
}

async function fetchFxTweetPreview(
	handle: string,
	tweetId: string,
	fallbackUrl: string,
	env: ExternalEnv,
): Promise<ItemPreview | null> {
	const json = await fetchFxJson(env, `/${handle}/status/${tweetId}`);
	return parseFxTweetPreview(json, fallbackUrl);
}

/** Resolve rich link / X Article / referenced post preview for a watchlist item. */
export async function resolveItemPreview(
	item: ItemDto,
	env: ExternalEnv = {},
): Promise<ItemPreview> {
	const primaryUrl = extractItemPrimaryUrl(item);

	if (item.sourceType === "custom") {
		if (!primaryUrl) return unavailableItemPreview("");
		const lp = await fetchLinkPreview(primaryUrl, env);
		return { ...lp, kind: "link" };
	}

	const handle = extractTweetHandle(item);
	const tweetId = extractTweetId(item);
	const tweetUrl = handle && tweetId ? `https://x.com/${handle}/status/${tweetId}` : "";
	const fallbackUrl = primaryUrl ?? tweetUrl;

	// Resolve missing quoted, replied-to, or retweeted original post directly by referenced ID.
	const missingRef = extractMissingReferencedTweet(item);
	if (missingRef) {
		const refHandle = missingRef.handle ?? "i";
		const refFallbackUrl = `https://x.com/${refHandle}/status/${missingRef.id}`;
		const refJson = await fetchFxJson(env, `/${refHandle}/status/${missingRef.id}`);
		const refPreview = parseFxStatusAsPost(
			refJson,
			missingRef.relation,
			missingRef.id,
			refFallbackUrl,
		);
		if (refPreview && hasItemPreviewContent(refPreview)) {
			return refPreview;
		}
	}

	let fxPreview: ItemPreview | null = null;
	if (handle && tweetId) {
		fxPreview = await fetchFxTweetPreview(handle, tweetId, fallbackUrl, env);
		if (
			fxPreview &&
			(fxPreview.kind === "x_article" || fxPreview.kind === "x_post") &&
			hasItemPreviewContent(fxPreview)
		) {
			return fxPreview;
		}
	}

	// Fall back to / enrich with the shared public HTML OpenGraph preview fetcher for external URLs.
	const candidateUrl =
		primaryUrl && !isXHost(new URL(primaryUrl).hostname)
			? primaryUrl
			: fxPreview?.url && URL.canParse(fxPreview.url) && !isXHost(new URL(fxPreview.url).hostname)
				? fxPreview.url
				: null;
	const needsHtmlFallback =
		Boolean(candidateUrl) && (!fxPreview || !fxPreview.title || !fxPreview.imageUrl);

	if (candidateUrl && needsHtmlFallback) {
		const lp = await fetchLinkPreview(candidateUrl, env);
		if (fxPreview) {
			return {
				kind: "link",
				url: candidateUrl,
				title: fxPreview.title ?? lp.title,
				description: fxPreview.description ?? lp.description,
				imageUrl: fxPreview.imageUrl ?? lp.imageUrl,
				siteName: fxPreview.siteName ?? lp.siteName,
			};
		}
		return { ...lp, kind: "link" };
	}

	if (fxPreview) {
		return {
			...fxPreview,
			url: primaryUrl ?? fxPreview.url,
		};
	}

	return unavailableItemPreview(fallbackUrl);
}
