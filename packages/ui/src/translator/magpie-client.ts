import { createOpenAICompatible } from "@ai-sdk/openai-compatible";

import { DEFAULT_MAGPIE_GROUP, normalizeMagpieOrigin } from "./config";
import type { FetchLike, MagpieConfig, MagpieConnectionResult } from "./types";

export const STEP_TIMEOUT_MS = 45_000;
export const PROBE_TIMEOUT_MS = 10_000;

export function magpieV1Base(baseUrl: string): string {
	const norm = normalizeMagpieOrigin(baseUrl);
	if (!norm.ok) throw new Error(norm.error);
	return `${norm.origin}/v1`;
}

export function combineAbortSignals(
	signals: ReadonlyArray<AbortSignal | undefined>,
): AbortSignal | undefined {
	const defined = signals.filter((s): s is AbortSignal => s !== undefined);
	if (defined.length === 0) return undefined;
	if (defined.length === 1) return defined[0];
	return AbortSignal.any(defined);
}

export function createMagpieFetch(fetchImpl: FetchLike, timeoutMs = STEP_TIMEOUT_MS): FetchLike {
	return async (input, init) => {
		const headers = new Headers(init?.headers);
		// Strip SDK-added User-Agent to keep browser CORS preflights minimal.
		headers.delete("user-agent");
		const timeoutSignal = timeoutMs > 0 ? AbortSignal.timeout(timeoutMs) : undefined;
		const signal = combineAbortSignals([init?.signal ?? undefined, timeoutSignal]);
		return fetchImpl(input, {
			...init,
			headers,
			...(signal ? { signal } : {}),
		});
	};
}

export function classifyMagpieHttpError(status: number, bodyText = ""): string {
	if (status === 401) {
		return "Invalid Magpie Gateway Key (401). Create a Gateway Key in Magpie → Gateway and save it in Settings → Local Magpie (browser origins cannot use empty or placeholder 'magpie').";
	}
	if (status === 403) {
		return "Origin blocked by Magpie CORS whitelist (403). Allow this site in Magpie Network settings.";
	}
	const detail = bodyText.trim().slice(0, 180);
	return detail ? `Magpie error (${status}): ${detail}` : `Magpie error (${status})`;
}

export function classifyMagpieNetworkError(err: unknown): string {
	if (err instanceof Error) {
		if (err.name === "TimeoutError" || /timed?\s*out/i.test(err.message)) {
			return "Magpie request timed out.";
		}
		if (err.name === "AbortError") {
			return "Magpie request aborted.";
		}
	}
	return "Cannot reach local Magpie (verify Magpie is running and this origin is whitelisted in Magpie CORS settings).";
}

export function classifyMagpieError(err: unknown, opts?: { timeoutMessage?: string }): string {
	if (err && typeof err === "object" && "statusCode" in err) {
		const statusCode = (err as { statusCode?: unknown }).statusCode;
		if (typeof statusCode === "number" && Number.isFinite(statusCode)) {
			const responseBody =
				"responseBody" in err &&
				typeof (err as { responseBody?: unknown }).responseBody === "string"
					? (err as { responseBody: string }).responseBody
					: "";
			return classifyMagpieHttpError(statusCode, responseBody);
		}
	}
	if (err instanceof Error && (err.name === "TimeoutError" || /timed?\s*out/i.test(err.message))) {
		return opts?.timeoutMessage ?? "Magpie request timed out.";
	}
	if (
		err instanceof TypeError ||
		(err instanceof Error && /failed to fetch|network|load failed/i.test(err.message))
	) {
		return classifyMagpieNetworkError(err);
	}
	return err instanceof Error ? err.message : String(err);
}

export function sortMagpieGroups(rawIds: ReadonlyArray<string>): string[] {
	const unique = new Set<string>();
	for (const id of rawIds) {
		const trimmed = id.trim();
		if (trimmed.startsWith("group/")) unique.add(trimmed);
	}
	return [...unique].sort((a, b) => {
		if (a === DEFAULT_MAGPIE_GROUP) return -1;
		if (b === DEFAULT_MAGPIE_GROUP) return 1;
		return a.localeCompare(b);
	});
}

