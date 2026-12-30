import {
	CHANNEL_TOKEN_SCOPES,
	type ChannelKey,
	type ManagedToken,
	type QueryTokenInput,
	WATCHLIST_TOKEN_SCOPES,
} from "@xray/shared";

import { bytesToHex } from "../lib/encoding.js";

export type PushTokenRow = {
	id: number;
	user_id: string;
	token_prefix: string;
	token_hash: string;
	label: string;
	scopes: string;
	created_at_ms: number;
	last_used_at_ms: number | null;
	revoked_at_ms: number | null;
	channel_id: number | null;
	query_access?: string | null;
	query_cursor_key?: string | null;
};

export type PushTokenDto = {
	id: number;
	label: string;
	tokenPrefix: string;
	scopes: string[];
	createdAtMs: number;
	lastUsedAtMs: number | null;
	revokedAtMs: number | null;
};

export const DEFAULT_INGEST_SCOPES = WATCHLIST_TOKEN_SCOPES;
export const CHANNEL_KEY_SCOPES = CHANNEL_TOKEN_SCOPES;

const VALID_QUERY_ACCESS = `
 (SELECT COUNT(*) FROM watchlists WHERE user_id = ? AND id IN (SELECT value FROM json_each(?, '$.watchlistIds'))) = json_array_length(?, '$.watchlistIds')
 AND (SELECT COUNT(*) FROM channels WHERE user_id = ? AND id IN (SELECT value FROM json_each(?, '$.channelIds'))) = json_array_length(?, '$.channelIds')`;

function parseJsonArray<T>(raw: string | null | undefined, fallback: T[]): T[] {
	if (!raw) return fallback;
	try {
		const parsed = JSON.parse(raw) as unknown;
		return Array.isArray(parsed) ? (parsed as T[]) : fallback;
	} catch {
		return fallback;
	}
}

export async function listPushTokens(db: D1Database, userId: string): Promise<PushTokenDto[]> {
	const { results } = await db
		.prepare(
			`SELECT * FROM push_tokens
			 WHERE user_id = ? AND revoked_at_ms IS NULL AND channel_id IS NULL AND query_access IS NULL
			 ORDER BY id DESC`,
		)
		.bind(userId)
		.all<PushTokenRow>();
	return (results ?? []).map((row) => ({
		id: row.id,
		label: row.label,
		tokenPrefix: row.token_prefix,
		scopes: parseJsonArray<string>(row.scopes, [...DEFAULT_INGEST_SCOPES]).map(String),
		createdAtMs: row.created_at_ms,
		lastUsedAtMs: row.last_used_at_ms,
		revokedAtMs: row.revoked_at_ms,
	}));
}

