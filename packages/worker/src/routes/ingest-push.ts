import {
	type CanonicalItem,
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
} from "@xray/shared";
import type { Context } from "hono";

import { readBoundedBody } from "../lib/http.js";
import { requirePushToken, touchPushToken } from "../lib/push-token-auth.js";
import { insertItemIgnore } from "../repos/items.js";
import { setMemberAvatarByHandle } from "../repos/members.js";
import { getWindowHours } from "../repos/settings.js";
import { getWatchlist } from "../repos/watchlists.js";
import type { AppEnv } from "../types.js";
import { isAllowedXAvatarUrl } from "./media-proxy.js";

const MAX_BODY_BYTES = 1_048_576;
const MAX_ITEMS = INGEST_MAX_ITEMS;

type ItemError = { index: number; code: string; message: string };

export async function ingestPushRoute(c: Context<AppEnv>) {
	const cl = c.req.header("content-length");
	if (cl && Number(cl) > MAX_BODY_BYTES) {
		return c.json({ ok: false, error: "payload too large" }, 413);
	}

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
	if (!Array.isArray(body.items)) {
		return c.json({ ok: false, error: "items required" }, 400);
	}
	if (body.items.length === 0) {
		return c.json({ ok: false, error: "items empty" }, 400);
	}
	if (body.items.length > MAX_ITEMS) {
		return c.json({ ok: false, error: `max ${MAX_ITEMS} items per request` }, 400);
	}

	const wl = await getWatchlist(c.env.DB, row.user_id, watchlistId);
	if (!wl) return c.json({ ok: false, error: "watchlist not found" }, 404);

	let windowHours: number;
	const options =
		body.options && typeof body.options === "object" && !Array.isArray(body.options)
			? (body.options as Record<string, unknown>)
			: undefined;
	const optWin = options?.apply_window_hours;
	if (optWin !== undefined && optWin !== null) {
		if (typeof optWin !== "number" || !Number.isInteger(optWin) || optWin < 1 || optWin > 168) {
			return c.json({ ok: false, error: "apply_window_hours must be 1..168" }, 400);
		}
		windowHours = optWin;
	} else {
		windowHours = await getWindowHours(c.env.DB, row.user_id);
	}
	const windowMs = windowHours * 3600_000;
	const now = Date.now();

	const { results: memberRows } = await c.env.DB.prepare(
		`SELECT id, source_type, external_author_id, handle, avatar_url FROM watchlist_members
     WHERE user_id = ? AND watchlist_id = ?`,
	)
		.bind(row.user_id, watchlistId)
		.all<{
			id: number;
			source_type: string;
			external_author_id: string | null;
			handle: string;
			avatar_url: string | null;
		}>();
	const members = memberRows ?? [];

	let accepted = 0;
	let deduped = 0;
	let rejected = 0;
	const errors: ItemError[] = [];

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
		const matched = matchMember(members, item.source_type, authorId, authorUsername);
		const memberId = matched?.id ?? null;
		const result = await insertItemIgnore(c.env.DB, row.user_id, {
			watchlistId,
			sourceType: item.source_type,
			externalId: item.external_id,
			memberId,
			authorUsername,
			title: canonicalTitle(item),
			text: canonicalText(item),
			createdAtMs,
			payload: item,
		});
		if (result === "accepted") accepted += 1;
		else deduped += 1;

		if (matched && item.source_type === "x.com") {
			const avatarUrl = resolveAuthorAvatar(item);
			if (isAllowedXAvatarUrl(avatarUrl) && avatarUrl !== matched.avatar_url) {
				await setMemberAvatarByHandle(c.env.DB, row.user_id, matched.handle, avatarUrl);
				matched.avatar_url = avatarUrl;
			}
		}
	}

	await touchPushToken(c.env.DB, row.id);

	await c.env.DB.prepare(
		`INSERT INTO ingest_logs
     (user_id, watchlist_id, attempted, accepted, deduped, rejected, errors_json, created_at_ms)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
	)
		.bind(
			row.user_id,
			watchlistId,
			body.items.length,
			accepted,
			deduped,
			rejected,
			errors.length ? JSON.stringify(errors) : null,
			Date.now(),
		)
		.run();

	return c.json({ ok: true, accepted, deduped, rejected, errors });
}

function matchMember<
	T extends {
		id: number;
		source_type: string;
		external_author_id: string | null;
		handle: string;
	},
>(
	members: T[],
	sourceType: SourceType,
	authorId: string | null,
	authorUsername: string | null,
): T | null {
	const same = members.filter((m) => m.source_type === sourceType);
	if (authorId) {
		const byId = same.find((m) => m.external_author_id === authorId);
		if (byId) return byId;
	}
	if (authorUsername) {
		const h = normalizeHandle(authorUsername);
		const byHandle = same.find((m) => m.handle === h);
		if (byHandle) return byHandle;
	}
	return null;
}

// keep type used for clarity
export type { CanonicalItem };
