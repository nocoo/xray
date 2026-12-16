import {
	type CanonicalItem,
	type CanonicalXItem,
	normalizeHandle,
	parseCanonicalItem,
	type XMedia,
	type XTweet,
	type XUser,
} from "../../packages/shared/src/index.js";

export const TWITTER_CLI_SOURCE_ID = "twitter-cli" as const;

export const TWITTER_CHILD_ENV_ALLOW = new Set([
	"PATH",
	"HOME",
	"USER",
	"LOGNAME",
	"SHELL",
	"TMPDIR",
	"TEMP",
	"TMP",
	"TERM",
	"LANG",
	"LC_ALL",
	"LC_CTYPE",
	"LC_MESSAGES",
	"TZ",
	"HTTP_PROXY",
	"HTTPS_PROXY",
	"NO_PROXY",
	"http_proxy",
	"https_proxy",
	"no_proxy",
	"ALL_PROXY",
	"all_proxy",
	"SSL_CERT_FILE",
	"SSL_CERT_DIR",
	"REQUESTS_CA_BUNDLE",
	"CURL_CA_BUNDLE",
	"OUTPUT",
	"TWITTER_AUTH_TOKEN",
	"TWITTER_CT0",
	"TWITTER_BROWSER",
	"TWITTER_CHROME_PROFILE",
	"TWITTER_PROXY",
	"TWITTER_COOKIE",
]);

export function scrubEnvForTwitter(
	env: Record<string, string | undefined>,
): Record<string, string> {
	const out: Record<string, string> = {};
	for (const [k, v] of Object.entries(env)) {
		if (v !== undefined && (TWITTER_CHILD_ENV_ALLOW.has(k) || k.startsWith("LC_"))) {
			out[k] = v;
		}
	}
	return out;
}

export type SpawnResult = { code: number; stdout: string; stderr: string };

export type SpawnFn = (
	argv: string[],
	opts: { env: Record<string, string> },
) => Promise<SpawnResult>;

export type TwitterCliDeps = {
	spawn: SpawnFn;
	bin: string;
	env: Record<string, string | undefined>;
	max: number;
};

export type TwitterCliIssueKind = "not_installed" | "not_authenticated" | "rate_limited" | "failed";

export type TwitterCliIssueDebug = {
	kind: TwitterCliIssueKind;
	kindReason: string;
	exitCode: number | null;
	context?: string;
	rateLimitMatch: string | null;
	stderrHead: string;
	stdoutHead: string;
	spawnError?: string;
};

export type TwitterCliIssue = {
	kind: TwitterCliIssueKind;
	message: string;
	debug: TwitterCliIssueDebug;
};

const DEBUG_CLIP = 1200;

function clip(s: string, n = DEBUG_CLIP): string {
	const t = s.replace(/\0/g, "");
	return t.length <= n ? t : `${t.slice(0, n)}\n…[+${t.length - n} chars]`;
}

function combinedText(stdout?: string, stderr?: string, spawnError?: unknown): string {
	const parts = [stderr ?? "", stdout ?? ""];
	if (spawnError instanceof Error) parts.push(spawnError.message);
	else if (spawnError != null) parts.push(String(spawnError));
	return parts.join("\n");
}

function isEnoent(err: unknown): boolean {
	if (!err || typeof err !== "object") return false;
	const e = err as { code?: string; message?: string };
	return e.code === "ENOENT" || /enoent|not found/i.test(e.message ?? "");
}

function looksNotInstalled(bin: string, code: number | undefined, text: string): boolean {
	if (code === 127) return true;
	const t = text.toLowerCase();
	if (/\b(enoent|not found|no such file|command not found|cannot find)\b/i.test(t)) return true;
	return t.includes(bin.toLowerCase()) && /not found|enoent/i.test(t);
}

function looksNotAuthenticated(text: string, authenticated?: boolean): boolean {
	if (authenticated === false) return true;
	const t = text.toLowerCase();
	return (
		/\bnot_authenticated\b|\bnot authenticated\b|\b(401|403)\b/.test(t) ||
		/no twitter cookies found|cookie expired|cookies? (missing|expired|invalid)|login (required|expired)|authentication (failed|required)/.test(
			t,
		)
	);
}

