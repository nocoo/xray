import { afterEach, describe, expect, test, vi } from "bun:test";

import {
	clearXVideoCache,
	normalizeXHandle,
	proxyMediaUrl,
	resolveXVideo,
	xAvatarUrl,
} from "./media";

afterEach(() => {
	clearXVideoCache();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe("proxyMediaUrl", () => {
	test("proxies allowlisted https twimg URLs and leaves others untouched", () => {
		expect(proxyMediaUrl("https://pbs.twimg.com/media/a.jpg")).toBe(
			`/api/media/proxy?url=${encodeURIComponent("https://pbs.twimg.com/media/a.jpg")}`,
		);
		expect(proxyMediaUrl("https://video.twimg.com/vid/a.mp4")).toBe(
			`/api/media/proxy?url=${encodeURIComponent("https://video.twimg.com/vid/a.mp4")}`,
		);
		expect(proxyMediaUrl("http://pbs.twimg.com/media/a.jpg")).toBe(
			"http://pbs.twimg.com/media/a.jpg",
		);
		expect(proxyMediaUrl("https://example.com/a.jpg")).toBe("https://example.com/a.jpg");
		expect(proxyMediaUrl("not-a-url")).toBe("not-a-url");
	});
});

describe("normalizeXHandle and xAvatarUrl", () => {
	test("validates and normalizes X handles and builds worker avatar URLs", () => {
		expect(normalizeXHandle("@Sama")).toBe("sama");
		expect(normalizeXHandle("karpathy_1")).toBe("karpathy_1");
		expect(normalizeXHandle("")).toBeNull();
		expect(normalizeXHandle(null)).toBeNull();
		expect(normalizeXHandle("bad/handle")).toBeNull();
		expect(normalizeXHandle("handle_way_too_long_123")).toBeNull();

		expect(xAvatarUrl("@Sama")).toBe("/api/media/x-avatar?handle=sama");
		expect(xAvatarUrl("sama", { refresh: true })).toBe("/api/media/x-avatar?handle=sama&refresh=1");
	});
});

describe("resolveXVideo", () => {
	test("resolves and caches proxied mp4 url on hit", async () => {
		const fetchMock = vi.fn(async () =>
			Response.json({ videoUrl: "https://video.twimg.com/amplify_video/1/1280.mp4" }),
		);
		vi.stubGlobal("fetch", fetchMock);

		const first = await resolveXVideo({
			tweetId: "2133291707957416059",
			mediaIndex: 1,
			poster: "https://pbs.twimg.com/thumb.jpg",
		});
		const expected = `/api/media/proxy?url=${encodeURIComponent(
			"https://video.twimg.com/amplify_video/1/1280.mp4",
		)}`;
		expect(first).toBe(expected);
		expect(fetchMock).toHaveBeenCalledTimes(1);
		const calledUrl = String((fetchMock.mock.calls[0] as unknown[] | undefined)?.[0]);
		expect(calledUrl).toContain("tweetId=2133291707957416059");
		expect(calledUrl).toContain("mediaIndex=1");
		expect(calledUrl).toContain("poster=https%3A%2F%2Fpbs.twimg.com%2Fthumb.jpg");

		const second = await resolveXVideo({
			tweetId: "2133291707957416059",
			mediaIndex: 1,
			poster: "https://pbs.twimg.com/thumb.jpg",
		});
		expect(second).toBe(expected);
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});

	test("does not cache null responses and returns null on fetch failure", async () => {
		const fetchMock = vi
			.fn()
			.mockResolvedValueOnce(Response.json({ videoUrl: null }))
			.mockRejectedValueOnce(new Error("network down"));
		vi.stubGlobal("fetch", fetchMock);

		expect(await resolveXVideo({ tweetId: "42" })).toBeNull();
		expect(await resolveXVideo({ tweetId: "42" })).toBeNull();
		expect(fetchMock).toHaveBeenCalledTimes(2);
	});
});
