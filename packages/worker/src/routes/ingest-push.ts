import {
	canonicalText,
	canonicalTitle,
	FUTURE_SKEW_MS,
	INGEST_MAX_ITEMS,
	normalizeHandle,
	parseCanonicalItem,
	resolveAuthorAvatar,
	resolveAuthorId,
	resolveAuthorUsername,
	type SourceType,
	tokenPermitsWatchlist,
} from "@xray/shared";
import type { Context } from "hono";

import { readBoundedBody } from "../lib/http.js";
import { requirePushToken } from "../lib/push-token-auth.js";
import { insertItemIgnoreStmt } from "../repos/items.js";
import { setMemberAvatarByHandleStmt } from "../repos/members.js";
import { parseWindowHours, SETTING_WINDOW_HOURS } from "../repos/settings.js";
import { touchPushTokenStmt } from "../repos/tokens.js";
import type { AppEnv } from "../types.js";
import { isAllowedXAvatarUrl } from "./media-proxy.js";

const MAX_BODY_BYTES = 1_048_576;
const MAX_ITEMS = INGEST_MAX_ITEMS;

type ItemError = { index: number; code: string; message: string };
type MemberLite = {
	id: number;
	source_type: string;
	external_author_id: string | null;
	handle: string;
	avatar_url: string | null;
};

type MemberIndex = {
	byExternalId: Map<string, MemberLite>;
	byHandle: Map<string, MemberLite>;
};

function indexMembers(members: MemberLite[]): MemberIndex {
	const byExternalId = new Map<string, MemberLite>();
	const byHandle = new Map<string, MemberLite>();
	for (const m of members) {
		if (m.external_author_id) {
			const idKey = `${m.source_type}\0${m.external_author_id}`;
			if (!byExternalId.has(idKey)) byExternalId.set(idKey, m);
		}
		const handleKey = `${m.source_type}\0${m.handle}`;
		if (!byHandle.has(handleKey)) byHandle.set(handleKey, m);
	}
	return { byExternalId, byHandle };
}

function matchMember(
	index: MemberIndex,
	sourceType: SourceType,
	authorId: string | null,
	authorUsername: string | null,
): MemberLite | null {
	if (authorId) {
		const byId = index.byExternalId.get(`${sourceType}\0${authorId}`);
		if (byId) return byId;
	}
	if (authorUsername) {
		const h = normalizeHandle(authorUsername);
		if (h) {
			const byHandle = index.byHandle.get(`${sourceType}\0${h}`);
			if (byHandle) return byHandle;
		}
	}
	return null;
}