function buildDebug(
	kind: TwitterCliIssueKind,
	kindReason: string,
	input: {
		code?: number;
		stdout?: string;
		stderr?: string;
		spawnError?: unknown;
		context?: string;
	},
	rlMatch: string | null,
): TwitterCliIssueDebug {
	return {
		kind,
		kindReason,
		exitCode: input.code ?? null,
		context: input.context,
		rateLimitMatch: rlMatch,
		stderrHead: clip(input.stderr ?? ""),
		stdoutHead: clip(input.stdout ?? ""),
		spawnError:
			input.spawnError instanceof Error
				? input.spawnError.message
				: input.spawnError != null
					? String(input.spawnError)
					: undefined,
	};
}

export function formatTwitterCliIssue(input: {
	bin: string;
	code?: number;
	stdout?: string;
	stderr?: string;
	spawnError?: unknown;
	authenticated?: boolean;
	context?: string;
}): TwitterCliIssue {
	const bin = input.bin || "twitter";
	const text = combinedText(input.stdout, input.stderr, input.spawnError);
	const ctx = input.context ? `\nContext: ${input.context}` : "";
	const rl = text.match(/429|rate[_\s-]?limited|rate\.limit/i)?.[0] ?? null;

	if (looksNotInstalled(bin, input.code, text) || isEnoent(input.spawnError)) {
		return {
			kind: "not_installed",
			debug: buildDebug(
				"not_installed",
				isEnoent(input.spawnError)
					? "spawn ENOENT"
					: `exit/text looks missing binary (code=${input.code ?? "?"})`,
				input,
				rl,
			),
			message: [
				`twitter-cli binary not found or not executable: "${bin}"${ctx}`,
				"",
				"Install (Python 3.10+):",
				"  uv tool install twitter-cli",
				"  # or: pipx install twitter-cli",
				"",
				"Ensure it is on PATH, or point explicitly:",
				"  export TWITTER_BIN=$(command -v twitter)",
				"  # or: bun run refresh:watchlists -- --twitter-bin /full/path/to/twitter",
				"",
				"Verify:",
				"  twitter --help",
				"  twitter status --json",
				"",
				"Docs: docs/09-local-producer-twitter-cli.md",
			].join("\n"),
		};
	}

	if (rl) {
		return {
			kind: "rate_limited",
			debug: buildDebug("rate_limited", `matched ${JSON.stringify(rl)} in cli output`, input, rl),
			message: [
				`twitter-cli rate limited (HTTP 429).${ctx}`,
				`match: ${rl}`,
				"",
				"Wait 15+ minutes, increase --handle-delay-ms (e.g. 4000), then retry.",
				"Already-fetched handles: bun run refresh:watchlists -- --from-cache ...",
			].join("\n"),
		};
	}

	if (looksNotAuthenticated(text, input.authenticated) || input.authenticated === false) {
		return {
			kind: "not_authenticated",
			debug: buildDebug(
				"not_authenticated",
				input.authenticated === false
					? "authenticated flag false"
					: "auth keywords / 401|403 in cli output",
				input,
				rl,
			),
			message: [
				`twitter-cli is not logged in (session missing or expired).${ctx}`,
				"",
				"Fix — pick one:",
				"  1) Browser cookies (recommended): log into https://x.com in Chrome/Arc/Firefox/Edge/Brave,",
				"     then run:",
				"       twitter whoami",
				"       twitter status --json",
				"     (expect data.authenticated === true)",
				"",
				"  2) Env vars:",
				"       export TWITTER_AUTH_TOKEN='…'   # from x.com cookie",
				"       export TWITTER_CT0='…'",
				"       twitter whoami",
				"",
				"  3) Offline if you already have cache:",
				"       bun run refresh:watchlists -- --from-cache --members-file config/members.json",
				"",
				"If whoami still fails: re-login on x.com (password change invalidates cookies), then retry.",
				"Docs: docs/09-local-producer-twitter-cli.md § twitter-cli auth",
			].join("\n"),
		};
	}

	const detail = text.trim().slice(0, 400) || `(exit ${input.code ?? "?"})`;
	return {
		kind: "failed",
		debug: buildDebug(
			"failed",
			`unclassified failure (exit=${input.code ?? "?"}, stderrLen=${(input.stderr ?? "").length}, stdoutLen=${(input.stdout ?? "").length})`,
			input,
			text,
			rl,
		),
		message: [
			`twitter-cli command failed${ctx}`,
			detail,
			"",
			"Try:",
			`  ${bin} status --json`,
			`  ${bin} whoami`,
			"Docs: docs/09-local-producer-twitter-cli.md",
		].join("\n"),
	};
}

export class TwitterCliError extends Error {
	readonly kind: TwitterCliIssueKind;
	readonly debug: TwitterCliIssueDebug;
	readonly rateLimited: boolean;
	constructor(issue: TwitterCliIssue) {
		super(issue.message);
		this.name = "TwitterCliError";
		this.kind = issue.kind;
		this.debug = issue.debug;
		this.rateLimited = issue.kind === "rate_limited";
	}
}

