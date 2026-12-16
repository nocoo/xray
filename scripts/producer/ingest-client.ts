import { type CanonicalItem, INGEST_MAX_ITEMS } from "../../packages/shared/src/index.js";

export { INGEST_MAX_ITEMS };

export const X_HANDLE_RE = /^[A-Za-z0-9_]{1,15}$/;

const ALLOWED_INGEST_HOSTS = new Set([
	"xray-ingest.worker.hexly.ai",
	"xray-ingest-staging.worker.hexly.ai",
	"127.0.0.1",
	"localhost",
]);

export type IngestPushBody = {
	watchlist_id: number;
	items: CanonicalItem[];
	options?: { apply_window_hours?: number };
};

export function buildIngestBatches(
	watchlistId: number,
	items: CanonicalItem[],
	options?: { apply_window_hours?: number },
): IngestPushBody[] {
	const batches: IngestPushBody[] = [];
	for (let i = 0; i < items.length; i += INGEST_MAX_ITEMS) {
		const chunk = items.slice(i, i + INGEST_MAX_ITEMS);
		batches.push({
			watchlist_id: watchlistId,
			items: chunk,
			...(options?.apply_window_hours !== undefined && {
				options: { apply_window_hours: options.apply_window_hours },
			}),
		});
	}
	return batches;
}

export const isValidXHandle = (handle: string): boolean => X_HANDLE_RE.test(handle);

export function cacheFileBase(handle: string): string {
	if (!isValidXHandle(handle)) {
		throw new Error(`invalid x.com handle for cache path: ${handle}`);
	}
	return handle.toLowerCase();
}

export function assertAllowedBaseUrl(raw: string): string {
	const trimmed = raw.trim().replace(/\/$/, "");
	let u: URL;
	try {
		u = new URL(trimmed);
	} catch {
		throw new Error(`invalid ingest base URL: ${raw}`);
	}
	if (u.username || u.password) throw new Error("ingest base URL must not include credentials");
	if (u.search || u.hash) throw new Error("ingest base URL must not include query/fragment");
	if (u.pathname && u.pathname !== "/") {
		throw new Error("ingest base URL must be origin only (no path)");
	}
	const host = u.hostname.toLowerCase();
	if (!ALLOWED_INGEST_HOSTS.has(host)) {
		throw new Error(
			`ingest host not allowlisted: ${host} (allowed: ${[...ALLOWED_INGEST_HOSTS].join(", ")})`,
		);
	}
	const loopback = host === "127.0.0.1" || host === "localhost";
	if (loopback) {
		if (u.protocol !== "http:" && u.protocol !== "https:") {
			throw new Error("ingest loopback must be http(s)");
		}
	} else if (u.protocol !== "https:") {
		throw new Error("ingest production host requires https");
	}
	return `${u.protocol}//${u.host}`;
}

export type MembersGraph = {
	watchlists: Array<{
		id: number;
		name: string;
		members: Array<{ handle: string; sourceType: "x.com" }>;
	}>;
};

export function parseMembersGraph(raw: unknown): MembersGraph {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
		throw new Error("graph must be object");
	}
	const watchlists = (raw as { watchlists?: unknown }).watchlists;
	if (!Array.isArray(watchlists)) throw new Error("graph.watchlists must be an array");

	const out: MembersGraph["watchlists"] = [];
	for (const w of watchlists) {
		if (!w || typeof w !== "object" || Array.isArray(w)) {
			throw new Error("watchlist entry invalid");
		}
		const wr = w as Record<string, unknown>;
		const id = wr.id;
		if (typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0) {
			throw new Error(`watchlist id invalid: ${String(id)}`);
		}
		if (typeof wr.name !== "string" || !wr.name.trim()) {
			throw new Error(`watchlist ${id} name required`);
		}
		if (!Array.isArray(wr.members)) throw new Error(`watchlist ${id} members must be array`);

		const members: Array<{ handle: string; sourceType: "x.com" }> = [];
		for (const m of wr.members) {
			if (!m || typeof m !== "object" || Array.isArray(m)) {
				throw new Error(`watchlist ${id} member invalid`);
			}
			const mr = m as Record<string, unknown>;
			if (mr.sourceType !== "x.com") {
				throw new Error(`watchlist ${id} member sourceType must be x.com`);
			}
			if (typeof mr.handle !== "string" || !mr.handle.trim()) {
				throw new Error(`watchlist ${id} member handle required`);
			}
			const handle = mr.handle.trim().replace(/^@/, "").toLowerCase();
			if (!isValidXHandle(handle)) {
				throw new Error(`watchlist ${id} invalid handle: ${mr.handle}`);
			}
			members.push({ handle, sourceType: "x.com" });
		}
		out.push({ id, name: wr.name.trim(), members });
	}
	return { watchlists: out };
}

