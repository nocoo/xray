import type { Tag } from "./channels.js";
import { findUnknownKey, isRecord, isSafePositiveInt } from "./validate.js";

export const TOKEN_GROUPS = ["query", "watchlist", "channel", "admin"] as const;
export type TokenGroup = (typeof TOKEN_GROUPS)[number];

export const QUERY_TOKEN_SCOPES = ["query:read"] as const;
export type QueryTokenScope = (typeof QUERY_TOKEN_SCOPES)[number];

export const WATCHLIST_TOKEN_SCOPES = [
	"ingest:read",
	"ingest:push",
	"posts:read",
	"posts:write",
	"members:read",
	"members:write",
] as const;
export type WatchlistTokenScope = (typeof WATCHLIST_TOKEN_SCOPES)[number];

export const CHANNEL_TOKEN_SCOPES = [
	"articles:read",
	"articles:write",
	"articles:update",
	"articles:delete",
] as const;
export type ChannelTokenScope = (typeof CHANNEL_TOKEN_SCOPES)[number];

export const ADMIN_TOKEN_SCOPES = [
	"watchlists:manage",
	"channels:manage",
	"groups:manage",
	"tags:manage",
	"settings:manage",
] as const;
export type AdminTokenScope = (typeof ADMIN_TOKEN_SCOPES)[number];

export const ALL_TOKEN_SCOPES = [
	...QUERY_TOKEN_SCOPES,
	...WATCHLIST_TOKEN_SCOPES,
	...CHANNEL_TOKEN_SCOPES,
	...ADMIN_TOKEN_SCOPES,
] as const;
export type TokenScope = (typeof ALL_TOKEN_SCOPES)[number];

export type ResourceTarget = "all" | number[];
export type TokenResourceScope = {
	watchlists: ResourceTarget;
	channels: ResourceTarget;
};

export type TokenInput = {
	label: string;
	group: TokenGroup;
	scopes: TokenScope[];
	resourceScope: TokenResourceScope;
};

export type ManagedToken = {
	id: number;
	group: TokenGroup;
	label: string;
	tokenPrefix: string;
	scopes: TokenScope[];
	resourceScope: TokenResourceScope;
	createdAtMs: number;
	lastUsedAtMs: number | null;
	tags: Tag[];
};

export const TOKEN_LABEL_MAX = 64;
export const TOKEN_RESOURCE_MAX = 100;

const WATCHLIST_SCOPE_SET = new Set<string>(WATCHLIST_TOKEN_SCOPES);
const CHANNEL_SCOPE_SET = new Set<string>(CHANNEL_TOKEN_SCOPES);
const ADMIN_SCOPE_SET = new Set<string>(ADMIN_TOKEN_SCOPES);
const WRITE_SCOPE_SET = new Set<string>([
	"ingest:push",
	"posts:write",
	"members:write",
	"articles:write",
	"articles:update",
	"articles:delete",
]);
const TOKEN_GROUP_SET = new Set<string>(TOKEN_GROUPS);

export function hasQueryScope(scopes: readonly string[]): boolean {
	return scopes.includes("query:read");
}

export function hasWatchlistScope(scopes: readonly string[]): boolean {
	return scopes.some((s) => WATCHLIST_SCOPE_SET.has(s));
}

export function hasChannelScope(scopes: readonly string[]): boolean {
	return scopes.some((s) => CHANNEL_SCOPE_SET.has(s));
}

export function hasAdminScope(scopes: readonly string[]): boolean {
	return scopes.some((s) => ADMIN_SCOPE_SET.has(s));
}

export function hasWriteScope(scopes: readonly string[]): boolean {
	return scopes.some((s) => WRITE_SCOPE_SET.has(s));
}

export function defaultScopesForGroup(group: TokenGroup): TokenScope[] {
	switch (group) {
		case "query":
			return [...QUERY_TOKEN_SCOPES];
		case "watchlist":
			return [...WATCHLIST_TOKEN_SCOPES];
		case "channel":
			return [...CHANNEL_TOKEN_SCOPES];
		case "admin":
			return [...ADMIN_TOKEN_SCOPES];
	}
}

export function defaultResourceScopeForGroup(
	group: TokenGroup,
	channelId?: number,
): TokenResourceScope {
	switch (group) {
		case "query":
			return { watchlists: "all", channels: "all" };
		case "watchlist":
			return { watchlists: "all", channels: [] };
		case "channel":
			return { watchlists: [], channels: channelId !== undefined ? [channelId] : [] };
		case "admin":
			return { watchlists: "all", channels: "all" };
	}
}

export function tokenPermitsWatchlist(rs: TokenResourceScope, id: number): boolean {
	return rs.watchlists === "all" || rs.watchlists.includes(id);
}

export function tokenPermitsChannel(rs: TokenResourceScope, id: number): boolean {
	return rs.channels === "all" || rs.channels.includes(id);
}

export function resolveSingleChannelId(rs: TokenResourceScope): number | null {
	return Array.isArray(rs.channels) && rs.channels.length === 1 ? (rs.channels[0] ?? null) : null;
}

