#!/usr/bin/env bun
import {
	closeSync,
	existsSync,
	mkdirSync,
	openSync,
	readFileSync,
	renameSync,
	unlinkSync,
	writeFileSync,
	writeSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import type { CanonicalItem } from "../packages/shared/src/index.js";
import {
	assertAllowedBaseUrl,
	buildIngestBatches,
	cacheFileBase,
	exitCodeForRefresh,
	isValidXHandle,
	loadRefreshGraph,
	type MembersGraph,
	pushIngestBatch,
	resolveIngestBase,
} from "./producer/ingest-client.ts";
import {
	buildRefreshSchedule,
	DEFAULT_MIN_GAP_MS,
	DEFAULT_SPREAD_WINDOW_MS,
	deferHandleInSchedule,
	filterItemsByWindow,
	rateLimitPauseMs,
	rebaseScheduleQueue,
	type ScheduleSlot,
	selectHandlesForEpoch,
} from "./producer/schedule.ts";
import {
	atomicWriteJson,
	createTwitterCliSource,
	type TwitterCliSource,
} from "./producer/twitter-cli.ts";

let values: ReturnType<typeof parseArgs>["values"];
let positionals: string[];
try {
	const parsed = parseArgs({
		args: Bun.argv.slice(2),
		options: {
			help: { type: "boolean", default: false },
			"dry-run": { type: "boolean", default: false },
			"cache-only": { type: "boolean", default: false },
			"from-cache": { type: "boolean", default: false },
			"members-file": { type: "string" },
			"window-hours": { type: "string" },
			max: { type: "string" },
			"cache-dir": { type: "string" },
			"ingest-base": { type: "string" },
			env: { type: "string" },
			"twitter-bin": { type: "string" },
			"handle-delay-ms": { type: "string" },
			"spread-window-min": { type: "string" },
			"min-gap-ms": { type: "string" },
			"no-spread": { type: "boolean", default: false },
			"refresh-mode": { type: "string" },
		},
		allowPositionals: true,
		strict: true,
	});
	values = parsed.values;
	positionals = parsed.positionals;
} catch (e) {
	console.error(e instanceof Error ? e.message : e);
	console.error("Use --help for options");
	process.exit(2);
}

if (positionals.length && !positionals.every((p) => p === "help")) {
	console.error(`unexpected arguments: ${positionals.join(" ")}`);
	process.exit(2);
}

if (values.help || positionals.includes("help")) {
	console.log(`Usage: bun run refresh:watchlists -- [options]

Options:
  --dry-run             Resolve graph + plan only (no twitter, no push)
  --cache-only          Fetch + cache + convert; no push
  --from-cache          Reuse .cache raw JSON only (no twitter network)
  --members-file PATH   After live graph, override if this file exists
  --window-hours N      Ingest window 1..168 (default: XRAY_WINDOW_HOURS or 24)
  --max N               twitter user-posts --max (default: 20; CLI may page up to N)
  --cache-dir PATH      Raw cache root (default: XRAY_CACHE_DIR or .cache/twitter-cli)
  --ingest-base URL     Override ingest host (graph + push)
  --env prod            Select canonical production ingest; local requires --ingest-base
  --twitter-bin PATH    Default TWITTER_BIN or twitter
  --spread-window-min N Spread starts across N minutes (default 60). See docs/10.
  --min-gap-ms N        Min gap between handle starts (default 12000)
  --no-spread           Legacy fixed-delay mode (use with --handle-delay-ms)
  --handle-delay-ms N   Legacy: fixed sleep between calls (implies --no-spread if set)
  --refresh-mode MODE   full|incremental (default full; incremental uses last-success age)

Env: XRAY_PUSH_TOKEN, XRAY_INGEST_BASE, XRAY_ENV, XRAY_WINDOW_HOURS, XRAY_TWITTER_MAX, TWITTER_BIN`);
	process.exit(0);
}

function clampInt(raw: string | undefined, fallback: number, min: number, max: number): number {
	if (raw === undefined || raw === "") return fallback;
	const n = Number(raw);
	if (!Number.isInteger(n) || n < min || n > max) {
		console.error(`invalid int ${raw} (want ${min}..${max})`);
		process.exit(2);
	}
	return n;
}

const env = process.env;
const dryRun = Boolean(values["dry-run"]);
const cacheOnly = Boolean(values["cache-only"]);
const fromCache = Boolean(values["from-cache"]);
const windowHours = clampInt(values["window-hours"] ?? env.XRAY_WINDOW_HOURS, 24, 1, 168);
const twitterMax = clampInt(values.max ?? env.XRAY_TWITTER_MAX, 20, 1, 100);
const handleDelayExplicit =
	values["handle-delay-ms"] !== undefined && values["handle-delay-ms"] !== "";
const noSpread = Boolean(values["no-spread"]) || handleDelayExplicit;
const handleDelayMs = clampInt(values["handle-delay-ms"], 3000, 0, 60_000);
const spreadWindowMin = clampInt(values["spread-window-min"], 60, 1, 24 * 60);
const minGapMs = clampInt(values["min-gap-ms"], DEFAULT_MIN_GAP_MS, 0, 600_000);
const refreshModeRaw = (values["refresh-mode"] ?? env.XRAY_REFRESH_MODE ?? "full").toLowerCase();
if (refreshModeRaw !== "full" && refreshModeRaw !== "incremental") {
	console.error(`invalid --refresh-mode ${refreshModeRaw} (want full|incremental)`);
	process.exit(2);
}
const refreshMode = refreshModeRaw as "full" | "incremental";
const spreadWindowMs = noSpread ? 0 : spreadWindowMin * 60_000 || DEFAULT_SPREAD_WINDOW_MS;
const ingestBase = assertAllowedBaseUrl(
	resolveIngestBase({
		cliBase: values["ingest-base"],
		cliEnv: values.env,
		envBase: env.XRAY_INGEST_BASE,
		envMode: env.XRAY_ENV,
	}),
);
const twitterBin = values["twitter-bin"] ?? env.TWITTER_BIN ?? "twitter";
const pushToken = env.XRAY_PUSH_TOKEN ?? "";
const membersFile = values["members-file"];
const cacheDir = resolve(values["cache-dir"] ?? env.XRAY_CACHE_DIR ?? ".cache/twitter-cli");

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

const adapterFetch = async (
	url: string,
	init: { method: string; headers: Record<string, string>; body: string },
) => {
	const res = await fetch(url, init);
	return { status: res.status, ok: res.ok, text: () => res.text() };
};

async function bunSpawn(
	argv: string[],
	opts: { env: Record<string, string> },
): Promise<{ code: number; stdout: string; stderr: string }> {
	const proc = Bun.spawn(argv, { stdout: "pipe", stderr: "pipe", env: opts.env });
	const [stdout, stderr, code] = await Promise.all([
		new Response(proc.stdout).text(),
		new Response(proc.stderr).text(),
		proc.exited,
	]);
	if (code === 127 || (code !== 0 && /not found|ENOENT/i.test(`${stderr}\n${stdout}`))) {
		throw Object.assign(new Error(stderr || stdout || `command not found: ${argv[0]}`), {
			code: code === 127 ? "ENOENT" : undefined,
		});
	}
	return { code, stdout, stderr };
}

function loadLastSuccessMs(path: string): Record<string, number> {
	const out = Object.create(null) as Record<string, number>;
	try {
		if (!existsSync(path)) return out;
		const raw = JSON.parse(readFileSync(path, "utf8")) as unknown;
		if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
		for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
			if (typeof v === "number" && Number.isFinite(v)) out[k] = v;
		}
		return out;
	} catch {
		return out;
	}
}

