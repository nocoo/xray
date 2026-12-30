import { isSourceType, type ItemDto, type ItemPreview, type SourceType } from "@xray/shared";

import { b64UrlToStr, strToB64Url } from "../lib/encoding.js";

export type { ItemDto };

export type ItemRow = {
	id: number;
	user_id: string;
	watchlist_id: number;
	source_type: string;
	external_id: string;
	member_id: number | null;
	author_username: string | null;
	title: string | null;
	text: string;
	created_at_ms: number;
	ingested_at_ms: number;
	payload_json: string;
	ai_status: string;
	ai_status_updated_at_ms: number;
	translated_text: string | null;
	quoted_translated_text?: string | null;
	summary_text: string | null;
	translation_error: string | null;
	content_version?: number;
	translation_version?: number;
	last_translation_mutation_id?: string | null;
	preview_json?: string | null;
};

function parseReferencedPost(raw: unknown): ItemPreview["post"] {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
	const p = raw as Record<string, unknown>;
	if (
		typeof p.id !== "string" ||
		typeof p.url !== "string" ||
		typeof p.text !== "string" ||
		typeof p.authorName !== "string" ||
		typeof p.authorHandle !== "string"
	) {
		return null;
	}
	const relation =
		p.relation === "quoted" || p.relation === "replied_to" || p.relation === "retweeted"
			? p.relation
			: "quoted";
	return {
		id: p.id,
		url: p.url,
		text: p.text,
		authorName: p.authorName,
		authorHandle: p.authorHandle,
		...(typeof p.authorAvatarUrl === "string" ? { authorAvatarUrl: p.authorAvatarUrl } : {}),
		...(typeof p.authorVerified === "boolean" ? { authorVerified: p.authorVerified } : {}),
		...(typeof p.createdAt === "string" ? { createdAt: p.createdAt } : {}),
		...(typeof p.imageUrl === "string" ? { imageUrl: p.imageUrl } : {}),
		relation,
	};
}

function parseItemPreview(raw: string | null | undefined): ItemPreview | null {
	if (!raw) return null;
	try {
		const parsed = JSON.parse(raw) as Partial<ItemPreview> | null;
		if (!parsed || typeof parsed !== "object" || typeof parsed.url !== "string") return null;
		const kind =
			parsed.kind === "x_article" || parsed.kind === "x_post" || parsed.kind === "link"
				? parsed.kind
				: "link";
		const post = parseReferencedPost(parsed.post);
		return {
			kind,
			url: parsed.url,
			title: typeof parsed.title === "string" ? parsed.title : null,
			description: typeof parsed.description === "string" ? parsed.description : null,
			imageUrl: typeof parsed.imageUrl === "string" ? parsed.imageUrl : null,
			siteName: typeof parsed.siteName === "string" ? parsed.siteName : null,
			...(post ? { post } : {}),
		};
	} catch {
		return null;
	}
}

function toItemDto(row: ItemRow): ItemDto {
	if (!isSourceType(row.source_type)) throw new Error("invalid source_type");
	let payload: unknown;
	try {
		payload = JSON.parse(row.payload_json);
	} catch {
		payload = null;
	}
	return {
		id: row.id,
		watchlistId: row.watchlist_id,
		sourceType: row.source_type,
		externalId: row.external_id,
		memberId: row.member_id,
		authorUsername: row.author_username,
		title: row.title,
		text: row.text,
		createdAtMs: row.created_at_ms,
		ingestedAtMs: row.ingested_at_ms,
		payload,
		aiStatus: row.ai_status,
		translatedText: row.translated_text,
		quotedTranslatedText: row.quoted_translated_text ?? null,
		summaryText: row.summary_text,
		translationError: row.translation_error,
		contentVersion: Number(row.content_version ?? 1),
		translationVersion: Number(row.translation_version ?? 0),
		preview: parseItemPreview(row.preview_json),
	};
}

