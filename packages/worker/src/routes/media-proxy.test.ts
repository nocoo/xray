import { afterEach, describe, expect, test, vi } from "bun:test";

import { Hono } from "hono";

import type { AppEnv } from "../types.js";
import { extractXVideoUrl, mediaProxyRoute, resolveXVideoRoute } from "./media-proxy.js";

function app() {
	const h = new Hono<AppEnv>();
	h.get("/api/media/proxy", mediaProxyRoute);
	h.get("/api/media/x-video", resolveXVideoRoute);
	return h;
}

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe("GET /api/media/proxy", () => {
	test("400 missing url", async () => {
		const res = await app().request("/api/media/proxy");
		expect(res.status).toBe(400);
	});

	test("400 invalid url", async () => {
		const res = await app().request("/api/media/proxy?url=not-a-url");
		expect(res.status).toBe(400);
	});

	test("400 http not https", async () => {
		const res = await app().request(
			`/api/media/proxy?url=${encodeURIComponent("http://video.twimg.com/x.mp4")}`,
		);
		expect(res.status).toBe(400);
	});

	test("403 host not allowed", async () => {
		const res = await app().request(
			`/api/media/proxy?url=${encodeURIComponent("https://evil.com/x.mp4")}`,
		);
		expect(res.status).toBe(403);
	});

	test("streams allowed host body", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => {
				return new Response(new Uint8Array([1, 2, 3]), {
					status: 200,
					headers: {
						"content-type": "video/mp4",
						"content-length": "3",
					},
				});
			}),
		);
		const res = await app().request(
			`/api/media/proxy?url=${encodeURIComponent("https://video.twimg.com/amplify/x.mp4")}`,
		);
		expect(res.status).toBe(200);
		expect(res.headers.get("content-type")).toBe("video/mp4");
		expect(res.headers.get("cache-control")).toContain("immutable");
		const buf = new Uint8Array(await res.arrayBuffer());
		expect([...buf]).toEqual([1, 2, 3]);
		expect(fetch).toHaveBeenCalled();
	});

	test("forwards Range and 206", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(async (_url: string, init?: RequestInit) => {
				const h = new Headers(init?.headers);
				expect(h.get("Range")).toBe("bytes=0-1");
				return new Response(new Uint8Array([1, 2]), {
					status: 206,
					headers: {
						"content-type": "video/mp4",
						"content-range": "bytes 0-1/10",
						"accept-ranges": "bytes",
					},
				});
			}),
		);
		const res = await app().request(
			`/api/media/proxy?url=${encodeURIComponent("https://pbs.twimg.com/media/x.jpg")}`,
			{ headers: { Range: "bytes=0-1" } },
		);
		expect(res.status).toBe(206);
		expect(res.headers.get("content-range")).toBe("bytes 0-1/10");
	});

	test("upstream error", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => new Response("nope", { status: 404 })),
		);
		const res = await app().request(
			`/api/media/proxy?url=${encodeURIComponent("https://abs.twimg.com/x")}`,
		);
		expect(res.status).toBe(404);
	});

	test("fetch throw → 502", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => {
				throw new Error("network");
			}),
		);
		const res = await app().request(
			`/api/media/proxy?url=${encodeURIComponent("https://video.twimg.com/x.mp4")}`,
		);
		expect(res.status).toBe(502);
	});

	test("non-Error throw → 502", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => {
				throw "boom";
			}),
		);
		const res = await app().request(
			`/api/media/proxy?url=${encodeURIComponent("https://video.twimg.com/x.mp4")}`,
		);
		expect(res.status).toBe(502);
		const body = (await res.json()) as { error: string };
		expect(body.error).toContain("Unknown error");
	});

	test("defaults content-type and maps odd upstream status to 502", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => new Response("x", { status: 399, headers: {} })),
		);
		const res = await app().request(
			`/api/media/proxy?url=${encodeURIComponent("https://video.twimg.com/x.mp4")}`,
		);
		expect(res.status).toBe(502);
	});

	test("success without content-length/range headers", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => new Response(new Uint8Array([9]), { status: 200, headers: {} })),
		);
		const res = await app().request(
			`/api/media/proxy?url=${encodeURIComponent("https://pbs.twimg.com/media/z.jpg")}`,
		);
		expect(res.status).toBe(200);
		expect(res.headers.get("content-type")).toBe("application/octet-stream");
		expect(res.headers.get("content-length")).toBeNull();
		expect(res.headers.get("x-content-type-options")).toBe("nosniff");
	});

	test("rejects redirect off allowlist", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => {
				return new Response(null, {
					status: 302,
					headers: { location: "https://evil.com/steal" },
				});
			}),
		);
		const res = await app().request(
			`/api/media/proxy?url=${encodeURIComponent("https://video.twimg.com/x.mp4")}`,
		);
		expect(res.status).toBe(403);
	});

	test("follows same-host redirect", async () => {
		const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
			const u = String(input);
			if (u.includes("first")) {
				return new Response(null, {
					status: 302,
					headers: { location: "https://pbs.twimg.com/media/second.jpg" },
				});
			}
			return new Response(new Uint8Array([7]), {
				status: 200,
				headers: { "content-type": "image/jpeg" },
			});
		});
		vi.stubGlobal("fetch", fetchMock);
		const res = await app().request(
			`/api/media/proxy?url=${encodeURIComponent("https://pbs.twimg.com/media/first.jpg")}`,
		);
		expect(res.status).toBe(200);
		expect(fetchMock).toHaveBeenCalledTimes(2);
		expect(res.headers.get("x-content-type-options")).toBe("nosniff");
	});

	test("rejects disallowed content-type", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(
				async () =>
					new Response("<html>", {
						status: 200,
						headers: { "content-type": "text/html" },
					}),
			),
		);
		const res = await app().request(
			`/api/media/proxy?url=${encodeURIComponent("https://pbs.twimg.com/media/x.jpg")}`,
		);
		expect(res.status).toBe(403);
	});

	test("redirect without location → 502", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => new Response(null, { status: 302, headers: {} })),
		);
		const res = await app().request(
			`/api/media/proxy?url=${encodeURIComponent("https://video.twimg.com/x.mp4")}`,
		);
		expect(res.status).toBe(502);
	});

	test("too many redirects → 502", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(async (input: RequestInfo | URL) => {
				const u = String(input);
				const n = Number(new URL(u).searchParams.get("n") || "0");
				return new Response(null, {
					status: 302,
					headers: {
						location: `https://pbs.twimg.com/media/r.jpg?n=${n + 1}`,
					},
				});
			}),
		);
		const res = await app().request(
			`/api/media/proxy?url=${encodeURIComponent("https://pbs.twimg.com/media/r.jpg?n=0")}`,
		);
		expect(res.status).toBe(502);
	});

	test("invalid redirect location → 502", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(
				async () =>
					new Response(null, {
						status: 302,
						headers: { location: "http://%" },
					}),
			),
		);
		const res = await app().request(
			`/api/media/proxy?url=${encodeURIComponent("https://video.twimg.com/x.mp4")}`,
		);
		expect(res.status).toBe(502);
	});

	test("content-type with charset still allowed", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(
				async () =>
					new Response(new Uint8Array([1]), {
						status: 200,
						headers: { "content-type": "image/jpeg; charset=binary" },
					}),
			),
		);
		const res = await app().request(
			`/api/media/proxy?url=${encodeURIComponent("https://pbs.twimg.com/media/c.jpg")}`,
		);
		expect(res.status).toBe(200);
	});
});

