import { isSourceType, type SourceType } from "./source.js";

/** Max items accepted per ingest push batch. */
export const INGEST_MAX_ITEMS = 50;
/** Max allowed future clock skew for item timestamps (5 minutes). */
export const FUTURE_SKEW_MS = 5 * 60_000;

const EXTERNAL_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;
const RFC3339_Z = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const MAX_TEXT = 20_000;
const MAX_TITLE = 500;
const MAX_META_BYTES = 8 * 1024;
const MAX_TAGS = 20;
const MAX_TAG_LEN = 64;

export type CanonicalAuthor = {
	id?: string;
	username?: string;
	display_name?: string;
	avatar_url?: string;
};

export type XTweetMetrics = {
	retweet_count?: number;
	reply_count?: number;
	like_count?: number;
	quote_count?: number;
	bookmark_count?: number;
	impression_count?: number;
};

export type XTweet = {
	id: string;
	text: string;
	author_id?: string;
	created_at?: string;
	lang?: string;
	public_metrics?: XTweetMetrics;
	entities?: {
		urls?: Array<{
			start: number;
			end: number;
			url: string;
			expanded_url?: string;
			display_url?: string;
		}>;
		mentions?: Array<{ start: number; end: number; username: string; id?: string }>;
		hashtags?: Array<{ start: number; end: number; tag: string }>;
	};
	attachments?: { media_keys?: string[] };
	referenced_tweets?: Array<{ type: "retweeted" | "quoted" | "replied_to"; id: string }>;
};

export type XUser = {
	id: string;
	name: string;
	username: string;
	profile_image_url?: string;
	public_metrics?: { followers_count?: number };
	verified?: boolean;
};

export type XMedia = {
	media_key: string;
	type: "photo" | "video" | "animated_gif";
	url?: string;
	preview_image_url?: string;
	width?: number;
	height?: number;
};

export type CanonicalXItem = {
	source_type: "x.com";
	external_id: string;
	created_at: string;
	author?: CanonicalAuthor;
	meta?: Record<string, unknown>;
	body: {
		kind: "x.post";
		tweet: XTweet;
		includes?: {
			tweets?: XTweet[];
			users?: XUser[];
			media?: XMedia[];
		};
	};
};

export type CanonicalCustomItem = {
	source_type: "custom";
	external_id: string;
	created_at: string;
	author?: CanonicalAuthor;
	meta?: Record<string, unknown>;
	body: {
		kind: "custom";
		title?: string;
		text: string;
		url?: string;
		tags?: string[];
	};
};

export type CanonicalItem = CanonicalXItem | CanonicalCustomItem;
export type ParseFail = { ok: false; code: string; message: string };
export type ParseOk = { ok: true; value: CanonicalItem };

const fail = (message: string): ParseFail => ({ ok: false, code: "schema_mismatch", message });
const isFail = (v: unknown): v is ParseFail =>
	Boolean(v && typeof v === "object" && (v as { ok?: unknown }).ok === false);
const isRecord = (v: unknown): v is Record<string, unknown> =>
	Boolean(v && typeof v === "object" && !Array.isArray(v));
const optStr = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);

function optHttps(v: unknown, field: string): string | undefined | ParseFail {
	if (v === undefined) return undefined;
	if (typeof v !== "string") return fail(field);
	try {
		return new URL(v).protocol === "https:" ? v : fail(field);
	} catch {
		return fail(field);
	}
}

function optTrimStr(v: unknown, field: string, nonEmpty = false): string | undefined | ParseFail {
	if (v === undefined || v === null) return undefined;
	if (typeof v !== "string" || (nonEmpty && !v.trim())) return fail(field);
	return v.trim();
}

function optNumRecord(
	raw: unknown,
	keys: readonly string[],
	field: string,
): Record<string, number | undefined> | undefined | ParseFail {
	if (raw === undefined) return undefined;
	if (!isRecord(raw)) return fail(field);
	for (const v of Object.values(raw)) {
		if (v !== undefined && typeof v !== "number") return fail(field);
	}
	const out: Record<string, number | undefined> = {};
	for (const k of keys) {
		const v = raw[k];
		if (typeof v === "number" && Number.isFinite(v)) out[k] = v;
	}
	return out;
}