export function exitCodeForRefresh(stats: {
	handleErrors: number;
	pushErrors: number;
	totalRejected: number;
	handlesPlanned: number;
	handlesOk: number;
	fatalPush: boolean;
}): number {
	if (
		stats.fatalPush ||
		stats.handleErrors > 0 ||
		stats.pushErrors > 0 ||
		stats.totalRejected > 0 ||
		(stats.handlesPlanned > 0 && stats.handlesOk === 0)
	) {
		return 1;
	}
	return 0;
}

export type FetchFn = (
	url: string,
	init: { method: string; headers: Record<string, string>; body: string },
) => Promise<{ status: number; text: () => Promise<string>; ok: boolean }>;

export function ingestAgentHeaders(ingestBase: string, pushToken: string): Record<string, string> {
	const headers: Record<string, string> = {
		authorization: `Bearer ${pushToken}`,
		accept: "application/json",
		"content-type": "application/json",
	};
	if (ingestBase.includes("127.0.0.1") || ingestBase.includes("localhost")) {
		headers.host = "xray-ingest.worker.hexly.ai";
	}
	return headers;
}

export function resolveIngestBase(input: {
	cliBase?: string;
	cliEnv?: string;
	envBase?: string;
	envMode?: string;
}): string {
	for (const mode of [input.cliEnv, input.envMode]) {
		if (mode && mode.toLowerCase() !== "prod") {
			throw new Error(
				"Local producers require an explicit --ingest-base from the active environment descriptor; --env only accepts prod",
			);
		}
	}
	if (input.cliBase?.trim()) return input.cliBase.trim();
	if ((input.cliEnv ?? "").toLowerCase() === "prod") return "https://xray-ingest.worker.hexly.ai";
	if (input.envBase?.trim()) return input.envBase.trim();
	return "https://xray-ingest.worker.hexly.ai";
}

export async function loadRefreshGraph(deps: {
	fetch: FetchFn;
	ingestBase: string;
	pushToken: string;
	membersFile?: string;
	io: { exists: (path: string) => boolean; read: (path: string) => string };
}): Promise<MembersGraph> {
	if (!deps.pushToken.trim()) {
		throw new Error("XRAY_PUSH_TOKEN required to fetch ingest graph");
	}
	const url = `${deps.ingestBase.replace(/\/$/, "")}/api/v1/ingest/graph`;
	let status = 0;
	let text = "";
	try {
		const res = await deps.fetch(url, {
			method: "GET",
			headers: ingestAgentHeaders(deps.ingestBase, deps.pushToken),
			body: "",
		});
		status = res.status;
		text = await res.text();
	} catch (e) {
		throw new Error(`live graph failed: ${e instanceof Error ? e.message : String(e)}`);
	}
	if (status < 200 || status >= 300) throw new Error(`live graph HTTP ${status}`);
	let json: unknown;
	try {
		json = JSON.parse(text);
	} catch {
		throw new Error("live graph invalid JSON");
	}
	const live = parseMembersGraph(json);
	if (!deps.membersFile || !deps.io.exists(deps.membersFile)) return live;
	return parseMembersGraph(JSON.parse(deps.io.read(deps.membersFile)) as unknown);
}

export type PushResponse = {
	ok: true;
	accepted: number;
	deduped: number;
	rejected: number;
	errors?: unknown;
};