function isProcessAlive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch (e) {
		return (e as NodeJS.ErrnoException)?.code !== "ESRCH";
	}
}

function acquireEpochLock(lockPath: string): void {
	mkdirSync(join(lockPath, ".."), { recursive: true });
	for (let attempt = 0; attempt < 2; attempt++) {
		try {
			const fd = openSync(lockPath, "wx", 0o644);
			writeSync(fd, JSON.stringify({ pid: process.pid, at: Date.now() }));
			closeSync(fd);
			return;
		} catch (e) {
			if ((e as NodeJS.ErrnoException)?.code !== "EEXIST") {
				console.error(
					JSON.stringify({
						event: "epoch_lock_error",
						lockPath,
						error: e instanceof Error ? e.message : String(e),
					}),
				);
				process.exit(3);
			}
			try {
				const holder = JSON.parse(readFileSync(lockPath, "utf8")) as { pid?: unknown };
				if (attempt === 0 && typeof holder.pid === "number" && !isProcessAlive(holder.pid)) {
					unlinkSync(lockPath);
					continue;
				}
			} catch {
				if (attempt === 0) {
					try {
						unlinkSync(lockPath);
						continue;
					} catch {
						/* fall through to busy */
					}
				}
			}
			console.error(
				JSON.stringify({
					event: "epoch_lock_busy",
					lockPath,
					hint: "another refresh holds epoch lock",
				}),
			);
			process.exit(3);
		}
	}
}

