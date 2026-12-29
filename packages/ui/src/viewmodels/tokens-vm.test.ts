import { expect, test, vi } from "bun:test";

import type { ManagedToken } from "@xray/shared";

import { createTokensVm, filterTokens, tokenLabel } from "./tokens-vm";

const watchlist: ManagedToken = {
	kind: "watchlist",
	queryAccess: null,
	id: 1,
	label: "Twitter producer",
	tokenPrefix: "prefix01",
	scopes: ["ingest:read", "ingest:push"],
	createdAtMs: 1,
	lastUsedAtMs: null,
	channelId: null,
	channelName: null,
	tags: [],
};
const channel: ManagedToken = {
	...watchlist,
	kind: "channel",
	id: 2,
	label: "Daily agent",
	channelId: 3,
	channelName: "Research",
	scopes: ["articles:write"],
	tags: [{ id: 4, name: "Science" }],
};
function setup() {
	const api = {
		fetchWatchlists: vi.fn().mockResolvedValue([{ id: 1, name: "Signals" }]),
		fetchChannels: vi.fn().mockResolvedValue([{ id: 3, name: "Research" }]),
		createQueryToken: vi.fn().mockResolvedValue({ ...queryToken, token: "query-secret" }),
		updateQueryToken: vi.fn().mockResolvedValue({ updated: true }),
		revokeQueryToken: vi.fn().mockResolvedValue({ revoked: true }),
		fetchTokens: vi.fn().mockResolvedValue([watchlist, channel]),
		createWatchlistToken: vi.fn().mockResolvedValue({ ...watchlist, id: 5, token: "watch-secret" }),
		createChannelKey: vi.fn().mockResolvedValue({ ...channel, id: 6, token: "channel-secret" }),
		renameWatchlistToken: vi.fn().mockResolvedValue({ updated: true }),
		renameChannelKey: vi.fn().mockResolvedValue({ updated: true }),
		revokeWatchlistToken: vi.fn().mockResolvedValue({ revoked: true }),
		revokeChannelKey: vi.fn().mockResolvedValue({ revoked: true }),
	};
	return { api, vm: createTokensVm(api) };
}
const queryToken: ManagedToken = {
	...watchlist,
	id: 7,
	kind: "query",
	label: "Reader",
	scopes: ["query:read"],
	queryAccess: { mode: "all", watchlistIds: [], channelIds: [] },
};

test("query tokens are independent, editable, revocable and never retain plaintext metadata", async () => {
	const { api, vm } = setup();
	await vm.load();
	expect(vm.getState()).toMatchObject({
		watchlists: [{ id: 1, name: "Signals" }],
		channels: [{ id: 3, name: "Research" }],
	});
	expect(await vm.createQuery(" Reader ", { mode: "all", watchlistIds: [], channelIds: [] })).toBe(
		true,
	);
	expect(api.createQueryToken).toHaveBeenCalledWith({
		label: "Reader",
		access: queryToken.queryAccess,
	});
	expect(vm.getState().secret).toBe("query-secret");
	expect(vm.getState().tokens[0]).toEqual(queryToken);
	expect(filterTokens(vm.getState().tokens, "", "query")).toEqual([queryToken]);
	expect(filterTokens(vm.getState().tokens, "", "watchlist")).toEqual([watchlist]);
	const access = { mode: "selected" as const, watchlistIds: [1], channelIds: [3] };
	expect(await vm.updateQuery(queryToken, " Selected reader ", access)).toBe(true);
	expect(api.updateQueryToken).toHaveBeenCalledWith(7, { label: "Selected reader", access });
	expect(vm.getState().tokens[0]).toEqual({
		...queryToken,
		label: "Selected reader",
		queryAccess: access,
	});
	expect(await vm.rename(queryToken, "No bypass")).toBeUndefined();
	expect(vm.getState().error).toContain("query token settings");
	api.updateQueryToken.mockRejectedValueOnce(new Error("Source not found"));
	expect(await vm.updateQuery(queryToken, "Failed", access)).toBeUndefined();
	expect(vm.getState().tokens[0]?.label).toBe("Selected reader");
	expect(await vm.revoke(queryToken)).toBe(true);
	expect(api.revokeQueryToken).toHaveBeenCalledWith(7);
	expect(vm.getState().tokens).toEqual([watchlist, channel]);
	expect(api.revokeWatchlistToken).not.toHaveBeenCalled();
});
function deferred<T>() {
	let resolve!: (value: T) => void;
	let reject!: (reason: unknown) => void;
	const promise = new Promise<T>((yes, no) => {
		resolve = yes;
		reject = no;
	});
	return { promise, resolve, reject };
}

test("filters both types and searches names, prefixes, channels and tags without mutating input", () => {
	const tokens = [watchlist, channel];
	expect(filterTokens(tokens, "", "all")).toEqual(tokens);
	expect(filterTokens(tokens, "", "watchlist")).toEqual([watchlist]);
	expect(filterTokens(tokens, "", "channel")).toEqual([channel]);
	for (const query of [" Daily ", "RESEARCH", "science"])
		expect(filterTokens(tokens, query, "all")).toEqual([channel]);
	expect(filterTokens(tokens, "prefix01", "all")).toEqual(tokens);
	expect(filterTokens(tokens, "absent", "all")).toEqual([]);
	expect(filterTokens(tokens, "Research", "watchlist")).toEqual([]);
});

