import {
	findUnknownKey,
	isRecord,
	isSafeNonNegativeInt,
	isSafePositiveInt,
	parseOptionalBoundedText,
	type ValidationResult,
} from "./validate.js";

export type { ValidationResult };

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
	ai?: { translationPrompt?: string | null; summaryPrompt?: string | null };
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
	if (!isRecord(raw)) return { ok: false, error: "item must be an object" };
	const unknown = findUnknownKey(raw, ALLOWED_WRITE_KEYS);
	if (unknown !== null) return { ok: false, error: `unknown field: ${unknown}` };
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

	if (mode === "quote_only" && !quoted.value) {
		return { ok: false, error: "quotedTranslatedText required for quote_only" };
	}
	if (mode !== "quote_only" && !translated.value) {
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
			translatedText: mode === "quote_only" ? null : translated.value,
			quotedTranslatedText: quoted.value,
			summaryText: mode === "quote_only" ? null : summary.value,
		},
	};
}

export function parseTranslationWriteBatch(
	raw: unknown,
): ValidationResult<NormalizedTranslationWriteItem[]> {
	if (!isRecord(raw)) return { ok: false, error: "invalid body" };
	const unknown = findUnknownKey(raw, ["items"]);
	if (unknown !== null) return { ok: false, error: `unknown field: ${unknown}` };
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
	if (!isRecord(raw)) return { ok: false, error: "invalid body" };
	if (Object.keys(raw).length === 0) return { ok: false, error: "empty update" };
	const unknown = findUnknownKey(raw, ["ingest", "ai"]);
	if (unknown !== null) return { ok: false, error: `unknown field: ${unknown}` };

	const out: ParsedSettingsPatch = {};
	let hasAny = false;

	if (raw.ingest !== undefined) {
		if (!isRecord(raw.ingest)) return { ok: false, error: "ingest must be object" };
		if (Object.keys(raw.ingest).length === 0) return { ok: false, error: "ingest update empty" };
		const unk = findUnknownKey(raw.ingest, ["windowHours"]);
		if (unk !== null) return { ok: false, error: `unknown field: ingest.${unk}` };
		const wh = raw.ingest.windowHours;
		if (typeof wh !== "number" || !Number.isInteger(wh) || wh < 1 || wh > 168) {
			return { ok: false, error: "windowHours must be 1–168" };
		}
		out.windowHours = wh;
		hasAny = true;
	}

	if (raw.ai !== undefined) {
		if (!isRecord(raw.ai)) return { ok: false, error: "ai must be object" };
		if (Object.keys(raw.ai).length === 0) return { ok: false, error: "ai update empty" };
		const unk = findUnknownKey(raw.ai, ["translationPrompt", "summaryPrompt"]);
		if (unk !== null) return { ok: false, error: `unknown field: ai.${unk}` };
		for (const field of ["translationPrompt", "summaryPrompt"] as const) {
			if (field in raw.ai) {
				const parsed = parseOptionalBoundedText(raw.ai[field], `ai.${field}`, SETTINGS_PROMPT_MAX);
				if (!parsed.ok) return parsed;
				out[field] = parsed.value;
				hasAny = true;
			}
		}
	}

	return hasAny ? { ok: true, value: out } : { ok: false, error: "empty update" };
}
