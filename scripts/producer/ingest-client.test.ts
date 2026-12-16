import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { CanonicalItem } from "../../packages/shared/src/index.js";
import {
	assertAllowedBaseUrl,
	buildIngestBatches,
	cacheFileBase,
	exitCodeForRefresh,
	INGEST_MAX_ITEMS,
	ingestAgentHeaders,
	isValidXHandle,
	loadRefreshGraph,
	parseMembersGraph,
	parsePushSuccessBody,
	pushIngestBatch,
	pushRetryDelayMs,
	resolveIngestBase,
	shouldStopPush,
} from "./ingest-client.ts";

describe("ingest-client URL, handle & graph helpers", () => {
	test("validates handles and cache paths", () => {
		expect(isValidXHandle("sama")).toBe(true);
		expect(isValidXHandle("../etc")).toBe(false);
		expect(cacheFileBase("AndrewYNg")).toBe("andrewyng");
		expect(() => cacheFileBase("../x")).toThrow(/invalid/);
	});

	test("enforces strict ingest base URL allowlist", () => {
		expect(assertAllowedBaseUrl("https://xray-ingest.worker.hexly.ai/")).toBe(
			"https://xray-ingest.worker.hexly.ai",
		);
		expect(assertAllowedBaseUrl("http://127.0.0.1:8787")).toBe("http://127.0.0.1:8787");
		expect(() => assertAllowedBaseUrl("https://evil.example")).toThrow(/allowlisted/);
		expect(() => assertAllowedBaseUrl("http://xray-ingest.worker.hexly.ai")).toThrow(/https/);
		expect(() => assertAllowedBaseUrl("https://user:p@xray-ingest.worker.hexly.ai")).toThrow(
			/credentials/,
		);
		expect(() => assertAllowedBaseUrl("https://xray-ingest.worker.hexly.ai/api")).toThrow(/path/);
		expect(() => assertAllowedBaseUrl("ftp://127.0.0.1")).toThrow(/loopback/);
	});

	test("resolveIngestBase & ingestAgentHeaders", () => {
		expect(() => resolveIngestBase({ cliEnv: "dev" })).toThrow("explicit --ingest-base");
		expect(resolveIngestBase({ cliEnv: "prod", envBase: "http://127.0.0.1:37007" })).toBe(
			"https://xray-ingest.worker.hexly.ai",
		);
		expect(resolveIngestBase({ cliBase: "http://127.0.0.1:37007" })).toBe("http://127.0.0.1:37007");
		expect(ingestAgentHeaders("http://127.0.0.1:37007", "tok").host).toBe(
			"xray-ingest.worker.hexly.ai",
		);
		expect(ingestAgentHeaders("https://xray-ingest.worker.hexly.ai", "tok").host).toBeUndefined();
	});

	test("parseMembersGraph validates watchlists and normalizes @handles", () => {
		expect(parseMembersGraph({ watchlists: [] })).toEqual({ watchlists: [] });
		const g = parseMembersGraph({
			watchlists: [{ id: 1, name: "AI", members: [{ handle: "@Sama", sourceType: "x.com" }] }],
		});
		expect(g.watchlists[0]?.members[0]?.handle).toBe("sama");
		expect(() => parseMembersGraph(null)).toThrow(/object/);
		expect(() => parseMembersGraph({ watchlists: [{ id: 0, name: "x", members: [] }] })).toThrow(
			/id/,
		);
		expect(() =>
			parseMembersGraph({
				watchlists: [{ id: 1, name: "x", members: [{ handle: "a", sourceType: "custom" }] }],
			}),
		).toThrow(/sourceType/);
	});

	test("loadRefreshGraph requires token, fails closed on HTTP error, applies optional override after live fetch", async () => {
		await expect(
			loadRefreshGraph({
				fetch: async () => ({ status: 200, ok: true, text: async () => "{}" }),
				ingestBase: "https://xray-ingest.worker.hexly.ai",
				pushToken: "",
				io: { exists: () => false, read: () => "" },
			}),
		).rejects.toThrow(/XRAY_PUSH_TOKEN/);

		let readCalled = false;
		await expect(
			loadRefreshGraph({
				fetch: async () => ({ status: 403, ok: false, text: async () => "{}" }),
				ingestBase: "https://xray-ingest.worker.hexly.ai",
				pushToken: "tok",
				membersFile: "/x.json",
				io: {
					exists: () => true,
					read: () => {
						readCalled = true;
						return "{}";
					},
				},
			}),
		).rejects.toThrow(/403/);
		expect(readCalled).toBe(false);

		const overridden = await loadRefreshGraph({
			fetch: async () => ({
				status: 200,
				ok: true,
				text: async () => JSON.stringify({ watchlists: [{ id: 1, name: "live", members: [] }] }),
			}),
			ingestBase: "https://xray-ingest.worker.hexly.ai",
			pushToken: "tok",
			membersFile: "/x.json",
			io: {
				exists: () => true,
				read: () => JSON.stringify({ watchlists: [{ id: 9, name: "file", members: [] }] }),
			},
		});
		expect(overridden.watchlists[0]?.id).toBe(9);
	});
});

