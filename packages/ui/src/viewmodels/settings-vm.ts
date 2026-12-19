import type { SettingsDto } from "@/api/settings";

import { createFormVm, errMsg } from "./store";

export type SettingsApi = {
	fetchSettings: () => Promise<SettingsDto>;
	patchSettings: (windowHours: number) => Promise<SettingsDto>;
};

export type SettingsState = {
	email: string;
	windowHours: number;
	loading: boolean;
	error: string | null;
	saved: boolean;
};

export function createSettingsVm(api: SettingsApi) {
	const form = createFormVm({ email: "", windowHours: 24 }, (s) => String(s.windowHours));

	return {
		...form,
		setWindowHours: (windowHours: number) => form.patch({ windowHours }),
		async load() {
			form.setState({ loading: true, error: null });
			try {
				const s = await api.fetchSettings();
				form.setBaseline({ email: s.email, windowHours: s.ingest.windowHours });
				form.setState({
					email: s.email,
					windowHours: s.ingest.windowHours,
					loading: false,
				});
			} catch (e) {
				form.setState({ error: errMsg(e), loading: false });
			}
		},
		async save() {
			const { windowHours } = form.getState();
			form.setState({ error: null, saved: false });
			try {
				const s = await api.patchSettings(windowHours);
				const persisted = s.ingest.windowHours;
				form.setBaseline({ email: s.email, windowHours: persisted });
				form.setState({
					windowHours:
						form.getState().windowHours === windowHours ? persisted : form.getState().windowHours,
					saved: true,
				});
			} catch (e) {
				form.setState({ error: errMsg(e) });
			}
		},
	};
}

export type SettingsVm = ReturnType<typeof createSettingsVm>;
