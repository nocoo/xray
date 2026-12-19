import type { AiConfig, AiTestResult } from "@/api/ai";

import { createFormVm, errMsg } from "./store";

export type AiSettingsApi = {
	fetchAiConfig: () => Promise<AiConfig | { configured?: boolean }>;
	saveAiConfig: (input: {
		provider: string;
		model?: string | null;
		baseUrl?: string | null;
		apiKey?: string;
		translationPrompt?: string | null;
		summaryPrompt?: string | null;
	}) => Promise<AiConfig>;
	testAiConfig: (draft?: {
		provider?: string;
		model?: string | null;
		baseUrl?: string | null;
		apiKey?: string;
	}) => Promise<AiTestResult>;
};

export type AiSettingsState = {
	cfg: AiConfig | null;
	provider: string;
	model: string;
	baseUrl: string;
	apiKey: string;
	translationPrompt: string;
	summaryPrompt: string;
	loading: boolean;
	saving: boolean;
	testing: boolean;
	error: string | null;
	saved: boolean;
	testOk: boolean | null;
	testMsg: string | null;
};

type AiFormFields = {
	cfg: AiConfig | null;
	provider: string;
	model: string;
	baseUrl: string;
	apiKey: string;
	translationPrompt: string;
	summaryPrompt: string;
	testing: boolean;
	testOk: boolean | null;
	testMsg: string | null;
};

export function createAiSettingsVm(api: AiSettingsApi) {
	const form = createFormVm<AiFormFields>(
		{
			cfg: null,
			provider: "openai",
			model: "gpt-4o-mini",
			baseUrl: "",
			apiKey: "",
			translationPrompt: "",
			summaryPrompt: "",
			testing: false,
			testOk: null,
			testMsg: null,
		},
		(s) =>
			JSON.stringify([
				s.provider,
				s.model,
				s.baseUrl,
				s.apiKey,
				s.translationPrompt,
				s.summaryPrompt,
			]),
	);

	return {
		...form,
		patchForm: (partial: Partial<AiSettingsState>) => form.patch(partial),
		async load() {
			form.setState({ loading: true, error: null });
			try {
				const data = await api.fetchAiConfig();
				if (data && "provider" in data) {
					const fields = {
						provider: data.provider,
						model: data.model ?? "",
						baseUrl: data.baseUrl ?? "",
						translationPrompt: data.translationPrompt ?? "",
						summaryPrompt: data.summaryPrompt ?? "",
					};
					form.setBaseline({ ...form.getState(), ...fields });
					form.setState({ cfg: data, ...fields, loading: false });
				} else {
					form.setState({ loading: false });
				}
			} catch (e) {
				form.setState({ error: errMsg(e), loading: false });
			}
		},
		async save() {
			const s = form.getState();
			form.setState({ error: null, saved: false, saving: true });
			try {
				const data = await api.saveAiConfig({
					provider: s.provider,
					model: s.model || null,
					baseUrl: s.baseUrl || null,
					apiKey: s.apiKey || undefined,
					translationPrompt: s.translationPrompt || null,
					summaryPrompt: s.summaryPrompt || null,
				});
				form.setBaseline({ ...s, apiKey: "" });
				form.setState({
					cfg: data,
					apiKey: form.getState().apiKey === s.apiKey ? "" : form.getState().apiKey,
					saved: true,
					saving: false,
				});
			} catch (e) {
				form.setState({ error: errMsg(e), saving: false });
			}
		},
		async test() {
			const s = form.getState();
			form.setState({ testing: true, testMsg: null, testOk: null, error: null, saved: false });
			try {
				const r = await api.testAiConfig({
					provider: s.provider,
					model: s.model || null,
					baseUrl: s.baseUrl || null,
					apiKey: s.apiKey || undefined,
				});
				form.setState(
					r.ok
						? {
								testOk: true,
								testMsg: `OK (${r.provider ?? s.provider} / ${r.model ?? s.model ?? "default"})`,
								testing: false,
							}
						: {
								testOk: false,
								testMsg: `Failed: ${r.error ?? r.status ?? "unknown error"}`,
								testing: false,
							},
				);
			} catch (e) {
				form.setState({ testOk: false, testMsg: errMsg(e), testing: false });
			}
		},
	};
}

export type AiSettingsVm = ReturnType<typeof createAiSettingsVm>;