async function runCliJson<T>(
	deps: TwitterCliDeps,
	args: string[],
	context: string,
	requireStartBrace = false,
): Promise<{ json: T; res: SpawnResult; spawnEnv: Record<string, string> }> {
	const spawnEnv = scrubEnvForTwitter(deps.env);
	let res: SpawnResult;
	try {
		res = await deps.spawn([deps.bin, ...args], { env: spawnEnv });
	} catch (spawnError) {
		throw new TwitterCliError(formatTwitterCliIssue({ bin: deps.bin, spawnError, context }));
	}
	if (res.code !== 0) {
		throw new TwitterCliError(
			formatTwitterCliIssue({
				bin: deps.bin,
				code: res.code,
				stdout: res.stdout,
				stderr: res.stderr,
				context,
			}),
		);
	}
	const start = res.stdout.indexOf("{");
	if (requireStartBrace && start < 0) {
		throw new TwitterCliError(
			formatTwitterCliIssue({
				bin: deps.bin,
				code: res.code,
				stdout: res.stdout,
				stderr: res.stderr,
				context: `${context} (no JSON)`,
			}),
		);
	}
	try {
		const slice = start >= 0 ? res.stdout.slice(start) : res.stdout;
		return { json: JSON.parse(slice) as T, res, spawnEnv };
	} catch {
		throw new TwitterCliError(
			formatTwitterCliIssue({
				bin: deps.bin,
				code: res.code,
				stdout: res.stdout,
				stderr: res.stderr,
				context: `${context} (invalid JSON)`,
			}),
		);
	}
}

export async function twitterStatus(deps: TwitterCliDeps): Promise<{
	authenticated: boolean;
	raw: unknown;
	spawnEnv: Record<string, string>;
}> {
	const { json, res, spawnEnv } = await runCliJson<{
		ok?: boolean;
		data?: { authenticated?: boolean };
	}>(deps, ["status", "--json"], "twitter status");
	if (!json.ok || !json.data?.authenticated) {
		throw new TwitterCliError(
			formatTwitterCliIssue({
				bin: deps.bin,
				code: res.code,
				stdout: res.stdout,
				stderr: res.stderr,
				authenticated: false,
				context: "twitter status",
			}),
		);
	}
	return { authenticated: true, raw: json, spawnEnv };
}

export async function twitterUserPosts(
	deps: TwitterCliDeps,
	handle: string,
): Promise<{ data: unknown; spawnEnv: Record<string, string>; rateLimited: boolean }> {
	const { json, res, spawnEnv } = await runCliJson<unknown>(
		deps,
		["user-posts", handle, "--json", "--max", String(deps.max)],
		`user-posts @${handle}`,
		true,
	);
	if (json && typeof json === "object" && (json as { ok?: boolean }).ok === false) {
		throw new TwitterCliError(
			formatTwitterCliIssue({
				bin: deps.bin,
				stdout: res.stdout,
				stderr: res.stderr,
				authenticated: false,
				context: `user-posts @${handle}`,
			}),
		);
	}
	return { data: json, spawnEnv, rateLimited: false };
}

export function atomicWriteJson(
	path: string,
	value: unknown,
	fs: {
		writeFileSync: (p: string, data: string) => void;
		renameSync: (from: string, to: string) => void;
		unlinkSync: (p: string) => void;
	},
	pid: number,
): void {
	const tmp = `${path}.${pid}.tmp`;
	try {
		fs.writeFileSync(tmp, JSON.stringify(value, null, 2));
		fs.renameSync(tmp, path);
	} catch (e) {
		try {
			fs.unlinkSync(tmp);
		} catch {
			/* ignore */
		}
		throw e;
	}
}

export type TwitterCliAuthor = {
	id?: unknown;
	name?: unknown;
	screenName?: unknown;
	profileImageUrl?: unknown;
	verified?: unknown;
};

export type TwitterCliTweet = {
	id?: unknown;
	text?: unknown;
	author?: TwitterCliAuthor | null;
	metrics?: Record<string, unknown> | null;
	createdAt?: unknown;
	createdAtISO?: unknown;
	media?: Array<{ type?: unknown; url?: unknown; width?: unknown; height?: unknown }> | null;
	isRetweet?: unknown;
	retweetedBy?: unknown;
	lang?: unknown;
	quotedTweet?: { id?: unknown; text?: unknown; author?: TwitterCliAuthor | null } | null;
};

