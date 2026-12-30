import { describe, expect, test, vi } from "bun:test";

import { createSettingsVm } from "./settings-vm";

describe("createSettingsVm", () => {
	test("loads email, windowHours, and prompts and sends minimal dirty-only PATCH", async () => {
		const legacyLongPrompt = "L".repeat(5000);
		const fetchSettings = vi.fn().mockResolvedValue({
			email: "a@b.c",
			name: null,
			image: null,
			ingest: { windowHours: 12 },
			ai: { translationPrompt: legacyLongPrompt, summaryPrompt: "Old summary" },
		});
		const patchSettings = vi
			.fn()
			.mockResolvedValueOnce({
				ingest: { windowHours: 48 },
				ai: { translationPrompt: legacyLongPrompt, summaryPrompt: "Old summary" },
			})
			.mockResolvedValueOnce({
				ingest: { windowHours: 48 },
				ai: { translationPrompt: null, summaryPrompt: "New summary" },
			});
		const vm = createSettingsVm({ fetchSettings, patchSettings });
		await vm.load();
		expect(vm.getState()).toMatchObject({
			email: "a@b.c",
			windowHours: 12,
			translationPrompt: legacyLongPrompt,
			summaryPrompt: "Old summary",
		});

		// Changing only windowHours must NOT send untouched >4000 legacy prompt
		vm.setWindowHours(48);
		await vm.save();
		expect(patchSettings).toHaveBeenNthCalledWith(1, { ingest: { windowHours: 48 } });
		expect(vm.getState().email).toBe("a@b.c");
		expect(vm.getState().saved).toBe(true);
		expect(vm.isDirty()).toBe(false);

		// Clearing legacy prompt + updating summary sends only ai patch
		vm.setTranslationPrompt("   ");
		vm.setSummaryPrompt("New summary");
		await vm.save();
		expect(patchSettings).toHaveBeenNthCalledWith(2, {
			ai: { translationPrompt: null, summaryPrompt: "New summary" },
		});
		expect(vm.getState().translationPrompt).toBe("");
		expect(vm.getState().summaryPrompt).toBe("New summary");
	});

	test("load and save errors", async () => {
		const vm = createSettingsVm({
			fetchSettings: vi.fn().mockRejectedValue(new Error("nope")),
			patchSettings: vi.fn().mockRejectedValue(new Error("bad")),
		});
		await vm.load();
		expect(vm.getState().error).toBe("nope");
		await vm.save();
		expect(vm.getState().error).toBe("bad");
	});
});

test("dirty window tracks persisted value, failed save and edits made while saving", async () => {
	const settings = {
		email: "owner@xray.test",
		name: null,
		image: null,
		ingest: { windowHours: 24 },
		ai: { translationPrompt: null, summaryPrompt: null },
	};
	let resolve!: (value: {
		ingest: { windowHours: number };
		ai: { translationPrompt: string | null; summaryPrompt: string | null };
	}) => void;
	const api = {
		fetchSettings: vi.fn().mockResolvedValue(settings),
		patchSettings: vi.fn().mockRejectedValueOnce(new Error("Unavailable")),
	};
	const vm = createSettingsVm(api);
	expect(vm.isDirty()).toBe(false);
	await vm.load();
	expect(vm.isDirty()).toBe(false);
	vm.setWindowHours(48);
	expect(vm.isDirty()).toBe(true);
	vm.setWindowHours(24);
	expect(vm.isDirty()).toBe(false);
	vm.setWindowHours(48);
	await vm.save();
	expect(vm.isDirty()).toBe(true);
	api.patchSettings.mockImplementationOnce(
		() =>
			new Promise((done) => {
				resolve = done;
			}),
	);
	const save = vm.save();
	vm.setWindowHours(72);
	vm.setTranslationPrompt("Draft while saving");
	resolve({ ingest: { windowHours: 48 }, ai: { translationPrompt: null, summaryPrompt: null } });
	await save;
	expect(vm.getState().windowHours).toBe(72);
	expect(vm.getState().translationPrompt).toBe("Draft while saving");
	expect(vm.isDirty()).toBe(true);
	vm.setWindowHours(48);
	vm.setTranslationPrompt("");
	expect(vm.isDirty()).toBe(false);
});
