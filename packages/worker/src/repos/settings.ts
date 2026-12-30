import type { ParsedSettingsPatch, SettingsAiPrompts, SettingsPatchResult } from "@xray/shared";

export const SETTING_WINDOW_HOURS = "ingest.windowHours";
export const SETTING_TRANSLATION_PROMPT = "ai.translationPrompt";
export const SETTING_SUMMARY_PROMPT = "ai.summaryPrompt";

const SETTINGS_SELECT_SQL = `SELECT key, value FROM settings WHERE user_id = ? AND key IN (?, ?, ?)`;
type SettingKV = { key: string; value: string };

export function parseWindowHours(raw: string | null | undefined): number {
	const n = raw ? Number(raw) : 24;
	if (!Number.isFinite(n)) return 24;
	return Math.min(168, Math.max(1, Math.floor(n)));
}

function rowsToUserSettings(rows: SettingKV[] | null | undefined): SettingsPatchResult {
	let windowRaw: string | null = null;
	let translationPrompt: string | null = null;
	let summaryPrompt: string | null = null;
	for (const row of rows ?? []) {
		if (row.key === SETTING_WINDOW_HOURS) windowRaw = row.value;
		else if (row.key === SETTING_TRANSLATION_PROMPT) translationPrompt = row.value || null;
		else if (row.key === SETTING_SUMMARY_PROMPT) summaryPrompt = row.value || null;
	}
	return {
		ingest: { windowHours: parseWindowHours(windowRaw) },
		ai: { translationPrompt, summaryPrompt },
	};
}

function selectUserSettingsStmt(db: D1Database, userId: string): D1PreparedStatement {
	return db
		.prepare(SETTINGS_SELECT_SQL)
		.bind(userId, SETTING_WINDOW_HOURS, SETTING_TRANSLATION_PROMPT, SETTING_SUMMARY_PROMPT);
}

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

export async function getUserSettings(
	db: D1Database,
	userId: string,
): Promise<SettingsPatchResult> {
	const { results } = await selectUserSettingsStmt(db, userId).all<SettingKV>();
	return rowsToUserSettings(results);
}

export async function getWindowHours(db: D1Database, userId: string): Promise<number> {
	return parseWindowHours(await getSetting(db, userId, SETTING_WINDOW_HOURS));
}

export async function getAiPrompts(db: D1Database, userId: string): Promise<SettingsAiPrompts> {
	return (await getUserSettings(db, userId)).ai;
}

export async function applySettingsPatch(
	db: D1Database,
	userId: string,
	patch: ParsedSettingsPatch,
	nowMs = Date.now(),
): Promise<SettingsPatchResult> {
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
	for (const [key, value] of [
		[SETTING_TRANSLATION_PROMPT, patch.translationPrompt],
		[SETTING_SUMMARY_PROMPT, patch.summaryPrompt],
	] as const) {
		if (value === undefined) continue;
		statements.push(
			value === null
				? db.prepare(deleteSql).bind(userId, key)
				: db.prepare(upsertSql).bind(userId, key, value, nowMs),
		);
	}

	if (statements.length === 0) {
		return getUserSettings(db, userId);
	}

	statements.push(selectUserSettingsStmt(db, userId));
	const results = await db.batch<SettingKV>(statements);
	return rowsToUserSettings(results[results.length - 1]?.results);
}
