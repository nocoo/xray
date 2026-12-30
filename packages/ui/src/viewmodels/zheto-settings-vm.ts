import type { ZhetoSettings } from "@/api/zheto";

import { createFormVm, errMsg } from "./store";

export type ZhetoSettingsApi = {
	fetchZhetoSettings: () => Promise<ZhetoSettings>;
	saveZhetoSettings: (input: {
		webhookUrl?: string;
		folder?: string | null;
	}) => Promise<ZhetoSettings>;
};

export type ZhetoSettingsState = {
	settings: ZhetoSettings | null;
	webhookUrl: string;
	folder: string;
	loading: boolean;
	error: string | null;
	saved: boolean;
};

export function createZhetoSettingsVm(api: ZhetoSettingsApi) {
	const form = createFormVm(
		{ settings: null as ZhetoSettings | null, webhookUrl: "", folder: "" },
		(s) => JSON.stringify([s.webhookUrl, s.folder]),
	);

	return {
		...form,
		setWebhookUrl: (webhookUrl: string) => form.patch({ webhookUrl }),
		setFolder: (folder: string) => form.patch({ folder }),
		async load() {
			form.setState({ loading: true, error: null });
			try {
				const settings = await api.fetchZhetoSettings();
				const folder = settings.folder ?? "";
				form.setBaseline({ settings, webhookUrl: "", folder });
				form.setState({ settings, folder, loading: false });
			} catch (e) {
				form.setState({ error: errMsg(e), loading: false });
			}
		},
		async save() {
			const s = form.getState();
			form.setState({ error: null, saved: false });
			try {
				const settings = await api.saveZhetoSettings({
					webhookUrl: s.webhookUrl || undefined,
					folder: s.folder || null,
				});
				form.setBaseline({ settings, webhookUrl: "", folder: settings.folder ?? "" });
				form.setState({
					settings,
					webhookUrl: form.getState().webhookUrl === s.webhookUrl ? "" : form.getState().webhookUrl,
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

export type ZhetoSettingsVm = ReturnType<typeof createZhetoSettingsVm>;
