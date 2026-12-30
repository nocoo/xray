import type { ReferencedPostPreview } from "@xray/shared";

import type { Tweet, TweetUrlEntity } from "./tweet-types";

export type TweetLinkItem = {
	url: string;
	hostname: string;
	displayLabel: string;
	isXArticle: boolean;
	isArticle: boolean;
};

export type TextToken =
	| { kind: "text"; value: string }
	| { kind: "url"; href: string; label: string }
	| { kind: "hashtag"; tag: string; href: string }
	| { kind: "mention"; username: string; href: string };

const TRAILING_TCO_RE = /(?:\s+https?:\/\/t\.co\/[\w-]+)+$/u;
const SINGLE_TCO_RE = /^https?:\/\/t\.co\/[\w-]+$/u;
const ANY_HTTP_URL_RE = /https?:\/\/[^\s<>"')\]]+/u;
const CONSECUTIVE_DUP_URL_RE = /(https?:\/\/[^\s<>"')\]]+)(?:\s+\1)+/gu;
const X_STATUS_PATH_RE = /^\/([A-Za-z0-9_]{1,15}|i\/web)\/status\/(\d{1,30})\/?$/i;
const X_MEDIA_PATH_RE = /\/(?:photo|video)\/\d+\/?$/i;
const RICH_TOKEN_RE =
	/(https?:\/\/[^\s<>"')\]]+)|(^|[^\w/])#([A-Za-z0-9_\u4e00-\u9fff]+)|(^|[^\w/])@([A-Za-z0-9_]{1,15})\b/g;
const MARKDOWN_SYNTAX_RE =
	/(?:^#{1,6}\s+\S|^```|^>\s+\S|^[-*+]\s+\S|!?\[[^\]\n]+\]\(https?:\/\/[^)\s]+\)|\*\*[^*\n]+\*\*|`[^`\n]+`|^\|.+\|\s*\n\|[\s:|-]+\|)/m;
const HEADING_PREFIX_RE = /^#{1,6}\s+/;

export const EMPTY_TWEET_METRICS: Tweet["metrics"] = {
	retweet_count: 0,
	like_count: 0,
	reply_count: 0,
	quote_count: 0,
	view_count: 0,
	bookmark_count: 0,
};

export function extractXStatusId(rawUrl: string): string | null {
	let parsed: URL;
	try {
		parsed = new URL(rawUrl);
	} catch {
		return null;
	}
	const host = parsed.hostname.replace(/^(www|mobile)\./i, "").toLowerCase();
	if (host !== "x.com" && host !== "twitter.com") return null;
	if (X_MEDIA_PATH_RE.test(parsed.pathname)) return null;
	return X_STATUS_PATH_RE.exec(parsed.pathname)?.[2] ?? null;
}

export function decodeTweetEntities(text: string): string {
	return text.replaceAll("&amp;", "&").replaceAll("&lt;", "<").replaceAll("&gt;", ">");
}

/** Collapse blank lines so compact multi-line card previews do not waste vertical lines. */
export function compactPostText(text: string): string {
	return text
		.replace(/\r\n/g, "\n")
		.split("\n")
		.map((line) => line.trim())
		.filter((line) => line.length > 0)
		.join("\n");
}

/** Preserve paragraph breaks in detail view while collapsing excessive empty lines. */
export function normalizeDetailText(text: string): string {
	return text
		.replace(/\r\n/g, "\n")
		.replace(/[ \t]+\n/g, "\n")
		.replace(/\n{3,}/g, "\n\n")
		.trim();
}

function normalizeForCompare(text: string): string {
	return text
		.replace(/https?:\/\/\S+/g, "")
		.toLowerCase()
		.replace(/[^\p{L}\p{N}]+/gu, " ")
		.trim();
}

export function isRedundantPreviewTitle(text: string, title: string | null | undefined): boolean {
	if (!title) return false;
	const a = normalizeForCompare(text);
	const b = normalizeForCompare(title);
	return Boolean(a && b && a === b);
}

export function isArticleBodyDuplicate(text: string, title: string | null | undefined): boolean {
	if (!title) return false;
	const a = normalizeForCompare(text);
	const b = normalizeForCompare(title);
	return Boolean(a && b && (a === b || a.startsWith(`${b} `)));
}

/** Detect an X Article stored as plain or Markdown `Title\n\nBody` text before remote preview loads. */
export function extractFallbackArticle(
	text: string,
	isTruncated = false,
): { title: string; lead: string } | null {
	const normalized = text.replace(/\r\n/g, "\n").trim();
	if (!isTruncated && normalized.length < 600) return null;
	const split = /^([^\n]{4,140})\n[ \t]*\n([\s\S]+)$/.exec(normalized);
	if (!split) return null;
	const title = (split[1]?.trim() ?? "").replace(HEADING_PREFIX_RE, "").trim();
	const lead = compactPostText(split[2] ?? "");
	if (!title || lead.length < 40) return null;
	return { title, lead };
}

/** Drop a leading title line (plain or Markdown heading) when already rendered in the reader header. */
export function stripDuplicateArticleHeading(text: string, heading: string | null): string {
	if (!heading || !text) return text;
	const lines = text.split("\n");
	const firstLine = (lines[0]?.trim() ?? "").replace(HEADING_PREFIX_RE, "").trim();
	if (firstLine.toLowerCase() === heading.trim().toLowerCase()) {
		return lines.slice(1).join("\n").trimStart();
	}
	return text;
}

/** Heuristic for Markdown-formatted long posts (headings, lists, quotes, code, links, bold). */
export function looksLikeMarkdown(text: string): boolean {
	return Boolean(text && MARKDOWN_SYNTAX_RE.test(text));
}

/** Expand bare mapped URLs into Markdown links without rewriting existing Markdown link destinations. */
export function prepareArticleMarkdown(
	text: string,
	urlReplacements?: ReadonlyMap<string, { href: string; label: string }>,
): string {
	if (!text || !urlReplacements || urlReplacements.size === 0) return text;
	return text.replace(
		/(\]\([^)\s]+\)|<https?:\/\/[^>\s]+>)|(https?:\/\/[^\s<>"')\]]+)/g,
		(match, existing: string | undefined, rawUrl: string | undefined) => {
			if (existing || !rawUrl) return match;
			const direct = urlReplacements.get(rawUrl);
			if (direct) return `[${direct.label}](${direct.href})`;
			const trimmed = rawUrl.replace(/[.,;:!?]+$/, "");
			const trailing = rawUrl.slice(trimmed.length);
			const mapped = trailing ? urlReplacements.get(trimmed) : undefined;
			return mapped ? `[${mapped.label}](${mapped.href})${trailing}` : match;
		},
	);
}

export function stripTrailingMediaTco(text: string): string {
	return text.replace(TRAILING_TCO_RE, "").trimEnd();
}

export function hasRawTweetUrl(text: string): boolean {
	return ANY_HTTP_URL_RE.test(text);
}

export function dedupeConsecutiveUrls(text: string): string {
	return text.replace(CONSECUTIVE_DUP_URL_RE, "$1");
}

function isSelfMediaOrQuoteUrl(
	parsed: URL,
	hostname: string,
	quotedTweetId?: string,
	selfTweetId?: string,
): boolean {
	if (hostname === "pic.twitter.com" || hostname === "pic.x.com") return true;
	const isX = hostname === "x.com" || hostname === "twitter.com";
	if (!isX) return false;
	if (X_MEDIA_PATH_RE.test(parsed.pathname)) return true;
	const statusId = X_STATUS_PATH_RE.exec(parsed.pathname)?.[2];
	if (statusId && (statusId === quotedTweetId || statusId === selfTweetId)) return true;
	return false;
}

export function parseTweetLink(
	entry: TweetUrlEntity,
	opts?: { quotedTweetId?: string; selfTweetId?: string },
): TweetLinkItem | null {
	const raw = (entry.expanded_url || entry.url).trim();
	let parsed: URL;
	try {
		parsed = new URL(raw);
	} catch {
		return null;
	}
	if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
	const hostname = parsed.hostname.replace(/^(www|mobile)\./i, "").toLowerCase();
	if (isSelfMediaOrQuoteUrl(parsed, hostname, opts?.quotedTweetId, opts?.selfTweetId)) {
		return null;
	}
	const isX = hostname === "x.com" || hostname === "twitter.com";
	const isXArticle = isX && /^\/(?:i\/)?article\//i.test(parsed.pathname);
	if (hostname === "t.co") return null;
	const isArticle = isXArticle || !isX;
	const cleanDisplay = entry.display_url
		?.trim()
		.replace(/^https?:\/\//i, "")
		.replace(/\/$/, "");
	const pathname = parsed.pathname === "/" ? "" : parsed.pathname.replace(/\/$/, "");
	const displayLabel = isXArticle
		? "Read X Article"
		: cleanDisplay || (pathname ? `${hostname}${pathname}` : hostname);
	return {
		url: raw,
		hostname,
		displayLabel,
		isXArticle,
		isArticle,
	};
}

function stripSuffixToken(text: string, token: string): string {
	const trimmed = text.trimEnd();
	if (trimmed === token) return "";
	if (trimmed.endsWith(token)) {
		const before = trimmed.slice(0, trimmed.length - token.length);
		if (/\s$/.test(before)) return before.trimEnd();
	}
	return trimmed;
}

export function getTweetPresentation(
	tweet: Pick<Tweet, "id" | "text" | "entities" | "media" | "quoted_tweet"> & {
		is_quote?: boolean;
	},
): {
	text: string;
	links: TweetLinkItem[];
	urlReplacements: Map<string, { href: string; label: string }>;
} {
	const entitiesUrls = tweet.entities?.urls ?? [];
	const seen = new Set<string>();
	const links: TweetLinkItem[] = [];
	const urlReplacements = new Map<string, { href: string; label: string }>();
	const removableShortUrls: string[] = [];

	for (const entry of entitiesUrls) {
		const shortUrl = entry.url.trim();
		const expanded = (entry.expanded_url || entry.url).trim();
		const link = parseTweetLink(entry, {
			quotedTweetId: tweet.quoted_tweet?.id,
			selfTweetId: tweet.id,
		});
		if (!link) {
			if (shortUrl) removableShortUrls.push(shortUrl);
			continue;
		}
		if (!seen.has(link.url)) {
			seen.add(link.url);
			links.push(link);
		}
		if (shortUrl) {
			urlReplacements.set(shortUrl, { href: link.url, label: link.displayLabel });
			removableShortUrls.push(shortUrl);
		}
		if (expanded && expanded !== shortUrl) {
			urlReplacements.set(expanded, { href: link.url, label: link.displayLabel });
			removableShortUrls.push(expanded);
		}
	}

	let text = dedupeConsecutiveUrls(decodeTweetEntities(tweet.text).trim());

	// Strip trailing t.co / entity URLs already represented by media, quote, or link cards.
	let changed = true;
	while (changed && text) {
		changed = false;
		for (const token of removableShortUrls) {
			const next = stripSuffixToken(text, token);
			if (next !== text) {
				text = next;
				changed = true;
			}
		}
	}

	if ((tweet.media?.length || tweet.quoted_tweet || tweet.is_quote) && links.length === 0) {
		text = stripTrailingMediaTco(text);
	}

	// Avoid repeating the same link when the body is solely a URL already shown as a link card.
	if (links.length === 1 && links[0] && (text === links[0].url || SINGLE_TCO_RE.test(text))) {
		text = "";
	}

	return { text, links, urlReplacements };
}

export function referencedPostToTweet(post: ReferencedPostPreview): Tweet {
	return {
		id: post.id,
		text: post.text,
		author: {
			id: post.authorHandle,
			username: post.authorHandle,
			name: post.authorName,
			profile_image_url: post.authorAvatarUrl ?? undefined,
			is_verified: post.authorVerified,
		},
		created_at: post.createdAt ?? "",
		url: post.url,
		metrics: { ...EMPTY_TWEET_METRICS },
		is_retweet: false,
		is_quote: false,
		is_reply: false,
		media: post.imageUrl
			? [{ id: `ref-${post.id}`, type: "PHOTO", url: post.imageUrl }]
			: undefined,
	};
}

export function splitTextTokens(
	text: string,
	urlReplacements?: ReadonlyMap<string, { href: string; label: string }>,
): TextToken[] {
	if (!text) return [];
	const tokens: TextToken[] = [];
	let lastIdx = 0;

	const pushText = (end: number) => {
		if (end > lastIdx) tokens.push({ kind: "text", value: text.slice(lastIdx, end) });
	};

	for (const match of text.matchAll(RICH_TOKEN_RE)) {
		const [, rawUrl, hashPrefix, hashTag, mentionPrefix, mentionUser] = match;
		const matchStart = match.index;

		if (rawUrl) {
			pushText(matchStart);
			const mapped = urlReplacements?.get(rawUrl);
			tokens.push({
				kind: "url",
				href: mapped?.href ?? rawUrl,
				label: mapped?.label ?? rawUrl.replace(/^https?:\/\//i, "").replace(/\/$/, ""),
			});
			lastIdx = matchStart + rawUrl.length;
		} else if (hashTag) {
			const tokenStart = matchStart + (hashPrefix?.length ?? 0);
			pushText(tokenStart);
			tokens.push({
				kind: "hashtag",
				tag: hashTag,
				href: `https://x.com/hashtag/${encodeURIComponent(hashTag)}`,
			});
			lastIdx = tokenStart + 1 + hashTag.length;
		} else if (mentionUser) {
			const tokenStart = matchStart + (mentionPrefix?.length ?? 0);
			pushText(tokenStart);
			tokens.push({
				kind: "mention",
				username: mentionUser,
				href: `https://x.com/${mentionUser}`,
			});
			lastIdx = tokenStart + 1 + mentionUser.length;
		}
	}

	pushText(text.length);
	return tokens;
}
