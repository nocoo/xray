import { afterEach, describe, expect, test, vi } from "bun:test";

import { Hono } from "hono";

import type { AppEnv } from "../types.js";
import {
	extractXVideoUrl,
	isAllowedXAvatarUrl,
	mediaProxyRoute,
	resolveXAvatarRoute,
	resolveXVideoRoute,
	upgradeXAvatarUrl,
} from "./media-proxy.js";

function app(user?: { id: string; email: string; name: string | null; image: string | null }) {
	const h = new Hono<AppEnv>();
	if (user) {
		h.use("*", async (c, next) => {
			c.set("authUser", user);
			return next();
		});
	}
	h.get("/api/media/proxy", mediaProxyRoute);
	h.get("/api/media/x-avatar", resolveXAvatarRoute);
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

	test("cancels discarded upstream response bodies on redirect, error, and disallowed mime", async () => {
		let cancelled = 0;
		const trackedResponse = (status: number, headers: Record<string, string>) => {
			const stream = new ReadableStream({
				cancel() {
					cancelled++;
				},
			});
			return new Response(stream, { status, headers });
		};

		// 1. Redirect hop + disallowed MIME both cancel bodies
		let step = 0;
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => {
				step++;
				if (step === 1) {
					return trackedResponse(302, { location: "https://pbs.twimg.com/media/next.jpg" });
				}
				return trackedResponse(200, { "content-type": "text/html" });
			}),
		);
		const r1 = await app().request(
			`/api/media/proxy?url=${encodeURIComponent("https://pbs.twimg.com/media/start.jpg")}`,
		);
		expect(r1.status).toBe(403);
		expect(cancelled).toBe(2);

		// 2. Non-200 error cancels body
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => trackedResponse(404, { "content-type": "text/plain" })),
		);
		const r2 = await app().request(
			`/api/media/proxy?url=${encodeURIComponent("https://pbs.twimg.com/media/missing.jpg")}`,
		);
		expect(r2.status).toBe(404);
		expect(cancelled).toBe(3);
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

