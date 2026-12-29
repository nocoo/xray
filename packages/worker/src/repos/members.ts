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
};

function toMemberDto(row: MemberRow, tags: TagDto[] = []): MemberDto {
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
		tags,
	};
}

async function loadTagsForMembers(
	db: D1Database,
	memberIds: number[],
): Promise<Map<number, TagDto[]>> {
	const map = new Map<number, TagDto[]>();
	if (memberIds.length === 0) return map;
	const { results } = await db
		.prepare(
			`SELECT j.member_id AS member_id, t.id AS id, t.name AS name, t.color AS color
       FROM watchlist_member_tags j
       JOIN tags t ON t.id = j.tag_id
       WHERE j.member_id IN (SELECT value FROM json_each(?))
       ORDER BY t.name COLLATE NOCASE ASC`,
		)
		.bind(JSON.stringify(memberIds))
		.all<{ member_id: number; id: number; name: string; color: string }>();
	for (const r of results ?? []) {
		const list = map.get(r.member_id) ?? [];
		list.push({ id: r.id, name: r.name, color: r.color });
		map.set(r.member_id, list);
	}
	return map;
}

export async function listMembers(
	db: D1Database,
	userId: string,
	watchlistId: number,
): Promise<MemberDto[]> {
	const { results } = await db
		.prepare(
			`SELECT * FROM watchlist_members
       WHERE user_id = ? AND watchlist_id = ?
       ORDER BY id ASC`,
		)
		.bind(userId, watchlistId)
		.all<MemberRow>();
	const rows = results ?? [];
	const tags = await loadTagsForMembers(
		db,
		rows.map((r) => r.id),
	);
	return rows.map((r) => toMemberDto(r, tags.get(r.id) ?? []));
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
	let result: D1Result;
	try {
		result = await db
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
			)
			.run();
	} catch (e) {
		if (isUniqueError(e)) throw new MemberConflictError("member already exists");
		throw e;
	}
	const id = Number(result.meta.last_row_id);
	if (tagIds.length) {
		try {
			await db
				.prepare(
					`INSERT OR IGNORE INTO watchlist_member_tags (member_id, tag_id)
           SELECT ?, t.id FROM tags t
           WHERE t.user_id = ? AND t.id IN (SELECT value FROM json_each(?))`,
				)
				.bind(id, userId, JSON.stringify(tagIds))
				.run();
		} catch (e) {
			await db
				.prepare(`DELETE FROM watchlist_members WHERE id = ? AND user_id = ?`)
				.bind(id, userId)
				.run();
			throw e;
		}
	}
	const row = await db
		.prepare(`SELECT * FROM watchlist_members WHERE id = ? AND user_id = ? LIMIT 1`)
		.bind(id, userId)
		.first<MemberRow>();
	if (!row) throw new Error("failed to load member");
	const tags = await loadTagsForMembers(db, [id]);
	return toMemberDto(row, tags.get(id) ?? []);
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
				? `SELECT * FROM watchlist_members WHERE id = ? AND user_id = ? AND watchlist_id = ? LIMIT 1`
				: `SELECT * FROM watchlist_members WHERE id = ? AND user_id = ? LIMIT 1`,
		)
		.bind(
			...(opts?.watchlistId != null ? [memberId, userId, opts.watchlistId] : [memberId, userId]),
		)
		.first<MemberRow>();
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
	await db.batch(stmts);
	const updated = await db
		.prepare(`SELECT * FROM watchlist_members WHERE id = ? AND user_id = ? LIMIT 1`)
		.bind(memberId, userId)
		.first<MemberRow>();
	if (!updated) return null;
	const tags = await loadTagsForMembers(db, [memberId]);
	return toMemberDto(updated, tags.get(memberId) ?? []);
}

export async function setMemberAvatarByHandle(
	db: D1Database,
	userId: string,
	handle: string,
	avatarUrl: string,
): Promise<void> {
	await db
		.prepare(
			`UPDATE watchlist_members SET avatar_url = ?
       WHERE user_id = ? AND source_type = 'x.com' AND handle = ?`,
		)
		.bind(avatarUrl, userId, handle)
		.run();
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