function releaseEpochLock(lockPath: string): void {
	try {
		const holder = JSON.parse(readFileSync(lockPath, "utf8")) as { pid?: unknown };
		if (holder.pid === process.pid) unlinkSync(lockPath);
	} catch {
		/* ignore */
	}
}

function loadGraph(): Promise<MembersGraph> {
	return loadRefreshGraph({
		fetch: adapterFetch,
		ingestBase,
		pushToken,
		membersFile,
		io: { exists: existsSync, read: (p) => readFileSync(p, "utf8") },
	});
}

function uniqueHandles(graph: MembersGraph): Map<string, number[]> {
	const map = new Map<string, number[]>();
	for (const wl of graph.watchlists) {
		for (const m of wl.members) {
			if (!isValidXHandle(m.handle)) continue;
			const arr = map.get(m.handle) ?? [];
			if (!arr.includes(wl.id)) arr.push(wl.id);
			map.set(m.handle, arr);
		}
	}
	return map;
}

function createTimelineSource(): TwitterCliSource {
	return createTwitterCliSource({
		spawn: bunSpawn,
		bin: twitterBin,
		env,
		max: twitterMax,
	});
}

function rawPathFor(handle: string): string {
	const base = cacheFileBase(handle);
	const dir = join(cacheDir, "raw");
	mkdirSync(dir, { recursive: true });
	const path = join(dir, `${base}.json`);
	if (!resolve(path).startsWith(resolve(dir))) throw new Error(`cache path escape: ${path}`);
	return path;
}

function writeReport(report: unknown): string {
	mkdirSync(cacheDir, { recursive: true });
	const reportPath = join(cacheDir, `run-${Date.now()}.json`);
	writeFileSync(reportPath, JSON.stringify(report, null, 2));
	return reportPath;
}

