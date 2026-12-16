import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseCanonicalItem } from "../../packages/shared/src/index.js";
import { buildIngestBatches, INGEST_MAX_ITEMS } from "./ingest-client.ts";
import { filterItemsByWindow } from "./schedule.ts";
import {
	atomicWriteJson,
	createTwitterCliSource,
	formatTwitterCliIssue,
	mapTwitterCliEnvelope,
	mapTwitterCliTweetToCanonical,
	type SpawnFn,
	scrubEnvForTwitter,
	TwitterCliError,
	toRfc3339Z,
	twitterStatus,
	twitterUserPosts,
} from "./twitter-cli.ts";

const here = dirname(fileURLToPath(import.meta.url));
const fixture = JSON.parse(
	readFileSync(join(here, "fixtures/twitter-cli-user-posts.json"), "utf8"),
) as unknown;

describe("scrubEnvForTwitter", () => {
	test("keeps allowlisted keys and strips ambient/xray secrets", () => {
		const out = scrubEnvForTwitter({
			PATH: "/bin",
			TWITTER_AUTH_TOKEN: "t",
			XRAY_PUSH_TOKEN: "secret",
			XRAY_CF_AUTHORIZATION: "jwt",
			XRAY_WINDOW_HOURS: "24",
			GITHUB_TOKEN: "g",
			CLOUDFLARE_API_TOKEN: "cf",
			CF_ACCESS_CLIENT_SECRET: "s",
		});
		expect(out.PATH).toBe("/bin");
		expect(out.TWITTER_AUTH_TOKEN).toBe("t");
		expect(out.XRAY_PUSH_TOKEN).toBeUndefined();
		expect(out.GITHUB_TOKEN).toBeUndefined();
		expect(out.CLOUDFLARE_API_TOKEN).toBeUndefined();
		expect(out.CF_ACCESS_CLIENT_SECRET).toBeUndefined();
		expect(out.XRAY_WINDOW_HOURS).toBeUndefined();
	});
});

describe("formatTwitterCliIssue & CLI runners", () => {
	test("classifies not_installed, rate_limited, not_authenticated, and failed", () => {
		expect(
			formatTwitterCliIssue({ bin: "twitter", code: 127, stderr: "command not found" }).kind,
		).toBe("not_installed");
		expect(
			formatTwitterCliIssue({
				bin: "/missing/twitter",
				spawnError: Object.assign(new Error("spawn ENOENT"), { code: "ENOENT" }),
			}).kind,
		).toBe("not_installed");
		expect(
			formatTwitterCliIssue({ bin: "twitter", stderr: "HTTP 429 Too Many Requests" }).kind,
		).toBe("rate_limited");
		expect(
			formatTwitterCliIssue({
				bin: "twitter",
				authenticated: false,
				stdout: JSON.stringify({ ok: true, data: { authenticated: false } }),
			}).kind,
		).toBe("not_authenticated");
		expect(
			formatTwitterCliIssue({ bin: "twitter", code: 1, stderr: "Cookie expired (401/403)" }).kind,
		).toBe("not_authenticated");
		expect(
			formatTwitterCliIssue({ bin: "twitter", spawnError: "str", code: 1, stderr: "other" }).kind,
		).toBe("failed");
	});

	test("twitterStatus / twitterUserPosts scrub env and map errors", async () => {
		let seenEnv: Record<string, string> | undefined;
		const statusOk = await twitterStatus({
			spawn: async (_argv, opts) => {
				seenEnv = opts.env;
				return {
					code: 0,
					stdout: JSON.stringify({ ok: true, data: { authenticated: true } }),
					stderr: "",
				};
			},
			bin: "twitter",
			max: 20,
			env: { PATH: "/bin", XRAY_PUSH_TOKEN: "secret", TWITTER_CT0: "ct0" },
		});
		expect(statusOk.authenticated).toBe(true);
		expect(seenEnv?.TWITTER_CT0).toBe("ct0");
		expect(seenEnv?.XRAY_PUSH_TOKEN).toBeUndefined();

		await expect(
			twitterStatus({
				spawn: async () => ({
					code: 0,
					stdout: JSON.stringify({ ok: true, data: { authenticated: false } }),
					stderr: "",
				}),
				bin: "twitter",
				max: 20,
				env: {},
			}),
		).rejects.toMatchObject({ kind: "not_authenticated" });

		const enoentSpawn: SpawnFn = async () => {
			throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
		};
		await expect(
			twitterStatus({ spawn: enoentSpawn, bin: "twitter", max: 20, env: {} }),
		).rejects.toMatchObject({ kind: "not_installed" });

		await expect(
			twitterUserPosts(
				{
					spawn: async () => ({ code: 1, stdout: "", stderr: "Rate limited (429)" }),
					bin: "twitter",
					max: 20,
					env: {},
				},
				"sama",
			),
		).rejects.toMatchObject({ rateLimited: true, kind: "rate_limited" });

		await expect(
			twitterUserPosts(
				{
					spawn: async () => ({ code: 0, stdout: "no json", stderr: "" }),
					bin: "twitter",
					max: 20,
					env: {},
				},
				"sama",
			),
		).rejects.toBeInstanceOf(TwitterCliError);
	});

	test("createTwitterCliSource ready / fetchHandle / parseCachedRaw", async () => {
		const src = createTwitterCliSource({
			spawn: async (argv) => ({
				code: 0,
				stdout: JSON.stringify(
					argv.includes("status")
						? { ok: true, data: { authenticated: true } }
						: { ok: true, data: [] },
				),
				stderr: "",
			}),
			bin: "twitter",
			env: { PATH: "/bin" },
			max: 10,
		});
		expect(src.id).toBe("twitter-cli");
		await src.ready();
		expect((await src.fetchHandle("alice")).items).toEqual([]);
		expect(() => src.parseCachedRaw({ ok: false, error: "x" })).toThrow();
	});

	test("atomicWriteJson writes tmp then renames and unlinks on failure", () => {
		const ops: string[] = [];
		atomicWriteJson(
			"/cache/a.json",
			{ hello: 1 },
			{
				writeFileSync: (p) => ops.push(`write:${p}`),
				renameSync: (from, to) => ops.push(`rename:${from}->${to}`),
				unlinkSync: (p) => ops.push(`unlink:${p}`),
			},
			99,
		);
		expect(ops).toEqual([
			"write:/cache/a.json.99.tmp",
			"rename:/cache/a.json.99.tmp->/cache/a.json",
		]);
		expect(() =>
			atomicWriteJson(
				"/cache/b.json",
				{},
				{
					writeFileSync: () => {},
					renameSync: () => {
						throw new Error("eexist");
					},
					unlinkSync: (p) => ops.push(`unlink2:${p}`),
				},
				1,
			),
		).toThrow(/eexist/);
		expect(ops.some((x) => x.startsWith("unlink2:"))).toBe(true);
	});
});

