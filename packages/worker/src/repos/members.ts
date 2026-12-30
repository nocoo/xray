import { isSourceType, type MemberDto, normalizeHandle, type SourceType } from "@xray/shared";

import { isUniqueError } from "../lib/http.js";
import type { TagDto } from "./tags.js";

export type { MemberDto };

export type MemberRow = {
	id: number;
	user_id: string;
	watchlist_id: number;
	source_type: string;
	external_author_id: string | null;
	handle: string;
	display_name: string | null;
	avatar_url?: string | null;
	note: string | null;
	added_at_ms: number;
	tags_json?: string | null;
};

const MEMBER_SELECT = `SELECT m.*,
  COALESCE(
    (SELECT json_group_array(json_object('id', t.id, 'name', t.name, 'color', t.color))
     FROM (
       SELECT t.id, t.name, t.color
       FROM watchlist_member_tags j
       JOIN tags t ON t.id = j.tag_id
       WHERE j.member_id = m.id AND t.user_id = m.user_id
       ORDER BY t.name COLLATE NOCASE ASC, t.id ASC
     ) t),
    '[]'
  ) AS tags_json
 FROM watchlist_members m`;

function parseMemberTags(raw: string | null | undefined): TagDto[] {
	if (!raw) return [];
	try {
		const parsed = JSON.parse(raw) as unknown;
		return Array.isArray(parsed) ? (parsed as TagDto[]) : [];
	} catch {
		return [];
	}
}

function toMemberDto(row: MemberRow): MemberDto {
	if (!isSourceType(row.source_type)) {
		throw new Error(`invalid source_type ${row.source_type}`);
	}
	return {
		id: row.id,
		watchlistId: row.watchlist_id,
		sourceType: row.source_type,
		externalAuthorId: row.external_author_id,
		handle: row.handle,
		displayName: row.display_name,
		avatarUrl: row.avatar_url ?? null,
		note: row.note,
		addedAtMs: row.added_at_ms,
		tags: parseMemberTags(row.tags_json),
	};
}

export async function listMembers(
	db: D1Database,
	userId: string,
	watchlistId: number,
): Promise<MemberDto[]> {
	const { results } = await db
		.prepare(`${MEMBER_SELECT} WHERE m.user_id = ? AND m.watchlist_id = ? ORDER BY m.id ASC`)
		.bind(userId, watchlistId)
		.all<MemberRow>();
	return (results ?? []).map(toMemberDto);
}

function isTagConstraintError(err: unknown): boolean {
	const msg = err instanceof Error ? err.message : String(err);
	return /NOT NULL constraint failed:.*watchlist_member_tags\.tag_id/i.test(msg);
}

function isForeignKeyError(err: unknown): boolean {
	const msg = err instanceof Error ? err.message : String(err);
	return /FOREIGN KEY constraint failed|SQLITE_CONSTRAINT_FOREIGNKEY/i.test(msg);
}