const asStr = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
const asNum = (v: unknown): number | undefined =>
	typeof v === "number" && Number.isFinite(v) ? v : undefined;
const asBool = (v: unknown): boolean | undefined => (typeof v === "boolean" ? v : undefined);

function asIdStr(v: unknown): string | undefined {
	if (typeof v === "string") return v.trim() || undefined;
	return typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? String(v) : undefined;
}

export function toRfc3339Z(input: string): string | null {
	const trimmed = input.trim();
	if (!trimmed) return null;
	const normalized = /^[A-Za-z]{3} [A-Za-z]{3} \d{2} \d{2}:\d{2}:\d{2} [+-]\d{4} \d{4}$/.test(
		trimmed,
	)
		? trimmed.replace(/([+-]\d{2})(\d{2})$/, "$1:$2")
		: trimmed;
	const ms = Date.parse(normalized);
	return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function httpsUrl(u: string | undefined): string | undefined {
	if (!u) return undefined;
	let s = u.trim();
	if (s.startsWith("http://")) s = `https://${s.slice("http://".length)}`;
	if (!s.startsWith("https://")) return undefined;
	try {
		return new URL(s).protocol === "https:" ? s : undefined;
	} catch {
		return undefined;
	}
}

export function mapTwitterCliTweetToCanonical(
	raw: unknown,
): { ok: true; value: CanonicalItem } | { ok: false; reason: string } {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
		return { ok: false, reason: "tweet must be object" };
	}
	const t = raw as TwitterCliTweet;
	const id = asIdStr(t.id);
	const text = asStr(t.text);
	if (!id) return { ok: false, reason: "missing id" };
	if (!text?.trim()) return { ok: false, reason: "missing text" };

	const createdAt = toRfc3339Z(asStr(t.createdAtISO) || asStr(t.createdAt) || "");
	if (!createdAt) return { ok: false, reason: "invalid created_at" };

	const author = t.author && typeof t.author === "object" ? t.author : undefined;
	const authorId = asIdStr(author?.id);
	const screen = asStr(author?.screenName);
	const username = screen ? normalizeHandle(screen) : undefined;
	const displayName = asStr(author?.name)?.trim();
	const avatar = httpsUrl(asStr(author?.profileImageUrl));

	const m = t.metrics && typeof t.metrics === "object" ? t.metrics : undefined;
	const tweet: XTweet = { id, text, created_at: createdAt };
	if (authorId) tweet.author_id = authorId;
	const lang = asStr(t.lang)?.trim();
	if (lang) tweet.lang = lang;
	if (m) {
		tweet.public_metrics = {
			like_count: asNum(m.likes),
			retweet_count: asNum(m.retweets),
			reply_count: asNum(m.replies),
			quote_count: asNum(m.quotes),
			impression_count: asNum(m.views),
			bookmark_count: asNum(m.bookmarks),
		};
	}

	const isRetweet = asBool(t.isRetweet) === true;
	const retweetedByRaw = asStr(t.retweetedBy)?.trim();
	const retweetedBy = retweetedByRaw ? normalizeHandle(retweetedByRaw) : undefined;

	const includesUsers: XUser[] = [];
	const includesTweets: XTweet[] = [];
	const userIds = new Set<string>();
	const pushUser = (u: XUser) => {
		if (!userIds.has(u.id)) {
			userIds.add(u.id);
			includesUsers.push(u);
		}
	};

	if (t.quotedTweet && typeof t.quotedTweet === "object") {
		const qt = t.quotedTweet;
		const qid = asIdStr(qt.id);
		if (qid) {
			tweet.referenced_tweets = [{ type: "quoted", id: qid }];
			const qText = asStr(qt.text)?.trim();
			if (qText) {
				const qa = qt.author && typeof qt.author === "object" ? qt.author : undefined;
				const qScreen = asStr(qa?.screenName);
				const qUsername = qScreen ? normalizeHandle(qScreen) : undefined;
				const qAuthorId = asIdStr(qa?.id) || (qUsername ? `u:${qUsername}` : undefined);
				includesTweets.push({ id: qid, text: qText, ...(qAuthorId && { author_id: qAuthorId }) });
				if (qAuthorId && qUsername) {
					const qAvatar = httpsUrl(asStr(qa?.profileImageUrl));
					const qVerified = asBool(qa?.verified);
					pushUser({
						id: qAuthorId,
						name: asStr(qa?.name)?.trim() || qUsername,
						username: qUsername,
						...(qAvatar && { profile_image_url: qAvatar }),
						...(qVerified !== undefined && { verified: qVerified }),
					});
				}
			}
		}
	}

	const includesMedia: XMedia[] = [];
	const mediaKeys: string[] = [];
	if (Array.isArray(t.media)) {
		for (const item of t.media) {
			if (!item || typeof item !== "object") continue;
			const type =
				item.type === "photo" || item.type === "video" || item.type === "animated_gif"
					? item.type
					: null;
			const url = httpsUrl(asStr(item.url));
			if (!type || !url) continue;
			const media_key = `m${mediaKeys.length}`;
			const width = asNum(item.width);
			const height = asNum(item.height);
			includesMedia.push({
				media_key,
				type,
				url,
				...(width !== undefined && { width }),
				...(height !== undefined && { height }),
			});
			mediaKeys.push(media_key);
		}
	}
	if (mediaKeys.length) tweet.attachments = { media_keys: mediaKeys };

	if (authorId && username && displayName) {
		const verified = asBool(author?.verified);
		pushUser({
			id: authorId,
			name: displayName,
			username,
			...(verified !== undefined && { verified }),
			...(avatar && { profile_image_url: avatar }),
		});
	}

	const includes: NonNullable<CanonicalXItem["body"]["includes"]> = {
		...(includesUsers.length && { users: includesUsers }),
		...(includesMedia.length && { media: includesMedia }),
		...(includesTweets.length && { tweets: includesTweets }),
	};
	const meta: Record<string, unknown> = {
		producer: "twitter-cli",
		...((isRetweet || retweetedBy) && {
			is_retweet: true,
			...(retweetedBy && { retweeted_by: retweetedBy }),
		}),
	};

	const parsed = parseCanonicalItem({
		source_type: "x.com",
		external_id: id,
		created_at: createdAt,
		meta,
		...(authorId || username || displayName || avatar
			? {
					author: {
						...(authorId && { id: authorId }),
						...(username && { username }),
						...(displayName && { display_name: displayName }),
						...(avatar && { avatar_url: avatar }),
					},
				}
			: {}),
		body: {
			kind: "x.post",
			tweet,
			...(includes.users || includes.media || includes.tweets ? { includes } : {}),
		},
	});
	return parsed.ok
		? { ok: true, value: parsed.value }
		: { ok: false, reason: `${parsed.code}: ${parsed.message}` };
}

