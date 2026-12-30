import { describe, expect, test } from "bun:test";

import {
	normalizeTranslationWriteItem,
	parseSettingsPatch,
	parseTranslationWriteBatch,
	SETTINGS_PROMPT_MAX,
	TRANSLATION_SUMMARY_MAX,
	TRANSLATION_TEXT_MAX,
	TRANSLATION_WRITE_MAX,
} from "./translations.js";

describe("normalizeTranslationWriteItem & parseTranslationWriteBatch", () => {
	const base = {
		id: 7,
		mutationId: "mut-1",
		mode: "initial" as const,
		contentVersion: 1,
		baseTranslationVersion: 0,
		translatedText: "  你好世界  ",
		quotedTranslatedText: "  引用译文 ",
		summaryText: "  要点摘要 ",
	};

	test("normalizes initial, force, and quote_only entries cleanly", () => {
		expect(normalizeTranslationWriteItem(base)).toEqual({
			ok: true,
			value: {
				id: 7,
				mutationId: "mut-1",
				mode: "initial",
				contentVersion: 1,
				baseTranslationVersion: 0,
				translatedText: "你好世界",
				quotedTranslatedText: "引用译文",
				summaryText: "要点摘要",
			},
		});

		expect(
			normalizeTranslationWriteItem({
				id: 8,
				mutationId: "mut-2",
				mode: "force",
				contentVersion: 2,
				baseTranslationVersion: 3,
				translatedText: "新版译文",
				quotedTranslatedText: "   ",
				summaryText: null,
			}),
		).toEqual({
			ok: true,
			value: {
				id: 8,
				mutationId: "mut-2",
				mode: "force",
				contentVersion: 2,
				baseTranslationVersion: 3,
				translatedText: "新版译文",
				quotedTranslatedText: null,
				summaryText: null,
			},
		});

		expect(
			normalizeTranslationWriteItem({
				id: 9,
				mutationId: "mut-3",
				mode: "quote_only",
				contentVersion: 1,
				baseTranslationVersion: 1,
				translatedText: "ignored",
				quotedTranslatedText: "  引用补译  ",
				summaryText: "ignored",
			}),
		).toEqual({
			ok: true,
			value: {
				id: 9,
				mutationId: "mut-3",
				mode: "quote_only",
				contentVersion: 1,
				baseTranslationVersion: 1,
				translatedText: null,
				quotedTranslatedText: "引用补译",
				summaryText: null,
			},
		});
	});

	test("rejects malformed fields, unknown keys, blank text, and oversized values", () => {
		expect(normalizeTranslationWriteItem(null).ok).toBe(false);
		expect(normalizeTranslationWriteItem({ ...base, user_id: "evil" }).ok).toBe(false);
		expect(normalizeTranslationWriteItem({ ...base, id: 0 }).ok).toBe(false);
		expect(normalizeTranslationWriteItem({ ...base, id: Number.MAX_SAFE_INTEGER + 1 }).ok).toBe(
			false,
		);
		expect(normalizeTranslationWriteItem({ ...base, mutationId: "   " }).ok).toBe(false);
		expect(normalizeTranslationWriteItem({ ...base, mutationId: "x".repeat(65) }).ok).toBe(false);
		expect(normalizeTranslationWriteItem({ ...base, mode: "bad" }).ok).toBe(false);
		expect(normalizeTranslationWriteItem({ ...base, contentVersion: 0 }).ok).toBe(false);
		expect(normalizeTranslationWriteItem({ ...base, baseTranslationVersion: -1 }).ok).toBe(false);
		expect(normalizeTranslationWriteItem({ ...base, translatedText: "   " }).ok).toBe(false);
		expect(normalizeTranslationWriteItem({ ...base, translatedText: 123 }).ok).toBe(false);
		expect(
			normalizeTranslationWriteItem({
				...base,
				translatedText: "a".repeat(TRANSLATION_TEXT_MAX + 1),
			}).ok,
		).toBe(false);
		expect(
			normalizeTranslationWriteItem({
				...base,
				quotedTranslatedText: "a".repeat(TRANSLATION_TEXT_MAX + 1),
			}).ok,
		).toBe(false);
		expect(
			normalizeTranslationWriteItem({
				...base,
				summaryText: "a".repeat(TRANSLATION_SUMMARY_MAX + 1),
			}).ok,
		).toBe(false);
		expect(
			normalizeTranslationWriteItem({ ...base, mode: "quote_only", quotedTranslatedText: "   " })
				.ok,
		).toBe(false);
	});

	test("batch validates count before dedupe, rejects unknown keys, and collapses duplicates last-write-wins", () => {
		expect(parseTranslationWriteBatch(null).ok).toBe(false);
		expect(parseTranslationWriteBatch({ items: [base], user_id: "u2" }).ok).toBe(false);
		expect(parseTranslationWriteBatch({ "": 0, other: 1, items: [base] }).ok).toBe(false);
		expect(normalizeTranslationWriteItem({ "": 0, ...base }).ok).toBe(false);
		expect(parseTranslationWriteBatch({ items: [] }).ok).toBe(false);
		expect(
			parseTranslationWriteBatch({
				items: Array.from({ length: TRANSLATION_WRITE_MAX + 1 }, (_, i) => ({
					...base,
					id: i + 1,
				})),
			}).ok,
		).toBe(false);
		// Even if duplicate IDs would collapse <= 25, raw length > 25 is rejected before dedupe.
		expect(
			parseTranslationWriteBatch({
				items: Array.from({ length: TRANSLATION_WRITE_MAX + 1 }, () => base),
			}).ok,
		).toBe(false);
		// Invalid element before duplicate valid element must still reject the whole batch.
		expect(
			parseTranslationWriteBatch({
				items: [{ ...base, translatedText: "   " }, base],
			}).ok,
		).toBe(false);

		const dup = parseTranslationWriteBatch({
			items: [base, { ...base, mutationId: "mut-2", translatedText: "覆盖版" }],
		});
		expect(dup.ok).toBe(true);
		if (dup.ok) {
			expect(dup.value).toHaveLength(1);
			expect(dup.value[0]?.mutationId).toBe("mut-2");
			expect(dup.value[0]?.translatedText).toBe("覆盖版");
		}
	});
});

