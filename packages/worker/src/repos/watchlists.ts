import type { WatchlistDto } from "@xray/shared";

export type { WatchlistDto };

export type WatchlistRow = {
	id: number;
	user_id: string;
	name: string;
	description: string | null;
	icon: string;
	translate_enabled: number;
	created_at_ms: number;
	member_count?: number;
};

export function toWatchlistDto(row: WatchlistRow): WatchlistDto {
	return {
		id: row.id,
		name: row.name,
		description: row.description,
		icon: row.icon,
		translateEnabled: row.translate_enabled === 1,
		createdAtMs: row.created_at_ms,
		memberCount: row.member_count ?? 0,
	};
}

const WATCHLIST_SELECT = `SELECT w.*,
  (SELECT COUNT(*) FROM watchlist_members m WHERE m.watchlist_id = w.id) AS member_count
 FROM watchlists w
 WHERE w.user_id = ?`;

export async function listWatchlists(db: D1Database, userId: string): Promise<WatchlistDto[]> {
	const { results } = await db
		.prepare(`${WATCHLIST_SELECT} ORDER BY w.id ASC`)
		.bind(userId)
		.all<WatchlistRow>();
	return (results ?? []).map(toWatchlistDto);
}

export async function getWatchlist(
	db: D1Database,
	userId: string,
	id: number,
): Promise<WatchlistDto | null> {
	const row = await db
		.prepare(`${WATCHLIST_SELECT} AND w.id = ? LIMIT 1`)
		.bind(userId, id)
		.first<WatchlistRow>();
	return row ? toWatchlistDto(row) : null;
}

export async function createWatchlist(
	db: D1Database,
	userId: string,
	input: { name: string; description?: string | null; icon?: string; translateEnabled?: boolean },
): Promise<WatchlistDto> {
	const row = await db
		.prepare(
			`INSERT INTO watchlists (user_id, name, description, icon, translate_enabled, created_at_ms)
       VALUES (?, ?, ?, ?, ?, ?) RETURNING *`,
		)
		.bind(
			userId,
			input.name.trim(),
			input.description?.trim() || null,
			(input.icon?.trim() || "eye").slice(0, 64),
			input.translateEnabled === false ? 0 : 1,
			Date.now(),
		)
		.first<WatchlistRow>();
	if (!row) throw new Error("failed to load created watchlist");
	return toWatchlistDto(row);
}

export async function updateWatchlist(
	db: D1Database,
	userId: string,
	id: number,
	input: {
		name?: string;
		description?: string | null;
		icon?: string;
		translateEnabled?: boolean;
	},
): Promise<WatchlistDto | null> {
	const sets: string[] = [];
	const params: unknown[] = [];
	if (input.name !== undefined) {
		sets.push("name = ?");
		params.push(input.name.trim());
	}
	if (input.description !== undefined) {
		sets.push("description = ?");
		params.push(input.description?.trim() || null);
	}
	if (input.icon !== undefined) {
		sets.push("icon = ?");
		params.push(input.icon.trim().slice(0, 64) || "eye");
	}
	if (input.translateEnabled !== undefined) {
		sets.push("translate_enabled = ?");
		params.push(input.translateEnabled ? 1 : 0);
	}
	if (sets.length === 0) return getWatchlist(db, userId, id);

	const [, selected] = await db.batch<WatchlistRow>([
		db
			.prepare(`UPDATE watchlists SET ${sets.join(", ")} WHERE user_id = ? AND id = ?`)
			.bind(...params, userId, id),
		db.prepare(`${WATCHLIST_SELECT} AND w.id = ? LIMIT 1`).bind(userId, id),
	]);
	const row = selected?.results?.[0];
	return row ? toWatchlistDto(row) : null;
}

export async function deleteWatchlist(
	db: D1Database,
	userId: string,
	id: number,
): Promise<boolean> {
	const result = await db
		.prepare(`DELETE FROM watchlists WHERE user_id = ? AND id = ?`)
		.bind(userId, id)
		.run();
	return (result.meta.changes ?? 0) > 0;
}
