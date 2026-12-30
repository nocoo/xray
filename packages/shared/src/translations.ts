export const SETTINGS_PROMPT_MAX = 4_000;
export const TRANSLATION_WRITE_MAX = 25;
export const TRANSLATION_TEXT_MAX = 20_000;
export const TRANSLATION_SUMMARY_MAX = 4_000;
export const TRANSLATION_MUTATION_ID_MAX = 64;
export const TRANSLATIONS_BODY_MAX_BYTES = 512 * 1024;

export type TranslationWriteMode = "initial" | "force" | "quote_only";

export type SettingsAiPrompts = {
	translationPrompt: string | null;
	summaryPrompt: string | null;
};

export type SettingsDto = {
	email: string;
	name: string | null;
	image: string | null;
	ingest: { windowHours: number };
	ai: SettingsAiPrompts;
};

export type SettingsPatchInput = {
	ingest?: { windowHours?: number };
	ai?: {
		translationPrompt?: string | null;
		summaryPrompt?: string | null;
	};
};

export type SettingsPatchResult = {
	ingest: { windowHours: number };
	ai: SettingsAiPrompts;
};

export type ItemTranslationWriteInput = {
	id: number;
	mutationId: string;
	mode: TranslationWriteMode;
	contentVersion: number;
	baseTranslationVersion: number;
	translatedText?: string | null;
	quotedTranslatedText?: string | null;
	summaryText?: string | null;
};

export type NormalizedTranslationWriteItem = {
	id: number;
	mutationId: string;
	mode: TranslationWriteMode;
	contentVersion: number;
	baseTranslationVersion: number;
	translatedText: string | null;
	quotedTranslatedText: string | null;
	summaryText: string | null;
};

export type ItemTranslationWriteResult = {
	updated: Array<{ id: number; translationVersion: number }>;
	rejectedIds: number[];
};

export type ParsedSettingsPatch = {
	windowHours?: number;
	translationPrompt?: string | null;
	summaryPrompt?: string | null;
};

export type ValidationResult<T> = { ok: true; value: T } | { ok: false; error: string };

function isPlainObject(v: unknown): v is Record<string, unknown> {
	return Boolean(v) && typeof v === "object" && !Array.isArray(v);
}

function isSafePositiveInt(v: unknown): v is number {
	return typeof v === "number" && Number.isSafeInteger(v) && v > 0;
}

function isSafeNonNegativeInt(v: unknown): v is number {
	return typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
}

function parseOptionalBoundedText(
	v: unknown,
	field: string,
	maxLen: number,
): ValidationResult<string | null> {
	if (v === undefined || v === null) return { ok: true, value: null };
	if (typeof v !== "string") return { ok: false, error: `${field} must be string or null` };
	const trimmed = v.trim();
	if (!trimmed) return { ok: true, value: null };
	if (trimmed.length > maxLen) return { ok: false, error: `${field} exceeds ${maxLen} chars` };
	return { ok: true, value: trimmed };
}

const VALID_MODES = new Set<TranslationWriteMode>(["initial", "force", "quote_only"]);
const ALLOWED_WRITE_KEYS = new Set([
	"id",
	"mutationId",
	"mode",
	"contentVersion",
	"baseTranslationVersion",
	"translatedText",
	"quotedTranslatedText",
	"summaryText",
]);

export function normalizeTranslationWriteItem(
	raw: unknown,
): ValidationResult<NormalizedTranslationWriteItem> {
	if (!isPlainObject(raw)) return { ok: false, error: "item must be an object" };
	for (const key of Object.keys(raw)) {
		if (!ALLOWED_WRITE_KEYS.has(key)) return { ok: false, error: `unknown field: ${key}` };
	}

	if (!isSafePositiveInt(raw.id)) return { ok: false, error: "id must be a positive integer" };

	if (typeof raw.mutationId !== "string") return { ok: false, error: "mutationId required" };
	const mutationId = raw.mutationId.trim();
	if (!mutationId || mutationId.length > TRANSLATION_MUTATION_ID_MAX) {
		return { ok: false, error: "mutationId invalid" };
	}

	if (typeof raw.mode !== "string" || !VALID_MODES.has(raw.mode as TranslationWriteMode)) {
		return { ok: false, error: "mode must be initial, force, or quote_only" };
	}
	const mode = raw.mode as TranslationWriteMode;

	if (!isSafePositiveInt(raw.contentVersion)) {
		return { ok: false, error: "contentVersion must be a positive integer" };
	}
	if (!isSafeNonNegativeInt(raw.baseTranslationVersion)) {
		return { ok: false, error: "baseTranslationVersion must be a non-negative integer" };
	}

	const translated = parseOptionalBoundedText(
		raw.translatedText,
		"translatedText",
		TRANSLATION_TEXT_MAX,
	);
	if (!translated.ok) return translated;

	const quoted = parseOptionalBoundedText(
		raw.quotedTranslatedText,
		"quotedTranslatedText",
		TRANSLATION_TEXT_MAX,
	);
	if (!quoted.ok) return quoted;

	const summary = parseOptionalBoundedText(raw.summaryText, "summaryText", TRANSLATION_SUMMARY_MAX);
	if (!summary.ok) return summary;

	if (mode === "quote_only") {
		if (!quoted.value) return { ok: false, error: "quotedTranslatedText required for quote_only" };
		return {
			ok: true,
			value: {
				id: raw.id,
				mutationId,
				mode,
				contentVersion: raw.contentVersion,
				baseTranslationVersion: raw.baseTranslationVersion,
				translatedText: null,
				quotedTranslatedText: quoted.value,
				summaryText: null,
			},
		};
	}

	if (!translated.value) {
		return { ok: false, error: "translatedText required" };
	}
	return {
		ok: true,
		value: {
			id: raw.id,
			mutationId,
			mode,
			contentVersion: raw.contentVersion,
			baseTranslationVersion: raw.baseTranslationVersion,
			translatedText: translated.value,
			quotedTranslatedText: quoted.value,
			summaryText: summary.value,
		},
	};
}

