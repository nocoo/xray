import { afterEach, describe, expect, test, vi } from "bun:test";

import type { ItemPreview } from "@xray/shared";

import { clearItemPreviewCache, requestItemPreview } from "./item-preview";

afterEach(() => {
	clearItemPreviewCache();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe("requestItemPreview", () => {
	test("caches resolved previews, dedupes inflight requests, and bounds concurrency to 3", async () => {
		let inflight = 0;
		let peak = 0;
		const resolvers: Array<() => void> = [];

		const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
			inflight++;
			peak = Math.max(peak, inflight);
			const url = String(input);
			await new Promise<void>((resolve) => {
				resolvers.push(resolve);
			});
			inflight--;
			const preview: ItemPreview = {
				kind: "link",
				url,
				title: `Title ${url}`,
				description: null,
				imageUrl: null,
				siteName: "example.com",
			};
			return Response.json({ success: true, data: preview });
		});
		vi.stubGlobal("fetch", fetchMock);

		const p1a = requestItemPreview(1, 10);
		const p1b = requestItemPreview(1, 10); // deduped with p1a
		const p2 = requestItemPreview(1, 11);
		const p3 = requestItemPreview(1, 12);
		const p4 = requestItemPreview(1, 13); // queued until one of the 3 completes

		await Promise.resolve();
		expect(fetchMock).toHaveBeenCalledTimes(3);
		expect(peak).toBe(3);

		while (resolvers.length > 0) {
			resolvers.shift()?.();
			await new Promise((r) => setTimeout(r, 0));
		}

		const [r1a, r1b, r2, r3, r4] = await Promise.all([p1a, p1b, p2, p3, p4]);
		expect(r1a).toEqual(r1b);
		expect(r2?.title).toContain("/items/11/preview");
		expect(r3?.title).toContain("/items/12/preview");
		expect(r4?.title).toContain("/items/13/preview");
		expect(fetchMock).toHaveBeenCalledTimes(4);

		// Subsequent call hits cache without another fetch
		const cached = await requestItemPreview(1, 10);
		expect(cached).toEqual(r1a);
		expect(fetchMock).toHaveBeenCalledTimes(4);
	});

	test("returns null on request failure without caching failure", async () => {
		const fetchMock = vi.fn(async () => {
			throw new Error("network");
		});
		vi.stubGlobal("fetch", fetchMock);

		expect(await requestItemPreview(2, 99)).toBeNull();
		expect(await requestItemPreview(2, 99)).toBeNull();
		expect(fetchMock).toHaveBeenCalledTimes(2);
	});
});