function parseAuthor(raw: unknown): CanonicalAuthor | undefined | ParseFail {
	if (raw === undefined) return undefined;
	if (!isRecord(raw)) return fail("author invalid");
	const id = optTrimStr(raw.id, "author.id invalid", true);
	if (isFail(id)) return id;
	const username = optTrimStr(raw.username, "author.username invalid");
	if (isFail(username)) return username;
	const display_name = optTrimStr(raw.display_name, "author.display_name invalid");
	if (isFail(display_name)) return display_name;
	const avatar_url = optHttps(raw.avatar_url, "author.avatar_url must be https");
	if (isFail(avatar_url)) return avatar_url;
	return {
		...(id !== undefined && { id }),
		...(username !== undefined && { username }),
		...(display_name !== undefined && { display_name }),
		...(avatar_url !== undefined && { avatar_url }),
	};
}

function parseEntities(raw: unknown): XTweet["entities"] | undefined | ParseFail {
	if (raw === undefined) return undefined;
	if (!isRecord(raw)) return fail("tweet.entities invalid");
	const entities: NonNullable<XTweet["entities"]> = {};
	for (const key of ["urls", "mentions", "hashtags"] as const) {
		const list = raw[key];
		if (list === undefined) continue;
		if (!Array.isArray(list)) return fail(`tweet.entities.${key} invalid`);
		const arr: unknown[] = [];
		for (const item of list) {
			if (!isRecord(item) || typeof item.start !== "number" || typeof item.end !== "number") {
				return fail(`tweet.entities.${key} item invalid`);
			}
			if (key === "urls") {
				if (typeof item.url !== "string") return fail("tweet.entities.urls.url invalid");
				arr.push({
					start: item.start,
					end: item.end,
					url: item.url,
					expanded_url: optStr(item.expanded_url),
					display_url: optStr(item.display_url),
				});
			} else if (key === "mentions") {
				if (typeof item.username !== "string")
					return fail("tweet.entities.mentions.username invalid");
				arr.push({
					start: item.start,
					end: item.end,
					username: item.username,
					id: optStr(item.id),
				});
			} else {
				if (typeof item.tag !== "string") return fail("tweet.entities.hashtags.tag invalid");
				arr.push({ start: item.start, end: item.end, tag: item.tag });
			}
		}
		(entities as Record<string, unknown>)[key] = arr;
	}
	return entities;
}

const TWEET_METRIC_KEYS = [
	"retweet_count",
	"reply_count",
	"like_count",
	"quote_count",
	"bookmark_count",
	"impression_count",
] as const;

function parseXTweet(raw: unknown): XTweet | ParseFail {
	if (!isRecord(raw)) return fail("tweet invalid");
	if (typeof raw.id !== "string" || !raw.id.trim()) return fail("tweet.id required");
	if (typeof raw.text !== "string" || !raw.text.trim() || raw.text.length > MAX_TEXT) {
		return fail("tweet.text invalid");
	}
	if (
		raw.created_at !== undefined &&
		(typeof raw.created_at !== "string" || !RFC3339_Z.test(raw.created_at))
	) {
		return fail("tweet.created_at invalid");
	}
	const author_id = optTrimStr(raw.author_id, "tweet.author_id invalid");
	if (isFail(author_id)) return author_id;
	const lang = optTrimStr(raw.lang, "tweet.lang invalid");
	if (isFail(lang)) return lang;
	const public_metrics = optNumRecord(
		raw.public_metrics,
		TWEET_METRIC_KEYS,
		"tweet.public_metrics invalid",
	);
	if (isFail(public_metrics)) return public_metrics;
	const entities = parseEntities(raw.entities);
	if (isFail(entities)) return entities;

	const out: XTweet = {
		id: raw.id.trim(),
		text: raw.text,
		author_id,
		created_at: optStr(raw.created_at),
		lang,
		...(public_metrics && { public_metrics: public_metrics as XTweetMetrics }),
		...(entities && { entities }),
	};

	if (raw.attachments !== undefined) {
		if (!isRecord(raw.attachments)) return fail("tweet.attachments invalid");
		const mk = raw.attachments.media_keys;
		if (mk !== undefined && (!Array.isArray(mk) || !mk.every((x) => typeof x === "string"))) {
			return fail("tweet.attachments.media_keys invalid");
		}
		out.attachments = mk ? { media_keys: mk as string[] } : {};
	}

	if (raw.referenced_tweets !== undefined) {
		if (!Array.isArray(raw.referenced_tweets)) return fail("tweet.referenced_tweets invalid");
		out.referenced_tweets = [];
		for (const r of raw.referenced_tweets) {
			if (
				!isRecord(r) ||
				!(r.type === "retweeted" || r.type === "quoted" || r.type === "replied_to") ||
				typeof r.id !== "string"
			) {
				return fail("tweet.referenced_tweets item invalid");
			}
			out.referenced_tweets.push({ type: r.type, id: r.id });
		}
	}

	return out;
}

