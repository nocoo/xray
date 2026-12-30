import type { Group, GroupMember } from "@/api/groups";
import type { Watchlist } from "@/api/watchlists";

import { createSequencer, createStore, errMsg, runSequenced } from "./store";

export type GroupsApi = {
	fetchGroups: () => Promise<Group[]>;
	fetchWatchlists: () => Promise<Watchlist[]>;
	fetchGroupMembers: (id: number) => Promise<GroupMember[]>;
	deleteGroup: (id: number) => Promise<unknown>;
	updateGroup: (
		id: number,
		input: Partial<{ name: string; description: string | null; icon: string }>,
	) => Promise<unknown>;
	deleteGroupMember: (groupId: number, memberId: number) => Promise<unknown>;
	bulkImportGroupMembers: (
		groupId: number,
		text: string,
	) => Promise<{ added: number; skipped: number; total: number }>;
	copyGroupToWatchlist: (
		groupId: number,
		input: { watchlistId: number },
	) => Promise<{ added: number; skipped: number; total: number }>;
};

export type GroupsState = {
	groups: Group[];
	watchlists: Watchlist[];
	selectedId: number | null;
	members: GroupMember[];
	membersLoading: boolean;
	membersError: string | null;
	loading: boolean;
	error: string | null;
	importText: string;
	importBusy: boolean;
	importInfo: string | null;
	copyWlId: number | "";
	copyBusy: boolean;
};

export function createGroupsVm(api: GroupsApi, initialSelectedId: number | null = null) {
	const store = createStore<GroupsState>({
		groups: [],
		watchlists: [],
		selectedId: initialSelectedId,
		members: [],
		membersLoading: false,
		membersError: null,
		loading: false,
		error: null,
		importText: "",
		importBusy: false,
		importInfo: null,
		copyWlId: "",
		copyBusy: false,
	});

	const listSeq = createSequencer();
	const membersSeq = createSequencer();
	const vm = {
		...store,
		selectGroup(id: number | null) {
			if (id === store.getState().selectedId) return;
			membersSeq.invalidate();
			store.setState({
				selectedId: id,
				members: [],
				membersLoading: id != null,
				membersError: null,
			});
		},
		setImportText(text: string) {
			store.setState({ importText: text });
		},
		setCopyWlId(id: number | "") {
			store.setState({ copyWlId: id });
		},
		async load() {
			store.setState({ loading: true, error: null });
			await runSequenced(
				listSeq,
				() => Promise.all([api.fetchGroups(), api.fetchWatchlists()]),
				([groups, watchlists]) => store.setState({ groups, watchlists, loading: false }),
				(message) => store.setState({ error: message, loading: false }),
			);
		},
		async loadMembers(id: number) {
			if (id !== store.getState().selectedId) return;
			store.setState({ membersLoading: true, membersError: null, error: null });
			await runSequenced(
				membersSeq,
				() => api.fetchGroupMembers(id),
				(members) => store.setState({ members, membersLoading: false }),
				(message) =>
					store.setState({ membersError: message, error: message, membersLoading: false }),
			);
		},
		async deleteGroup(g: Group) {
			try {
				await api.deleteGroup(g.id);
				if (store.getState().selectedId === g.id) vm.selectGroup(null);
				await vm.load();
				return true;
			} catch (e) {
				store.setState({ error: errMsg(e) });
				return false;
			}
		},
		async update(id: number, input: { name: string; description: string | null; icon: string }) {
			await api.updateGroup(id, input);
			await vm.load();
			return true;
		},
		async removeMember(memberId: number) {
			const { selectedId } = store.getState();
			if (selectedId == null) return;
			try {
				await api.deleteGroupMember(selectedId, memberId);
				await Promise.all([vm.loadMembers(selectedId), vm.load()]);
			} catch (e) {
				store.setState({ error: errMsg(e) });
			}
		},
		async importMembers() {
			const { selectedId, importText } = store.getState();
			if (selectedId == null || !importText.trim()) return;
			store.setState({ importBusy: true, importInfo: null, error: null });
			try {
				const r = await api.bulkImportGroupMembers(selectedId, importText);
				store.setState({
					importInfo: `Imported ${r.added}, skipped ${r.skipped} (of ${r.total})`,
					importText: "",
					importBusy: false,
				});
				await Promise.all([vm.loadMembers(selectedId), vm.load()]);
			} catch (e) {
				store.setState({ error: errMsg(e), importBusy: false });
			}
		},
		async copyToWatchlist() {
			const { selectedId, copyWlId } = store.getState();
			if (selectedId == null || copyWlId === "") return;
			store.setState({ copyBusy: true, error: null });
			try {
				const r = await api.copyGroupToWatchlist(selectedId, {
					watchlistId: Number(copyWlId),
				});
				store.setState({
					importInfo: `Copied ${r.added} to watchlist, skipped ${r.skipped}`,
					copyBusy: false,
				});
			} catch (e) {
				store.setState({ error: errMsg(e), copyBusy: false });
			}
		},
	};

	return vm;
}