export async function ingestPushRoute(c: Context<AppEnv>) {
	const cl = c.req.header("content-length");
	if (cl && Number(cl) > MAX_BODY_BYTES) {
		return c.json({ ok: false, error: "payload too large" }, 413);
	}

	// Stage 1: Authenticate token and validate request envelope
	const auth = await requirePushToken(c, "ingest:push");
	if (auth instanceof Response) return auth;
	const row = { id: auth.tokenId, user_id: auth.user.id };

	const bodyText = await readBoundedBody(c, MAX_BODY_BYTES);
	if (!bodyText.ok) return c.json({ ok: false, error: bodyText.error }, bodyText.status);

	let parsedJson: unknown;
	try {
		parsedJson = JSON.parse(bodyText.text);
	} catch {
		return c.json({ ok: false, error: "invalid JSON" }, 400);
	}
	if (!parsedJson || typeof parsedJson !== "object" || Array.isArray(parsedJson)) {
		return c.json({ ok: false, error: "body must be object" }, 400);
	}
	const body = parsedJson as Record<string, unknown>;

	if (
		typeof body.watchlist_id !== "number" ||
		!Number.isInteger(body.watchlist_id) ||
		body.watchlist_id <= 0
	) {
		return c.json({ ok: false, error: "watchlist_id required" }, 400);
	}
	const watchlistId = body.watchlist_id;
	if (!tokenPermitsWatchlist(auth.resourceScope, watchlistId)) {
		return c.json({ ok: false, error: "Watchlist is not permitted by this token" }, 403);
	}
	if (!Array.isArray(body.items)) {
		return c.json({ ok: false, error: "items required" }, 400);
	}
	if (body.items.length === 0) {
		return c.json({ ok: false, error: "items empty" }, 400);
	}
	if (body.items.length > MAX_ITEMS) {
		return c.json({ ok: false, error: `max ${MAX_ITEMS} items per request` }, 400);
	}

	const options =
		body.options && typeof body.options === "object" && !Array.isArray(body.options)
			? (body.options as Record<string, unknown>)
			: undefined;
	const optWin = options?.apply_window_hours;
	const needsWindowSetting = optWin === undefined || optWin === null;

	// Stage 2: Batched preflight reads (watchlist existence, members, optional window setting)
	const preflightStmts: D1PreparedStatement[] = [
		c.env.DB.prepare(`SELECT id FROM watchlists WHERE user_id = ? AND id = ? LIMIT 1`).bind(
			row.user_id,
			watchlistId,
		),
		c.env.DB.prepare(
			`SELECT id, source_type, external_author_id, handle, avatar_url FROM watchlist_members
       WHERE user_id = ? AND watchlist_id = ? ORDER BY id ASC`,
		).bind(row.user_id, watchlistId),
	];
	if (needsWindowSetting) {
		preflightStmts.push(
			c.env.DB.prepare(`SELECT value FROM settings WHERE user_id = ? AND key = ? LIMIT 1`).bind(
				row.user_id,
				SETTING_WINDOW_HOURS,
			),
		);
	}
	const preflight = await c.env.DB.batch(preflightStmts);
	if (!preflight[0]?.results?.[0]) {
		return c.json({ ok: false, error: "watchlist not found" }, 404);
	}

	let windowHours: number;
	if (!needsWindowSetting) {
		if (typeof optWin !== "number" || !Number.isInteger(optWin) || optWin < 1 || optWin > 168) {
			return c.json({ ok: false, error: "apply_window_hours must be 1..168" }, 400);
		}
		windowHours = optWin;
	} else {
		const winRow = preflight[2]?.results?.[0] as { value?: string } | undefined;
		windowHours = parseWindowHours(winRow?.value);
	}
	const windowMs = windowHours * 3600_000;
	const now = Date.now();
	const memberIndex = indexMembers((preflight[1]?.results ?? []) as MemberLite[]);

	let accepted = 0;
	let deduped = 0;
	let rejected = 0;
	const errors: ItemError[] = [];
	const itemStmts: D1PreparedStatement[] = [];
	const avatarUpdates = new Map<string, string>();

	for (let i = 0; i < body.items.length; i++) {
		const parsed = parseCanonicalItem(body.items[i]);
		if (!parsed.ok) {
			rejected += 1;
			errors.push({ index: i, code: parsed.code, message: parsed.message });
			continue;
		}
		const item = parsed.value;
		const createdAtMs = Date.parse(item.created_at);
		if (createdAtMs > now + FUTURE_SKEW_MS) {
			rejected += 1;
			errors.push({ index: i, code: "outside_window", message: "created_at in the future" });
			continue;
		}
		if (now - createdAtMs > windowMs) {
			rejected += 1;
			errors.push({ index: i, code: "outside_window", message: "outside ingest window" });
			continue;
		}

		const authorId = resolveAuthorId(item);
		const authorUsername = resolveAuthorUsername(item);
		const matched = matchMember(memberIndex, item.source_type, authorId, authorUsername);
		itemStmts.push(
			insertItemIgnoreStmt(
				c.env.DB,
				row.user_id,
				{
					watchlistId,
					sourceType: item.source_type,
					externalId: item.external_id,
					memberId: matched?.id ?? null,
					authorUsername,
					title: canonicalTitle(item),
					text: canonicalText(item),
					createdAtMs,
					payload: item,
				},
				now,
			),
		);

		if (matched && item.source_type === "x.com") {
			const avatarUrl = resolveAuthorAvatar(item);
			if (isAllowedXAvatarUrl(avatarUrl) && avatarUrl !== matched.avatar_url) {
				matched.avatar_url = avatarUrl;
				avatarUpdates.set(matched.handle, avatarUrl);
			}
		}
	}

	// Stage 3: Batched item inserts (ON CONFLICT DO NOTHING) + deduplicated member avatar updates
	if (itemStmts.length > 0 || avatarUpdates.size > 0) {
		const avatarStmts = [...avatarUpdates.entries()].map(([handle, url]) =>
			setMemberAvatarByHandleStmt(c.env.DB, row.user_id, handle, url),
		);
		const writeResults = await c.env.DB.batch([...itemStmts, ...avatarStmts]);
		for (let i = 0; i < itemStmts.length; i++) {
			if ((writeResults[i]?.meta?.changes ?? 0) > 0) accepted += 1;
			else deduped += 1;
		}
	}

	// Stage 4: Atomic token touch + count-dependent ingest log write
	await c.env.DB.batch([
		touchPushTokenStmt(c.env.DB, row.id),
		c.env.DB.prepare(
			`INSERT INTO ingest_logs
       (user_id, watchlist_id, attempted, accepted, deduped, rejected, errors_json, created_at_ms)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
		).bind(
			row.user_id,
			watchlistId,
			body.items.length,
			accepted,
			deduped,
			rejected,
			errors.length ? JSON.stringify(errors) : null,
			Date.now(),
		),
	]);

	return c.json({ ok: true, accepted, deduped, rejected, errors });
}