export async function createPushToken(
	db: D1Database,
	userId: string,
	label: string,
	tokenPrefix: string,
	tokenHash: string,
	scopes: string[] = [...DEFAULT_INGEST_SCOPES],
	channelId?: number,
): Promise<PushTokenDto> {
	const now = Date.now();
	const trimmed = label.trim();
	const result = await db
		.prepare(
			`INSERT INTO push_tokens
       (user_id, token_prefix, token_hash, label, scopes, created_at_ms, channel_id)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
		)
		.bind(userId, tokenPrefix, tokenHash, trimmed, JSON.stringify(scopes), now, channelId ?? null)
		.run();
	return {
		id: Number(result.meta.last_row_id),
		label: trimmed,
		tokenPrefix,
		scopes,
		createdAtMs: now,
		lastUsedAtMs: null,
		revokedAtMs: null,
	};
}

export async function revokePushToken(
	db: D1Database,
	userId: string,
	id: number,
): Promise<boolean> {
	const result = await db
		.prepare(
			`UPDATE push_tokens SET revoked_at_ms = ?
       WHERE id = ? AND user_id = ? AND revoked_at_ms IS NULL AND query_access IS NULL`,
		)
		.bind(Date.now(), id, userId)
		.run();
	return (result.meta.changes ?? 0) > 0;
}

export async function findActiveTokenByHash(
	db: D1Database,
	tokenHash: string,
): Promise<PushTokenRow | null> {
	return db
		.prepare(`SELECT * FROM push_tokens WHERE token_hash = ? AND revoked_at_ms IS NULL LIMIT 1`)
		.bind(tokenHash)
		.first<PushTokenRow>();
}

export function touchPushTokenStmt(db: D1Database, id: number): D1PreparedStatement {
	return db.prepare(`UPDATE push_tokens SET last_used_at_ms = ? WHERE id = ?`).bind(Date.now(), id);
}

export async function touchPushToken(db: D1Database, id: number): Promise<void> {
	await touchPushTokenStmt(db, id).run();
}

export async function listChannelKeys(
	db: D1Database,
	userId: string,
	channelId: number,
): Promise<ChannelKey[]> {
	const { results } = await db
		.prepare(
			`SELECT id, channel_id, label, token_prefix, scopes, created_at_ms, last_used_at_ms,
 (SELECT json_group_array(json_object('id', t.id, 'name', t.name)) FROM channel_key_tags kt
 JOIN tags t ON t.id = kt.tag_id WHERE kt.key_id = push_tokens.id AND t.user_id = push_tokens.user_id) AS tags_json
			 FROM push_tokens
			 WHERE user_id = ? AND channel_id = ? AND revoked_at_ms IS NULL
			 ORDER BY id ASC`,
		)
		.bind(userId, channelId)
		.all<{
			tags_json?: string;
			id: number;
			channel_id: number;
			label: string;
			token_prefix: string;
			scopes: string;
			created_at_ms: number;
			last_used_at_ms: number | null;
		}>();
	return (results ?? []).map((r) => ({
		id: r.id,
		tags: parseJsonArray(r.tags_json, []),
		channelId: r.channel_id,
		label: r.label,
		tokenPrefix: r.token_prefix,
		scopes: parseJsonArray<string>(r.scopes, ["articles:write"]).map(String),
		createdAtMs: r.created_at_ms,
		lastUsedAtMs: r.last_used_at_ms,
	}));
}

export async function createChannelKey(
	db: D1Database,
	userId: string,
	channelId: number,
	label: string,
	tokenPrefix: string,
	tokenHash: string,
	scopes: string[] = [...CHANNEL_KEY_SCOPES],
): Promise<ChannelKey> {
	const dto = await createPushToken(db, userId, label, tokenPrefix, tokenHash, scopes, channelId);
	return {
		id: dto.id,
		tags: [],
		channelId,
		label: dto.label,
		tokenPrefix: dto.tokenPrefix,
		scopes: dto.scopes,
		createdAtMs: dto.createdAtMs,
		lastUsedAtMs: dto.lastUsedAtMs,
	};
}

export async function revokeChannelKey(
	db: D1Database,
	userId: string,
	channelId: number,
	keyId: number,
): Promise<boolean> {
	const result = await db
		.prepare(
			`UPDATE push_tokens SET revoked_at_ms = ?
			 WHERE id = ? AND user_id = ? AND channel_id = ? AND revoked_at_ms IS NULL`,
		)
		.bind(Date.now(), keyId, userId, channelId)
		.run();
	return (result.meta.changes ?? 0) > 0;
}

export async function listManagedTokens(db: D1Database, userId: string): Promise<ManagedToken[]> {
	const { results } = await db
		.prepare(
			`SELECT t.id, t.label, t.token_prefix, t.scopes, t.created_at_ms, t.last_used_at_ms, t.query_access,
 t.channel_id, c.name AS channel_name,
 (SELECT json_group_array(json_object('id', tg.id, 'name', tg.name)) FROM channel_key_tags kt
 JOIN tags tg ON tg.id = kt.tag_id WHERE kt.key_id = t.id AND tg.user_id = t.user_id) AS tags_json
			 FROM push_tokens t
			 LEFT JOIN channels c ON c.id = t.channel_id AND c.user_id = t.user_id
			 WHERE t.user_id = ? AND t.revoked_at_ms IS NULL
			 ORDER BY t.id DESC`,
		)
		.bind(userId)
		.all<{
			query_access?: string | null;
			id: number;
			label: string;
			token_prefix: string;
			scopes: string;
			created_at_ms: number;
			last_used_at_ms: number | null;
			channel_id: number | null;
			channel_name: string | null;
			tags_json?: string | null;
		}>();
	return (results ?? []).map((r) => ({
		kind: r.query_access != null ? "query" : r.channel_id != null ? "channel" : "watchlist",
		queryAccess: r.query_access != null ? JSON.parse(r.query_access) : null,
		id: r.id,
		label: r.label,
		tokenPrefix: r.token_prefix,
		scopes: parseJsonArray<string>(r.scopes, []).map(String),
		createdAtMs: r.created_at_ms,
		lastUsedAtMs: r.last_used_at_ms,
		channelId: r.channel_id,
		channelName: r.channel_name,
		tags: parseJsonArray(r.tags_json, []),
	}));
}

export async function updatePushToken(
	db: D1Database,
	userId: string,
	id: number,
	label: string,
	scopes?: string[],
): Promise<boolean> {
	const result = scopes
		? await db
				.prepare(
					`UPDATE push_tokens SET label = ?, scopes = ?
			 WHERE id = ? AND user_id = ? AND revoked_at_ms IS NULL AND channel_id IS NULL AND query_access IS NULL`,
				)
				.bind(label, JSON.stringify(scopes), id, userId)
				.run()
		: await db
				.prepare(
					`UPDATE push_tokens SET label = ?
			 WHERE id = ? AND user_id = ? AND revoked_at_ms IS NULL AND channel_id IS NULL AND query_access IS NULL`,
				)
				.bind(label, id, userId)
				.run();
	return (result.meta.changes ?? 0) > 0;
}

export async function updateChannelKey(
	db: D1Database,
	userId: string,
	channelId: number,
	keyId: number,
	label: string,
	scopes?: string[],
): Promise<boolean> {
	const result = scopes
		? await db
				.prepare(
					`UPDATE push_tokens SET label = ?, scopes = ?
			 WHERE id = ? AND user_id = ? AND channel_id = ? AND revoked_at_ms IS NULL`,
				)
				.bind(label, JSON.stringify(scopes), keyId, userId, channelId)
				.run()
		: await db
				.prepare(
					`UPDATE push_tokens SET label = ?
			 WHERE id = ? AND user_id = ? AND channel_id = ? AND revoked_at_ms IS NULL`,
				)
				.bind(label, keyId, userId, channelId)
				.run();
	return (result.meta.changes ?? 0) > 0;
}

export async function createQueryToken(
	db: D1Database,
	userId: string,
	input: QueryTokenInput,
	minted: { tokenPrefix: string; tokenHash: string },
): Promise<ManagedToken | null> {
	const access = JSON.stringify(input.access);
	const cursorKey = bytesToHex(crypto.getRandomValues(new Uint8Array(32)));
	const now = Date.now();
	const row = await db
		.prepare(
			`INSERT INTO push_tokens
 (user_id, label, token_prefix, token_hash, scopes, created_at_ms, query_access, query_cursor_key)
 SELECT ?, ?, ?, ?, '["query:read"]', ?, ?, ? WHERE ${VALID_QUERY_ACCESS} RETURNING id`,
		)
		.bind(
			userId,
			input.label,
			minted.tokenPrefix,
			minted.tokenHash,
			now,
			access,
			cursorKey,
			userId,
			access,
			access,
			userId,
			access,
			access,
		)
		.first<{ id: number }>();
	if (!row) return null;
	return {
		id: row.id,
		kind: "query",
		queryAccess: input.access,
		label: input.label,
		tokenPrefix: minted.tokenPrefix,
		scopes: ["query:read"],
		createdAtMs: now,
		lastUsedAtMs: null,
		channelId: null,
		channelName: null,
		tags: [],
	};
}

export async function updateQueryToken(
	db: D1Database,
	userId: string,
	id: number,
	input: QueryTokenInput,
): Promise<boolean> {
	const access = JSON.stringify(input.access);
	const result = await db
		.prepare(
			`UPDATE push_tokens SET label = ?, query_access = ?
 WHERE id = ? AND user_id = ? AND revoked_at_ms IS NULL AND query_access IS NOT NULL
 AND ${VALID_QUERY_ACCESS}`,
		)
		.bind(input.label, access, id, userId, userId, access, access, userId, access, access)
		.run();
	return result.meta.changes > 0;
}

export async function revokeQueryToken(
	db: D1Database,
	userId: string,
	id: number,
): Promise<boolean> {
	const result = await db
		.prepare(
			`UPDATE push_tokens SET revoked_at_ms = ?
 WHERE id = ? AND user_id = ? AND revoked_at_ms IS NULL AND query_access IS NOT NULL`,
		)
		.bind(Date.now(), id, userId)
		.run();
	return result.meta.changes > 0;
}