describe("X avatar helpers and GET /api/media/x-avatar", () => {
	const user = { id: "u1", email: "u1@example.com", name: "U1", image: null };

	test("isAllowedXAvatarUrl and upgradeXAvatarUrl validate and upgrade safely", () => {
		expect(isAllowedXAvatarUrl("https://pbs.twimg.com/profile_images/1/a_normal.jpg")).toBe(true);
		expect(
			isAllowedXAvatarUrl(
				"https://abs.twimg.com/sticky/default_profile_images/default_profile_normal.png",
			),
		).toBe(true);
		expect(isAllowedXAvatarUrl("https://video.twimg.com/a.mp4")).toBe(false);
		expect(isAllowedXAvatarUrl("http://pbs.twimg.com/profile_images/1/a.jpg")).toBe(false);
		expect(isAllowedXAvatarUrl("not-a-url")).toBe(false);
		expect(isAllowedXAvatarUrl(null)).toBe(false);

		expect(upgradeXAvatarUrl("https://pbs.twimg.com/profile_images/1/a_normal.jpg")).toBe(
			"https://pbs.twimg.com/profile_images/1/a_bigger.jpg",
		);
		expect(upgradeXAvatarUrl("https://pbs.twimg.com/profile_images/1/a_normal.png")).toBe(
			"https://pbs.twimg.com/profile_images/1/a_bigger.png",
		);
		expect(upgradeXAvatarUrl("https://pbs.twimg.com/profile_images/1/a_400x400.jpg")).toBe(
			"https://pbs.twimg.com/profile_images/1/a_400x400.jpg",
		);
		expect(
			upgradeXAvatarUrl(
				"https://abs.twimg.com/sticky/default_profile_images/default_profile_normal.png",
			),
		).toBe("https://abs.twimg.com/sticky/default_profile_images/default_profile_normal.png");
		expect(upgradeXAvatarUrl("not-a-url")).toBe("not-a-url");
	});

	test("400 on missing or invalid handle", async () => {
		expect((await app(user).request("/api/media/x-avatar")).status).toBe(400);
		expect((await app(user).request("/api/media/x-avatar?handle=../etc")).status).toBe(400);
		expect((await app(user).request("/api/media/x-avatar?handle=toolonghandle1234")).status).toBe(
			400,
		);
	});

	test("serves cached member avatar from D1 and upgrades _normal to _bigger", async () => {
		const { externalBinding } = await import("../test/external-binding.js");
		const { createSqliteD1, seedUsers } = await import("../test/sqlite-d1.js");
		const { createWatchlist } = await import("../repos/watchlists.js");
		const { addMember, setMemberAvatarByHandle } = await import("../repos/members.js");

		const db = createSqliteD1();
		await seedUsers(db, "u1");
		const wl = await createWatchlist(db, "u1", { name: "WL" });
		await addMember(db, "u1", wl.id, { sourceType: "x.com", handle: "sama" });
		await setMemberAvatarByHandle(
			db,
			"u1",
			"sama",
			"https://pbs.twimg.com/profile_images/1/a_normal.jpg",
		);

		const seenUrls: string[] = [];
		const env = {
			DB: db,
			XRAY_EXTERNAL: externalBinding(async (input) => {
				const u = String(input);
				seenUrls.push(u);
				return new Response(new Uint8Array([1, 2, 3]), {
					status: 200,
					headers: { "content-type": "image/jpeg", "content-length": "3" },
				});
			}),
		};

		const res = await app(user).request("/api/media/x-avatar?handle=@Sama", undefined, env);
		expect(res.status).toBe(200);
		expect(res.headers.get("content-type")).toBe("image/jpeg");
		expect(res.headers.get("cache-control")).toBe("private, max-age=86400");
		expect(res.headers.get("x-content-type-options")).toBe("nosniff");
		expect(seenUrls).toEqual(["https://pbs.twimg.com/profile_images/1/a_bigger.jpg"]);

		const saved = await db
			.prepare("SELECT avatar_url FROM watchlist_members WHERE handle = 'sama'")
			.first<{ avatar_url: string }>();
		expect(saved?.avatar_url).toBe("https://pbs.twimg.com/profile_images/1/a_bigger.jpg");
	});

	test("backfills from historical items payload_json and falls back to _normal when _bigger 404s", async () => {
		const { externalBinding } = await import("../test/external-binding.js");
		const { createSqliteD1, seedUsers } = await import("../test/sqlite-d1.js");
		const { createWatchlist } = await import("../repos/watchlists.js");
		const { addMember } = await import("../repos/members.js");
		const { insertItemIgnore } = await import("../repos/items.js");

		const db = createSqliteD1();
		await seedUsers(db, "u1");
		const wl = await createWatchlist(db, "u1", { name: "WL" });
		const member = await addMember(db, "u1", wl.id, { sourceType: "x.com", handle: "alice" });
		await insertItemIgnore(db, "u1", {
			watchlistId: wl.id,
			sourceType: "x.com",
			externalId: "t1",
			memberId: member.id,
			authorUsername: "@Alice",
			text: "hi",
			createdAtMs: Date.now(),
			payload: {
				body: {
					tweet: { id: "t1", author_id: "u-a", text: "hi" },
					includes: {
						users: [
							{
								id: "u-a",
								username: "alice",
								name: "Alice",
								profile_image_url: "https://pbs.twimg.com/profile_images/2/a_normal.jpg",
							},
						],
					},
				},
			},
		});

		const env = {
			DB: db,
			XRAY_EXTERNAL: externalBinding(async (input) => {
				const u = String(input);
				if (u.endsWith("_bigger.jpg")) return new Response("missing", { status: 404 });
				return new Response(new Uint8Array([4, 5]), {
					status: 200,
					headers: { "content-type": "image/jpeg" },
				});
			}),
		};

		const res = await app(user).request("/api/media/x-avatar?handle=alice", undefined, env);
		expect(res.status).toBe(200);
		const saved = await db
			.prepare("SELECT avatar_url FROM watchlist_members WHERE id = ?")
			.bind(member.id)
			.first<{ avatar_url: string }>();
		expect(saved?.avatar_url).toBe("https://pbs.twimg.com/profile_images/2/a_normal.jpg");
	});

	test("resolves via vxtwitter, falls back to fxtwitter, supports refresh=1, and 404s on miss", async () => {
		const { externalBinding } = await import("../test/external-binding.js");
		const { createSqliteD1, seedUsers } = await import("../test/sqlite-d1.js");
		const { createWatchlist } = await import("../repos/watchlists.js");
		const { addMember, setMemberAvatarByHandle } = await import("../repos/members.js");

		const db = createSqliteD1();
		await seedUsers(db, "u1");
		const wl = await createWatchlist(db, "u1", { name: "WL" });
		await addMember(db, "u1", wl.id, { sourceType: "x.com", handle: "bob" });
		await setMemberAvatarByHandle(
			db,
			"u1",
			"bob",
			"https://pbs.twimg.com/profile_images/old/dead_bigger.jpg",
		);

		const env = {
			DB: db,
			XRAY_EXTERNAL: externalBinding(async (input) => {
				const u = String(input);
				if (u === "https://api.vxtwitter.com/bob") {
					return Response.json({ error: "Extract error" }, { status: 500 });
				}
				if (u === "https://api.fxtwitter.com/bob") {
					return Response.json({
						code: 200,
						user: { avatar_url: "https://pbs.twimg.com/profile_images/new/bob_normal.jpg" },
					});
				}
				if (u === "https://pbs.twimg.com/profile_images/new/bob_bigger.jpg") {
					return new Response(new Uint8Array([9, 8]), {
						status: 200,
						headers: { "content-type": "image/png" },
					});
				}
				if (u === "https://api.vxtwitter.com/carol") {
					return Response.json({
						profile_image_url: "https://pbs.twimg.com/profile_images/3/carol_normal.jpg",
					});
				}
				if (u === "https://pbs.twimg.com/profile_images/3/carol_bigger.jpg") {
					return new Response(new Uint8Array([7]), {
						status: 200,
						headers: { "content-type": "image/jpeg" },
					});
				}
				if (u === "https://api.vxtwitter.com/badtype") {
					return Response.json({
						profile_image_url: "https://pbs.twimg.com/profile_images/4/bad.jpg",
					});
				}
				if (u === "https://pbs.twimg.com/profile_images/4/bad.jpg") {
					return new Response("<html>", {
						status: 200,
						headers: { "content-type": "text/html" },
					});
				}
				if (u === "https://api.vxtwitter.com/boom") {
					throw new Error("network");
				}
				return Response.json({ error: "not found" }, { status: 404 });
			}),
		};

		// refresh=1 skips stale D1 url, vxtwitter 500s -> fxtwitter succeeds -> D1 updated
		const refreshed = await app(user).request(
			"/api/media/x-avatar?handle=bob&refresh=1",
			undefined,
			env,
		);
		expect(refreshed.status).toBe(200);
		expect(refreshed.headers.get("content-type")).toBe("image/png");
		const updated = await db
			.prepare("SELECT avatar_url FROM watchlist_members WHERE handle = 'bob'")
			.first<{ avatar_url: string }>();
		expect(updated?.avatar_url).toBe("https://pbs.twimg.com/profile_images/new/bob_bigger.jpg");

		// direct vxtwitter hit
		const direct = await app(user).request("/api/media/x-avatar?handle=carol", undefined, env);
		expect(direct.status).toBe(200);

		// disallowed image content-type -> 404
		const badType = await app(user).request("/api/media/x-avatar?handle=badtype", undefined, env);
		expect(badType.status).toBe(404);

		// upstream throw + miss -> 404 with 300s cache
		const miss = await app(user).request("/api/media/x-avatar?handle=boom", undefined, env);
		expect(miss.status).toBe(404);
		expect(miss.headers.get("cache-control")).toBe("private, max-age=300");
	});
});
