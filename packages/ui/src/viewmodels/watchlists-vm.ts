import type { Watchlist } from "@/api/watchlists";

import { createSequencer, createStore, runSequenced } from "./store";

export type WatchlistsApi = {
	fetchWatchlists: () => Promise<Watchlist[]>;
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

	return {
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
	};
}

export type WatchlistsVm = ReturnType<typeof createWatchlistsVm>;