/** Opaque cursor: base64url(created_at_ms:id) */
export function encodeItemCursor(createdAtMs: number, id: number): string {
	return strToB64Url(`${createdAtMs}:${id}`);
}

export function decodeItemCursor(cursor: string): { createdAtMs: number; id: number } | null {
	try {
		const [a, b] = b64UrlToStr(cursor).split(":");
		const createdAtMs = Number(a);
		const id = Number(b);
		if (!Number.isFinite(createdAtMs) || !Number.isInteger(id) || id <= 0) return null;
		return { createdAtMs, id };
	} catch {
		return null;
	}
}

export async function listItems(
	db: D1Database,
	userId: string,
	watchlistId: number,
	opts: {
		limit?: number;
		cursor?: string | null;
		sourceType?: SourceType | null;
		sinceMs?: number | null;
	} = {},
): Promise<{ items: ItemDto[]; next_cursor: string | null }> {
	const limit = Math.min(Math.max(opts.limit ?? 50, 1), 100);
	const params: unknown[] = [userId, watchlistId];
	let sql = `SELECT * FROM items WHERE user_id = ? AND watchlist_id = ?`;
	if (opts.sourceType) {
		sql += ` AND source_type = ?`;
		params.push(opts.sourceType);
	}
	if (typeof opts.sinceMs === "number" && Number.isFinite(opts.sinceMs)) {
		sql += ` AND created_at_ms >= ?`;
		params.push(opts.sinceMs);
	}
	if (opts.cursor) {
		const decoded = decodeItemCursor(opts.cursor);
		if (!decoded) throw new ItemCursorError("invalid cursor");
		sql += ` AND (created_at_ms < ? OR (created_at_ms = ? AND id < ?))`;
		params.push(decoded.createdAtMs, decoded.createdAtMs, decoded.id);
	}
	sql += ` ORDER BY created_at_ms DESC, id DESC LIMIT ?`;
	params.push(limit + 1);
	const { results } = await db
		.prepare(sql)
		.bind(...params)
		.all<ItemRow>();
	const rows = results ?? [];
	const hasMore = rows.length > limit;
	const slice = hasMore ? rows.slice(0, limit) : rows;
	const items = slice.map(toItemDto);
	const last = items[items.length - 1];
	const next_cursor = hasMore && last ? encodeItemCursor(last.createdAtMs, last.id) : null;
	return { items, next_cursor };
}

export type InsertItemInput = {
	watchlistId: number;
	sourceType: SourceType;
	externalId: string;
	memberId?: number | null;
	authorUsername?: string | null;
	title?: string | null;
	text: string;
	createdAtMs: number;
	payload: unknown;
};

export function insertItemIgnoreStmt(
	db: D1Database,
	userId: string,
	input: InsertItemInput,
	nowMs = Date.now(),
): D1PreparedStatement {
	return db
		.prepare(
			`INSERT INTO items
       (user_id, watchlist_id, source_type, external_id, member_id, author_username, title, text,
        created_at_ms, ingested_at_ms, payload_json, ai_status, ai_status_updated_at_ms)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'not_requested', 0)
       ON CONFLICT(watchlist_id, source_type, external_id) DO NOTHING`,
		)
		.bind(
			userId,
			input.watchlistId,
			input.sourceType,
			input.externalId,
			input.memberId ?? null,
			input.authorUsername ?? null,
			input.title ?? null,
			input.text,
			input.createdAtMs,
			nowMs,
			JSON.stringify(input.payload ?? {}),
		);
}

export async function insertItemIgnore(
	db: D1Database,
	userId: string,
	input: InsertItemInput,
): Promise<"accepted" | "deduped"> {
	const result = await insertItemIgnoreStmt(db, userId, input).run();
	return (result.meta.changes ?? 0) > 0 ? "accepted" : "deduped";
}

