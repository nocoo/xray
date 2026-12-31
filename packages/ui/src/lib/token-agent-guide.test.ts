import { expect, test } from "bun:test";

import { tokenAgentGuide } from "./token-agent-guide";

test("each group guide includes the active endpoint and safe credential setup, never token metadata", () => {
	for (const group of ["query", "watchlist", "channel", "admin"] as const) {
		const guide = tokenAgentGuide(group, "http://127.0.0.1:54321");
		expect(guide).toContain("http://127.0.0.1:54321");
		expect(guide).toContain("never ask them to paste it into chat");
		expect(guide).toContain("cannot administer tokens or zhe.to secrets");
		expect(guide).not.toContain("xray_pt_");
	}
});

test("query, watchlist, channel, and admin guides document distinct endpoints and boundaries", () => {
	const query = tokenAgentGuide("query", "https://xray-ingest.worker.hexly.ai");
	for (const term of [
		"XRAY_QUERY_TOKEN",
		"GET /api/v1/query/sources",
		"watchlistId=<id>",
		"channelId=<id>",
		"nextCursor",
		"order=asc",
	]) {
		expect(query).toContain(term);
	}
	expect(query).not.toContain("POST /api");

	const watchlist = tokenAgentGuide("watchlist", "https://xray-ingest.worker.hexly.ai");
	for (const term of [
		"XRAY_PUSH_TOKEN",
		"GET /api/v1/ingest/graph",
		"POST /api/v1/ingest/push",
		"CanonicalItem",
	]) {
		expect(watchlist).toContain(term);
	}

	const channel = tokenAgentGuide("channel", "https://xray-ingest.worker.hexly.ai");
	for (const term of [
		"XRAY_CHANNEL_TOKEN",
		"POST /api/v1/ingest/articles",
		"?channelId=<id>",
		"articles:update",
	]) {
		expect(channel).toContain(term);
	}

	const admin = tokenAgentGuide("admin", "https://xray-ingest.worker.hexly.ai");
	for (const term of [
		"XRAY_ADMIN_TOKEN",
		"watchlists:manage",
		"channels:manage",
		"groups:manage",
		"tags:manage",
		"settings:manage",
		"/api/v1/admin/watchlists",
		"GET/PATCH/DELETE /api/v1/admin/channels/<id>",
		"account-wide",
		"browser-only",
	]) {
		expect(admin).toContain(term);
	}
});
