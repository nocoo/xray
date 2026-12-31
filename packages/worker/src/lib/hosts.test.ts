import { describe, expect, test } from "bun:test";

import { classifyHost, isIngestAllowedPath, normalizeHost } from "./hosts.js";

describe("classifyHost", () => {
	test("exact browser and ingest hosts", () => {
		expect(classifyHost("xray.hexly.ai")).toBe("browser");
		expect(classifyHost("xray.dev.hexly.ai")).toBe("browser");
		expect(classifyHost("xray-ingest.worker.hexly.ai")).toBe("ingest");
		expect(classifyHost("localhost:8787")).toBe("local");
	});

	test("rejects lookalike and retired staging hosts", () => {
		expect(classifyHost("xray.evil.example")).toBe("unknown");
		expect(classifyHost("not-xray.hexly.ai")).toBe("unknown");
		expect(classifyHost("prefix-xray-ingest.worker.hexly.ai")).toBe("unknown");
		expect(classifyHost("xray-staging.hexly.ai")).toBe("unknown");
		expect(classifyHost("xray-ingest-staging.worker.hexly.ai")).toBe("unknown");
	});

	test("ingest path allowlist", () => {
		expect(isIngestAllowedPath("GET", "/api/live")).toBe(true);
		expect(isIngestAllowedPath("GET", "/api/v1/ingest/graph")).toBe(true);
		expect(isIngestAllowedPath("POST", "/api/v1/ingest/push")).toBe(true);
		expect(isIngestAllowedPath("GET", "/api/v1/ingest/articles")).toBe(true);
		expect(isIngestAllowedPath("POST", "/api/v1/ingest/articles")).toBe(true);
		expect(isIngestAllowedPath("GET", "/api/v1/ingest/articles/42")).toBe(true);
		expect(isIngestAllowedPath("PATCH", "/api/v1/ingest/articles/42")).toBe(true);
		expect(isIngestAllowedPath("DELETE", "/api/v1/ingest/articles/42")).toBe(true);
		expect(isIngestAllowedPath("DELETE", "/api/v1/ingest/articles")).toBe(false);
		expect(isIngestAllowedPath("GET", "/api/v1/ingest/watchlists/1/items")).toBe(true);
		expect(isIngestAllowedPath("GET", "/api/v1/ingest/watchlists/1/items/9")).toBe(true);
		expect(isIngestAllowedPath("PATCH", "/api/v1/ingest/watchlists/1/items/9")).toBe(true);
		expect(isIngestAllowedPath("DELETE", "/api/v1/ingest/watchlists/1/items/9")).toBe(true);
		expect(isIngestAllowedPath("GET", "/api/v1/ingest/watchlists/1/members")).toBe(true);
		expect(isIngestAllowedPath("POST", "/api/v1/ingest/watchlists/1/members")).toBe(true);
		expect(isIngestAllowedPath("PATCH", "/api/v1/ingest/watchlists/1/members/7")).toBe(true);
		expect(isIngestAllowedPath("DELETE", "/api/v1/ingest/watchlists/1/members/7")).toBe(true);
		expect(isIngestAllowedPath("DELETE", "/api/v1/ingest/watchlists/1")).toBe(false);
		expect(isIngestAllowedPath("GET", "/api/v1/admin/channels/1")).toBe(true);
		expect(isIngestAllowedPath("GET", "/api/channels")).toBe(false);
		expect(isIngestAllowedPath("GET", "/api/channels/1/articles")).toBe(false);
		expect(isIngestAllowedPath("POST", "/api/channels/1/keys")).toBe(false);
		expect(isIngestAllowedPath("GET", "/api/me")).toBe(false);
		expect(isIngestAllowedPath("GET", "/")).toBe(false);
	});

	test("normalizeHost strips port", () => {
		expect(normalizeHost("xray.hexly.ai:443")).toBe("xray.hexly.ai");
		expect(normalizeHost("XRAY.HEXLY.AI")).toBe("xray.hexly.ai");
		expect(normalizeHost("")).toBe("");
	});

	test("local hosts", () => {
		expect(classifyHost("127.0.0.1")).toBe("local");
		expect(classifyHost("127.0.0.1:8787")).toBe("local");
		expect(classifyHost("app.localhost")).toBe("local");
	});
});
