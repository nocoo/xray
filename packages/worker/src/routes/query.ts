import { parseContentQuery, tokenPermitsChannel, tokenPermitsWatchlist } from "@xray/shared";
import type { Context } from "hono";

import { jsonErr, jsonOk } from "../lib/http.js";
import { requirePushToken, touchPushToken } from "../lib/push-token-auth.js";
import { decodeQueryCursor } from "../lib/query-cursor.js";
import { listQuerySources, queryContent } from "../repos/query.js";
import type { AppEnv } from "../types.js";

export async function queryRoute(c: Context<AppEnv>) {
	c.header("Cache-Control", "no-store");
	const auth = await requirePushToken(c, "query:read");
	if (auth instanceof Response) return auth;
	if (c.req.path === "/api/v1/query/sources") {
		const sources = await listQuerySources(
			c.env.DB,
			auth.user.id,
			auth.resourceScope,
			auth.tokenId,
			auth.resourceScopeJson,
		);
		await touchPushToken(c.env.DB, auth.tokenId);
		return jsonOk(c, sources);
	}
	if (Object.values(c.req.queries()).some((values) => values.length !== 1))
		return jsonErr(c, "duplicate query parameter", 400);
	const parsed = parseContentQuery(c.req.query());
	if (!parsed.ok) return jsonErr(c, parsed.error, 400);
	const { source } = parsed.value;
	const permitted =
		source.kind === "watchlist"
			? tokenPermitsWatchlist(auth.resourceScope, source.id)
			: tokenPermitsChannel(auth.resourceScope, source.id);
	if (!permitted) return jsonErr(c, "Source is not permitted by this token", 403);
	const context = {
		tokenId: auth.tokenId,
		accessJson: auth.resourceScopeJson,
		query: parsed.value,
		key: auth.cursorKey,
	};
	const position = parsed.value.cursor
		? await decodeQueryCursor(parsed.value.cursor, context)
		: null;
	if (parsed.value.cursor && !position) return jsonErr(c, "invalid cursor", 400);
	const page = await queryContent(c.env.DB, auth.user.id, parsed.value, position, context);
	if (!page) return jsonErr(c, "Source not found", 404);
	await touchPushToken(c.env.DB, auth.tokenId);
	return jsonOk(c, page);
}
