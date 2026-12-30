import type { ParsedSettingsPatch, SettingsAiPrompts } from "@xray/shared";

export const SETTING_WINDOW_HOURS = "ingest.windowHours";
export const SETTING_TRANSLATION_PROMPT = "ai.translationPrompt";
export const SETTING_SUMMARY_PROMPT = "ai.summaryPrompt";

export async function getSetting(
	db: D1Database,
	userId: string,
	key: string,
): Promise<string | null> {
	const row = await db
		.prepare(`SELECT value FROM settings WHERE user_id = ? AND key = ? LIMIT 1`)
		.bind(userId, key)
		.first<{ value: string }>();
	return row?.value ?? null;
}

export async function setSetting(
	db: D1Database,
	userId: string,
	key: string,
	value: string,
): Promise<void> {
	const now = Date.now();
	await db
		.prepare(
			`INSERT INTO settings (user_id, key, value, updated_at_ms)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value, updated_at_ms = excluded.updated_at_ms`,
		)
		.bind(userId, key, value, now)
		.run();
}

export async function getWindowHours(db: D1Database, userId: string): Promise<number> {
	const raw = await getSetting(db, userId, SETTING_WINDOW_HOURS);
	const n = raw ? Number(raw) : 24;
	if (!Number.isFinite(n)) return 24;
	return Math.min(168, Math.max(1, Math.floor(n)));
}

export async function getAiPrompts(db: D1Database, userId: string): Promise<SettingsAiPrompts> {
	const { results } = await db
		.prepare(`SELECT key, value FROM settings WHERE user_id = ? AND key IN (?, ?)`)
		.bind(userId, SETTING_TRANSLATION_PROMPT, SETTING_SUMMARY_PROMPT)
		.all<{ key: string; value: string }>();
	let translationPrompt: string | null = null;
	let summaryPrompt: string | null = null;
	for (const row of results ?? []) {
		if (row.key === SETTING_TRANSLATION_PROMPT) translationPrompt = row.value || null;
		else if (row.key === SETTING_SUMMARY_PROMPT) summaryPrompt = row.value || null;
	}
	return { translationPrompt, summaryPrompt };
}

export async function applySettingsPatch(
	db: D1Database,
	userId: string,
	patch: ParsedSettingsPatch,
	nowMs = Date.now(),
): Promise<{ ingest: { windowHours: number }; ai: SettingsAiPrompts }> {
	const upsertSql = `INSERT INTO settings (user_id, key, value, updated_at_ms)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value, updated_at_ms = excluded.updated_at_ms`;
	const deleteSql = `DELETE FROM settings WHERE user_id = ? AND key = ?`;
	const statements: D1PreparedStatement[] = [];

	if (patch.windowHours !== undefined) {
		statements.push(
			db.prepare(upsertSql).bind(userId, SETTING_WINDOW_HOURS, String(patch.windowHours), nowMs),
		);
	}
	if (patch.translationPrompt !== undefined) {
		statements.push(
			patch.translationPrompt === null
				? db.prepare(deleteSql).bind(userId, SETTING_TRANSLATION_PROMPT)
				: db
						.prepare(upsertSql)
						.bind(userId, SETTING_TRANSLATION_PROMPT, patch.translationPrompt, nowMs),
		);
	}
	if (patch.summaryPrompt !== undefined) {
		statements.push(
			patch.summaryPrompt === null
				? db.prepare(deleteSql).bind(userId, SETTING_SUMMARY_PROMPT)
				: db.prepare(upsertSql).bind(userId, SETTING_SUMMARY_PROMPT, patch.summaryPrompt, nowMs),
		);
	}

	if (statements.length > 0) {
		await db.batch(statements);
	}

	const [windowHours, ai] = await Promise.all([
		getWindowHours(db, userId),
		getAiPrompts(db, userId),
	]);
	return { ingest: { windowHours }, ai };
}