test("external binding preserves range responses and blocks redirect egress", async () => {
	const { externalBinding } = await import("../test/external-binding.js");
	vi.stubGlobal("fetch", () => {
		throw new Error("Unexpected public egress");
	});
	const calls: string[] = [];
	const env = {
		XRAY_EXTERNAL: externalBinding(async (input, init) => {
			const request = new Request(input, init);
			calls.push(request.url);
			expect(request.headers.get("range")).toBe("bytes=0-2");
			expect(init?.redirect).toBe("manual");
			if (request.url.endsWith("/redirect"))
				return new Response(null, {
					status: 302,
					headers: { location: "https://evil.example.com/leak" },
				});
			return new Response("abc", {
				status: 206,
				headers: {
					"content-type": "video/mp4",
					"content-range": "bytes 0-2/100",
					"accept-ranges": "bytes",
				},
			});
		}),
	};
	const response = await app().request(
		"/api/media/proxy?url=https://video.twimg.com/file.mp4",
		{ headers: { range: "bytes=0-2" } },
		env,
	);
	expect(response.status).toBe(206);
	expect(response.headers.get("content-range")).toBe("bytes 0-2/100");
	expect(await response.text()).toBe("abc");
	const blocked = await app().request(
		"/api/media/proxy?url=https://video.twimg.com/redirect",
		{ headers: { range: "bytes=0-2" } },
		env,
	);
	expect(blocked.status).toBe(403);
	expect(calls).toEqual(["https://video.twimg.com/file.mp4", "https://video.twimg.com/redirect"]);
});

