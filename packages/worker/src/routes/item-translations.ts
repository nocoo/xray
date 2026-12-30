import { parseTranslationWriteBatch, TRANSLATIONS_BODY_MAX_BYTES } from "@xray/shared";
import type { Context } from "hono";

import { jsonErr, jsonOk, parseIdParam, readBoundedJson, requireUser } from "../lib/http.js";
import { writeItemTranslations } from "../repos/item-translations.js";
import { getWatchlist } from "../repos/watchlists.js";
import type { AppEnv } from "../types.js";

export async function putWatchlistTranslationsRoute(c: Context<AppEnv>) {
	const user = requireUser(c);
	if (user instanceof Response) return user;

	const watchlistId = parseIdParam(c.req.param("id"));
	if (!watchlistId) return jsonErr(c, "invalid id", 400);
	if (!(await getWatchlist(c.env.DB, user.id, watchlistId))) return jsonErr(c, "Not found", 404);

	const body = await readBoundedJson(c, TRANSLATIONS_BODY_MAX_BYTES, "invalid json");
	if (!body.ok) return jsonErr(c, body.error, body.status);

	const parsed = parseTranslationWriteBatch(body.value);
	if (!parsed.ok) return jsonErr(c, parsed.error, 400);

	return jsonOk(c, await writeItemTranslations(c.env.DB, user.id, watchlistId, parsed.value));
}
