import type { IngestLogDto } from "@xray/shared";

export type { IngestLogDto };

type IngestLogRow = {
	id: number;
	watchlist_id: number;
	attempted: number;
	accepted: number;
	deduped: number;
	rejected: number;
	errors_json: string | null;
	created_at_ms: number;
};

export async function listIngestLogsForWatchlist(
	db: D1Database,
	userId: string,
	watchlistId: number,
	limit = 20,
): Promise<IngestLogDto[]> {
	const lim =
		Number.isFinite(limit) && Math.trunc(limit) >= 1 ? Math.min(Math.trunc(limit), 100) : 20;
	const { results } = await db
		.prepare(
			`SELECT id, watchlist_id, attempted, accepted, deduped, rejected, errors_json, created_at_ms
       FROM ingest_logs
       WHERE user_id = ? AND watchlist_id = ?
       ORDER BY created_at_ms DESC, id DESC
       LIMIT ?`,
		)
		.bind(userId, watchlistId, lim)
		.all<IngestLogRow>();
	return (results ?? []).map((row) => ({
		id: row.id,
		watchlistId: row.watchlist_id,
		attempted: row.attempted,
		accepted: row.accepted,
		deduped: row.deduped,
		rejected: row.rejected,
		errorsJson: row.errors_json,
		createdAtMs: row.created_at_ms,
	}));
}
