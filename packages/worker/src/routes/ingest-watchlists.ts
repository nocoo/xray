import { isSourceType } from "@xray/shared";
import type { Context } from "hono";

import { presentationTime } from "../lib/env.js";
import {
	jsonErr,
	jsonOk,
	parseIdParam,
	parseMemberCreateBody,
	parseMemberPatchBody,
} from "../lib/http.js";
import { requirePushToken, touchPushToken } from "../lib/push-token-auth.js";
import { deleteItem, getItem, ItemCursorError, listItems, updateItem } from "../repos/items.js";
import {
	addMember,
	deleteMember,
	listMembers,
	MemberConflictError,
	MemberValidationError,
	updateMember,
} from "../repos/members.js";
import { getWatchlist } from "../repos/watchlists.js";
import type { AppEnv } from "../types.js";

const DAY_MS = 86_400_000;
const MAX_DAYS = 365;
const MAX_TITLE_LEN = 500;
const MAX_TEXT_LEN = 20_000;
const MAX_AUTHOR_LEN = 120;

const ALLOWED_ITEM_PATCH_KEYS = new Set(["title", "text", "authorUsername"]);

function parseItemPatchBody(
	raw: unknown,
):
	| { ok: true; value: { title?: string | null; text?: string; authorUsername?: string | null } }
	| { ok: false; error: string } {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
		return { ok: false, error: "invalid body" };
	}
	const o = raw as Record<string, unknown>;
	const keys = Object.keys(o);
	if (keys.length === 0) return { ok: false, error: "at least one field required" };
	if (keys.some((k) => !ALLOWED_ITEM_PATCH_KEYS.has(k))) {
		return { ok: false, error: "unknown field" };
	}
	const out: { title?: string | null; text?: string; authorUsername?: string | null } = {};
	if ("title" in o) {
		if (o.title !== null && typeof o.title !== "string") {
			return { ok: false, error: "invalid title" };
		}
		if (typeof o.title === "string" && o.title.trim().length > MAX_TITLE_LEN) {
			return { ok: false, error: "title too long" };
		}
		out.title = o.title;
	}
	if ("text" in o) {
		if (typeof o.text !== "string" || !o.text.trim()) {
			return { ok: false, error: "text must be non-empty string" };
		}
		if (o.text.trim().length > MAX_TEXT_LEN) {
			return { ok: false, error: "text too long" };
		}
		out.text = o.text;
	}
	if ("authorUsername" in o) {
		if (o.authorUsername !== null && typeof o.authorUsername !== "string") {
			return { ok: false, error: "invalid authorUsername" };
		}
		if (typeof o.authorUsername === "string" && o.authorUsername.trim().length > MAX_AUTHOR_LEN) {
			return { ok: false, error: "authorUsername too long" };
		}
		out.authorUsername = o.authorUsername;
	}
	return { ok: true, value: out };
}

export async function ingestListItemsRoute(c: Context<AppEnv>) {
	const auth = await requirePushToken(c, "posts:read");
	if (auth instanceof Response) return auth;
	const id = parseIdParam(c.req.param("id"));
	if (!id) return jsonErr(c, "invalid id", 400);
	const wl = await getWatchlist(c.env.DB, auth.user.id, id);
	if (!wl) return jsonErr(c, "Not found", 404);
	const limit = Number(c.req.query("limit") ?? "50");
	const cursor = c.req.query("cursor") || null;
	const st = c.req.query("source_type");
	const sourceType = st && isSourceType(st) ? st : null;
	const daysParam = c.req.query("days");
	let sinceMs: number | null = null;
	if (daysParam !== undefined && daysParam !== "") {
		const days = Number(daysParam);
		if (!Number.isInteger(days) || days < 1 || days > MAX_DAYS) {
			return jsonErr(c, "invalid days", 400);
		}
		sinceMs = presentationTime(c.env) - days * DAY_MS;
	}
	try {
		const data = await listItems(c.env.DB, auth.user.id, id, {
			limit: Number.isFinite(limit) ? limit : 50,
			cursor,
			sourceType,
			sinceMs,
		});
		await touchPushToken(c.env.DB, auth.tokenId);
		return jsonOk(c, data);
	} catch (e) {
		if (e instanceof ItemCursorError) return jsonErr(c, e.message, 400);
		throw e;
	}
}