async function main(): Promise<void> {
	mkdirSync(cacheDir, { recursive: true });
	const source = createTimelineSource();
	const graph = await loadGraph();
	const handleMap = uniqueHandles(graph);
	const wlById = new Map(graph.watchlists.map((w) => [w.id, w]));
	const lastSuccessPath = join(cacheDir, "last-success.json");
	const lastSuccessMs = loadLastSuccessMs(lastSuccessPath);
	const selected = selectHandlesForEpoch({
		allHandles: [...handleMap.keys()],
		mode: refreshMode,
		lastSuccessMs,
		nowMs: Date.now(),
	});
	const epochStartMs = Date.now();
	const schedule = noSpread
		? null
		: buildRefreshSchedule({
				handles: selected,
				startMs: epochStartMs,
				epochMs: spreadWindowMs || DEFAULT_SPREAD_WINDOW_MS,
				minGapMs,
			});
	const epochEndMs =
		epochStartMs + (schedule?.epochMs ?? (spreadWindowMs || DEFAULT_SPREAD_WINDOW_MS));
	const epochStartDeadlineMs = epochEndMs + 5_000;

	console.log(
		JSON.stringify(
			{
				event: "plan",
				source: source.id,
				watchlists: graph.watchlists.length,
				uniqueHandles: handleMap.size,
				selectedHandles: selected.length,
				refreshMode,
				windowHours,
				twitterMax,
				dryRun,
				cacheOnly,
				fromCache,
				noSpread,
				handleDelayMs: noSpread ? handleDelayMs : undefined,
				spreadWindowMin: noSpread ? undefined : spreadWindowMin,
				minGapMs: noSpread ? undefined : minGapMs,
				idealSlotMs: schedule?.idealSlotMs,
				epochMs: schedule?.epochMs ?? (noSpread ? undefined : spreadWindowMs),
				epochExpanded: schedule?.epochExpanded,
				ingestBase,
				cacheDir,
			},
			null,
			2,
		),
	);

	if (dryRun) {
		for (const [h, wls] of handleMap) {
			console.log(`  @${h} → WL ${wls.join(",")} (${selected.includes(h) ? "selected" : "skip"})`);
		}
		if (schedule) {
			console.log(JSON.stringify({ event: "schedule_preview", slots: schedule.slots }, null, 2));
		}
		process.exit(0);
	}

	if (selected.length === 0) {
		console.log(
			JSON.stringify({ event: "noop", reason: "no handles selected for epoch", refreshMode }),
		);
		const reportPath = writeReport({
			event: "refresh_done",
			refreshMode,
			selectedHandles: 0,
			handleErrors: [],
			pushErrors: 0,
			summary: [],
		});
		console.log(`report: ${reportPath}`);
		process.exit(0);
	}

	const lockPath = join(cacheDir, "epoch.lock");
	acquireEpochLock(lockPath);
	const releaseLock = () => releaseEpochLock(lockPath);
	process.on("exit", releaseLock);
	process.on("SIGINT", () => {
		releaseLock();
		process.exit(130);
	});
	process.on("SIGTERM", () => {
		releaseLock();
		process.exit(143);
	});

	if (!fromCache) {
		await source.ready();
		console.log(`timeline source OK (${source.id})`);
	}
	if (!cacheOnly && !pushToken) {
		console.error("XRAY_PUSH_TOKEN required for push (or use --cache-only / --dry-run)");
		releaseLock();
		process.exit(2);
	}

	const itemsByHandle = new Map<string, CanonicalItem[]>();
	type HandleErrorRow = {
		handle: string;
		error: string;
		kind?: string;
		durationMs: number;
		debug?: unknown;
		debugPath?: string;
		deferred?: boolean;
	};
	const handleErrors: HandleErrorRow[] = [];
	const permanentlyFailed = new Set<string>();
	let totalMapped = 0;
	let totalSkipped = 0;
	let totalWindowDropped = 0;
	const debugDir = join(cacheDir, "debug");
	mkdirSync(debugDir, { recursive: true });

	function dropRemaining(handles: string[], reason: string, event?: string): void {
		for (const handle of handles) {
			permanentlyFailed.add(handle);
			handleErrors.push({ handle, error: reason, kind: "epoch_overflow", durationMs: 0 });
		}
		if (event && handles.length) {
			console.warn(JSON.stringify({ event, remaining: handles.length, handles }));
		}
	}

	async function fetchOne(
		handle: string,
		i: number,
		total: number,
	): Promise<"ok" | "fatal" | "rate_limited" | "failed"> {
		const t0 = Date.now();
		try {
			console.log(
				JSON.stringify({
					event: "fetch_start",
					i,
					total,
					handle,
					fromCache,
					mode: noSpread ? "fixed-delay" : "spread",
				}),
			);
			const rawPath = rawPathFor(handle);
			let result: Awaited<ReturnType<TwitterCliSource["fetchHandle"]>>;
			if (fromCache) {
				if (!existsSync(rawPath)) throw new Error(`cache miss: ${rawPath}`);
				result = source.parseCachedRaw(JSON.parse(readFileSync(rawPath, "utf8")) as unknown);
			} else {
				result = await source.fetchHandle(handle);
				atomicWriteJson(
					rawPath,
					result.raw,
					{ writeFileSync, renameSync, unlinkSync },
					process.pid,
				);
			}
			totalMapped += result.items.length;
			totalSkipped += result.skipped.length;
			if (result.items.length === 0 && result.skipped.length > 0) {
				handleErrors.push({
					handle,
					error: `all tweets failed convert (${result.skipped.length} skipped)`,
					kind: "convert_all_skipped",
					durationMs: Date.now() - t0,
				});
			}
			const { kept, dropped } = filterItemsByWindow(result.items, windowHours);
			totalWindowDropped += dropped;
			itemsByHandle.set(handle, kept);
			if (!fromCache) lastSuccessMs[handle] = Date.now();
			writeFileSync(
				join(cacheDir, "raw", `${cacheFileBase(handle)}.canonical.json`),
				JSON.stringify(kept, null, 2),
			);
			console.log(
				JSON.stringify({
					event: "fetch_ok",
					handle,
					durationMs: Date.now() - t0,
					mapped: result.items.length,
					skipped: result.skipped.length,
					inWindow: kept.length,
					windowDropped: dropped,
				}),
			);
			return "ok";
		} catch (e) {
			const durationMs = Date.now() - t0;
			const msg = e instanceof Error ? e.message : String(e);
			const errObj = e && typeof e === "object" ? (e as Record<string, unknown>) : undefined;
			const kind = typeof errObj?.kind === "string" ? errObj.kind : "unknown";
			const debug = errObj?.debug ?? null;
			const rateLimited =
				"rateLimited" in (errObj ?? {})
					? Boolean(errObj?.rateLimited)
					: kind === "rate_limited" || /rate_limited/i.test(msg);

			const debugPath = join(debugDir, `${cacheFileBase(handle)}-${Date.now()}.json`);
			try {
				writeFileSync(
					debugPath,
					JSON.stringify(
						{
							event: "fetch_error",
							handle,
							i,
							total,
							durationMs,
							kind,
							rateLimited,
							error: msg.split("\n")[0] ?? msg,
							debug,
							stack: e instanceof Error ? e.stack?.split("\n").slice(0, 8) : undefined,
							at: new Date().toISOString(),
						},
						null,
						2,
					),
				);
			} catch {
				/* ignore */
			}
			handleErrors.push({
				handle,
				error: msg.split("\n")[0] ?? msg,
				kind,
				durationMs,
				debug,
				debugPath,
			});
			console.error(
				`  ERROR @${handle} (${durationMs}ms) kind=${kind}: ${msg.split("\n")[0] ?? msg} (${debugPath})`,
			);
			if (kind === "not_installed" || kind === "not_authenticated") return "fatal";
			return rateLimited ? "rate_limited" : "failed";
		}
	}

	if (noSpread || fromCache) {
		for (let i = 0; i < selected.length; i++) {
			const handle = selected[i];
			if (!handle) continue;
			const status = await fetchOne(handle, i + 1, selected.length);
			if (status === "fatal") {
				console.error(
					`\nAborting remaining handles — fix ${source.id} install/login, or use --from-cache.`,
				);
				break;
			}
			if (status === "rate_limited") {
				const pause = rateLimitPauseMs({ nowMs: Date.now(), epochEndMs: Date.now() + 600_000 });
				console.warn(JSON.stringify({ event: "rate_limit_pause", ms: pause, handle }));
				await sleep(pause);
			}
			if (!fromCache && handleDelayMs > 0 && i + 1 < selected.length) {
				await sleep(handleDelayMs);
			}
		}
	} else {
		let queue: ScheduleSlot[] = (schedule?.slots ?? []).slice();
		const planned = queue.length;
		let completed = 0;
		const deferredOnce = new Set<string>();
		let lastStartMs = 0;

		console.log(
			JSON.stringify({
				event: "schedule",
				planned,
				epochStartMs,
				epochEndMs,
				epochMs: schedule?.epochMs,
				minGapMs,
				idealSlotMs: schedule?.idealSlotMs,
				firstAt: queue[0]?.atMs,
				lastAt: queue[queue.length - 1]?.atMs,
			}),
		);

		while (queue.length) {
			const slot = queue[0];
			if (!slot) break;
			if (Date.now() > epochStartDeadlineMs) {
				dropRemaining(
					queue.map((s) => s.handle),
					"dropped: epoch wall clock exceeded before start",
					"epoch_timeout",
				);
				break;
			}
			const earliest = lastStartMs > 0 ? lastStartMs + minGapMs : 0;
			const targetAt = Math.max(slot.atMs, earliest, Date.now());
			if (targetAt > epochStartDeadlineMs) {
				dropRemaining(
					queue.map((s) => s.handle),
					"dropped: next start would exceed epoch end",
					"epoch_overflow",
				);
				break;
			}
			const wait = targetAt - Date.now();
			if (wait > 0) {
				console.log(
					JSON.stringify({
						event: "schedule_wait",
						handle: slot.handle,
						waitMs: wait,
						atMs: targetAt,
					}),
				);
				await sleep(wait);
			}
			if (Date.now() > epochStartDeadlineMs) {
				dropRemaining(
					queue.map((s) => s.handle),
					"dropped: epoch ended during schedule_wait",
					"epoch_timeout_after_wait",
				);
				break;
			}

			queue = queue.slice(1);
			completed += 1;
			lastStartMs = Date.now();
			const status = await fetchOne(slot.handle, completed, planned);
			if (status === "fatal") {
				console.error(
					`\nAborting remaining handles — fix ${source.id} install/login, or use --from-cache.`,
				);
				break;
			}
			if (status === "rate_limited") {
				const pause = rateLimitPauseMs({ nowMs: Date.now(), epochEndMs });
				console.warn(JSON.stringify({ event: "rate_limit_pause", ms: pause, handle: slot.handle }));
				if (pause <= 0) {
					permanentlyFailed.add(slot.handle);
					dropRemaining(
						queue.map((s) => s.handle),
						"dropped: epoch ended before rate-limit recovery",
					);
					queue = [];
					continue;
				}
				await sleep(pause);
				const rebased = rebaseScheduleQueue({ queue, nowMs: Date.now(), minGapMs, epochEndMs });
				queue = rebased.queue;
				dropRemaining(
					rebased.dropped,
					"dropped: no room left in epoch after rate-limit pause",
					"schedule_rebase_drop",
				);

				if (!deferredOnce.has(slot.handle)) {
					deferredOnce.add(slot.handle);
					queue = deferHandleInSchedule({
						remaining: queue,
						handle: slot.handle,
						notBeforeMs: Date.now() + 1_000,
						minGapMs,
						epochEndMs,
					});
					const fitted = queue.some((s) => s.handle === slot.handle);
					if (!fitted) {
						permanentlyFailed.add(slot.handle);
					} else {
						const hi = handleErrors.findLastIndex(
							(r) => r.handle === slot.handle && r.kind === "rate_limited",
						);
						if (hi >= 0) handleErrors.splice(hi, 1);
					}
				} else {
					permanentlyFailed.add(slot.handle);
				}
			} else if (status === "ok") {
				for (let hi = handleErrors.length - 1; hi >= 0; hi--) {
					const row = handleErrors[hi];
					if (row?.handle === slot.handle && row.kind === "rate_limited")
						handleErrors.splice(hi, 1);
				}
			}
		}
	}

	const itemsByWl = new Map<number, Map<string, CanonicalItem>>();
	for (const [handle, items] of itemsByHandle) {
		const { kept, dropped } = filterItemsByWindow(items, windowHours);
		totalWindowDropped += dropped;
		itemsByHandle.set(handle, kept);
		for (const wlId of handleMap.get(handle) ?? []) {
			let bag = itemsByWl.get(wlId);
			if (!bag) {
				bag = new Map();
				itemsByWl.set(wlId, bag);
			}
			for (const it of kept) if (!bag.has(it.external_id)) bag.set(it.external_id, it);
		}
	}

	const summary: Array<Record<string, unknown>> = [];
	let pushErrors = 0;
	let fatalPush = false;
	let totalRejected = 0;

	const finalize = (code: number) => {
		let wm: "skipped" | "ok" | "error" = "skipped";
		if (code === 0 || cacheOnly) {
			try {
				atomicWriteJson(
					lastSuccessPath,
					lastSuccessMs,
					{ writeFileSync, renameSync, unlinkSync },
					process.pid,
				);
				wm = "ok";
			} catch (e) {
				wm = "error";
				console.error(
					JSON.stringify({
						event: "watermark_persist_failed",
						path: lastSuccessPath,
						error: e instanceof Error ? e.message : String(e),
					}),
				);
			}
		}
		const exitCode = wm === "error" && code === 0 ? 1 : code;
		const report = {
			event: cacheOnly ? "cache_only_done" : "refresh_done",
			windowHours,
			refreshMode,
			noSpread,
			handleDelayMs: noSpread ? handleDelayMs : undefined,
			spreadWindowMin: noSpread ? undefined : spreadWindowMin,
			minGapMs: noSpread ? undefined : minGapMs,
			epochStartMs,
			epochEndMs,
			epochStartDeadlineMs: noSpread ? undefined : epochStartDeadlineMs,
			fromCache,
			cacheOnly,
			selectedHandles: selected.length,
			totalMapped,
			totalSkipped,
			totalWindowDropped,
			totalRejected,
			handleErrors,
			permanentlyFailed: [...permanentlyFailed],
			pushErrors,
			watermarkPersist: wm,
			summary,
			debugDir,
		};
		const reportPath = writeReport(report);
		console.log(JSON.stringify(report, null, 2));
		console.log(`report: ${reportPath}`);
		releaseEpochLock(lockPath);
		process.exit(exitCode);
	};

	if (cacheOnly) {
		finalize(
			exitCodeForRefresh({
				handleErrors: handleErrors.length,
				pushErrors: 0,
				totalRejected: 0,
				handlesPlanned: selected.length,
				handlesOk: itemsByHandle.size,
				fatalPush: false,
			}),
		);
		return;
	}

	for (const [wlId, bag] of itemsByWl) {
		const items = [...bag.values()];
		const batches = buildIngestBatches(wlId, items, { apply_window_hours: windowHours });
		let accepted = 0;
		let deduped = 0;
		let rejected = 0;
		const errors: string[] = [];
		const itemErrors: unknown[] = [];
		for (const batch of batches) {
			const res = await pushIngestBatch(
				{ fetch: adapterFetch, sleep, ingestBase, pushToken },
				batch,
			);
			if (!res.ok) {
				pushErrors += 1;
				errors.push(`HTTP ${res.status}: ${res.error}`);
				console.error(`push WL ${wlId} failed: ${res.error}`);
				if (res.fatal) {
					fatalPush = true;
					break;
				}
				continue;
			}
			accepted += res.accepted;
			deduped += res.deduped;
			rejected += res.rejected;
			totalRejected += res.rejected;
			if (res.itemErrors !== undefined) itemErrors.push(res.itemErrors);
		}
		summary.push({
			watchlist_id: wlId,
			name: wlById.get(wlId)?.name,
			items: items.length,
			batches: batches.length || undefined,
			accepted,
			deduped,
			rejected,
			...(errors.length && { errors }),
			...(itemErrors.length && { itemErrors }),
		});
		console.log(
			`WL ${wlId} ${wlById.get(wlId)?.name}: items=${items.length} accepted=${accepted} deduped=${deduped} rejected=${rejected}`,
		);
		if (fatalPush) break;
	}

	const code = exitCodeForRefresh({
		handleErrors: handleErrors.length,
		pushErrors,
		totalRejected,
		handlesPlanned: selected.length,
		handlesOk: itemsByHandle.size,
		fatalPush,
	});
	const emptyMaps =
		selected.length > 0 &&
		itemsByHandle.size > 0 &&
		totalMapped === 0 &&
		[...itemsByHandle.values()].every((a) => a.length === 0);
	finalize(code !== 0 || emptyMaps ? 1 : 0);
}

main().catch((e) => {
	const msg = e instanceof Error ? e.message : String(e);
	console.error(msg);
	const kind =
		e && typeof e === "object" && "kind" in e ? String((e as { kind?: string }).kind) : undefined;
	try {
		writeReport({ event: "fatal", error: msg, kind });
	} catch {
		/* ignore */
	}
	process.exit(kind === "not_installed" || kind === "not_authenticated" ? 2 : 1);
});
