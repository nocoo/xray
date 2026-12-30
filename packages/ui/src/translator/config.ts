import type { MagpieConfig, StorageLike } from "./types";

export const DEFAULT_MAGPIE_ORIGIN = "http://127.0.0.1:3425";
export const DEFAULT_MAGPIE_GROUP = "group/fast";
export const DEFAULT_TRANSLATION_PROMPT =
	"Translate to Simplified Chinese. Keep proper nouns, handles, URLs, and code identifiers verbatim.";

export const MAGPIE_CONFIG_STORAGE_KEY = "xray.magpie.config.v1";

function isLoopbackHost(hostname: string): boolean {
	const h = hostname.toLowerCase();
	return h === "127.0.0.1" || h === "localhost" || h === "::1" || h === "[::1]";
}

function isAllowedHttpsHost(hostname: string): boolean {
	const h = hostname.toLowerCase();
	return isLoopbackHost(h) || h.endsWith(".hexly.ai");
}

/**
 * Strictly validate and normalize a local Magpie gateway URL to its bare origin
 * (no trailing slash, no /v1 suffix). Plaintext HTTP is restricted to loopback.
 */
export function normalizeMagpieOrigin(
	raw: string | null | undefined,
): { ok: true; origin: string } | { ok: false; error: string } {
	const trimmed = raw?.trim() ?? "";
	if (!trimmed) return { ok: true, origin: DEFAULT_MAGPIE_ORIGIN };

	let parsed: URL;
	try {
		parsed = new URL(trimmed);
	} catch {
		return { ok: false, error: "Invalid Magpie URL" };
	}

	if (parsed.username || parsed.password) {
		return { ok: false, error: "Magpie URL must not contain credentials" };
	}
	if (parsed.search || parsed.hash) {
		return { ok: false, error: "Magpie URL must not contain query or fragment" };
	}

	const path = parsed.pathname.replace(/\/+$/, "");
	if (path !== "" && path !== "/v1") {
		return { ok: false, error: "Magpie URL must be an origin (or /v1 base)" };
	}

	if (parsed.protocol === "http:") {
		if (!isLoopbackHost(parsed.hostname)) {
			return {
				ok: false,
				error: "Plaintext HTTP is only allowed for loopback hosts (127.0.0.1, localhost, ::1)",
			};
		}
		return { ok: true, origin: parsed.origin };
	}

	if (parsed.protocol === "https:") {
		if (!isAllowedHttpsHost(parsed.hostname)) {
			return {
				ok: false,
				error: "HTTPS Magpie URL must target loopback or a *.hexly.ai host",
			};
		}
		return { ok: true, origin: parsed.origin };
	}

	return { ok: false, error: "Magpie URL must use http or https" };
}

export function defaultMagpieConfig(): MagpieConfig {
	return {
		baseUrl: DEFAULT_MAGPIE_ORIGIN,
		apiKey: "",
		group: DEFAULT_MAGPIE_GROUP,
	};
}

export function loadMagpieConfig(storage: StorageLike | null | undefined): MagpieConfig {
	const fallback = defaultMagpieConfig();
	if (!storage) return fallback;
	let raw: string | null;
	try {
		raw = storage.getItem(MAGPIE_CONFIG_STORAGE_KEY);
	} catch {
		return fallback;
	}
	if (!raw) return fallback;
	try {
		const parsed = JSON.parse(raw) as Partial<Record<keyof MagpieConfig, unknown>> | null;
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return fallback;
		const norm =
			typeof parsed.baseUrl === "string"
				? normalizeMagpieOrigin(parsed.baseUrl)
				: { ok: true as const, origin: DEFAULT_MAGPIE_ORIGIN };
		const apiKey = typeof parsed.apiKey === "string" ? parsed.apiKey.trim() : "";
		const group =
			typeof parsed.group === "string" && parsed.group.trim()
				? parsed.group.trim()
				: DEFAULT_MAGPIE_GROUP;
		return {
			baseUrl: norm.ok ? norm.origin : DEFAULT_MAGPIE_ORIGIN,
			apiKey,
			group,
		};
	} catch {
		return fallback;
	}
}

export function saveMagpieConfig(
	storage: StorageLike | null | undefined,
	cfg: MagpieConfig,
): { ok: true; config: MagpieConfig } | { ok: false; error: string } {
	const norm = normalizeMagpieOrigin(cfg.baseUrl);
	if (!norm.ok) return norm;
	const cleaned: MagpieConfig = {
		baseUrl: norm.origin,
		apiKey: cfg.apiKey.trim(),
		group: cfg.group.trim() || DEFAULT_MAGPIE_GROUP,
	};
	if (storage) {
		try {
			storage.setItem(MAGPIE_CONFIG_STORAGE_KEY, JSON.stringify(cleaned));
		} catch (e) {
			return {
				ok: false,
				error: e instanceof Error ? e.message : "Failed to save Magpie settings to localStorage",
			};
		}
	}
	return { ok: true, config: cleaned };
}

export function isMagpieConfigured(cfg: MagpieConfig | null | undefined): boolean {
	if (!cfg) return false;
	const norm = normalizeMagpieOrigin(cfg.baseUrl);
	return norm.ok && cfg.apiKey.trim().length > 0 && cfg.group.trim().length > 0;
}