describe("ingest-client batching, push & exitCode", () => {
	const item: CanonicalItem = {
		source_type: "custom",
		external_id: "c1",
		created_at: "2026-08-10T12:00:00.000Z",
		body: { kind: "custom", text: "hello" },
	};

	test("buildIngestBatches chunks at INGEST_MAX_ITEMS", () => {
		expect(buildIngestBatches(1, [])).toEqual([]);
		const many = Array.from({ length: INGEST_MAX_ITEMS + 2 }, (_, i) => ({
			...item,
			external_id: String(i + 1),
		}));
		const batches = buildIngestBatches(9, many, { apply_window_hours: 12 });
		expect(batches).toHaveLength(2);
		expect(batches[0]?.items).toHaveLength(INGEST_MAX_ITEMS);
		expect(batches[0]?.options?.apply_window_hours).toBe(12);
	});

	test("pushIngestBatch fatal 401 vs retry 503 vs unbalanced body", async () => {
		let calls = 0;
		const fatal = await pushIngestBatch(
			{
				fetch: async () => {
					calls += 1;
					return { status: 401, ok: false, text: async () => JSON.stringify({ error: "nope" }) };
				},
				sleep: async () => {},
				ingestBase: "https://xray-ingest.worker.hexly.ai",
				pushToken: "tok",
			},
			{ watchlist_id: 1, items: [item] },
		);
		expect(fatal).toEqual({ ok: false, status: 401, error: "nope", fatal: true });
		expect(calls).toBe(1);

		let attempt = 0;
		const retried = await pushIngestBatch(
			{
				fetch: async () => {
					attempt += 1;
					if (attempt === 1) return { status: 503, ok: false, text: async () => "busy" };
					return {
						status: 200,
						ok: true,
						text: async () => JSON.stringify({ ok: true, accepted: 1, deduped: 0, rejected: 0 }),
					};
				},
				sleep: async () => {},
				ingestBase: "http://127.0.0.1:8787/",
				pushToken: "tok",
			},
			{ watchlist_id: 1, items: [item] },
		);
		expect(retried).toMatchObject({ ok: true, accepted: 1 });
		expect(attempt).toBe(2);

		expect(parsePushSuccessBody({ ok: true, accepted: 1, deduped: 0, rejected: 0 }, 2).ok).toBe(
			false,
		);
		expect(shouldStopPush(401)).toBe(true);
		expect(pushRetryDelayMs(429, 1)).toBeGreaterThan(0);
		expect(pushRetryDelayMs(400, 1)).toBeNull();
	});

	test("exitCodeForRefresh returns 1 on any error or zero success", () => {
		expect(
			exitCodeForRefresh({
				handleErrors: 0,
				pushErrors: 0,
				totalRejected: 0,
				handlesPlanned: 2,
				handlesOk: 2,
				fatalPush: false,
			}),
		).toBe(0);
		expect(
			exitCodeForRefresh({
				handleErrors: 0,
				pushErrors: 0,
				totalRejected: 1,
				handlesPlanned: 2,
				handlesOk: 2,
				fatalPush: false,
			}),
		).toBe(1);
		expect(
			exitCodeForRefresh({
				handleErrors: 0,
				pushErrors: 0,
				totalRejected: 0,
				handlesPlanned: 2,
				handlesOk: 0,
				fatalPush: false,
			}),
		).toBe(1);
	});
});

describe("scripts/refresh-watchlists.ts entry wiring", () => {
	const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
	const src = readFileSync(join(root, "scripts/refresh-watchlists.ts"), "utf8");

	test("imports local producer helpers and respects adapter boundary", () => {
		expect(src).toMatch(/from\s*["']\.\/producer\/ingest-client\.ts["']/);
		expect(src).toMatch(/from\s*["']\.\/producer\/twitter-cli\.ts["']/);
		expect(src).toMatch(/\bpushIngestBatch\s*\(/);
		expect(src).toMatch(/\bcreateTwitterCliSource\b/);
		expect(src).not.toMatch(/\bmapTwitterCliEnvelope\b/);
		expect(src).not.toMatch(/\btwitterUserPosts\b/);
		expect(src).not.toMatch(/\btwitterStatus\b/);
		expect(src).not.toMatch(
			/XRAY_BROWSER_BASE|XRAY_CF_AUTHORIZATION|XRAY_MEMBERS_FILE|config\/members\.json/,
		);
	});

	test("all run modes call loadGraph before dry-run/cache branches", () => {
		const main = src.slice(src.indexOf("async function main"));
		const loadAt = main.indexOf("await loadGraph()");
		expect(loadAt).toBeGreaterThan(-1);
		expect(loadAt).toBeLessThan(main.indexOf("if (dryRun)"));
		expect(loadAt).toBeLessThan(main.indexOf("if (fromCache)"));
		expect(loadAt).toBeLessThan(main.indexOf("if (cacheOnly)"));
	});
});