export async function addMember(
	db: D1Database,
	userId: string,
	watchlistId: number,
	input: {
		sourceType: SourceType;
		handle: string;
		displayName?: string | null;
		note?: string | null;
		externalAuthorId?: string | null;
		tagIds?: number[];
	},
): Promise<MemberDto> {
	const handle = normalizeHandle(input.handle);
	if (!handle) throw new MemberValidationError("handle required");
	const uniqTags = [...new Set(input.tagIds ?? [])];
	const stmts: D1PreparedStatement[] = [
		db
			.prepare(
				`INSERT INTO watchlist_members
         (user_id, watchlist_id, source_type, external_author_id, handle, display_name, note, added_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
			)
			.bind(
				userId,
				watchlistId,
				input.sourceType,
				input.externalAuthorId?.trim() || null,
				handle,
				input.displayName?.trim() || null,
				input.note?.trim() || null,
				Date.now(),
			),
		...uniqTags.map((tagId) =>
			db
				.prepare(
					`INSERT INTO watchlist_member_tags (member_id, tag_id)
           VALUES (
             (SELECT id FROM watchlist_members WHERE watchlist_id = ? AND source_type = ? AND handle = ?),
             (SELECT id FROM tags WHERE id = ? AND user_id = ?)
           )`,
				)
				.bind(watchlistId, input.sourceType, handle, tagId, userId),
		),
		db
			.prepare(
				`${MEMBER_SELECT}
         WHERE m.watchlist_id = ? AND m.source_type = ? AND m.handle = ? AND m.user_id = ?
         LIMIT 1`,
			)
			.bind(watchlistId, input.sourceType, handle, userId),
	];
	let results: D1Result<MemberRow>[];
	try {
		results = await db.batch<MemberRow>(stmts);
	} catch (e) {
		if (isTagConstraintError(e)) throw new MemberValidationError("invalid tagIds");
		if (isForeignKeyError(e)) throw new MemberNotFoundError("watchlist not found");
		if (isUniqueError(e)) throw new MemberConflictError("member already exists");
		throw e;
	}
	const row = results[results.length - 1]?.results?.[0];
	if (!row) throw new Error("failed to load member");
	return toMemberDto(row);
}

export async function updateMember(
	db: D1Database,
	userId: string,
	memberId: number,
	input: {
		displayName?: string | null;
		note?: string | null;
		tagIds?: number[];
	},
	opts?: { watchlistId?: number },
): Promise<MemberDto | null> {
	const hasWl = opts?.watchlistId != null;
	const bareWhere = hasWl
		? "id = ? AND user_id = ? AND watchlist_id = ?"
		: "id = ? AND user_id = ?";
	const memberWhere = hasWl
		? "m.id = ? AND m.user_id = ? AND m.watchlist_id = ?"
		: "m.id = ? AND m.user_id = ?";
	const scopeParams = hasWl ? [memberId, userId, opts.watchlistId] : [memberId, userId];

	const setClauses: string[] = [];
	const setParams: unknown[] = [];
	if (input.displayName !== undefined) {
		setClauses.push("display_name = ?");
		setParams.push(input.displayName?.trim() || null);
	}
	if (input.note !== undefined) {
		setClauses.push("note = ?");
		setParams.push(input.note?.trim() || null);
	}

	const stmts: D1PreparedStatement[] = [];
	if (setClauses.length > 0) {
		stmts.push(
			db
				.prepare(`UPDATE watchlist_members SET ${setClauses.join(", ")} WHERE ${bareWhere}`)
				.bind(...setParams, ...scopeParams),
		);
	}
	if (input.tagIds !== undefined) {
		const uniqTags = [...new Set(input.tagIds)];
		stmts.push(
			db
				.prepare(
					`DELETE FROM watchlist_member_tags
           WHERE member_id = (SELECT id FROM watchlist_members WHERE ${bareWhere})`,
				)
				.bind(...scopeParams),
		);
		for (const tagId of uniqTags) {
			stmts.push(
				db
					.prepare(
						`INSERT INTO watchlist_member_tags (member_id, tag_id)
             SELECT m.id, (SELECT t.id FROM tags t WHERE t.id = ? AND t.user_id = ?)
             FROM watchlist_members m
             WHERE ${memberWhere}`,
					)
					.bind(tagId, userId, ...scopeParams),
			);
		}
	}
	stmts.push(db.prepare(`${MEMBER_SELECT} WHERE ${memberWhere} LIMIT 1`).bind(...scopeParams));

	let results: D1Result<MemberRow>[];
	try {
		results = await db.batch<MemberRow>(stmts);
	} catch (e) {
		if (isTagConstraintError(e)) throw new MemberValidationError("invalid tagIds");
		throw e;
	}
	const updated = results[results.length - 1]?.results?.[0];
	return updated ? toMemberDto(updated) : null;
}

export function setMemberAvatarByHandleStmt(
	db: D1Database,
	userId: string,
	handle: string,
	avatarUrl: string,
): D1PreparedStatement {
	return db
		.prepare(
			`UPDATE watchlist_members SET avatar_url = ?
       WHERE user_id = ? AND source_type = 'x.com' AND handle = ?`,
		)
		.bind(avatarUrl, userId, handle);
}

export async function setMemberAvatarByHandle(
	db: D1Database,
	userId: string,
	handle: string,
	avatarUrl: string,
): Promise<void> {
	await setMemberAvatarByHandleStmt(db, userId, handle, avatarUrl).run();
}

export async function deleteMember(
	db: D1Database,
	userId: string,
	memberId: number,
	opts?: { watchlistId?: number },
): Promise<boolean> {
	const result = await db
		.prepare(
			opts?.watchlistId != null
				? `DELETE FROM watchlist_members WHERE id = ? AND user_id = ? AND watchlist_id = ?`
				: `DELETE FROM watchlist_members WHERE id = ? AND user_id = ?`,
		)
		.bind(
			...(opts?.watchlistId != null ? [memberId, userId, opts.watchlistId] : [memberId, userId]),
		)
		.run();
	return (result.meta.changes ?? 0) > 0;
}

export class MemberValidationError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "MemberValidationError";
	}
}

export class MemberConflictError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "MemberConflictError";
	}
}

export class MemberNotFoundError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "MemberNotFoundError";
	}
}