describe("extractXVideoUrl", () => {
	test("handles malformed payloads cleanly", () => {
		expect(extractXVideoUrl(null)).toBeNull();
		expect(extractXVideoUrl({})).toBeNull();
		expect(extractXVideoUrl({ mediaDetails: [null, { type: "photo" }] })).toBeNull();
		expect(
			extractXVideoUrl({
				mediaDetails: [
					{
						type: "video",
						video_info: {
							variants: [
								null,
								{ content_type: "application/x-mpegURL", url: "https://video.twimg.com/a.m3u8" },
								{ content_type: "video/mp4", url: "https://evil.com/bad.mp4", bitrate: 999999 },
								{ content_type: "video/mp4", url: "not a url", bitrate: 999999 },
								{ content_type: "video/mp4", url: "http://video.twimg.com/insecure.mp4" },
							],
						},
					},
				],
			}),
		).toBeNull();
	});

	test("picks highest-bitrate video.twimg.com mp4 and matches poster/index", () => {
		const payload = {
			mediaDetails: [
				{
					type: "photo",
					media_url_https: "https://pbs.twimg.com/media/p0.jpg",
				},
				{
					type: "video",
					media_url_https: "https://pbs.twimg.com/media/thumb0.jpg",
					video_info: {
						variants: [
							{
								content_type: "video/mp4",
								bitrate: 256000,
								url: "https://video.twimg.com/low.mp4",
							},
							{
								content_type: "video/mp4",
								bitrate: 2176000,
								url: "https://video.twimg.com/high.mp4",
							},
						],
					},
				},
				{
					type: "animated_gif",
					media_url_https: "https://pbs.twimg.com/media/thumb1.jpg",
					video_info: {
						variants: [
							{ content_type: "video/mp4", bitrate: 0, url: "https://video.twimg.com/gif.mp4" },
						],
					},
				},
			],
		};
		expect(extractXVideoUrl(payload)).toBe("https://video.twimg.com/high.mp4");
		expect(extractXVideoUrl(payload, { mediaIndex: 1 })).toBe("https://video.twimg.com/gif.mp4");
		expect(extractXVideoUrl(payload, { mediaIndex: 5 })).toBe("https://video.twimg.com/high.mp4");
		expect(extractXVideoUrl(payload, { poster: "https://pbs.twimg.com/media/thumb1.jpg" })).toBe(
			"https://video.twimg.com/gif.mp4",
		);
	});

	test("falls back to top-level video.variants without bitrate", () => {
		expect(
			extractXVideoUrl({
				video: {
					variants: [
						{ type: "application/x-mpegURL", src: "https://video.twimg.com/pl.m3u8" },
						{ type: "video/mp4", src: "https://video.twimg.com/first.mp4" },
						{ type: "video/mp4", src: "https://video.twimg.com/last.mp4" },
					],
				},
			}),
		).toBe("https://video.twimg.com/last.mp4");
	});
});