export type TimelineSkip = { index: number; reason: string };
export type TimelineFetchResult = {
	items: CanonicalItem[];
	skipped: TimelineSkip[];
	raw: unknown;
};

export function mapTwitterCliEnvelope(raw: unknown): {
	items: CanonicalItem[];
	skipped: TimelineSkip[];
	envelopeError?: string;
} {
	let tweets: unknown[];
	if (Array.isArray(raw)) {
		tweets = raw;
	} else if (raw && typeof raw === "object") {
		const env = raw as { ok?: unknown; data?: unknown; error?: unknown };
		if (env.ok === false) {
			return {
				items: [],
				skipped: [],
				envelopeError:
					env.error && typeof env.error === "object"
						? JSON.stringify(env.error)
						: "envelope ok=false",
			};
		}
		if (!Array.isArray(env.data)) {
			return { items: [], skipped: [], envelopeError: "envelope data is not an array" };
		}
		tweets = env.data;
	} else {
		return { items: [], skipped: [], envelopeError: "invalid envelope" };
	}

	const items: CanonicalItem[] = [];
	const skipped: TimelineSkip[] = [];
	tweets.forEach((tw, index) => {
		const r = mapTwitterCliTweetToCanonical(tw);
		if (r.ok) items.push(r.value);
		else skipped.push({ index, reason: r.reason });
	});
	return { items, skipped };
}

export function createTwitterCliSource(deps: TwitterCliDeps) {
	const toResult = (raw: unknown): TimelineFetchResult => {
		const mapped = mapTwitterCliEnvelope(raw);
		if (mapped.envelopeError) throw new Error(mapped.envelopeError);
		return { items: mapped.items, skipped: mapped.skipped, raw };
	};

	return {
		id: TWITTER_CLI_SOURCE_ID,
		async ready(): Promise<void> {
			await twitterStatus(deps);
		},
		async fetchHandle(handle: string): Promise<TimelineFetchResult> {
			const { data } = await twitterUserPosts(deps, handle);
			return toResult(data);
		},
		parseCachedRaw(raw: unknown): TimelineFetchResult {
			return toResult(raw);
		},
	};
}

export type TwitterCliSource = ReturnType<typeof createTwitterCliSource>;