export async function getItem(
	db: D1Database,
	userId: string,
	itemId: number,
	opts?: { watchlistId?: number },
): Promise<ItemDto | null> {
	const row = await db
		.prepare(
			opts?.watchlistId != null
				? `SELECT * FROM items WHERE id = ? AND user_id = ? AND watchlist_id = ? LIMIT 1`
				: `SELECT * FROM items WHERE id = ? AND user_id = ? LIMIT 1`,
		)
		.bind(...(opts?.watchlistId != null ? [itemId, userId, opts.watchlistId] : [itemId, userId]))
		.first<ItemRow>();
	return row ? toItemDto(row) : null;
}

export async function updateItem(
	db: D1Database,
	userId: string,
	itemId: number,
	input: {
		title?: string | null;
		text?: string;
		authorUsername?: string | null;
	},
	opts?: { watchlistId?: number },
): Promise<ItemDto | null> {
	const setClauses: string[] = [];
	const params: unknown[] = [];
	const bind = (value: unknown) => {
		params.push(value);
		return `?${params.length}`;
	};

	if (input.title !== undefined) {
		setClauses.push(`title = ${bind(input.title?.trim() || null)}`);
	}
	if (input.authorUsername !== undefined) {
		setClauses.push(`author_username = ${bind(input.authorUsername?.trim() || null)}`);
	}
	if (input.text !== undefined) {
		const t = bind(input.text.trim());
		const now = bind(Date.now());
		// Compare against the live column value inside SQL so concurrent PATCHes cannot clobber edits.
		setClauses.push(
			`content_version = CASE WHEN text <> ${t} THEN content_version + 1 ELSE content_version END`,
			`translated_text = CASE WHEN text <> ${t} THEN NULL ELSE translated_text END`,
			`quoted_translated_text = CASE WHEN text <> ${t} THEN NULL ELSE quoted_translated_text END`,
			`summary_text = CASE WHEN text <> ${t} THEN NULL ELSE summary_text END`,
			`ai_status = CASE WHEN text <> ${t} THEN 'not_requested' ELSE ai_status END`,
			`ai_status_updated_at_ms = CASE WHEN text <> ${t} THEN ${now} ELSE ai_status_updated_at_ms END`,
			`translation_error = CASE WHEN text <> ${t} THEN NULL ELSE translation_error END`,
			`last_translation_mutation_id = CASE WHEN text <> ${t} THEN NULL ELSE last_translation_mutation_id END`,
			`text = ${t}`,
		);
	}

	if (setClauses.length === 0) {
		return getItem(db, userId, itemId, opts);
	}

	const idParam = bind(itemId);
	const userParam = bind(userId);
	const where =
		opts?.watchlistId != null
			? `id = ${idParam} AND user_id = ${userParam} AND watchlist_id = ${bind(opts.watchlistId)}`
			: `id = ${idParam} AND user_id = ${userParam}`;

	const row = await db
		.prepare(`UPDATE items SET ${setClauses.join(", ")} WHERE ${where} RETURNING *`)
		.bind(...params)
		.first<ItemRow>();
	return row ? toItemDto(row) : null;
}

export async function setItemPreview(
	db: D1Database,
	userId: string,
	itemId: number,
	preview: ItemPreview,
): Promise<void> {
	await db
		.prepare(`UPDATE items SET preview_json = ? WHERE id = ? AND user_id = ?`)
		.bind(JSON.stringify(preview), itemId, userId)
		.run();
}

export async function deleteItem(
	db: D1Database,
	userId: string,
	itemId: number,
	opts?: { watchlistId?: number },
): Promise<boolean> {
	const result = await db
		.prepare(
			opts?.watchlistId != null
				? `DELETE FROM items WHERE id = ? AND user_id = ? AND watchlist_id = ?`
				: `DELETE FROM items WHERE id = ? AND user_id = ?`,
		)
		.bind(...(opts?.watchlistId != null ? [itemId, userId, opts.watchlistId] : [itemId, userId]))
		.run();
	return (result.meta.changes ?? 0) > 0;
}

export class ItemCursorError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "ItemCursorError";
	}
}