describe("GET /api/media/x-video", () => {
	test("400 on invalid tweetId or mediaIndex", async () => {
		expect((await app().request("/api/media/x-video")).status).toBe(400);
		expect((await app().request("/api/media/x-video?tweetId=abc")).status).toBe(400);
		expect((await app().request("/api/media/x-video?tweetId=123&mediaIndex=abc")).status).toBe(400);
		expect((await app().request("/api/media/x-video?tweetId=123&mediaIndex=10")).status).toBe(400);
	});

	test("resolves best mp4 from syndication and caches 300s", async () => {
		const { externalBinding } = await import("../test/external-binding.js");
		let capturedUrl = "";
		let capturedRedirect = "";
		const env = {
			XRAY_EXTERNAL: externalBinding(async (input, init) => {
				const req = new Request(input, init);
				capturedUrl = req.url;
				capturedRedirect = String(init?.redirect);
				return Response.json({
					mediaDetails: [
						{
							type: "video",
							media_url_https: "https://pbs.twimg.com/amplify_video_thumb/1/img/a.jpg",
							video_info: {
								variants: [
									{
										content_type: "video/mp4",
										bitrate: 832000,
										url: "https://video.twimg.com/amplify_video/1/vid/640.mp4",
									},
									{
										content_type: "video/mp4",
										bitrate: 2176000,
										url: "https://video.twimg.com/amplify_video/1/vid/1280.mp4",
									},
								],
							},
						},
					],
				});
			}),
		};
		const res = await app().request(
			"/api/media/x-video?tweetId=0&mediaIndex=0&poster=https%3A%2F%2Fpbs.twimg.com%2Famplify_video_thumb%2F1%2Fimg%2Fa.jpg",
			undefined,
			env,
		);
		expect(res.status).toBe(200);
		expect(res.headers.get("cache-control")).toBe("public, max-age=300");
		expect(capturedUrl).toContain(
			"https://cdn.syndication.twimg.com/tweet-result?id=0&lang=en&token=42",
		);
		expect(capturedRedirect).toBe("manual");
		expect(await res.json()).toEqual({
			videoUrl: "https://video.twimg.com/amplify_video/1/vid/1280.mp4",
		});
	});

	test("returns null with no-store on upstream failure, error throw, or missing video", async () => {
		const { externalBinding } = await import("../test/external-binding.js");

		const notOkRes = await app().request(
			"/api/media/x-video?tweetId=2133291707957416059",
			undefined,
			{ XRAY_EXTERNAL: externalBinding(async () => new Response("down", { status: 502 })) },
		);
		expect(notOkRes.status).toBe(200);
		expect(notOkRes.headers.get("cache-control")).toBe("no-store");
		expect(await notOkRes.json()).toEqual({ videoUrl: null });

		const emptyRes = await app().request(
			"/api/media/x-video?tweetId=2133291707957416059",
			undefined,
			{ XRAY_EXTERNAL: externalBinding(async () => Response.json({ id_str: "1" })) },
		);
		expect(emptyRes.status).toBe(200);
		expect(emptyRes.headers.get("cache-control")).toBe("no-store");
		expect(await emptyRes.json()).toEqual({ videoUrl: null });

		const throwRes = await app().request(
			"/api/media/x-video?tweetId=2133291707957416059",
			undefined,
			{
				XRAY_EXTERNAL: externalBinding(async () => {
					throw new Error("timeout");
				}),
			},
		);
		expect(throwRes.status).toBe(200);
		expect(throwRes.headers.get("cache-control")).toBe("no-store");
		expect(await throwRes.json()).toEqual({ videoUrl: null });

		const redirectRes = await app().request(
			"/api/media/x-video?tweetId=2133291707957416059",
			undefined,
			{
				XRAY_EXTERNAL: externalBinding(
					async () =>
						new Response(null, { status: 302, headers: { location: "https://evil.com" } }),
				),
			},
		);
		expect(redirectRes.status).toBe(200);
		expect(redirectRes.headers.get("cache-control")).toBe("no-store");
		expect(await redirectRes.json()).toEqual({ videoUrl: null });
	});
});
