import { describe, expect, test, vi } from "bun:test";

import { createGroupsVm } from "./groups-vm";

const group = {
	id: 1,
	name: "G",
	description: null,
	icon: "users",
	createdAtMs: 1,
	memberCount: 1,
};

const member = {
	id: 10,
	groupId: 1,
	sourceType: "x.com" as const,
	externalAuthorId: null,
	handle: "alice",
	displayName: null,
	addedAtMs: 1,
};

function api(overrides: Partial<Parameters<typeof createGroupsVm>[0]> = {}) {
	return {
		fetchGroups: vi.fn().mockResolvedValue([group]),
		fetchWatchlists: vi.fn().mockResolvedValue([]),
		fetchGroupMembers: vi.fn().mockResolvedValue([member]),
		deleteGroup: vi.fn().mockResolvedValue({ deleted: true }),
		updateGroup: vi.fn().mockResolvedValue(group),
		deleteGroupMember: vi.fn().mockResolvedValue({ deleted: true }),
		bulkImportGroupMembers: vi.fn().mockResolvedValue({ added: 2, skipped: 1, total: 3 }),
		copyGroupToWatchlist: vi.fn().mockResolvedValue({ added: 1, skipped: 0, total: 1 }),
		...overrides,
	};
}

describe("createGroupsVm", () => {
	test("load select import copy", async () => {
		const a = api();
		const vm = createGroupsVm(a, 1);
		await vm.load();
		expect(vm.getState().groups).toHaveLength(1);
		await vm.loadMembers(1);
		expect(vm.getState().members).toEqual([member]);
		vm.setImportText("@bob\n@carol");
		await vm.importMembers();
		expect(a.bulkImportGroupMembers).toHaveBeenCalledWith(1, "@bob\n@carol");
		expect(vm.getState().importInfo).toContain("Imported 2");
		vm.setCopyWlId(5);
		await vm.copyToWatchlist();
		expect(a.copyGroupToWatchlist).toHaveBeenCalledWith(1, { watchlistId: 5 });
	});

	test("delete group clears selection", async () => {
		const a = api();
		const vm = createGroupsVm(a, 1);
		await vm.load();
		const ok = await vm.deleteGroup(group);
		expect(ok).toBe(true);
		expect(vm.getState().selectedId).toBeNull();
	});

	test("error paths: load members import copy rename remove", async () => {
		const a = api({
			fetchGroups: vi.fn().mockRejectedValue(new Error("gfail")),
			fetchGroupMembers: vi.fn().mockRejectedValue(new Error("mfail")),
			deleteGroup: vi.fn().mockRejectedValue(new Error("dfail")),
			bulkImportGroupMembers: vi.fn().mockRejectedValue(new Error("ifail")),
			copyGroupToWatchlist: vi.fn().mockRejectedValue(new Error("cfail")),
			deleteGroupMember: vi.fn().mockRejectedValue(new Error("rmfail")),
		});
		const vm = createGroupsVm(a, 1);
		await vm.load();
		expect(vm.getState().error).toBe("gfail");
		await vm.loadMembers(1);
		expect(vm.getState().error).toBe("mfail");
		expect(await vm.deleteGroup(group)).toBe(false);
		expect(vm.getState().error).toBe("dfail");
		vm.selectGroup(1);
		vm.setImportText("@x");
		await vm.importMembers();
		expect(vm.getState().error).toBe("ifail");
		vm.setCopyWlId(2);
		await vm.copyToWatchlist();
		expect(vm.getState().error).toBe("cfail");
		await vm.removeMember(10);
		expect(vm.getState().error).toBe("rmfail");
	});

	test("update and import skip empty", async () => {
		const a = api();
		const vm = createGroupsVm(a, null);
		expect(await vm.update(1, { name: "New", description: "Desc", icon: "star" })).toBe(true);
		expect(a.updateGroup).toHaveBeenCalledWith(1, {
			name: "New",
			description: "Desc",
			icon: "star",
		});
		await vm.importMembers();
		expect(a.bulkImportGroupMembers).not.toHaveBeenCalled();
		vm.selectGroup(1);
		vm.setImportText("   ");
		await vm.importMembers();
		expect(a.bulkImportGroupMembers).not.toHaveBeenCalled();
		await vm.copyToWatchlist();
		expect(a.copyGroupToWatchlist).not.toHaveBeenCalled();
		await vm.removeMember(1);
		// selected null path already
		vm.selectGroup(null);
		await vm.removeMember(1);
	});

	test("delete other group keeps selection", async () => {
		const a = api();
		const vm = createGroupsVm(a, 1);
		await vm.load();
		await vm.deleteGroup({ ...group, id: 99, name: "other" });
		expect(vm.getState().selectedId).toBe(1);
	});
});

test("member loading preserves refresh data and ignores superseded group responses", async () => {
	const a = api();
	const vm = createGroupsVm(a, 1);
	await vm.loadMembers(1);
	let finish = (_members: (typeof member)[]) => {};
	vi.mocked(a.fetchGroupMembers).mockImplementationOnce(
		() =>
			new Promise((resolve) => {
				finish = resolve;
			}),
	);
	const refresh = vm.loadMembers(1);
	expect(vm.getState()).toMatchObject({ membersLoading: true, members: [member] });
	vm.selectGroup(1);
	expect(vm.getState().members).toEqual([member]);
	vm.selectGroup(2);
	expect(vm.getState()).toMatchObject({ membersLoading: true, members: [] });
	await vm.loadMembers(1);
	vi.mocked(a.fetchGroupMembers).mockResolvedValueOnce([{ ...member, id: 20, groupId: 2 }]);
	await vm.loadMembers(2);
	finish([member]);
	await refresh;
	expect(vm.getState()).toMatchObject({
		membersLoading: false,
		members: [{ ...member, id: 20, groupId: 2 }],
	});
	let fail = (_error: Error) => {};
	vi.mocked(a.fetchGroupMembers).mockImplementationOnce(
		() =>
			new Promise((_, reject) => {
				fail = reject;
			}),
	);
	const outdated = vm.loadMembers(2);
	vm.selectGroup(null);
	fail(new Error("Old request failed"));
	await outdated;
	expect(vm.getState()).toMatchObject({
		membersLoading: false,
		members: [],
		membersError: null,
		error: null,
	});
});

test("out-of-order group loads discard stale results and parallel reloads preserve member errors", async () => {
	const g2 = { ...group, id: 2, name: "Fresh" };
	let resolveSlowLoad!: (v: (typeof group)[]) => void;
	const a = api();
	vi.mocked(a.fetchGroups)
		.mockImplementationOnce(
			() =>
				new Promise((resolve) => {
					resolveSlowLoad = resolve;
				}),
		)
		.mockResolvedValueOnce([g2]);

	const vm = createGroupsVm(a, 1);
	const slow = vm.load();
	await vm.load();
	expect(vm.getState().groups).toEqual([g2]);
	resolveSlowLoad([group]);
	await slow;
	expect(vm.getState().groups).toEqual([g2]);

	// removeMember runs loadMembers + load in parallel so a failing loadMembers error is not wiped by load()
	vi.mocked(a.fetchGroupMembers).mockRejectedValueOnce(new Error("members down"));
	vi.mocked(a.fetchGroups).mockResolvedValueOnce([g2]);
	await vm.removeMember(10);
	expect(vm.getState().membersError).toBe("members down");
	expect(vm.getState().error).toBe("members down");
	expect(vm.getState().loading).toBe(false);
	expect(vm.getState().membersLoading).toBe(false);
});
