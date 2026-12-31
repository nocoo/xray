import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import app from "../index.js";
import { bytesToHex } from "../lib/encoding.js";
import { mintPushToken } from "../lib/push-token-crypto.js";
import { listManagedTokens } from "../repos/tokens.js";
import type { Env } from "../types.js";
import { createSqliteD1 } from "./sqlite-d1.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = join(__dirname, "../../migrations");
const INGEST_HOST = "https://xray-ingest.worker.hexly.ai";

function loadMigrationsUpTo(maxPrefix: string): string[] {
	return readdirSync(MIGRATIONS_DIR)
		.filter((f) => /^\d{4}_.+\.sql$/.test(f) && f.slice(0, 4) <= maxPrefix)
		.sort();
}

describe("0013_unified_tokens migration", () => {
	test("seamlessly migrates legacy watchlist, channel, and query tokens and keeps plaintext credentials working", async () => {
		const db = createSqliteD1({ migrate: false });
		for (const file of loadMigrationsUpTo("0012")) {
			await db.exec(readFileSync(join(MIGRATIONS_DIR, file), "utf-8"));
		}

		await db.exec(`
      INSERT INTO users (id, email, created_at_ms) VALUES ('u1', 'u1@test.local', 1);
      INSERT INTO watchlists (id, user_id, name, icon, created_at_ms) VALUES (1, 'u1', 'WL1', 'eye', 1);
      INSERT INTO channels (id, user_id, name, created_at_ms) VALUES (1, 'u1', 'CH1', 1);
    `);

		const wlMint = await mintPushToken();
		const chMint = await mintPushToken();
		const qAllMint = await mintPushToken();
		const qSelMint = await mintPushToken();
		const cursorKey = bytesToHex(crypto.getRandomValues(new Uint8Array(32)));

		await db
			.prepare(
				`INSERT INTO push_tokens (user_id, token_prefix, token_hash, label, scopes, created_at_ms)
         VALUES ('u1', ?, ?, 'Legacy WL', '["ingest:read","ingest:push"]', 10)`,
			)
			.bind(wlMint.tokenPrefix, wlMint.tokenHash)
			.run();
		await db
			.prepare(
				`INSERT INTO push_tokens (user_id, token_prefix, token_hash, label, scopes, created_at_ms, channel_id)
         VALUES ('u1', ?, ?, 'Legacy CH', '["articles:read","articles:write"]', 20, 1)`,
			)
			.bind(chMint.tokenPrefix, chMint.tokenHash)
			.run();
		await db
			.prepare(
				`INSERT INTO push_tokens (user_id, token_prefix, token_hash, label, scopes, created_at_ms, query_access, query_cursor_key)
         VALUES ('u1', ?, ?, 'Legacy Q All', '["query:read"]', 30, '{"mode":"all","watchlistIds":[],"channelIds":[]}', ?)`,
			)
			.bind(qAllMint.tokenPrefix, qAllMint.tokenHash, cursorKey)
			.run();
		await db
			.prepare(
				`INSERT INTO push_tokens (user_id, token_prefix, token_hash, label, scopes, created_at_ms, query_access, query_cursor_key)
         VALUES ('u1', ?, ?, 'Legacy Q Sel', '["query:read"]', 40, '{"mode":"selected","watchlistIds":[1],"channelIds":[1]}', ?)`,
			)
			.bind(qSelMint.tokenPrefix, qSelMint.tokenHash, cursorKey)
			.run();

		// Apply 0013 migration
		await db.exec(readFileSync(join(MIGRATIONS_DIR, "0013_unified_tokens.sql"), "utf-8"));

		const migrated = await listManagedTokens(db, "u1");
		const byLabel = new Map(migrated.map((t) => [t.label, t]));

		expect(byLabel.get("Legacy WL")).toMatchObject({
			group: "watchlist",
			scopes: ["ingest:read", "ingest:push"],
			resourceScope: { watchlists: "all", channels: [] },
		});
		expect(byLabel.get("Legacy CH")).toMatchObject({
			group: "channel",
			scopes: ["articles:read", "articles:write"],
			resourceScope: { watchlists: [], channels: [1] },
		});
		expect(byLabel.get("Legacy Q All")).toMatchObject({
			group: "query",
			scopes: ["query:read"],
			resourceScope: { watchlists: "all", channels: "all" },
		});
		expect(byLabel.get("Legacy Q Sel")).toMatchObject({
			group: "query",
			scopes: ["query:read"],
			resourceScope: { watchlists: [1], channels: [1] },
		});

		// Verify all 4 original plaintext Bearer credentials still authenticate live endpoints
		const env = { DB: db, ENVIRONMENT: "development" } as unknown as Env;
		const hdr = (token: string) => ({
			host: "xray-ingest.worker.hexly.ai",
			authorization: `Bearer ${token}`,
		});
		expect(
			(
				await app.fetch(
					new Request(`${INGEST_HOST}/api/v1/ingest/graph`, { headers: hdr(wlMint.plaintext) }),
					env,
				)
			).status,
		).toBe(200);
		expect(
			(
				await app.fetch(
					new Request(`${INGEST_HOST}/api/v1/ingest/articles`, { headers: hdr(chMint.plaintext) }),
					env,
				)
			).status,
		).toBe(200);
		expect(
			(
				await app.fetch(
					new Request(`${INGEST_HOST}/api/v1/query/sources`, { headers: hdr(qAllMint.plaintext) }),
					env,
				)
			).status,
		).toBe(200);
		expect(
			(
				await app.fetch(
					new Request(`${INGEST_HOST}/api/v1/query/sources`, { headers: hdr(qSelMint.plaintext) }),
					env,
				)
			).status,
		).toBe(200);
	});
});
