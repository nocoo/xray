import { parseTranslationWriteBatch, TRANSLATIONS_BODY_MAX_BYTES } from "@xray/shared";
import type { Context } from "hono";

import { jsonErr, jsonOk, parseIdParam, readBoundedBody, requireUser } from "../lib/http.js";
import { writeItemTranslations } from "../repos/item-translations.js";
import { getWatchlist } from "../repos/watchlists.js";
import type { AppEnv } from "../types.js";

export async function putWatchlistTranslationsRoute(c: Context<AppEnv>) {
	const user = requireUser(c);
	if (user instanceof Response) return user;

	const watchlistId = parseIdParam(c.req.param("id"));
	if (!watchlistId) return jsonErr(c, "invalid id", 400);

	const wl = await getWatchlist(c.env.DB, user.id, watchlistId);
	if (!wl) return jsonErr(c, "Not found", 404);

	const body = await readBoundedBody(c, TRANSLATIONS_BODY_MAX_BYTES);
	if (!body.ok) return jsonErr(c, body.error, body.status);

	let raw: unknown;
	try {
		raw = JSON.parse(body.text);
	} catch {
		return jsonErr(c, "invalid json", 400);
	}

	const parsed = parseTranslationWriteBatch(raw);
	if (!parsed.ok) return jsonErr(c, parsed.error, 400);

	const result = await writeItemTranslations(c.env.DB, user.id, watchlistId, parsed.value);
	return jsonOk(c, result);
}