function parseXUser(raw: unknown): XUser | ParseFail {
	if (
		!isRecord(raw) ||
		typeof raw.id !== "string" ||
		typeof raw.name !== "string" ||
		typeof raw.username !== "string"
	) {
		return fail("includes.users item invalid");
	}
	const profile_image_url = optHttps(raw.profile_image_url, "user.profile_image_url invalid");
	if (isFail(profile_image_url)) return profile_image_url;
	if (raw.verified !== undefined && typeof raw.verified !== "boolean") {
		return fail("user.verified invalid");
	}
	const public_metrics = optNumRecord(
		raw.public_metrics,
		["followers_count"],
		"user.public_metrics invalid",
	);
	if (isFail(public_metrics)) return public_metrics;
	return {
		id: raw.id,
		name: raw.name,
		username: raw.username,
		...(profile_image_url && { profile_image_url }),
		...(raw.verified !== undefined && { verified: raw.verified }),
		...(public_metrics && { public_metrics: public_metrics as XUser["public_metrics"] }),
	};
}

function parseXMedia(raw: unknown): XMedia | ParseFail {
	if (
		!isRecord(raw) ||
		typeof raw.media_key !== "string" ||
		(raw.type !== "photo" && raw.type !== "video" && raw.type !== "animated_gif")
	) {
		return fail("includes.media item invalid");
	}
	const url = optHttps(raw.url, "media.url invalid");
	if (isFail(url)) return url;
	const preview_image_url = optHttps(raw.preview_image_url, "media.preview_image_url invalid");
	if (isFail(preview_image_url)) return preview_image_url;
	const out: XMedia = {
		media_key: raw.media_key,
		type: raw.type,
		...(url && { url }),
		...(preview_image_url && { preview_image_url }),
	};
	for (const key of ["width", "height"] as const) {
		if (raw[key] !== undefined) {
			if (typeof raw[key] !== "number" || !Number.isFinite(raw[key] as number)) {
				return fail(`media.${key} invalid`);
			}
			out[key] = raw[key] as number;
		}
	}
	return out;
}

function parseIncludesArray<T>(
	raw: unknown,
	name: string,
	parser: (item: unknown) => T | ParseFail,
): T[] | undefined | ParseFail {
	if (raw === undefined) return undefined;
	if (!Array.isArray(raw)) return fail(`includes.${name} invalid`);
	const out: T[] = [];
	for (const item of raw) {
		const parsed = parser(item);
		if (isFail(parsed)) return parsed;
		out.push(parsed);
	}
	return out;
}

