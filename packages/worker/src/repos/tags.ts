import type { ColoredTag, Tag } from "@xray/shared";

export type TagRow = {
	id: number;
	user_id: string;
	name: string;
	color: string;
};

export type TagDto = ColoredTag;

export function toTagDto(row: TagRow): TagDto {
	return { id: row.id, name: row.name, color: row.color };
}

export async function listTags(db: D1Database, userId: string): Promise<TagDto[]> {
	const { results } = await db
		.prepare(`SELECT * FROM tags WHERE user_id = ? ORDER BY name COLLATE NOCASE ASC`)
		.bind(userId)
		.all<TagRow>();
	return (results ?? []).map(toTagDto);
}

export async function createTag(
	db: D1Database,
	userId: string,
	name: string,
	color: string,
): Promise<TagDto> {
	const n = name.trim();
	const c = color.trim() || "hsl(210, 70%, 45%)";
	const result = await db
		.prepare(`INSERT INTO tags (user_id, name, color) VALUES (?, ?, ?)`)
		.bind(userId, n, c)
		.run();
	return { id: Number(result.meta.last_row_id), name: n, color: c };
}

export async function renameTag(db: D1Database, userId: string, id: number, name: string) {
	return db
		.prepare("UPDATE tags SET name = ? WHERE id = ? AND user_id = ? RETURNING id, name")
		.bind(name.trim(), id, userId)
		.first<Tag>();
}

export async function deleteTag(db: D1Database, userId: string, id: number) {
	const result = await db
		.prepare("DELETE FROM tags WHERE id = ? AND user_id = ?")
		.bind(id, userId)
		.run();
	return result.meta.changes > 0;
}

export async function replaceChannelTags(
	db: D1Database,
	userId: string,
	channelId: number,
	tagIds: number[],
): Promise<Tag[] | null> {
	return replaceEntityTags(
		db,
		userId,
		"channel_tags",
		"channel_id",
		channelId,
		"SELECT id FROM channels WHERE id = ? AND user_id = ?",
		tagIds,
	);
}

export async function replaceTokenTags(
	db: D1Database,
	userId: string,
	tokenId: number,
	tagIds: number[],
): Promise<Tag[] | null> {
	return replaceEntityTags(
		db,
		userId,
		"channel_key_tags",
		"key_id",
		tokenId,
		"SELECT id FROM push_tokens WHERE id = ? AND user_id = ? AND revoked_at_ms IS NULL",
		tagIds,
	);
}

async function replaceEntityTags(
	db: D1Database,
	userId: string,
	table: "channel_tags" | "channel_key_tags",
	column: "channel_id" | "key_id",
	parentId: number,
	parentQuery: string,
	tagIds: number[],
): Promise<Tag[] | null> {
	const valid = `EXISTS (${parentQuery}) AND (SELECT COUNT(*) FROM tags WHERE user_id = ? AND id IN (SELECT value FROM json_each(?))) = ?`;
	const binds = [parentId, userId, userId, JSON.stringify(tagIds), tagIds.length];
	const [checked, , , listed] = await db.batch<Tag>([
		db.prepare(`SELECT 1 AS id WHERE ${valid}`).bind(...binds),
		db.prepare(`DELETE FROM ${table} WHERE ${column} = ? AND ${valid}`).bind(parentId, ...binds),
		db
			.prepare(
				`INSERT INTO ${table} (${column}, tag_id) SELECT ?, value FROM json_each(?) WHERE ${valid}`,
			)
			.bind(parentId, JSON.stringify(tagIds), ...binds),
		db
			.prepare(
				`SELECT t.id, t.name FROM tags t JOIN ${table} j ON j.tag_id = t.id WHERE j.${column} = ? AND t.user_id = ? ORDER BY t.name COLLATE NOCASE, t.id`,
			)
			.bind(parentId, userId),
	]);
	if (!checked || !listed) throw new Error("incomplete tags batch");
	return checked.results.length ? listed.results : null;
}
