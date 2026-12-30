import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { convertV4MiniflareOptions, Miniflare } from "miniflare";

import { applyMigrations } from "../../dev/local-runtime.js";
import { createSqliteD1 } from "./sqlite-d1.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = join(__dirname, "../../migrations");

function loadMigrationsUpTo(maxPrefix: string): string[] {
	return readdirSync(MIGRATIONS_DIR)
		.filter((f) => /^\d{4}_.+\.sql$/.test(f) && f.slice(0, 4) <= maxPrefix)
		.sort();
}

describe("0011_drop_ai_configs upgrade migration", () => {
	test("migrates non-whitespace prompts verbatim into settings, preserves existing rows, and drops ai_configs", async () => {
		const db = createSqliteD1({ migrate: false });
		for (const file of loadMigrationsUpTo("0010")) {
			await db.exec(readFileSync(join(MIGRATIONS_DIR, file), "utf-8"));
		}

		const longPrompt = `  Keep exact spacing.\n${"x".repeat(4500)}  `;
		await db.exec(`
      INSERT INTO users (id, email, created_at_ms) VALUES
        ('u1', 'u1@test.local', 1),
        ('u2', 'u2@test.local', 1),
        ('u3', 'u3@test.local', 1);
      INSERT INTO settings (user_id, key, value, updated_at_ms)
      VALUES ('u2', 'ai.translationPrompt', 'existing-target-prompt', 999);
    `);

		const cipher = new Uint8Array([1, 2, 3, 4]);
		await db
			.prepare(
				`INSERT INTO ai_configs (user_id, provider, model, base_url, api_key_ciphertext, translation_prompt, summary_prompt, updated_at_ms)
         VALUES (?, 'openai', 'gpt-4o', 'https://api.openai.com/v1', ?, ?, ?, ?)`,
			)
			.bind("u1", cipher, longPrompt, "  Summarize briefly\t", 12345)
			.run();
		await db
			.prepare(
				`INSERT INTO ai_configs (user_id, provider, api_key_ciphertext, translation_prompt, summary_prompt, updated_at_ms)
         VALUES (?, 'openai', ?, ?, ?, ?)`,
			)
			.bind("u2", cipher, "should-not-overwrite", " \t\r\n ", 54321)
			.run();
		await db
			.prepare(
				`INSERT INTO ai_configs (user_id, provider, api_key_ciphertext, translation_prompt, summary_prompt, updated_at_ms)
         VALUES (?, 'openai', ?, NULL, '', ?)`,
			)
			.bind("u3", cipher, 11111)
			.run();

		await db.exec(readFileSync(join(MIGRATIONS_DIR, "0011_drop_ai_configs.sql"), "utf-8"));

		const rows = (
			await db
				.prepare("SELECT user_id, key, value, updated_at_ms FROM settings ORDER BY user_id, key")
				.all<{ user_id: string; key: string; value: string; updated_at_ms: number }>()
		).results;
		expect(rows).toEqual([
			{
				user_id: "u1",
				key: "ai.summaryPrompt",
				value: "  Summarize briefly\t",
				updated_at_ms: 12345,
			},
			{
				user_id: "u1",
				key: "ai.translationPrompt",
				value: longPrompt,
				updated_at_ms: 12345,
			},
			{
				user_id: "u2",
				key: "ai.translationPrompt",
				value: "existing-target-prompt",
				updated_at_ms: 999,
			},
		]);

		const table = await db
			.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'ai_configs'")
			.first<{ name: string }>();
		expect(table).toBeNull();

		// Applying 0012 after 0011 adds default version columns cleanly to existing rows.
		await db.exec(`
      INSERT INTO watchlists (id, user_id, name, created_at_ms) VALUES (1, 'u1', 'WL', 1);
      INSERT INTO items (id, user_id, watchlist_id, source_type, external_id, text, created_at_ms, ingested_at_ms, payload_json)
      VALUES (1, 'u1', 1, 'custom', 'ext-1', 'hello', 1, 1, '{}');
    `);
		await db.exec(
			readFileSync(join(MIGRATIONS_DIR, "0012_item_translation_versions.sql"), "utf-8"),
		);
		const migratedItem = await db
			.prepare(
				"SELECT content_version, translation_version, last_translation_mutation_id FROM items WHERE id = 1",
			)
			.first<{
				content_version: number;
				translation_version: number;
				last_translation_mutation_id: string | null;
			}>();
		expect(migratedItem).toEqual({
			content_version: 1,
			translation_version: 0,
			last_translation_mutation_id: null,
		});
	});

	test("local applyMigrations rolls back failed DDL migration atomically in Miniflare and succeeds on retry", async () => {
		const dir = await mkdtemp(join(tmpdir(), "xray-mig-atomic-"));
		const mf = new Miniflare(
			convertV4MiniflareOptions({
				modules: true,
				script: "export default { fetch() { return new Response(); } };",
				compatibilityDate: "2026-08-08",
				d1Databases: { DB: "atomic-test" },
			}),
		);
		try {
			await mf.ready;
			const db = await mf.getD1Database("DB");
			await writeFile(
				join(dir, "0001_seed.sql"),
				`CREATE TABLE items_mig (id INTEGER PRIMARY KEY, val TEXT);
         INSERT INTO items_mig (id, val) VALUES (1, 'ok');`,
			);
			await writeFile(
				join(dir, "0002_flaky.sql"),
				`ALTER TABLE items_mig ADD COLUMN v2 INTEGER NOT NULL DEFAULT 1;
         INSERT INTO nonexistent_table (x) VALUES (1);`,
			);

			await expect(applyMigrations(db, dir)).rejects.toThrow();

			const marker = await db
				.prepare("SELECT name FROM d1_migrations ORDER BY name")
				.all<{ name: string }>();
			expect(marker.results.map((r) => r.name)).toEqual(["0001_seed.sql"]);

			// DDL from failed 0002 must have rolled back cleanly so fixed 0002 succeeds on retry.
			await writeFile(
				join(dir, "0002_flaky.sql"),
				`ALTER TABLE items_mig ADD COLUMN v2 INTEGER NOT NULL DEFAULT 1;
         UPDATE items_mig SET v2 = 2 WHERE id = 1;`,
			);
			await applyMigrations(db, dir);

			const row = await db
				.prepare("SELECT id, val, v2 FROM items_mig WHERE id = 1")
				.first<{ id: number; val: string; v2: number }>();
			expect(row).toEqual({ id: 1, val: "ok", v2: 2 });
		} finally {
			await mf.dispose();
			await rm(dir, { recursive: true, force: true });
		}
	});
});
