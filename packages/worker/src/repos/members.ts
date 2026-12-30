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

async function assertTagIdsOwned(db: D1Database, userId: string, tagIds: number[]): Promise<void> {
	if (tagIds.length === 0) return;
	const uniq = [...new Set(tagIds)];
	const { results } = await db
		.prepare(`SELECT id FROM tags WHERE user_id = ? AND id IN (SELECT value FROM json_each(?))`)
		.bind(userId, JSON.stringify(uniq))
		.all<{ id: number }>();
	if ((results ?? []).length !== uniq.length) {
		throw new MemberValidationError("invalid tagIds");
	}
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
	const tagIds = input.tagIds ?? [];
	await assertTagIdsOwned(db, userId, tagIds);
	let inserted: MemberRow | null;
	try {
		inserted = await db
			.prepare(
				`INSERT INTO watchlist_members
         (user_id, watchlist_id, source_type, external_author_id, handle, display_name, note, added_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`,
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
			)
			.first<MemberRow>();
	} catch (e) {
		if (isUniqueError(e)) throw new MemberConflictError("member already exists");
		throw e;
	}
	if (!inserted) throw new Error("failed to load member");
	if (tagIds.length === 0) return toMemberDto(inserted);

	try {
		const [, selected] = await db.batch<MemberRow>([
			db
				.prepare(
					`INSERT OR IGNORE INTO watchlist_member_tags (member_id, tag_id)
           SELECT ?, t.id FROM tags t
           WHERE t.user_id = ? AND t.id IN (SELECT value FROM json_each(?))`,
				)
				.bind(inserted.id, userId, JSON.stringify(tagIds)),
			db
				.prepare(`${MEMBER_SELECT} WHERE m.id = ? AND m.user_id = ? LIMIT 1`)
				.bind(inserted.id, userId),
		]);
		const row = selected?.results?.[0];
		if (!row) throw new Error("failed to load member");
		return toMemberDto(row);
	} catch (e) {
		await db
			.prepare(`DELETE FROM watchlist_members WHERE id = ? AND user_id = ?`)
			.bind(inserted.id, userId)
			.run();
		throw e;
	}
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
	const row = await db
		.prepare(
			opts?.watchlistId != null
				? `SELECT display_name, note FROM watchlist_members WHERE id = ? AND user_id = ? AND watchlist_id = ? LIMIT 1`
				: `SELECT display_name, note FROM watchlist_members WHERE id = ? AND user_id = ? LIMIT 1`,
		)
		.bind(
			...(opts?.watchlistId != null ? [memberId, userId, opts.watchlistId] : [memberId, userId]),
		)
		.first<{ display_name: string | null; note: string | null }>();
	if (!row) return null;
	const displayName =
		input.displayName !== undefined ? input.displayName?.trim() || null : row.display_name;
	const note = input.note !== undefined ? input.note?.trim() || null : row.note;
	if (input.tagIds) await assertTagIdsOwned(db, userId, input.tagIds);

	const stmts: D1PreparedStatement[] = [
		db
			.prepare(
				`UPDATE watchlist_members SET display_name = ?, note = ? WHERE id = ? AND user_id = ?`,
			)
			.bind(displayName, note, memberId, userId),
	];
	if (input.tagIds) {
		stmts.push(db.prepare(`DELETE FROM watchlist_member_tags WHERE member_id = ?`).bind(memberId));
		if (input.tagIds.length) {
			stmts.push(
				db
					.prepare(
						`INSERT OR IGNORE INTO watchlist_member_tags (member_id, tag_id)
             SELECT ?, t.id FROM tags t
             WHERE t.user_id = ? AND t.id IN (SELECT value FROM json_each(?))`,
					)
					.bind(memberId, userId, JSON.stringify(input.tagIds)),
			);
		}
	}
	stmts.push(
		db.prepare(`${MEMBER_SELECT} WHERE m.id = ? AND m.user_id = ? LIMIT 1`).bind(memberId, userId),
	);
	const results = await db.batch<MemberRow>(stmts);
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
