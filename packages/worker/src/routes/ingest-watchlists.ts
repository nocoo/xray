import { findUnknownKey, isRecord, tokenPermitsWatchlist } from "@xray/shared";
import type { Context } from "hono";

import { jsonErr, jsonOk, parseIdParam, readJson } from "../lib/http.js";
import { requirePushToken, touchPushToken } from "../lib/push-token-auth.js";
import { deleteItem, getItem, updateItem } from "../repos/items.js";
import type { AppEnv } from "../types.js";
import { handleListWatchlistItems } from "./items.js";
import {
	handleAddMember,
	handleDeleteMember,
	handleListMembers,
	handlePatchMember,
} from "./watchlists.js";

const MAX_TITLE_LEN = 500;
const MAX_TEXT_LEN = 20_000;
const MAX_AUTHOR_LEN = 120;
const ALLOWED_ITEM_PATCH_KEYS = ["title", "text", "authorUsername"] as const;

function parseItemPatchBody(
	raw: unknown,
):
	| { ok: true; value: { title?: string | null; text?: string; authorUsername?: string | null } }
	| { ok: false; error: string } {
	if (!isRecord(raw)) return { ok: false, error: "invalid body" };
	if (Object.keys(raw).length === 0) return { ok: false, error: "at least one field required" };
	if (findUnknownKey(raw, ALLOWED_ITEM_PATCH_KEYS) !== null)
		return { ok: false, error: "unknown field" };
	const out: { title?: string | null; text?: string; authorUsername?: string | null } = {};
	if ("title" in raw) {
		if (raw.title !== null && typeof raw.title !== "string")
			return { ok: false, error: "invalid title" };
		if (typeof raw.title === "string" && raw.title.trim().length > MAX_TITLE_LEN)
			return { ok: false, error: "title too long" };
		out.title = raw.title;
	}
	if ("text" in raw) {
		if (typeof raw.text !== "string" || !raw.text.trim())
			return { ok: false, error: "text must be non-empty string" };
		if (raw.text.trim().length > MAX_TEXT_LEN) return { ok: false, error: "text too long" };
		out.text = raw.text;
	}
	if ("authorUsername" in raw) {
		if (raw.authorUsername !== null && typeof raw.authorUsername !== "string")
			return { ok: false, error: "invalid authorUsername" };
		if (typeof raw.authorUsername === "string" && raw.authorUsername.trim().length > MAX_AUTHOR_LEN)
			return { ok: false, error: "authorUsername too long" };
		out.authorUsername = raw.authorUsername;
	}
	return { ok: true, value: out };
}

export async function ingestListItemsRoute(c: Context<AppEnv>) {
	const auth = await requirePushToken(c, "posts:read");
	if (auth instanceof Response) return auth;
	const id = parseIdParam(c.req.param("id"));
	if (!id) return jsonErr(c, "invalid id", 400);
	if (!tokenPermitsWatchlist(auth.resourceScope, id)) {
		return jsonErr(c, "Watchlist is not permitted by this token", 403);
	}
	return handleListWatchlistItems(c, auth.user.id, id, () =>
		touchPushToken(c.env.DB, auth.tokenId),
	);
}

export async function ingestGetItemRoute(c: Context<AppEnv>) {
	const auth = await requirePushToken(c, "posts:read");
	if (auth instanceof Response) return auth;
	const wlId = parseIdParam(c.req.param("id"));
	const itemId = parseIdParam(c.req.param("itemId"));
	if (!wlId || !itemId) return jsonErr(c, "invalid id", 400);
	if (!tokenPermitsWatchlist(auth.resourceScope, wlId)) {
		return jsonErr(c, "Watchlist is not permitted by this token", 403);
	}
	const data = await getItem(c.env.DB, auth.user.id, itemId, { watchlistId: wlId });
	if (!data) return jsonErr(c, "Not found", 404);
	await touchPushToken(c.env.DB, auth.tokenId);
	return jsonOk(c, data);
}

