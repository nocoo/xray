import type { ContentDayPoint, DashboardAggregates, DashboardLog } from "@xray/shared";

export const DASHBOARD_TREND_DAYS = 14;

type CountsRow = {
	watchlistCount: number;
	channelCount: number;
	groupCount: number;
	memberCount: number;
	contentCount: number;
	content24h: number;
	pendingAi: number;
};

type TrendRow = { date: string; count: number } & (
	{ channelId: null; channelName: null } | { channelId: number; channelName: string }
);

type LogRow = {
	id: number;
	watchlist_id: number | null;
	attempted: number;
	accepted: number;
	deduped: number;
	rejected: number;
	errors_json: string | null;
	created_at_ms: number;
	watchlist_name: string | null;
};

function emptyDay(date: string): ContentDayPoint {
	return { date, watchlists: 0, channels: 0, channelReports: [] };
}

export function utcDateKey(ms: number): string {
	return new Date(ms).toISOString().slice(0, 10);
}

export function eachUtcDay(nowMs: number, days: number): string[] {
	const start = Date.UTC(
		new Date(nowMs).getUTCFullYear(),
		new Date(nowMs).getUTCMonth(),
		new Date(nowMs).getUTCDate(),
	);
	const out: string[] = [];
	for (let i = days - 1; i >= 0; i--) {
		out.push(utcDateKey(start - i * 86_400_000));
	}
	return out;
}

export function fillUtcDays<T extends { date: string }>(
	nowMs: number,
	days: number,
	rows: T[],
	empty: (date: string) => T,
): T[] {
	const byDate = new Map(rows.map((r) => [r.date, r]));
	return eachUtcDay(nowMs, days).map((date) => byDate.get(date) ?? empty(date));
}

export async function getDashboardAggregates(
	db: D1Database,
	userId: string,
	nowMs = Date.now(),
): Promise<DashboardAggregates> {
	const since = nowMs - 24 * 3600_000;
	const trendSince = Date.parse(`${eachUtcDay(nowMs, DASHBOARD_TREND_DAYS)[0]}T00:00:00Z`);

	const [countsRes, trendRes, logsRes] = await db.batch([
		db
			.prepare(
				`SELECT
          (SELECT COUNT(*) FROM watchlists WHERE user_id = ?) AS watchlistCount,
          (SELECT COUNT(*) FROM channels WHERE user_id = ?) AS channelCount,
          (SELECT COUNT(*) FROM groups WHERE user_id = ?) AS groupCount,
          (SELECT COUNT(*) FROM watchlist_members WHERE user_id = ?) AS memberCount,
          (SELECT COUNT(*) FROM items WHERE user_id = ?)
            + (SELECT COUNT(*) FROM channel_articles WHERE user_id = ?) AS contentCount,
          (SELECT COUNT(*) FROM items WHERE user_id = ? AND ingested_at_ms >= ? AND ingested_at_ms <= ?)
            + (SELECT COUNT(*) FROM channel_articles WHERE user_id = ? AND created_at_ms >= ? AND created_at_ms <= ?) AS content24h,
          (SELECT COUNT(*)
           FROM items i
           JOIN watchlists w ON w.id = i.watchlist_id AND w.user_id = i.user_id
           WHERE i.user_id = ? AND w.translate_enabled = 1 AND i.translated_text IS NULL) AS pendingAi`,
			)
			.bind(
				userId,
				userId,
				userId,
				userId,
				userId,
				userId,
				userId,
				since,
				nowMs,
				userId,
				since,
				nowMs,
				userId,
			),
		db
			.prepare(
				`SELECT strftime('%Y-%m-%d', ingested_at_ms / 1000, 'unixepoch') AS date,
               NULL AS channelId, NULL AS channelName, COUNT(*) AS count
        FROM items WHERE user_id = ? AND ingested_at_ms BETWEEN ? AND ?
        GROUP BY date
        UNION ALL
        SELECT strftime('%Y-%m-%d', a.created_at_ms / 1000, 'unixepoch') AS date,
               a.channel_id, c.name, COUNT(*)
        FROM channel_articles a
        JOIN channels c ON c.id = a.channel_id AND c.user_id = a.user_id
        WHERE a.user_id = ? AND a.created_at_ms BETWEEN ? AND ?
        GROUP BY date, a.channel_id
        ORDER BY date, channelId`,
			)
			.bind(userId, trendSince, nowMs, userId, trendSince, nowMs),
		db
			.prepare(
				`SELECT l.id, l.watchlist_id, l.attempted, l.accepted, l.deduped, l.rejected,
                l.errors_json, l.created_at_ms, w.name AS watchlist_name
         FROM ingest_logs l
         LEFT JOIN watchlists w ON w.id = l.watchlist_id AND w.user_id = l.user_id
         WHERE l.user_id = ?
         ORDER BY l.created_at_ms DESC, l.id DESC
         LIMIT 12`,
			)
			.bind(userId),
	]);

	const counts = (countsRes?.results?.[0] ?? {}) as Partial<CountsRow>;
	const contentDays = (trendRes?.results ?? []) as TrendRow[];
	const logRows = (logsRes?.results ?? []) as LogRow[];

	const byDate = new Map<string, ContentDayPoint>();
	for (const row of contentDays) {
		const point = byDate.get(row.date) ?? emptyDay(row.date);
		if (row.channelId === null) point.watchlists = row.count;
		else {
			point.channels += row.count;
			point.channelReports.push({ id: row.channelId, name: row.channelName, count: row.count });
		}
		byDate.set(row.date, point);
	}

	const recentIngestLogs: DashboardLog[] = logRows.map((row) => ({
		id: row.id,
		watchlistId: row.watchlist_id,
		attempted: row.attempted,
		accepted: row.accepted,
		deduped: row.deduped,
		rejected: row.rejected,
		errorsJson: row.errors_json,
		createdAtMs: row.created_at_ms,
		watchlistName: row.watchlist_name ?? null,
	}));

	return {
		watchlistCount: Number(counts.watchlistCount ?? 0),
		channelCount: Number(counts.channelCount ?? 0),
		groupCount: Number(counts.groupCount ?? 0),
		memberCount: Number(counts.memberCount ?? 0),
		contentCount: Number(counts.contentCount ?? 0),
		content24h: Number(counts.content24h ?? 0),
		pendingAi: Number(counts.pendingAi ?? 0),
		contentTrend: fillUtcDays(nowMs, DASHBOARD_TREND_DAYS, [...byDate.values()], emptyDay),
		recentIngestLogs,
	};
}
