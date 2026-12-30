import { describe, expect, test, vi } from "bun:test";

import {
	DEFAULT_MAGPIE_GROUP,
	DEFAULT_MAGPIE_ORIGIN,
	MAGPIE_CONFIG_STORAGE_KEY,
	type StorageLike,
} from "@/translator";

import { createMagpieSettingsVm } from "./magpie-settings-vm";

function makeMemoryStorage(initial: Record<string, string> = {}): StorageLike {
	const map = new Map<string, string>(Object.entries(initial));
	return {
		getItem: (k) => map.get(k) ?? null,
		setItem: (k, v) => {
			map.set(k, v);
		},
		removeItem: (k) => {
			map.delete(k);
		},
		get length() {
			return map.size;
		},
		key: (i) => [...map.keys()][i] ?? null,
	};
}

describe("createMagpieSettingsVm", () => {
	test("loads defaults and persists normalized config", () => {
		const storage = makeMemoryStorage();
		const vm = createMagpieSettingsVm({ storage });
		vm.load();
		expect(vm.getState()).toMatchObject({
			baseUrl: DEFAULT_MAGPIE_ORIGIN,
			apiKey: "",
			group: DEFAULT_MAGPIE_GROUP,
			groups: [DEFAULT_MAGPIE_GROUP],
			saved: false,
			error: null,
		});
		expect(vm.isDirty()).toBe(false);

		vm.patchForm({
			baseUrl: "http://localhost:3425/v1/",
			apiKey: "  mgp_123  ",
			group: "group/pro",
		});
		expect(vm.isDirty()).toBe(true);
		expect(vm.getState().groups).toContain("group/pro");

		expect(vm.save()).toBe(true);
		expect(vm.isDirty()).toBe(false);
		expect(vm.getState()).toMatchObject({
			baseUrl: "http://localhost:3425",
			apiKey: "mgp_123",
			group: "group/pro",
			saved: true,
			error: null,
		});

		const persisted = JSON.parse(storage.getItem(MAGPIE_CONFIG_STORAGE_KEY) ?? "{}") as Record<
			string,
			unknown
		>;
		expect(persisted).toEqual({
			baseUrl: "http://localhost:3425",
			apiKey: "mgp_123",
			group: "group/pro",
		});
	});

	test("rejects invalid non-loopback HTTP URL on save and refresh", async () => {
		const storage = makeMemoryStorage();
		const vm = createMagpieSettingsVm({ storage });
		vm.load();
		vm.patchForm({ baseUrl: "http://evil.example.com", apiKey: "k" });
		expect(vm.save()).toBe(false);
		expect(vm.getState().error).toMatch(/loopback/i);

		expect(await vm.refreshGroups()).toBe(false);
		expect(vm.getState().error).toMatch(/loopback/i);
	});

	test("refreshGroups validates missing key, retains offline custom group, and populates live groups", async () => {
		const storage = makeMemoryStorage({
			[MAGPIE_CONFIG_STORAGE_KEY]: JSON.stringify({
				baseUrl: DEFAULT_MAGPIE_ORIGIN,
				apiKey: "",
				group: "group/offline-custom",
			}),
		});
		const fetchImpl = vi.fn().mockResolvedValue(
			Response.json({
				data: [{ id: "group/reasoning" }, { id: "group/fast" }, { id: "gpt-4o" }],
			}),
		);
		const vm = createMagpieSettingsVm({ storage, fetchImpl });
		vm.load();
		expect(vm.getState().groups).toContain("group/offline-custom");

		expect(await vm.refreshGroups()).toBe(false);
		expect(vm.getState().error).toMatch(/Gateway Key/i);

		vm.patchForm({ apiKey: "mgp_ok" });
		expect(await vm.refreshGroups()).toBe(true);
		expect(vm.getState().groups).toEqual(["group/fast", "group/reasoning", "group/offline-custom"]);
		expect(vm.getState().error).toBeNull();
	});

	test("testConnection reports latency and clears stale Connected status when form is edited", async () => {
		const storage = makeMemoryStorage();
		const fetchImpl = vi
			.fn()
			.mockResolvedValueOnce(Response.json({ data: [{ id: "group/fast" }, { id: "group/smart" }] }))
			.mockResolvedValueOnce(Response.json({ choices: [{ message: { content: "ok" } }] }));
		const vm = createMagpieSettingsVm({ storage, fetchImpl });
		vm.load();
		vm.patchForm({ apiKey: "mgp_ok" });

		expect(await vm.testConnection()).toBe(true);
		expect(vm.getState().testOk).toBe(true);
		expect(vm.getState().testMsg).toMatch(/Connected/);
		expect(vm.getState().groups).toEqual(["group/fast", "group/smart"]);

		// Editing key immediately clears stale Connected status.
		vm.patchForm({ apiKey: "mgp_other" });
		expect(vm.getState().testOk).toBeNull();
		expect(vm.getState().testMsg).toBeNull();
	});

	test("ignores stale in-flight refresh/test responses after editing URL, Key, or Group", async () => {
		const storage = makeMemoryStorage();
		let resolveSlowModels!: (res: Response) => void;
		const fetchImpl = vi.fn().mockImplementation(
			() =>
				new Promise<Response>((resolve) => {
					resolveSlowModels = resolve;
				}),
		);
		const vm = createMagpieSettingsVm({ storage, fetchImpl });
		vm.load();
		vm.patchForm({ apiKey: "mgp_old" });

		const inflight = vm.testConnection();
		expect(vm.getState().testing).toBe(true);

		// User edits baseUrl mid-request -> requestSeq bumps and aborts old probe.
		vm.patchForm({ baseUrl: "http://127.0.0.1:4000" });
		expect(vm.getState().testing).toBe(false);
		expect(vm.getState().testOk).toBeNull();

		resolveSlowModels(Response.json({ data: [{ id: "group/stale" }] }));
		expect(await inflight).toBe(false);
		expect(vm.getState().testOk).toBeNull();
		expect(vm.getState().groups).not.toContain("group/stale");
		vm.dispose();
	});

	test("handles testConnection failure cleanly", async () => {
		const storage = makeMemoryStorage();
		const fetchImpl = vi.fn().mockResolvedValue(new Response("unauthorized", { status: 401 }));
		const vm = createMagpieSettingsVm({ storage, fetchImpl });
		vm.load();
		vm.patchForm({ apiKey: "bad" });

		expect(await vm.testConnection()).toBe(false);
		expect(vm.getState().testOk).toBe(false);
		expect(vm.getState().testMsg).toMatch(/401/);

		// refreshGroups surfaces HTTP error and clears refreshing flag
		expect(await vm.refreshGroups()).toBe(false);
		expect(vm.getState().refreshing).toBe(false);
		expect(vm.getState().error).toMatch(/401/);

		// Custom group not in /models list still reports responded message when probe succeeds
		const customFetch = vi
			.fn()
			.mockResolvedValueOnce(Response.json({ data: [{ id: "group/fast" }] }))
			.mockResolvedValueOnce(Response.json({ choices: [{ message: { content: "ok" } }] }));
		const vm2 = createMagpieSettingsVm({ storage, fetchImpl: customFetch });
		vm2.load();
		vm2.patchForm({ apiKey: "mgp_ok", group: "group/custom" });
		expect(await vm2.testConnection()).toBe(true);
		expect(vm2.getState().testMsg).toMatch(/group "group\/custom" responded/);
	});
});