describe("parseSettingsPatch", () => {
	test("accepts partial ingest, partial ai, clearing null/blank, and combined patches", () => {
		expect(parseSettingsPatch({ ingest: { windowHours: 48 } })).toEqual({
			ok: true,
			value: { windowHours: 48 },
		});
		expect(parseSettingsPatch({ ai: { translationPrompt: "  Translate cleanly  " } })).toEqual({
			ok: true,
			value: { translationPrompt: "Translate cleanly" },
		});
		expect(parseSettingsPatch({ ai: { translationPrompt: null, summaryPrompt: "   " } })).toEqual({
			ok: true,
			value: { translationPrompt: null, summaryPrompt: null },
		});
		expect(
			parseSettingsPatch({
				ingest: { windowHours: 12 },
				ai: { summaryPrompt: "One sentence" },
			}),
		).toEqual({
			ok: true,
			value: { windowHours: 12, summaryPrompt: "One sentence" },
		});
	});

	test("rejects empty objects, unknown fields, out-of-range values, and oversized prompts", () => {
		expect(parseSettingsPatch(null).ok).toBe(false);
		expect(parseSettingsPatch({}).ok).toBe(false);
		expect(parseSettingsPatch({ ingest: {} }).ok).toBe(false);
		expect(parseSettingsPatch({ ai: {} }).ok).toBe(false);
		expect(parseSettingsPatch({ user_id: "x", ingest: { windowHours: 24 } }).ok).toBe(false);
		expect(parseSettingsPatch({ "": 0, other: 1, ingest: { windowHours: 4 } }).ok).toBe(false);
		expect(parseSettingsPatch({ ingest: { "": 0, windowHours: 4 } }).ok).toBe(false);
		expect(parseSettingsPatch({ ai: { "": 0, translationPrompt: "ok" } }).ok).toBe(false);
		expect(parseSettingsPatch({ ingest: { extra: 1 } }).ok).toBe(false);
		expect(parseSettingsPatch({ ingest: { windowHours: 0 } }).ok).toBe(false);
		expect(parseSettingsPatch({ ingest: { windowHours: 169 } }).ok).toBe(false);
		expect(parseSettingsPatch({ ingest: { windowHours: 12.5 } }).ok).toBe(false);
		expect(parseSettingsPatch({ ai: { model: "x" } }).ok).toBe(false);
		expect(parseSettingsPatch({ ai: { translationPrompt: 123 } }).ok).toBe(false);
		expect(
			parseSettingsPatch({ ai: { translationPrompt: "a".repeat(SETTINGS_PROMPT_MAX + 1) } }).ok,
		).toBe(false);
	});
});