export function parsePushSuccessBody(
	json: unknown,
	batchSize: number,
): PushResponse | { ok: false; reason: string } {
	if (!json || typeof json !== "object" || Array.isArray(json)) {
		return { ok: false, reason: "push body not object" };
	}
	const o = json as Record<string, unknown>;
	if (o.ok !== true) return { ok: false, reason: "push body ok !== true" };
	const { accepted, deduped, rejected } = o;
	if (
		typeof accepted !== "number" ||
		typeof deduped !== "number" ||
		typeof rejected !== "number" ||
		!Number.isInteger(accepted) ||
		!Number.isInteger(deduped) ||
		!Number.isInteger(rejected) ||
		accepted < 0 ||
		deduped < 0 ||
		rejected < 0
	) {
		return { ok: false, reason: "push counts invalid" };
	}
	if (accepted + deduped + rejected !== batchSize) {
		return {
			ok: false,
			reason: `push counts sum ${accepted + deduped + rejected} !== batch ${batchSize}`,
		};
	}
	return { ok: true, accepted, deduped, rejected, errors: o.errors };
}

export const shouldStopPush = (status: number): boolean => status === 401 || status === 403;

export function pushRetryDelayMs(status: number, attempt: number): number | null {
	if (status === 429) return Math.min(60_000 * attempt, 180_000);
	if (status >= 500 || status === 0) return Math.min(2_000 * 2 ** (attempt - 1), 30_000);
	return null;
}

export type PushBatchResult =
	| {
			ok: true;
			status: number;
			accepted: number;
			deduped: number;
			rejected: number;
			itemErrors?: unknown;
	  }
	| { ok: false; status: number; error: string; fatal?: boolean };

export async function pushIngestBatch(
	deps: {
		fetch: FetchFn;
		sleep: (ms: number) => Promise<void>;
		ingestBase: string;
		pushToken: string;
		maxAttempts?: number;
	},
	body: IngestPushBody,
): Promise<PushBatchResult> {
	const maxAttempts = deps.maxAttempts ?? 4;
	const url = `${deps.ingestBase.replace(/\/$/, "")}/api/v1/ingest/push`;
	const headers: Record<string, string> = {
		authorization: `Bearer ${deps.pushToken}`,
		"content-type": "application/json",
	};
	if (deps.ingestBase.includes("127.0.0.1") || deps.ingestBase.includes("localhost")) {
		headers.host = "xray-ingest.worker.hexly.ai";
	}

	for (let attempt = 1; attempt <= maxAttempts; attempt++) {
		let status = 0;
		let text = "";
		try {
			const res = await deps.fetch(url, {
				method: "POST",
				headers,
				body: JSON.stringify(body),
			});
			status = res.status;
			text = await res.text();
		} catch (e) {
			const msg = e instanceof Error ? e.message : String(e);
			const delay = pushRetryDelayMs(0, attempt);
			if (delay != null && attempt < maxAttempts) {
				await deps.sleep(delay);
				continue;
			}
			return { ok: false, status: 0, error: msg };
		}

		let json: unknown = null;
		try {
			json = JSON.parse(text);
		} catch {
			/* ignore */
		}
		const apiErr = (json as { error?: string } | null)?.error;
		const errMsg = typeof apiErr === "string" ? apiErr : text.slice(0, 300);

		if (shouldStopPush(status)) return { ok: false, status, error: errMsg, fatal: true };

		if (status < 200 || status >= 300) {
			const delay = pushRetryDelayMs(status, attempt);
			if (delay != null && attempt < maxAttempts) {
				await deps.sleep(delay);
				continue;
			}
			return { ok: false, status, error: errMsg };
		}

		const parsed = parsePushSuccessBody(json, body.items.length);
		if (!parsed.ok) return { ok: false, status, error: parsed.reason };
		return {
			ok: true,
			status,
			accepted: parsed.accepted,
			deduped: parsed.deduped,
			rejected: parsed.rejected,
			itemErrors: parsed.errors,
		};
	}
	return { ok: false, status: 0, error: "push exhausted retries" };
}
