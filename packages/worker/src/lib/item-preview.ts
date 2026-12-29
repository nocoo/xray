import type { ItemDto, ItemPreview, ItemPreviewKind } from "@xray/shared";

import { type ExternalEnv, externalFetch } from "./external.js";
import { publicPreviewUrl } from "./link-preview-url.js";
import { fetchLinkPreview } from "./link-preview.js";

const TWEET_ID_RE = /^\d{1,30}$/;
const X_HANDLE_RE = /^[a-z0-9_]{1,15}$/;
const X_MEDIA_PATH_RE = /\/(?:photo|video)\/\d+\/?$/i;
const X_ARTICLE_URL_RE = /https?:\/\/(?:x|twitter)\.com\/(?:i\/)?article\/\d+/i;
const FX_TIMEOUT_MS = 6_000;

export function unavailableItemPreview(url: string, kind: ItemPreviewKind = "link"): ItemPreview {
	return { kind, url, title: null, description: null, imageUrl: null, siteName: null };
}

export function hasItemPreviewContent(preview: ItemPreview | null | undefined): boolean {
	return Boolean(preview && (preview.title || preview.description || preview.imageUrl));
}

function cleanText(raw: unknown, maxLen: number): string | null {
	if (typeof raw !== "string") return null;
	const cleaned = raw.replace(/\s+/g, " ").trim().slice(0, maxLen);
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

function isXHost(hostname: string): boolean {
	const h = hostname.replace(/^(www|mobile)\./i, "").toLowerCase();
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
	const clean = candidate.trim().replace(/^@+/, "").toLowerCase();
	return X_HANDLE_RE.test(clean) ? clean : null;
}

function extractTweetId(item: ItemDto): string | null {
	const payload = item.payload as { body?: { tweet?: { id?: unknown } } } | null;
	const raw =
		(typeof payload?.body?.tweet?.id === "string" ? payload.body.tweet.id : null) ??
		item.externalId;
	return raw && TWEET_ID_RE.test(raw) ? raw : null;
}

export function extractItemPrimaryUrl(item: ItemDto): string | null {
	if (item.sourceType === "custom") {
		const payload = item.payload as { body?: { url?: unknown } } | null;
		const raw = typeof payload?.body?.url === "string" ? payload.body.url : null;
		return raw ? (publicPreviewUrl(raw)?.href ?? null) : null;
	}
	const payload = item.payload as {
		body?: {
			tweet?: {
				entities?: {
					urls?: Array<{ url?: unknown; expanded_url?: unknown }>;
				};
			};
		};
	} | null;
	const urls = payload?.body?.tweet?.entities?.urls;
	if (!Array.isArray(urls)) return null;
	for (const entry of urls) {
		const raw =
			(typeof entry?.expanded_url === "string" && entry.expanded_url.trim()) ||
			(typeof entry?.url === "string" && entry.url.trim()) ||
			"";
		if (!raw) continue;
		const parsed = publicPreviewUrl(raw);
		if (!parsed) continue;
		const host = parsed.hostname.replace(/^(www|mobile)\./i, "").toLowerCase();
		if (host === "t.co" || host === "pic.twitter.com" || host === "pic.x.com") continue;
		if ((host === "x.com" || host === "twitter.com") && X_MEDIA_PATH_RE.test(parsed.pathname)) {
			continue;
		}
		return parsed.href;
	}
	return null;
}

function firstMediaImage(media: unknown): string | null {
	if (!media || typeof media !== "object") return null;
	const m = media as {
		photos?: Array<{ url?: unknown }>;
		videos?: Array<{ thumbnail_url?: unknown }>;
		all?: Array<{ url?: unknown; thumbnail_url?: unknown }>;
	};
	const candidates = [
		m.photos?.[0]?.url,
		m.videos?.[0]?.thumbnail_url,
		m.all?.[0]?.thumbnail_url,
		m.all?.[0]?.url,
	];
	for (const c of candidates) {
		if (typeof c === "string") {
			const parsed = publicPreviewUrl(c);
			if (parsed) return parsed.href;
		}
	}
	return null;
}

export function parseFxTweetPreview(raw: unknown, fallbackUrl: string): ItemPreview | null {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
	const tweet = (raw as { tweet?: unknown }).tweet;
	if (!tweet || typeof tweet !== "object" || Array.isArray(tweet)) return null;
	const t = tweet as {
		url?: unknown;
		text?: unknown;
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
		quote?: {
			url?: unknown;
			text?: unknown;
			author?: { name?: unknown; screen_name?: unknown } | null;
			media?: unknown;
		} | null;
	};
	const tweetUrl =
		(typeof t.url === "string" ? publicPreviewUrl(t.url)?.href : null) ?? fallbackUrl;

	if (t.article && typeof t.article === "object") {
		const title = cleanText(t.article.title, 300);
		const description = cleanText(t.article.preview_text, 600);
		const rawCover = t.article.cover_media?.media_info?.original_img_url;
		const imageUrl =
			typeof rawCover === "string" ? (publicPreviewUrl(rawCover)?.href ?? null) : null;
		const articleMatch = typeof t.text === "string" ? X_ARTICLE_URL_RE.exec(t.text) : null;
		const url = (articleMatch ? publicPreviewUrl(articleMatch[0])?.href : null) ?? tweetUrl;
		if (title || description || imageUrl) {
			return {
				kind: "x_article",
				url,
				title,
				description,
				imageUrl,
				siteName: "X Article",
			};
		}
	}

	if (t.card && typeof t.card === "object") {
		const title = cleanText(t.card.title, 300);
		const description = cleanText(t.card.description, 600);
		const rawImg = t.card.image?.url;
		const imageUrl = typeof rawImg === "string" ? (publicPreviewUrl(rawImg)?.href ?? null) : null;
		const siteName = cleanDomain(t.card.domain);
		const cardUrl =
			(typeof t.card.url === "string" ? publicPreviewUrl(t.card.url)?.href : null) ?? fallbackUrl;
		if (title || description || imageUrl) {
			return {
				kind: "link",
				url: cardUrl,
				title,
				description,
				imageUrl,
				siteName,
			};
		}
	}

	if (t.quote && typeof t.quote === "object") {
		const authorName = cleanText(t.quote.author?.name, 120);
		const screenName = cleanText(t.quote.author?.screen_name, 60);
		const title =
			authorName && screenName
				? `${authorName} (@${screenName})`
				: screenName
					? `@${screenName}`
					: authorName;
		const description = cleanText(t.quote.text, 600);
		const imageUrl = firstMediaImage(t.quote.media);
		const quoteUrl =
			(typeof t.quote.url === "string" ? publicPreviewUrl(t.quote.url)?.href : null) ?? fallbackUrl;
		if (title || description || imageUrl) {
			return {
				kind: "x_post",
				url: quoteUrl,
				title,
				description,
				imageUrl,
				siteName: "X",
			};
		}
	}

	return null;
}

async function fetchFxTweetPreview(
	handle: string,
	tweetId: string,
	fallbackUrl: string,
	env: ExternalEnv,
): Promise<ItemPreview | null> {
	try {
		const res = await externalFetch(env, `https://api.fxtwitter.com/${handle}/status/${tweetId}`, {
			headers: {
				Accept: "application/json",
				"User-Agent": "Mozilla/5.0 (compatible; XRay/2.0)",
			},
			redirect: "manual",
			signal: AbortSignal.timeout(FX_TIMEOUT_MS),
		});
		if (!res.ok) return null;
		const json: unknown = await res.json();
		return parseFxTweetPreview(json, fallbackUrl);
	} catch {
		return null;
	}
}

/** Resolve rich link / X Article / quote preview for a watchlist item. */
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
	const externalUrl = primaryUrl && !isXHost(new URL(primaryUrl).hostname) ? primaryUrl : null;
	const needsHtmlFallback =
		Boolean(externalUrl) && (!fxPreview || !fxPreview.title || !fxPreview.imageUrl);

	if (externalUrl && needsHtmlFallback) {
		const lp = await fetchLinkPreview(externalUrl, env);
		if (fxPreview) {
			return {
				kind: "link",
				url: externalUrl,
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
