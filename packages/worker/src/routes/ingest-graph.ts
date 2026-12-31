import { tokenPermitsWatchlist } from "@xray/shared";
import type { Context } from "hono";

import { requirePushToken } from "../lib/push-token-auth.js";
import { touchPushTokenStmt } from "../repos/tokens.js";
import type { AppEnv } from "../types.js";

type GraphRow = {
	watchlist_id: number;
	watchlist_name: string;
	member_handle: string | null;
};

export async function ingestGraphRoute(c: Context<AppEnv>) {
	const auth = await requirePushToken(c, "ingest:read");
	if (auth instanceof Response) return auth;

	const [graphRes] = await c.env.DB.batch([
		c.env.DB.prepare(
			`SELECT w.id AS watchlist_id, w.name AS watchlist_name, m.handle AS member_handle
       FROM watchlists w
       LEFT JOIN watchlist_members m
         ON m.watchlist_id = w.id AND m.user_id = w.user_id AND m.source_type = 'x.com'
       WHERE w.user_id = ?
       ORDER BY w.id ASC, m.id ASC`,
		).bind(auth.user.id),
		touchPushTokenStmt(c.env.DB, auth.tokenId),
	]);

	const watchlists: Array<{
		id: number;
		name: string;
		members: Array<{ handle: string; sourceType: "x.com" }>;
	}> = [];
	const byId = new Map<number, (typeof watchlists)[number]>();
	for (const row of (graphRes?.results ?? []) as GraphRow[]) {
		if (!tokenPermitsWatchlist(auth.resourceScope, row.watchlist_id)) continue;
		let entry = byId.get(row.watchlist_id);
		if (!entry) {
			entry = { id: row.watchlist_id, name: row.watchlist_name, members: [] };
			byId.set(row.watchlist_id, entry);
			watchlists.push(entry);
		}
		if (row.member_handle !== null) {
			entry.members.push({ handle: row.member_handle, sourceType: "x.com" });
		}
	}

	return c.json({ watchlists });
}
