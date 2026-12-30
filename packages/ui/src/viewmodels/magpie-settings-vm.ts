import {
	DEFAULT_MAGPIE_GROUP,
	DEFAULT_MAGPIE_ORIGIN,
	type FetchLike,
	listMagpieGroups,
	loadMagpieConfig,
	normalizeMagpieOrigin,
	saveMagpieConfig,
	sortMagpieGroups,
	type StorageLike,
	testMagpieConnection,
} from "@/translator";

import { createFormVm, errMsg } from "./store";

export type MagpieSettingsDeps = {
	storage: StorageLike | null | undefined;
	fetchImpl?: FetchLike;
};

export type MagpieSettingsState = {
	baseUrl: string;
	apiKey: string;
	group: string;
	groups: string[];
	refreshing: boolean;
	testing: boolean;
	testOk: boolean | null;
	testMsg: string | null;
	saved: boolean;
	error: string | null;
};

function mergeGroupOptions(fetched: ReadonlyArray<string>, selected: string): string[] {
	const sorted = sortMagpieGroups([DEFAULT_MAGPIE_GROUP, ...fetched]);
	const trimmed = selected.trim();
	if (trimmed && !sorted.includes(trimmed)) {
		return [...sorted, trimmed];
	}
	return sorted;
}

function baselineKey(s: Pick<MagpieSettingsState, "baseUrl" | "apiKey" | "group">): string {
	return JSON.stringify([s.baseUrl.trim(), s.apiKey.trim(), s.group.trim()]);
}

export function createMagpieSettingsVm(deps: MagpieSettingsDeps) {
	const fetchImpl: FetchLike = deps.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));

	const form = createFormVm<Omit<MagpieSettingsState, "loading" | "error" | "saved">>(
		{
			baseUrl: DEFAULT_MAGPIE_ORIGIN,
			apiKey: "",
			group: DEFAULT_MAGPIE_GROUP,
			groups: [DEFAULT_MAGPIE_GROUP],
			refreshing: false,
			testing: false,
			testOk: null,
			testMsg: null,
		},
		baselineKey,
	);

	let requestSeq = 0;
	let activeAbort: AbortController | null = null;

	function cancelPendingRequest() {
		requestSeq += 1;
		if (activeAbort) {
			activeAbort.abort();
			activeAbort = null;
		}
	}

	async function runAbortable<T>(
		run: (signal: AbortSignal) => Promise<T>,
		onSuccess: (value: T) => boolean,
		onError: (message: string) => void,
	): Promise<boolean> {
		const seq = requestSeq;
		const ac = new AbortController();
		activeAbort = ac;
		try {
			const result = await run(ac.signal);
			if (seq !== requestSeq) return false;
			return onSuccess(result);
		} catch (e) {
			if (seq !== requestSeq) return false;
			onError(errMsg(e));
			return false;
		} finally {
			if (activeAbort === ac) activeAbort = null;
		}
	}

	return {
		...form,
		load() {
			cancelPendingRequest();
			const cfg = loadMagpieConfig(deps.storage);
			const groups = mergeGroupOptions([], cfg.group);
			const next = {
				baseUrl: cfg.baseUrl,
				apiKey: cfg.apiKey,
				group: cfg.group,
				groups,
				refreshing: false,
				testing: false,
				testOk: null,
				testMsg: null,
			};
			form.setBaseline(next);
			form.setState({
				...next,
				loading: false,
				saved: false,
				error: null,
			});
		},
		patchForm(patch: Partial<Pick<MagpieSettingsState, "baseUrl" | "apiKey" | "group">>) {
			cancelPendingRequest();
			const cur = form.getState();
			const nextGroup = patch.group ?? cur.group;
			form.setState({
				...patch,
				groups: mergeGroupOptions(cur.groups, nextGroup),
				refreshing: false,
				testing: false,
				testOk: null,
				testMsg: null,
				saved: false,
				error: null,
			});
		},
		save(): boolean {
			const cur = form.getState();
			const res = saveMagpieConfig(deps.storage, {
				baseUrl: cur.baseUrl,
				apiKey: cur.apiKey,
				group: cur.group,
			});
			if (!res.ok) {
				form.setState({ error: res.error, saved: false });
				return false;
			}
			const nextGroups = mergeGroupOptions(cur.groups, res.config.group);
			const nextBaseline = {
				...cur,
				baseUrl: res.config.baseUrl,
				apiKey: res.config.apiKey,
				group: res.config.group,
				groups: nextGroups,
			};
			form.setBaseline(nextBaseline);
			form.setState({
				baseUrl: res.config.baseUrl,
				apiKey: res.config.apiKey,
				group: res.config.group,
				groups: nextGroups,
				saved: true,
				error: null,
			});
			return true;
		},
		async refreshGroups(): Promise<boolean> {
			cancelPendingRequest();
			const cur = form.getState();
			const norm = normalizeMagpieOrigin(cur.baseUrl);
			if (!norm.ok) {
				form.setState({ error: norm.error, refreshing: false });
				return false;
			}
			if (!cur.apiKey.trim()) {
				form.setState({ error: "Magpie Gateway Key is required", refreshing: false });
				return false;
			}
			const snapshot = {
				baseUrl: norm.origin,
				apiKey: cur.apiKey.trim(),
				group: cur.group.trim() || DEFAULT_MAGPIE_GROUP,
			};
			form.setState({ refreshing: true, error: null });
			return runAbortable(
				(signal) => listMagpieGroups(snapshot, { fetchImpl, signal }),
				(groups) => {
					form.setState({
						refreshing: false,
						groups: mergeGroupOptions(groups, snapshot.group),
						error: null,
					});
					return true;
				},
				(message) => form.setState({ refreshing: false, error: message }),
			);
		},
		async testConnection(): Promise<boolean> {
			cancelPendingRequest();
			const cur = form.getState();
			const snapshot = {
				baseUrl: cur.baseUrl,
				apiKey: cur.apiKey,
				group: cur.group.trim() || DEFAULT_MAGPIE_GROUP,
			};
			form.setState({ testing: true, testOk: null, testMsg: null, error: null });
			return runAbortable(
				(signal) => testMagpieConnection(snapshot, { fetchImpl, signal }),
				(res) => {
					const nextGroups =
						res.groups.length > 0 ? mergeGroupOptions(res.groups, snapshot.group) : cur.groups;
					const msg = res.ok
						? res.groupFound
							? `Connected (${res.latencyMs}ms · ${res.groups.length} groups)`
							: `Connected (${res.latencyMs}ms · group "${snapshot.group}" responded)`
						: (res.error ?? "Connection failed");
					form.setState({
						testing: false,
						groups: nextGroups,
						testOk: res.ok,
						testMsg: msg,
					});
					return res.ok;
				},
				(message) => form.setState({ testing: false, testOk: false, testMsg: message }),
			);
		},
		dispose() {
			cancelPendingRequest();
		},
	};
}
