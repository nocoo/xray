import { expect, test, vi } from "bun:test";

import {
	ADMIN_TOKEN_SCOPES,
	CHANNEL_TOKEN_SCOPES,
	type ManagedToken,
	WATCHLIST_TOKEN_SCOPES,
} from "@xray/shared";

import { createTokensVm, filterTokens, tokenLabel } from "./tokens-vm";

const watchlist: ManagedToken = {
	id: 1,
	group: "watchlist",
	label: "Twitter producer",
	tokenPrefix: "prefix01",
	scopes: ["ingest:read", "ingest:push"],
	resourceScope: { watchlists: "all", channels: [] },
	createdAtMs: 1,
	lastUsedAtMs: null,
	tags: [],
};
const channel: ManagedToken = {
	id: 2,
	group: "channel",
	label: "Daily desk",
	tokenPrefix: "prefix02",
	scopes: ["articles:write"],
	resourceScope: { watchlists: [], channels: [3] },
	createdAtMs: 2,
	lastUsedAtMs: 20,
	tags: [{ id: 1, name: "AI" }],
};
const queryToken: ManagedToken = {
	id: 3,
	group: "query",
	label: "Archive reader",
	tokenPrefix: "prefix03",
	scopes: ["query:read"],
	resourceScope: { watchlists: [1], channels: "all" },
	createdAtMs: 3,
	lastUsedAtMs: null,
	tags: [],
};
const adminToken: ManagedToken = {
	id: 4,
	group: "admin",
	label: "Ops admin",
	tokenPrefix: "prefix04",
	scopes: [...ADMIN_TOKEN_SCOPES],
	resourceScope: { watchlists: "all", channels: "all" },
	createdAtMs: 4,
	lastUsedAtMs: null,
	tags: [],
};

function setup() {
	const api = {
		fetchTokens: vi.fn().mockResolvedValue([watchlist, channel, queryToken, adminToken]),
		fetchWatchlists: vi.fn().mockResolvedValue([{ id: 1, name: "Signals" }]),
		fetchChannels: vi.fn().mockResolvedValue([{ id: 3, name: "Research" }]),
		createToken: vi.fn().mockImplementation(async (input) => ({
			id: 10,
			...input,
			tokenPrefix: "prefix10",
			createdAtMs: 10,
			lastUsedAtMs: null,
			tags: [],
			token: "xray_pt_secret",
		})),
		updateToken: vi.fn().mockResolvedValue({ updated: true as const }),
		revokeToken: vi.fn().mockResolvedValue({ revoked: true as const }),
	};
	return { api, vm: createTokensVm(api) };
}

function deferred<T>() {
	let resolve!: (value: T) => void;
	let reject!: (reason: unknown) => void;
	const promise = new Promise<T>((yes, no) => {
		resolve = yes;
		reject = no;
	});
	return { promise, resolve, reject };
}

test("filters by group, channelIdFilter, and search across name, prefix, scopes, channels, and tags", () => {
	const tokens = [watchlist, channel, queryToken, adminToken];
	const channelNames = new Map([[3, "Research"]]);
	expect(filterTokens(tokens, "", "all")).toEqual(tokens);
	expect(filterTokens(tokens, "", "watchlist")).toEqual([watchlist]);
	expect(filterTokens(tokens, "", "channel")).toEqual([channel]);
	expect(filterTokens(tokens, "", "query")).toEqual([queryToken]);
	expect(filterTokens(tokens, "", "admin")).toEqual([adminToken]);
	expect(filterTokens(tokens, "", "all", 3, channelNames)).toEqual([
		channel,
		queryToken,
		adminToken,
	]);
	expect(filterTokens(tokens, "research", "all", null, channelNames)).toEqual([channel]);
	expect(filterTokens(tokens, "watchlists:manage", "all")).toEqual([adminToken]);
	expect(filterTokens(tokens, "ai", "all")).toEqual([channel]);
	expect(filterTokens(tokens, "prefix03", "all")).toEqual([queryToken]);
	expect(tokenLabel("  Valid  ")).toBe("Valid");
	expect(() => tokenLabel("   ")).toThrow("1 and 64");
});

