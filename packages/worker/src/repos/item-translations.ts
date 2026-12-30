import type { ItemTranslationWriteResult, NormalizedTranslationWriteItem } from "@xray/shared";

const SQL_INITIAL = `UPDATE items
SET translated_text = CASE WHEN last_translation_mutation_id = ? THEN translated_text ELSE ? END,
    quoted_translated_text = CASE WHEN last_translation_mutation_id = ? THEN quoted_translated_text ELSE ? END,
    summary_text = CASE WHEN last_translation_mutation_id = ? THEN summary_text ELSE ? END,
    ai_status = 'succeeded',
    ai_status_updated_at_ms = CASE WHEN last_translation_mutation_id = ? THEN ai_status_updated_at_ms ELSE ? END,
    translation_error = NULL,
    last_translation_mutation_id = ?,
    translation_version = CASE WHEN last_translation_mutation_id = ? THEN translation_version ELSE translation_version + 1 END
WHERE id = ? AND user_id = ? AND watchlist_id = ? AND content_version = ?
  AND (last_translation_mutation_id = ? OR (translation_version = ? AND translated_text IS NULL))
RETURNING id, translation_version`;

const SQL_FORCE = `UPDATE items
SET translated_text = CASE WHEN last_translation_mutation_id = ? THEN translated_text ELSE ? END,
    quoted_translated_text = CASE WHEN last_translation_mutation_id = ? THEN quoted_translated_text ELSE ? END,
    summary_text = CASE WHEN last_translation_mutation_id = ? THEN summary_text ELSE ? END,
    ai_status = 'succeeded',
    ai_status_updated_at_ms = CASE WHEN last_translation_mutation_id = ? THEN ai_status_updated_at_ms ELSE ? END,
    translation_error = NULL,
    last_translation_mutation_id = ?,
    translation_version = CASE WHEN last_translation_mutation_id = ? THEN translation_version ELSE translation_version + 1 END
WHERE id = ? AND user_id = ? AND watchlist_id = ? AND content_version = ?
  AND (last_translation_mutation_id = ? OR translation_version = ?)
RETURNING id, translation_version`;

const SQL_QUOTE_ONLY = `UPDATE items
SET quoted_translated_text = CASE WHEN last_translation_mutation_id = ? THEN quoted_translated_text ELSE ? END,
    ai_status_updated_at_ms = CASE WHEN last_translation_mutation_id = ? THEN ai_status_updated_at_ms ELSE ? END,
    last_translation_mutation_id = ?,
    translation_version = CASE WHEN last_translation_mutation_id = ? THEN translation_version ELSE translation_version + 1 END
WHERE id = ? AND user_id = ? AND watchlist_id = ? AND content_version = ?
  AND (last_translation_mutation_id = ? OR (translation_version = ? AND translated_text IS NOT NULL AND quoted_translated_text IS NULL))
RETURNING id, translation_version`;

export async function writeItemTranslations(
	db: D1Database,
	userId: string,
	watchlistId: number,
	items: NormalizedTranslationWriteItem[],
	nowMs = Date.now(),
): Promise<ItemTranslationWriteResult> {
	if (items.length === 0) return { updated: [], rejectedIds: [] };

	const statements = items.map((item) => {
		const m = item.mutationId;
		if (item.mode === "quote_only") {
			return db
				.prepare(SQL_QUOTE_ONLY)
				.bind(
					m,
					item.quotedTranslatedText,
					m,
					nowMs,
					m,
					m,
					item.id,
					userId,
					watchlistId,
					item.contentVersion,
					m,
					item.baseTranslationVersion,
				);
		}
		const sql = item.mode === "force" ? SQL_FORCE : SQL_INITIAL;
		return db
			.prepare(sql)
			.bind(
				m,
				item.translatedText,
				m,
				item.quotedTranslatedText,
				m,
				item.summaryText,
				m,
				nowMs,
				m,
				m,
				item.id,
				userId,
				watchlistId,
				item.contentVersion,
				m,
				item.baseTranslationVersion,
			);
	});

	const results = await db.batch<{ id: number; translation_version: number }>(statements);
	const updated: Array<{ id: number; translationVersion: number }> = [];
	const updatedSet = new Set<number>();

	for (const res of results) {
		const row = res.results?.[0];
		if (row && typeof row.id === "number") {
			updated.push({ id: row.id, translationVersion: Number(row.translation_version) });
			updatedSet.add(row.id);
		}
	}

	const rejectedIds = items.filter((item) => !updatedSet.has(item.id)).map((item) => item.id);
	return { updated, rejectedIds };
}