export function parseTranslationWriteBatch(
	raw: unknown,
): ValidationResult<NormalizedTranslationWriteItem[]> {
	if (!isPlainObject(raw)) return { ok: false, error: "invalid body" };
	for (const key of Object.keys(raw)) {
		if (key !== "items") return { ok: false, error: `unknown field: ${key}` };
	}
	if (!Array.isArray(raw.items)) return { ok: false, error: "items array required" };
	if (raw.items.length < 1 || raw.items.length > TRANSLATION_WRITE_MAX) {
		return { ok: false, error: `items must contain 1–${TRANSLATION_WRITE_MAX} entries` };
	}
	const deduped = new Map<number, NormalizedTranslationWriteItem>();
	for (let i = 0; i < raw.items.length; i++) {
		const parsed = normalizeTranslationWriteItem(raw.items[i]);
		if (!parsed.ok) return { ok: false, error: `items[${i}]: ${parsed.error}` };
		deduped.set(parsed.value.id, parsed.value);
	}
	return { ok: true, value: [...deduped.values()] };
}

export function parseSettingsPatch(raw: unknown): ValidationResult<ParsedSettingsPatch> {
	if (!isPlainObject(raw)) return { ok: false, error: "invalid body" };
	const topKeys = Object.keys(raw);
	if (topKeys.length === 0) return { ok: false, error: "empty update" };
	for (const key of topKeys) {
		if (key !== "ingest" && key !== "ai") return { ok: false, error: `unknown field: ${key}` };
	}

	const out: ParsedSettingsPatch = {};
	let hasAny = false;

	if (raw.ingest !== undefined) {
		if (!isPlainObject(raw.ingest)) return { ok: false, error: "ingest must be object" };
		const ingestKeys = Object.keys(raw.ingest);
		if (ingestKeys.length === 0) return { ok: false, error: "ingest update empty" };
		for (const key of ingestKeys) {
			if (key !== "windowHours") return { ok: false, error: `unknown field: ingest.${key}` };
		}
		const wh = raw.ingest.windowHours;
		if (typeof wh !== "number" || !Number.isInteger(wh) || wh < 1 || wh > 168) {
			return { ok: false, error: "windowHours must be 1–168" };
		}
		out.windowHours = wh;
		hasAny = true;
	}

	if (raw.ai !== undefined) {
		if (!isPlainObject(raw.ai)) return { ok: false, error: "ai must be object" };
		const aiKeys = Object.keys(raw.ai);
		if (aiKeys.length === 0) return { ok: false, error: "ai update empty" };
		for (const key of aiKeys) {
			if (key !== "translationPrompt" && key !== "summaryPrompt") {
				return { ok: false, error: `unknown field: ai.${key}` };
			}
		}
		if ("translationPrompt" in raw.ai) {
			const tp = parseOptionalBoundedText(
				raw.ai.translationPrompt,
				"ai.translationPrompt",
				SETTINGS_PROMPT_MAX,
			);
			if (!tp.ok) return tp;
			out.translationPrompt = tp.value;
			hasAny = true;
		}
		if ("summaryPrompt" in raw.ai) {
			const sp = parseOptionalBoundedText(
				raw.ai.summaryPrompt,
				"ai.summaryPrompt",
				SETTINGS_PROMPT_MAX,
			);
			if (!sp.ok) return sp;
			out.summaryPrompt = sp.value;
			hasAny = true;
		}
	}

	if (!hasAny) return { ok: false, error: "empty update" };
	return { ok: true, value: out };
}
