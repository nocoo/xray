import type { Watchlist } from "@/api/watchlists";

import { createSequencer, createStore, errMsg, runSequenced } from "./store";

export type WatchlistsApi = {
	fetchWatchlists: () => Promise<Watchlist[]>;
	updateWatchlist: (
		id: number,
		input: Partial<{ name: string; description: string | null; icon: string }>,
	) => Promise<Watchlist>;
	deleteWatchlist: (id: number) => Promise<unknown>;
};

export type WatchlistsState = {
	watchlists: Watchlist[];
	loading: boolean;
	error: string | null;
};

export function createWatchlistsVm(api: WatchlistsApi) {
	const store = createStore<WatchlistsState>({
		watchlists: [],
		loading: false,
		error: null,
	});
	const seq = createSequencer();

	const vm = {
		...store,
		async load() {
			store.setState({ loading: true, error: null });
			await runSequenced(
				seq,
				api.fetchWatchlists,
				(watchlists) => store.setState({ watchlists, loading: false }),
				(error) => store.setState({ error, loading: false }),
			);
		},
		async updateWatchlist(
			id: number,
			input: { name: string; description: string | null; icon: string },
		) {
			const updated = await api.updateWatchlist(id, input);
			store.setState((s) => ({
				watchlists: s.watchlists.map((w) => (w.id === id ? updated : w)),
				error: null,
			}));
			return true;
		},
		async deleteWatchlist(id: number) {
			try {
				await api.deleteWatchlist(id);
				store.setState((s) => ({
					watchlists: s.watchlists.filter((w) => w.id !== id),
					error: null,
				}));
				return true;
			} catch (e) {
				store.setState({ error: errMsg(e) });
				return false;
			}
		},
	};

	return vm;
}

export type WatchlistsVm = ReturnType<typeof createWatchlistsVm>;
