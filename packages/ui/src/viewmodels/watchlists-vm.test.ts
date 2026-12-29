import { describe, expect, test, vi } from "bun:test";

import { createWatchlistsVm } from "./watchlists-vm";

const sample = {
	id: 1,
	name: "Alpha",
	description: null,
	icon: "eye",
	translateEnabled: false,
	createdAtMs: 1,
	memberCount: 0,
};

function makeApi(overrides: Partial<Parameters<typeof createWatchlistsVm>[0]> = {}) {
	return {
		fetchWatchlists: vi.fn().mockResolvedValue([sample]),
		updateWatchlist: vi.fn().mockImplementation(async (id, input) => ({ ...sample, id, ...input })),
		deleteWatchlist: vi.fn().mockResolvedValue({ deleted: true }),
		...overrides,
	};
}

describe("createWatchlistsVm", () => {
	test("load success sets watchlists", async () => {
		const api = makeApi();
		const vm = createWatchlistsVm(api);
		await vm.load();
		expect(vm.getState().watchlists).toEqual([sample]);
		expect(vm.getState().loading).toBe(false);
		expect(vm.getState().error).toBeNull();
		expect(api.fetchWatchlists).toHaveBeenCalledOnce();
	});

	test("load failure sets error", async () => {
		const vm = createWatchlistsVm(
			makeApi({ fetchWatchlists: vi.fn().mockRejectedValue(new Error("boom")) }),
		);
		await vm.load();
		expect(vm.getState().error).toBe("boom");
		expect(vm.getState().loading).toBe(false);
	});

	test("updateWatchlist updates item in place", async () => {
		const api = makeApi();
		const vm = createWatchlistsVm(api);
		await vm.load();
		const ok = await vm.updateWatchlist(1, {
			name: "Beta",
			description: "Notes",
			icon: "flame",
		});
		expect(ok).toBe(true);
		expect(api.updateWatchlist).toHaveBeenCalledWith(1, {
			name: "Beta",
			description: "Notes",
			icon: "flame",
		});
		expect(vm.getState().watchlists).toEqual([
			{ ...sample, name: "Beta", description: "Notes", icon: "flame" },
		]);
	});

	test("deleteWatchlist removes item and handles errors", async () => {
		const api = makeApi();
		const vm = createWatchlistsVm(api);
		await vm.load();
		expect(await vm.deleteWatchlist(1)).toBe(true);
		expect(vm.getState().watchlists).toEqual([]);

		api.deleteWatchlist.mockRejectedValueOnce(new Error("delete fail"));
		expect(await vm.deleteWatchlist(1)).toBe(false);
		expect(vm.getState().error).toBe("delete fail");
	});
});
