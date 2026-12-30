import type { SettingsDto, SettingsPatchInput, SettingsPatchResult } from "@/api/settings";

import { createFormVm, errMsg } from "./store";

export type SettingsApi = {
	fetchSettings: () => Promise<SettingsDto>;
	patchSettings: (input: SettingsPatchInput) => Promise<SettingsPatchResult>;
};

export type SettingsState = {
	email: string;
	windowHours: number;
	translationPrompt: string;
	summaryPrompt: string;
	loading: boolean;
	error: string | null;
	saved: boolean;
};

type Baseline = {
	windowHours: number;
	translationPrompt: string;
	summaryPrompt: string;
};

function normalizePromptValue(raw: string): string | null {
	const trimmed = raw.trim();
	return trimmed || null;
}

function baselineKey(s: Baseline): string {
	return JSON.stringify([s.windowHours, s.translationPrompt, s.summaryPrompt]);
}

export function createSettingsVm(api: SettingsApi) {
	const form = createFormVm(
		{
			email: "",
			windowHours: 24,
			translationPrompt: "",
			summaryPrompt: "",
		},
		baselineKey,
	);
	let persisted: Baseline = { windowHours: 24, translationPrompt: "", summaryPrompt: "" };

	return {
		...form,
		setWindowHours: (windowHours: number) => form.patch({ windowHours }),
		setTranslationPrompt: (translationPrompt: string) => form.patch({ translationPrompt }),
		setSummaryPrompt: (summaryPrompt: string) => form.patch({ summaryPrompt }),
		async load() {
			form.setState({ loading: true, error: null });
			try {
				const s = await api.fetchSettings();
				persisted = {
					windowHours: s.ingest.windowHours,
					translationPrompt: s.ai.translationPrompt ?? "",
					summaryPrompt: s.ai.summaryPrompt ?? "",
				};
				form.setBaseline({ email: s.email, ...persisted });
				form.setState({
					email: s.email,
					...persisted,
					loading: false,
				});
			} catch (e) {
				form.setState({ error: errMsg(e), loading: false });
			}
		},
		async save() {
			const { email, windowHours, translationPrompt, summaryPrompt } = form.getState();
			const patch: SettingsPatchInput = {};
			if (windowHours !== persisted.windowHours) {
				patch.ingest = { windowHours };
			}
			const aiPatch: NonNullable<SettingsPatchInput["ai"]> = {};
			if (translationPrompt !== persisted.translationPrompt) {
				aiPatch.translationPrompt = normalizePromptValue(translationPrompt);
			}
			if (summaryPrompt !== persisted.summaryPrompt) {
				aiPatch.summaryPrompt = normalizePromptValue(summaryPrompt);
			}
			if (Object.keys(aiPatch).length > 0) {
				patch.ai = aiPatch;
			}
			// Fallback when saving an unchanged form: send windowHours so explicit submit still validates cleanly.
			if (!patch.ingest && !patch.ai) {
				patch.ingest = { windowHours };
			}

			form.setState({ error: null, saved: false });
			try {
				const res = await api.patchSettings(patch);
				persisted = {
					windowHours: res.ingest.windowHours,
					translationPrompt: res.ai.translationPrompt ?? "",
					summaryPrompt: res.ai.summaryPrompt ?? "",
				};
				const cur = form.getState();
				form.setBaseline({ email, ...persisted });
				form.setState({
					windowHours: cur.windowHours === windowHours ? persisted.windowHours : cur.windowHours,
					translationPrompt:
						cur.translationPrompt === translationPrompt
							? persisted.translationPrompt
							: cur.translationPrompt,
					summaryPrompt:
						cur.summaryPrompt === summaryPrompt ? persisted.summaryPrompt : cur.summaryPrompt,
					saved: true,
				});
				return true;
			} catch (e) {
				form.setState({ error: errMsg(e) });
				return false;
			}
		},
	};
}

export type SettingsVm = ReturnType<typeof createSettingsVm>;
