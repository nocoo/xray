/** Locked dual-host topology (docs/02 XR-01, R6-01). */
export const BROWSER_HOSTS = new Set([
	"xray.hexly.ai",
	"xray-staging.hexly.ai",
	"xray.dev.hexly.ai",
	"localhost",
	"127.0.0.1",
]);

export const INGEST_HOSTS = new Set([
	"xray-ingest.worker.hexly.ai",
	"xray-ingest-staging.worker.hexly.ai",
]);

export type HostKind = "browser" | "ingest" | "local" | "unknown";

export function normalizeHost(hostHeader: string): string {
	return (hostHeader.split(":")[0] ?? "").toLowerCase();
}

export function classifyHost(hostHeader: string): HostKind {
	const h = normalizeHost(hostHeader);
	if (h === "localhost" || h === "127.0.0.1" || h.endsWith(".localhost")) {
		return "local";
	}
	if (INGEST_HOSTS.has(h)) return "ingest";
	if (BROWSER_HOSTS.has(h)) return "browser";
	// Local Caddy may forward Host: xray.dev.hexly.ai already in set
	return "unknown";
}

const INGEST_ARTICLE_ITEM_RE = /^\/api\/v1\/ingest\/articles\/\d+$/;
const INGEST_WATCHLIST_ITEMS_RE = /^\/api\/v1\/ingest\/watchlists\/\d+\/items$/;
const INGEST_WATCHLIST_ITEM_RE = /^\/api\/v1\/ingest\/watchlists\/\d+\/items\/\d+$/;
const INGEST_WATCHLIST_MEMBERS_RE = /^\/api\/v1\/ingest\/watchlists\/\d+\/members$/;
const INGEST_WATCHLIST_MEMBER_RE = /^\/api\/v1\/ingest\/watchlists\/\d+\/members\/\d+$/;

/** Paths allowed on ingest hosts (push lands in S5). */
export function isIngestAllowedPath(method: string, path: string): boolean {
	if (method === "GET" && path === "/api/live") return true;
	if (method === "GET" && path === "/api/v1/query") return true;
	if (method === "GET" && path === "/api/v1/query/sources") return true;
	if (method === "GET" && path === "/api/v1/ingest/graph") return true;
	if (method === "POST" && path === "/api/v1/ingest/push") return true;
	if ((method === "GET" || method === "POST") && path === "/api/v1/ingest/articles") return true;
	if (
		(method === "GET" || method === "PATCH" || method === "DELETE") &&
		INGEST_ARTICLE_ITEM_RE.test(path)
	) {
		return true;
	}
	if (method === "GET" && INGEST_WATCHLIST_ITEMS_RE.test(path)) return true;
	if (
		(method === "GET" || method === "PATCH" || method === "DELETE") &&
		INGEST_WATCHLIST_ITEM_RE.test(path)
	) {
		return true;
	}
	if ((method === "GET" || method === "POST") && INGEST_WATCHLIST_MEMBERS_RE.test(path)) {
		return true;
	}
	if ((method === "PATCH" || method === "DELETE") && INGEST_WATCHLIST_MEMBER_RE.test(path)) {
		return true;
	}
	return false;
}