test("loads all credentials and creates each type with isolated one-time secrets", async () => {
	const { api, vm } = setup();
	await vm.load();
	expect(vm.getState()).toMatchObject({ tokens: [watchlist, channel], loading: false });
	expect(await vm.create(" Watchlist ", null)).toBe(true);
	expect(api.createWatchlistToken).toHaveBeenCalledWith("Watchlist", undefined);
	expect(vm.getState().secret).toBe("watch-secret");
	expect(vm.getState().tokens[0]).toMatchObject({
		id: 5,
		channelId: null,
		scopes: watchlist.scopes,
	});
	expect(vm.getState().tokens[0]).not.toHaveProperty("token");
	vm.clearSecret();
	expect(vm.getState().secret).toBeNull();
	expect(await vm.create(" Channel ", { id: 3, name: "Research" })).toBe(true);
	expect(api.createChannelKey).toHaveBeenCalledWith(3, "Channel", undefined);
	expect(vm.getState().tokens[0]).toMatchObject({
		id: 6,
		channelId: 3,
		channelName: "Research",
		scopes: ["articles:write"],
		tags: [],
	});
	expect(vm.getState().secret).toBe("channel-secret");
});

test("renames, assigns tags and revokes through the appropriate APIs", async () => {
	const { api, vm } = setup();
	await vm.load();
	expect(await vm.rename(watchlist, " Renamed ", ["ingest:read", "posts:read"])).toBe(true);
	expect(await vm.rename(channel, " Report ", ["articles:read", "articles:write"])).toBe(true);
	expect(api.renameWatchlistToken).toHaveBeenCalledWith(1, "Renamed", [
		"ingest:read",
		"posts:read",
	]);
	expect(api.renameChannelKey).toHaveBeenCalledWith(3, 2, "Report", [
		"articles:read",
		"articles:write",
	]);
	vm.setTags(2, []);
	expect(vm.getState().tokens).toEqual([
		{ ...watchlist, label: "Renamed", scopes: ["ingest:read", "posts:read"] },
		{ ...channel, label: "Report", scopes: ["articles:read", "articles:write"], tags: [] },
	]);
	expect(await vm.rename(watchlist, "Bad", [])).toBeUndefined();
	expect(await vm.revoke(watchlist)).toBe(true);
	expect(api.revokeWatchlistToken).toHaveBeenCalledWith(1);
	expect(vm.getState().tokens.map((item) => item.id)).toEqual([2]);
	expect(await vm.revoke(channel)).toBe(true);
	expect(api.revokeChannelKey).toHaveBeenCalledWith(3, 2);
	expect(vm.getState().tokens).toEqual([]);
});

test("validates names and keeps metadata intact on failed actions", async () => {
	const { api, vm } = setup();
	await vm.load();
	for (const name of ["  ", "x".repeat(65)]) {
		expect(await vm.create(name, null)).toBeUndefined();
		expect(await vm.rename(channel, name)).toBeUndefined();
		expect(vm.getState().error).toContain("1 and 64");
	}
	expect(tokenLabel(` ${"x".repeat(64)} `)).toHaveLength(64);
	expect(api.createWatchlistToken).not.toHaveBeenCalled();
	api.revokeWatchlistToken.mockRejectedValueOnce("Unavailable");
	expect(await vm.revoke(watchlist)).toBeUndefined();
	expect(vm.getState()).toMatchObject({
		error: "Unavailable",
		tokens: [watchlist, channel],
		busy: false,
	});
	api.createChannelKey.mockRejectedValueOnce(new Error("Not found"));
	await vm.create("New", { id: 3, name: "Research" });
	expect(vm.getState()).toMatchObject({ error: "Not found", secret: null });
	api.fetchTokens.mockRejectedValueOnce(new Error("Offline"));
	await vm.load();
	expect(vm.getState()).toMatchObject({
		error: "Offline",
		loading: false,
		tokens: [watchlist, channel],
	});
});

test("ignores stale loads and blocks duplicate mutations or refresh during a write", async () => {
	const { api, vm } = setup();
	const old = deferred<ManagedToken[]>();
	api.fetchTokens.mockReturnValueOnce(old.promise);
	const loading = vm.load();
	await vm.load();
	old.resolve([]);
	await loading;
	expect(vm.getState().tokens).toEqual([watchlist, channel]);
	const pending = deferred<{ updated: true }>();
	api.renameWatchlistToken.mockReturnValueOnce(pending.promise);
	const saving = vm.rename(watchlist, "New");
	expect(await vm.revoke(channel)).toBeUndefined();
	await vm.load();
	expect(api.fetchTokens).toHaveBeenCalledTimes(2);
	pending.resolve({ updated: true });
	await saving;
	expect(vm.getState()).toMatchObject({ busy: false, error: null });
	expect(vm.getState().tokens[0]?.label).toBe("New");
});

test("mutations and tag edits invalidate in-flight catalogs including stale failures", async () => {
	const { api, vm } = setup();
	await vm.load();
	const old = deferred<ManagedToken[]>();
	api.fetchTokens.mockReturnValueOnce(old.promise);
	const loading = vm.load();
	vm.setTags(2, []);
	old.reject(new Error("Old error"));
	await loading;
	expect(vm.getState()).toMatchObject({ error: null, loading: false });
	const stale = deferred<ManagedToken[]>();
	api.fetchTokens.mockReturnValueOnce(stale.promise);
	const refreshing = vm.load();
	await vm.revoke(channel);
	stale.resolve([watchlist, channel]);
	await refreshing;
	expect(vm.getState().tokens).toEqual([watchlist]);
});