export function parseTokenLabel(
	raw: unknown,
): { ok: true; label: string } | { ok: false; error: string } {
	if (!isRecord(raw)) return { ok: false, error: "invalid body" };
	if (typeof raw.label !== "string") return { ok: false, error: "label required" };
	const trimmed = raw.label.trim();
	if (!trimmed) return { ok: false, error: "label required" };
	if (trimmed.length > TOKEN_LABEL_MAX) return { ok: false, error: "label too long" };
	return { ok: true, label: trimmed };
}

export function parseTokenGroup(
	raw: unknown,
): { ok: true; group: TokenGroup } | { ok: false; error: string } {
	if (typeof raw !== "string" || !TOKEN_GROUP_SET.has(raw)) {
		return { ok: false, error: "invalid token group" };
	}
	return { ok: true, group: raw as TokenGroup };
}

export function parseTokenScopes<T extends string>(
	raw: unknown,
	allowed: readonly T[],
	opts?: { optional?: boolean },
): { ok: true; scopes: T[] | undefined } | { ok: false; error: string } {
	if (raw === undefined) {
		return opts?.optional
			? { ok: true, scopes: undefined }
			: { ok: false, error: "scopes required" };
	}
	if (!Array.isArray(raw)) return { ok: false, error: "scopes must be an array" };
	const allowedSet = new Set<string>(allowed);
	const picked = new Set<T>();
	for (const item of raw) {
		if (typeof item !== "string" || !allowedSet.has(item)) {
			return { ok: false, error: "invalid scope" };
		}
		picked.add(item as T);
	}
	if (picked.size === 0) return { ok: false, error: "select at least one scope" };
	return { ok: true, scopes: allowed.filter((s) => picked.has(s)) };
}

function parseResourceTarget(
	raw: unknown,
): { ok: true; value: ResourceTarget } | { ok: false; error: string } {
	if (raw === "all") return { ok: true, value: "all" };
	if (!Array.isArray(raw)) return { ok: false, error: "resource target must be 'all' or id array" };
	if (raw.some((id) => !isSafePositiveInt(id))) {
		return { ok: false, error: "invalid resource id" };
	}
	return { ok: true, value: [...new Set<number>(raw)].sort((a, b) => a - b) };
}

export function parseTokenResourceScope(
	raw: unknown,
): { ok: true; value: TokenResourceScope } | { ok: false; error: string } {
	if (!isRecord(raw)) return { ok: false, error: "invalid resourceScope" };
	if (findUnknownKey(raw, ["watchlists", "channels"]) !== null) {
		return { ok: false, error: "unknown resourceScope field" };
	}
	const watchlists = parseResourceTarget(raw.watchlists);
	if (!watchlists.ok) return watchlists;
	const channels = parseResourceTarget(raw.channels);
	if (!channels.ok) return channels;
	const selectedCount =
		(Array.isArray(watchlists.value) ? watchlists.value.length : 0) +
		(Array.isArray(channels.value) ? channels.value.length : 0);
	if (selectedCount > TOKEN_RESOURCE_MAX) {
		return { ok: false, error: `at most ${TOKEN_RESOURCE_MAX} resources` };
	}
	return { ok: true, value: { watchlists: watchlists.value, channels: channels.value } };
}

export function parseTokenInput(
	raw: unknown,
): { ok: true; value: TokenInput } | { ok: false; error: string } {
	const label = parseTokenLabel(raw);
	if (!label.ok) return label;
	const body = raw as Record<string, unknown>;
	if (findUnknownKey(body, ["label", "group", "scopes", "resourceScope"]) !== null) {
		return { ok: false, error: "unknown token field" };
	}
	const group = parseTokenGroup(body.group);
	if (!group.ok) return group;
	const scopes = parseTokenScopes(body.scopes, ALL_TOKEN_SCOPES);
	if (!scopes.ok || !scopes.scopes)
		return { ok: false, error: scopes.ok ? "scopes required" : scopes.error };
	const rs = parseTokenResourceScope(body.resourceScope);
	if (!rs.ok) return rs;

	const hasAnyWatchlist = rs.value.watchlists === "all" || rs.value.watchlists.length > 0;
	const hasAnyChannel = rs.value.channels === "all" || rs.value.channels.length > 0;

	if (hasQueryScope(scopes.scopes) && !hasAnyWatchlist && !hasAnyChannel) {
		return { ok: false, error: "select at least one watchlist or channel for query:read" };
	}
	if (hasWatchlistScope(scopes.scopes) && !hasAnyWatchlist) {
		return { ok: false, error: "select at least one watchlist for watchlist scopes" };
	}
	if (hasChannelScope(scopes.scopes) && !hasAnyChannel) {
		return { ok: false, error: "select at least one channel for channel scopes" };
	}

	return {
		ok: true,
		value: {
			label: label.label,
			group: group.group,
			scopes: scopes.scopes,
			resourceScope: rs.value,
		},
	};
}