/** Strict runtime parse of one canonical ingest item (docs/03). */
export function parseCanonicalItem(raw: unknown): ParseOk | ParseFail {
	if (!isRecord(raw)) return fail("item must be object");
	if (!isSourceType(raw.source_type)) return fail("invalid source_type");
	if (typeof raw.external_id !== "string" || !EXTERNAL_ID_RE.test(raw.external_id)) {
		return fail("invalid external_id");
	}
	if (
		typeof raw.created_at !== "string" ||
		!RFC3339_Z.test(raw.created_at) ||
		!Number.isFinite(Date.parse(raw.created_at))
	) {
		return fail("created_at must be RFC3339 UTC Z");
	}
	if (raw.meta !== undefined) {
		if (!isRecord(raw.meta)) return fail("meta must be object");
		if (new TextEncoder().encode(JSON.stringify(raw.meta)).byteLength > MAX_META_BYTES) {
			return fail("meta exceeds 8 KiB");
		}
	}
	const author = parseAuthor(raw.author);
	if (isFail(author)) return author;
	if (!isRecord(raw.body)) return fail("body required");

	const meta = raw.meta as Record<string, unknown> | undefined;
	if (raw.source_type === "x.com") {
		if (raw.body.kind !== "x.post") return fail("body.kind must be x.post");
		const tweet = parseXTweet(raw.body.tweet);
		if (isFail(tweet)) return tweet;
		const out: CanonicalXItem = {
			source_type: "x.com",
			external_id: raw.external_id,
			created_at: raw.created_at,
			author,
			meta,
			body: { kind: "x.post", tweet },
		};
		if (raw.body.includes !== undefined) {
			if (!isRecord(raw.body.includes)) return fail("includes invalid");
			const tweets = parseIncludesArray(raw.body.includes.tweets, "tweets", parseXTweet);
			if (isFail(tweets)) return tweets;
			const users = parseIncludesArray(raw.body.includes.users, "users", parseXUser);
			if (isFail(users)) return users;
			const media = parseIncludesArray(raw.body.includes.media, "media", parseXMedia);
			if (isFail(media)) return media;
			if (tweets || users || media) {
				out.body.includes = {
					...(tweets && { tweets }),
					...(users && { users }),
					...(media && { media }),
				};
			}
		}
		return { ok: true, value: out };
	}

	const b = raw.body;
	if (b.kind !== "custom") return fail("body.kind must be custom");
	if (typeof b.text !== "string" || !b.text.trim() || b.text.length > MAX_TEXT) {
		return fail("custom text invalid");
	}
	if (/<[a-zA-Z][\s\S]*>/.test(b.text)) return fail("custom text must not contain HTML");
	if (b.title !== undefined && (typeof b.title !== "string" || b.title.length > MAX_TITLE)) {
		return fail("title invalid");
	}
	const title = typeof b.title === "string" ? b.title.trim() || undefined : undefined;
	const url =
		b.url === undefined || b.url === null ? undefined : optHttps(b.url, "url must be https");
	if (isFail(url)) return url;

	let tags: string[] | undefined;
	if (b.tags !== undefined) {
		if (!Array.isArray(b.tags) || b.tags.length > MAX_TAGS) return fail("tags invalid");
		tags = [];
		for (const tag of b.tags) {
			if (typeof tag !== "string" || !tag.trim() || tag.length > MAX_TAG_LEN) {
				return fail("tag invalid");
			}
			tags.push(tag.trim());
		}
	}
	return {
		ok: true,
		value: {
			source_type: "custom",
			external_id: raw.external_id,
			created_at: raw.created_at,
			author,
			meta,
			body: { kind: "custom", text: b.text, title, url, tags },
		},
	};
}

export function canonicalText(item: CanonicalItem): string {
	return item.source_type === "x.com" ? item.body.tweet.text : item.body.text;
}

export function canonicalTitle(item: CanonicalItem): string | null {
	return item.source_type === "custom" ? (item.body.title ?? null) : null;
}

export function resolveAuthorId(item: CanonicalItem): string | null {
	return (
		(item.source_type === "x.com" ? item.body.tweet.author_id : undefined) ??
		item.author?.id ??
		null
	);
}

export function resolveAuthorUsername(item: CanonicalItem): string | null {
	if (item.source_type === "x.com") {
		const aid = item.body.tweet.author_id;
		const u = aid ? item.body.includes?.users?.find((x) => x.id === aid) : undefined;
		if (u?.username) return u.username;
	}
	return item.author?.username ?? item.author?.display_name ?? null;
}

export function resolveAuthorAvatar(item: CanonicalItem): string | null {
	if (item.source_type === "x.com") {
		const aid = item.body.tweet.author_id;
		const u = aid ? item.body.includes?.users?.find((x) => x.id === aid) : undefined;
		if (u?.profile_image_url) return u.profile_image_url;
	}
	return item.author?.avatar_url ?? null;
}

export type { SourceType };