export async function listMagpieGroups(
	cfg: MagpieConfig,
	opts: { fetchImpl: FetchLike; signal?: AbortSignal; timeoutMs?: number },
): Promise<string[]> {
	const apiKey = cfg.apiKey.trim();
	if (!apiKey) throw new Error("Magpie Gateway Key is required");
	const v1Base = magpieV1Base(cfg.baseUrl);
	const wrappedFetch = createMagpieFetch(opts.fetchImpl, opts.timeoutMs ?? PROBE_TIMEOUT_MS);

	let res: Response;
	try {
		res = await wrappedFetch(`${v1Base}/models`, {
			method: "GET",
			headers: {
				Accept: "application/json",
				Authorization: `Bearer ${apiKey}`,
			},
			signal: opts.signal,
		});
	} catch (e) {
		throw new Error(classifyMagpieNetworkError(e), { cause: e });
	}

	if (!res.ok) {
		const text = await res.text().catch(() => "");
		throw new Error(classifyMagpieHttpError(res.status, text));
	}

	let json: { data?: Array<{ id?: unknown }> };
	try {
		json = (await res.json()) as { data?: Array<{ id?: unknown }> };
	} catch {
		throw new Error("Magpie /v1/models returned invalid JSON");
	}
	const ids = (json.data ?? [])
		.map((entry) => (typeof entry?.id === "string" ? entry.id : ""))
		.filter(Boolean);
	return sortMagpieGroups(ids);
}

export async function testMagpieConnection(
	cfg: MagpieConfig,
	opts: { fetchImpl: FetchLike; signal?: AbortSignal; timeoutMs?: number; now?: () => number },
): Promise<MagpieConnectionResult> {
	const now = opts.now ?? (() => Date.now());
	const started = now();
	try {
		const groups = await listMagpieGroups(cfg, opts);
		if (opts.signal?.aborted) {
			return {
				ok: false,
				groups,
				groupFound: groups.includes(cfg.group.trim() || DEFAULT_MAGPIE_GROUP),
				latencyMs: Math.max(0, now() - started),
				error: "Magpie request aborted.",
			};
		}
		const targetGroup = cfg.group.trim() || DEFAULT_MAGPIE_GROUP;
		const groupFound = groups.includes(targetGroup);
		const v1Base = magpieV1Base(cfg.baseUrl);
		const wrappedFetch = createMagpieFetch(opts.fetchImpl, opts.timeoutMs ?? PROBE_TIMEOUT_MS);

		let probeRes: Response;
		try {
			probeRes = await wrappedFetch(`${v1Base}/chat/completions`, {
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					Accept: "application/json",
					Authorization: `Bearer ${cfg.apiKey.trim()}`,
				},
				body: JSON.stringify({
					model: targetGroup,
					messages: [{ role: "user", content: "Reply with ok" }],
					max_tokens: 16,
				}),
				signal: opts.signal,
			});
		} catch (e) {
			return {
				ok: false,
				groups,
				groupFound,
				latencyMs: Math.max(0, now() - started),
				error: classifyMagpieNetworkError(e),
			};
		}

		if (!probeRes.ok) {
			const text = await probeRes.text().catch(() => "");
			return {
				ok: false,
				groups,
				groupFound,
				latencyMs: Math.max(0, now() - started),
				error: classifyMagpieHttpError(probeRes.status, text),
			};
		}

		return {
			ok: true,
			groups,
			groupFound,
			latencyMs: Math.max(0, now() - started),
		};
	} catch (e) {
		return {
			ok: false,
			groups: [],
			groupFound: false,
			latencyMs: Math.max(0, now() - started),
			error: e instanceof Error ? e.message : String(e),
		};
	}
}

export function createMagpieModel(
	cfg: MagpieConfig,
	opts: { fetchImpl: FetchLike; stepTimeoutMs?: number },
) {
	const apiKey = cfg.apiKey.trim();
	if (!apiKey) throw new Error("Magpie Gateway Key is required");
	const v1Base = magpieV1Base(cfg.baseUrl);
	const wrappedFetch = createMagpieFetch(opts.fetchImpl, opts.stepTimeoutMs ?? STEP_TIMEOUT_MS);
	const provider = createOpenAICompatible({
		name: "magpie",
		baseURL: v1Base,
		apiKey,
		fetch: wrappedFetch as typeof fetch,
	});
	return provider.chatModel(cfg.group.trim() || DEFAULT_MAGPIE_GROUP);
}