export async function ingestGetItemRoute(c: Context<AppEnv>) {
	const auth = await requirePushToken(c, "posts:read");
	if (auth instanceof Response) return auth;
	const wlId = parseIdParam(c.req.param("id"));
	const itemId = parseIdParam(c.req.param("itemId"));
	if (!wlId || !itemId) return jsonErr(c, "invalid id", 400);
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
	const parsed = parseItemPatchBody(await c.req.json().catch(() => null));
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
	const wl = await getWatchlist(c.env.DB, auth.user.id, id);
	if (!wl) return jsonErr(c, "Not found", 404);
	const data = await listMembers(c.env.DB, auth.user.id, id);
	await touchPushToken(c.env.DB, auth.tokenId);
	return jsonOk(c, data);
}

export async function ingestAddMemberRoute(c: Context<AppEnv>) {
	const auth = await requirePushToken(c, "members:write");
	if (auth instanceof Response) return auth;
	const id = parseIdParam(c.req.param("id"));
	if (!id) return jsonErr(c, "invalid id", 400);
	const wl = await getWatchlist(c.env.DB, auth.user.id, id);
	if (!wl) return jsonErr(c, "Not found", 404);
	const parsed = parseMemberCreateBody(await c.req.json().catch(() => null));
	if (!parsed.ok) return jsonErr(c, parsed.error, 400);
	if (!isSourceType(parsed.value.sourceType)) {
		return jsonErr(c, "sourceType and handle required", 400);
	}
	try {
		const data = await addMember(c.env.DB, auth.user.id, id, {
			sourceType: parsed.value.sourceType,
			handle: parsed.value.handle,
			displayName: parsed.value.displayName,
			note: parsed.value.note,
			externalAuthorId: parsed.value.externalAuthorId,
			tagIds: parsed.value.tagIds,
		});
		await touchPushToken(c.env.DB, auth.tokenId);
		return jsonOk(c, data, 201);
	} catch (e) {
		if (e instanceof MemberValidationError) return jsonErr(c, e.message, 400);
		if (e instanceof MemberConflictError) return jsonErr(c, e.message, 409);
		throw e;
	}
}

export async function ingestPatchMemberRoute(c: Context<AppEnv>) {
	const auth = await requirePushToken(c, "members:write");
	if (auth instanceof Response) return auth;
	const wlId = parseIdParam(c.req.param("id"));
	const memberId = parseIdParam(c.req.param("memberId"));
	if (!wlId || !memberId) return jsonErr(c, "invalid id", 400);
	const parsed = parseMemberPatchBody(await c.req.json().catch(() => null));
	if (!parsed.ok) return jsonErr(c, parsed.error, 400);
	try {
		const data = await updateMember(c.env.DB, auth.user.id, memberId, parsed.value, {
			watchlistId: wlId,
		});
		if (!data) return jsonErr(c, "Not found", 404);
		await touchPushToken(c.env.DB, auth.tokenId);
		return jsonOk(c, data);
	} catch (e) {
		if (e instanceof MemberValidationError) return jsonErr(c, e.message, 400);
		throw e;
	}
}

export async function ingestDeleteMemberRoute(c: Context<AppEnv>) {
	const auth = await requirePushToken(c, "members:write");
	if (auth instanceof Response) return auth;
	const wlId = parseIdParam(c.req.param("id"));
	const memberId = parseIdParam(c.req.param("memberId"));
	if (!wlId || !memberId) return jsonErr(c, "invalid id", 400);
	const ok = await deleteMember(c.env.DB, auth.user.id, memberId, { watchlistId: wlId });
	if (!ok) return jsonErr(c, "Not found", 404);
	await touchPushToken(c.env.DB, auth.tokenId);
	return jsonOk(c, { deleted: true });
}