describe("twitter-cli mapper & fixture", () => {
	test("toRfc3339Z normalizes ISO and classic timestamps", () => {
		expect(toRfc3339Z("2026-05-02T22:30:18+00:00")).toBe("2026-05-02T22:30:18.000Z");
		expect(toRfc3339Z("Sat May 02 22:30:18 +0000 2026")).toBe("2026-05-02T22:30:18.000Z");
		expect(toRfc3339Z(" ")).toBeNull();
	});

	test("maps fixture tweets, quotes, retweets, media, and filters into ingest batches", () => {
		const env = mapTwitterCliEnvelope(fixture);
		expect(env.envelopeError).toBeUndefined();
		expect(env.items).toHaveLength(2);
		expect(env.skipped).toHaveLength(2);
		for (const item of env.items) expect(parseCanonicalItem(item).ok).toBe(true);

		const quoted = env.items.find((i) => i.external_id === "999001");
		expect(quoted?.source_type).toBe("x.com");
		if (quoted?.source_type === "x.com") {
			expect(quoted.author?.avatar_url?.startsWith("https://")).toBe(true);
			expect(quoted.body.includes?.tweets).toEqual([
				{ id: "888", text: "original", author_id: "u:bob" },
			]);
		}

		const rt = mapTwitterCliTweetToCanonical({
			id: "rt1",
			text: "original body",
			createdAtISO: "2026-08-10T12:00:00.000Z",
			isRetweet: true,
			retweetedBy: "WLMember",
			author: { id: "9", name: "Orig", screenName: "orig_user" },
		});
		expect(rt.ok).toBe(true);
		if (rt.ok) {
			expect(rt.value.meta?.is_retweet).toBe(true);
			expect(rt.value.meta?.retweeted_by).toBe("wlmember");
		}
		expect(
			mapTwitterCliTweetToCanonical({ id: "1", text: " ", createdAtISO: "2026-08-10T12:00:00Z" })
				.ok,
		).toBe(false);

		const { kept, dropped } = filterItemsByWindow(
			env.items,
			24,
			Date.parse("2026-08-11T00:00:00.000Z"),
		);
		expect(kept.map((k) => k.external_id)).toEqual(["999001"]);
		expect(dropped).toBe(1);
		const base = kept[0];
		expect(base).toBeDefined();
		if (!base) return;
		const batches = buildIngestBatches(
			4,
			Array.from({ length: 55 }, (_, i) => ({ ...base, external_id: `id-${i}` })),
			{
				apply_window_hours: 24,
			},
		);
		expect(batches.map((b) => b.items.length)).toEqual([INGEST_MAX_ITEMS, 5]);
	});
});