export async function ingestPatchItemRoute(c: Context<AppEnv>) {
	const auth = await requirePushToken(c, "posts:write");
	if (auth instanceof Response) return auth;
	const wlId = parseIdParam(c.req.param("id"));
	const itemId = parseIdParam(c.req.param("itemId"));
	if (!wlId || !itemId) return jsonErr(c, "invalid id", 400);
	if (!tokenPermitsWatchlist(auth.resourceScope, wlId)) {
		return jsonErr(c, "Watchlist is not permitted by this token", 403);
	}
	const parsed = parseItemPatchBody(await readJson(c));
	if (!parsed.ok) return jsonErr(c, parsed.error, 400);
	const data = await updateItem(c.env.DB, auth.user.id, itemId, parsed.value, {
		watchlistId: wlId,
	});
	if (!data) return jsonErr(c, "Not found", 404);
	await touchPushToken(c.env.DB, auth.tokenId);
	return jsonOk(c, data);
}

export async function ingestDeleteItemRoute(c: Context<AppEnv>) {
	const auth = await requirePushToken(c, "posts:write");
	if (auth instanceof Response) return auth;
	const wlId = parseIdParam(c.req.param("id"));
	const itemId = parseIdParam(c.req.param("itemId"));
	if (!wlId || !itemId) return jsonErr(c, "invalid id", 400);
	if (!tokenPermitsWatchlist(auth.resourceScope, wlId)) {
		return jsonErr(c, "Watchlist is not permitted by this token", 403);
	}
	const ok = await deleteItem(c.env.DB, auth.user.id, itemId, { watchlistId: wlId });
	if (!ok) return jsonErr(c, "Not found", 404);
	await touchPushToken(c.env.DB, auth.tokenId);
	return jsonOk(c, { deleted: true });
}

export async function ingestListMembersRoute(c: Context<AppEnv>) {
	const auth = await requirePushToken(c, "members:read");
	if (auth instanceof Response) return auth;
	const id = parseIdParam(c.req.param("id"));
	if (!id) return jsonErr(c, "invalid id", 400);
	if (!tokenPermitsWatchlist(auth.resourceScope, id)) {
		return jsonErr(c, "Watchlist is not permitted by this token", 403);
	}
	return handleListMembers(c, auth.user.id, id, () => touchPushToken(c.env.DB, auth.tokenId));
}

export async function ingestAddMemberRoute(c: Context<AppEnv>) {
	const auth = await requirePushToken(c, "members:write");
	if (auth instanceof Response) return auth;
	const id = parseIdParam(c.req.param("id"));
	if (!id) return jsonErr(c, "invalid id", 400);
	if (!tokenPermitsWatchlist(auth.resourceScope, id)) {
		return jsonErr(c, "Watchlist is not permitted by this token", 403);
	}
	return handleAddMember(c, auth.user.id, id, () => touchPushToken(c.env.DB, auth.tokenId));
}

export async function ingestPatchMemberRoute(c: Context<AppEnv>) {
	const auth = await requirePushToken(c, "members:write");
	if (auth instanceof Response) return auth;
	const wlId = parseIdParam(c.req.param("id"));
	const memberId = parseIdParam(c.req.param("memberId"));
	if (!wlId || !memberId) return jsonErr(c, "invalid id", 400);
	if (!tokenPermitsWatchlist(auth.resourceScope, wlId)) {
		return jsonErr(c, "Watchlist is not permitted by this token", 403);
	}
	return handlePatchMember(c, auth.user.id, wlId, memberId, () =>
		touchPushToken(c.env.DB, auth.tokenId),
	);
}

export async function ingestDeleteMemberRoute(c: Context<AppEnv>) {
	const auth = await requirePushToken(c, "members:write");
	if (auth instanceof Response) return auth;
	const wlId = parseIdParam(c.req.param("id"));
	const memberId = parseIdParam(c.req.param("memberId"));
	if (!wlId || !memberId) return jsonErr(c, "invalid id", 400);
	if (!tokenPermitsWatchlist(auth.resourceScope, wlId)) {
		return jsonErr(c, "Watchlist is not permitted by this token", 403);
	}
	return handleDeleteMember(c, auth.user.id, wlId, memberId, () =>
		touchPushToken(c.env.DB, auth.tokenId),
	);
}