test("loads, creates, updates, tags, and revokes unified tokens with one-time secret isolation", async () => {
	const { api, vm } = setup();
	await vm.load();
	expect(vm.getState()).toMatchObject({
		watchlists: [{ id: 1, name: "Signals" }],
		channels: [{ id: 3, name: "Research" }],
		loading: false,
	});

	expect(
		await vm.create({
			label: "  Hybrid  ",
			group: "admin",
			scopes: ["watchlists:manage", "articles:write"],
			resourceScope: { watchlists: "all", channels: [3] },
		}),
	).toBe(true);
	expect(api.createToken).toHaveBeenCalledWith({
		label: "Hybrid",
		group: "admin",
		scopes: ["articles:write", "watchlists:manage"],
		resourceScope: { watchlists: "all", channels: [3] },
	});
	expect(vm.getState().secret).toBe("xray_pt_secret");
	expect(JSON.stringify(vm.getState().tokens)).not.toContain("xray_pt_secret");
	vm.clearSecret();
	expect(vm.getState().secret).toBeNull();

	expect(
		await vm.update(2, {
			label: "  Updated Desk ",
			group: "channel",
			scopes: [...CHANNEL_TOKEN_SCOPES],
			resourceScope: { watchlists: [], channels: [3] },
		}),
	).toBe(true);
	expect(api.updateToken).toHaveBeenCalledWith(2, {
		label: "Updated Desk",
		group: "channel",
		scopes: [...CHANNEL_TOKEN_SCOPES],
		resourceScope: { watchlists: [], channels: [3] },
	});
	expect(vm.getState().tokens.find((t) => t.id === 2)).toMatchObject({
		label: "Updated Desk",
		scopes: [...CHANNEL_TOKEN_SCOPES],
	});

	vm.setTags(2, [{ id: 9, name: "Ops" }]);
	expect(vm.getState().tokens.find((t) => t.id === 2)?.tags).toEqual([{ id: 9, name: "Ops" }]);

	expect(await vm.revoke(watchlist)).toBe(true);
	expect(api.revokeToken).toHaveBeenCalledWith(1);
	expect(vm.getState().tokens.some((t) => t.id === 1)).toBe(false);
});

test("validates input before writes and ignores stale loads during mutations", async () => {
	const { api, vm } = setup();
	const old = deferred<ManagedToken[]>();
	api.fetchTokens.mockReturnValueOnce(old.promise);
	const loading = vm.load();
	expect(
		await vm.create({
			label: "  ",
			group: "watchlist",
			scopes: [...WATCHLIST_TOKEN_SCOPES],
			resourceScope: { watchlists: "all", channels: [] },
		}),
	).toBeUndefined();
	expect(vm.getState().error).toBe("label required");
	expect(
		await vm.update(1, {
			label: "Bad",
			group: "channel",
			scopes: ["articles:write"],
			resourceScope: { watchlists: [], channels: [] },
		}),
	).toBeUndefined();
	expect(vm.getState().error).toBe("select at least one channel for channel scopes");
	expect(api.createToken).not.toHaveBeenCalled();
	expect(api.updateToken).not.toHaveBeenCalled();

	old.resolve([watchlist]);
	await loading;
	expect(vm.getState().tokens).toEqual([]);

	const pending = deferred<{ updated: true }>();
	api.updateToken.mockReturnValueOnce(pending.promise);
	const saving = vm.update(2, {
		label: "Busy",
		group: "channel",
		scopes: ["articles:read"],
		resourceScope: { watchlists: [], channels: [3] },
	});
	await vm.load();
	expect(api.fetchTokens).toHaveBeenCalledTimes(1);
	pending.resolve({ updated: true });
	await saving;
});
