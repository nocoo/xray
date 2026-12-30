import { isSourceType } from "@xray/shared";
import type { Context } from "hono";

import { presentationTime } from "../lib/env.js";
import { jsonErr, jsonOk, parseIdParam, requireUser } from "../lib/http.js";
import { deleteItem, ItemCursorError, listItems } from "../repos/items.js";
import { getWatchlist } from "../repos/watchlists.js";
import type { AppEnv } from "../types.js";

const DAY_MS = 86_400_000;
const MAX_DAYS = 365;

export async function handleListWatchlistItems(
	c: Context<AppEnv>,
	userId: string,
	watchlistId: number,
	onSuccess?: () => Promise<void>,
) {
	const wl = await getWatchlist(c.env.DB, userId, watchlistId);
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
		const data = await listItems(c.env.DB, userId, watchlistId, {
			limit: Number.isFinite(limit) ? limit : 50,
			cursor,
			sourceType,
			sinceMs,
		});
		if (onSuccess) await onSuccess();
		return jsonOk(c, data);
	} catch (e) {
		if (e instanceof ItemCursorError) return jsonErr(c, e.message, 400);
		throw e;
	}
}

export async function listItemsRoute(c: Context<AppEnv>) {
	const user = requireUser(c);
	if (user instanceof Response) return user;
	const id = parseIdParam(c.req.param("id"));
	if (!id) return jsonErr(c, "invalid id", 400);
	return handleListWatchlistItems(c, user.id, id);
}

export async function deleteItemRoute(c: Context<AppEnv>) {
	const user = requireUser(c);
	if (user instanceof Response) return user;
	const itemId = parseIdParam(c.req.param("itemId"));
	if (!itemId) return jsonErr(c, "invalid item id", 400);
	const ok = await deleteItem(c.env.DB, user.id, itemId);
	if (!ok) return jsonErr(c, "Not found", 404);
	return jsonOk(c, { deleted: true });
}
