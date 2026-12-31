import {
	ALL_TOKEN_SCOPES,
	hasQueryScope,
	type ManagedToken,
	parseTokenGroup,
	parseTokenResourceScope,
	type TokenGroup,
	type TokenInput,
	type TokenResourceScope,
	type TokenScope,
	WATCHLIST_TOKEN_SCOPES,
} from "@xray/shared";

import { bytesToHex } from "../lib/encoding.js";

export type PushTokenRow = {
	id: number;
	user_id: string;
	token_prefix: string;
	token_hash: string;
	label: string;
	token_group: string;
	scopes: string;
	resource_scope: string | null;
	created_at_ms: number;
	last_used_at_ms: number | null;
	revoked_at_ms: number | null;
	query_cursor_key: string | null;
};

export const DEFAULT_INGEST_SCOPES = WATCHLIST_TOKEN_SCOPES;

const VALID_SCOPE_SET = new Set<string>(ALL_TOKEN_SCOPES);

const VALID_RESOURCE_SCOPE = `
 (json_extract(?, '$.watchlists') = 'all' OR
  (SELECT COUNT(*) FROM watchlists WHERE user_id = ? AND id IN (SELECT value FROM json_each(?, '$.watchlists')))
  = json_array_length(?, '$.watchlists'))
 AND
 (json_extract(?, '$.channels') = 'all' OR
  (SELECT COUNT(*) FROM channels WHERE user_id = ? AND id IN (SELECT value FROM json_each(?, '$.channels')))
  = json_array_length(?, '$.channels'))`;

function resourceScopeCheckBinds(userId: string, resourceScopeJson: string): unknown[] {
	return [
		resourceScopeJson,
		userId,
		resourceScopeJson,
		resourceScopeJson,
		resourceScopeJson,
		userId,
		resourceScopeJson,
		resourceScopeJson,
	];
}

function tokenTagsSelect(alias: string): string {
	return `(SELECT json_group_array(json_object('id', tg.id, 'name', tg.name)) FROM channel_key_tags kt
 JOIN tags tg ON tg.id = kt.tag_id WHERE kt.key_id = ${alias}.id AND tg.user_id = ${alias}.user_id) AS tags_json`;
}

function parseJsonArray<T>(raw: string | null | undefined, fallback: T[]): T[] {
	if (!raw) return fallback;
	try {
		const parsed = JSON.parse(raw) as unknown;
		return Array.isArray(parsed) ? (parsed as T[]) : fallback;
	} catch {
		return fallback;
	}
}

function parseStoredScopes(raw: string | null | undefined): TokenScope[] {
	return parseJsonArray<string>(raw, [])
		.map(String)
		.filter((s): s is TokenScope => VALID_SCOPE_SET.has(s));
}

function parseStoredGroup(raw: string | null | undefined): TokenGroup {
	const parsed = parseTokenGroup(raw);
	return parsed.ok ? parsed.group : "watchlist";
}

function parseStoredResourceScope(raw: string | null | undefined): TokenResourceScope {
	if (!raw) return { watchlists: [], channels: [] };
	try {
		const parsed = parseTokenResourceScope(JSON.parse(raw));
		return parsed.ok ? parsed.value : { watchlists: [], channels: [] };
	} catch {
		return { watchlists: [], channels: [] };
	}
}

export async function listManagedTokens(db: D1Database, userId: string): Promise<ManagedToken[]> {
	const { results } = await db
		.prepare(
			`SELECT t.id, t.token_group, t.label, t.token_prefix, t.scopes, t.resource_scope,
 t.created_at_ms, t.last_used_at_ms,
 ${tokenTagsSelect("t")}
			 FROM push_tokens t
			 WHERE t.user_id = ? AND t.revoked_at_ms IS NULL
			 ORDER BY t.id DESC`,
		)
		.bind(userId)
		.all<{
			id: number;
			token_group: string;
			label: string;
			token_prefix: string;
			scopes: string;
			resource_scope: string | null;
			created_at_ms: number;
			last_used_at_ms: number | null;
			tags_json?: string | null;
		}>();
	return (results ?? []).map((r) => ({
		id: r.id,
		group: parseStoredGroup(r.token_group),
		label: r.label,
		tokenPrefix: r.token_prefix,
		scopes: parseStoredScopes(r.scopes),
		resourceScope: parseStoredResourceScope(r.resource_scope),
		createdAtMs: r.created_at_ms,
		lastUsedAtMs: r.last_used_at_ms,
		tags: parseJsonArray(r.tags_json, []),
	}));
}

export async function createToken(
	db: D1Database,
	userId: string,
	input: TokenInput,
	minted: { tokenPrefix: string; tokenHash: string },
): Promise<ManagedToken | null> {
	const resourceScopeJson = JSON.stringify(input.resourceScope);
	const cursorKey = hasQueryScope(input.scopes)
		? bytesToHex(crypto.getRandomValues(new Uint8Array(32)))
		: null;
	const now = Date.now();
	const row = await db
		.prepare(
			`INSERT INTO push_tokens
 (user_id, token_group, label, token_prefix, token_hash, scopes, resource_scope, created_at_ms, query_cursor_key)
 SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE ${VALID_RESOURCE_SCOPE} RETURNING id`,
		)
		.bind(
			userId,
			input.group,
			input.label,
			minted.tokenPrefix,
			minted.tokenHash,
			JSON.stringify(input.scopes),
			resourceScopeJson,
			now,
			cursorKey,
			...resourceScopeCheckBinds(userId, resourceScopeJson),
		)
		.first<{ id: number }>();
	if (!row) return null;
	return {
		id: row.id,
		group: input.group,
		label: input.label,
		tokenPrefix: minted.tokenPrefix,
		scopes: input.scopes,
		resourceScope: input.resourceScope,
		createdAtMs: now,
		lastUsedAtMs: null,
		tags: [],
	};
}

export async function updateToken(
	db: D1Database,
	userId: string,
	id: number,
	input: TokenInput,
): Promise<boolean> {
	const resourceScopeJson = JSON.stringify(input.resourceScope);
	const nextCursorKey = hasQueryScope(input.scopes)
		? bytesToHex(crypto.getRandomValues(new Uint8Array(32)))
		: null;
	const result = await db
		.prepare(
			`UPDATE push_tokens
 SET label = ?, token_group = ?, scopes = ?, resource_scope = ?,
     query_cursor_key = CASE WHEN ? IS NOT NULL THEN COALESCE(query_cursor_key, ?) ELSE query_cursor_key END
 WHERE id = ? AND user_id = ? AND revoked_at_ms IS NULL
 AND ${VALID_RESOURCE_SCOPE}`,
		)
		.bind(
			input.label,
			input.group,
			JSON.stringify(input.scopes),
			resourceScopeJson,
			nextCursorKey,
			nextCursorKey,
			id,
			userId,
			...resourceScopeCheckBinds(userId, resourceScopeJson),
		)
		.run();
	return (result.meta.changes ?? 0) > 0;
}

export async function revokeToken(db: D1Database, userId: string, id: number): Promise<boolean> {
	const result = await db
		.prepare(
			`UPDATE push_tokens SET revoked_at_ms = ?
 WHERE id = ? AND user_id = ? AND revoked_at_ms IS NULL`,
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
