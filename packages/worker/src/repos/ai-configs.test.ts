import { describe, expect, test } from "bun:test";

import { createSqliteD1, seedUsers } from "../test/sqlite-d1.js";
import { decryptAiApiKey, getAiConfig, upsertAiConfig } from "./ai-configs.js";

const KEK = "0123456789abcdef0123456789abcdef";

describe("ai-configs repo", () => {
	test("upsert encrypts and decrypt recovers; update keeps key", async () => {
		const db = createSqliteD1();
		await seedUsers(db, "u1");
		const env = { XRAY_SECRETS_KEK: KEK, XRAY_SECRETS_KEY_VERSION: "1" };
		const pub = await upsertAiConfig(
			db,
			"u1",
			{ provider: "openai", apiKey: "sk-secret", model: "m" },
			env,
		);
		expect(pub.hasApiKey).toBe(true);
		expect(pub.apiKeyMasked.includes("•")).toBe(true);
		const got = await getAiConfig(db, "u1");
		expect(got?.provider).toBe("openai");

		const row = await db.prepare("SELECT * FROM ai_configs WHERE user_id = ?").bind("u1").first<{
			user_id: string;
			provider: string;
			model: string | null;
			base_url: string | null;
			api_key_ciphertext: Uint8Array;
			api_key_key_version: number;
			translation_prompt: string | null;
			summary_prompt: string | null;
			updated_at_ms: number;
		}>();
		if (!row) throw new Error("missing row");
		const { apiKey } = await decryptAiApiKey(row, env);
		expect(apiKey).toBe("sk-secret");

		await upsertAiConfig(db, "u1", { provider: "openai2" }, env);
		const row2 = await db
			.prepare("SELECT * FROM ai_configs WHERE user_id = ?")
			.bind("u1")
			.first<typeof row>();
		if (!row2) throw new Error("missing row2");
		expect(row2.provider).toBe("openai2");
		const d2 = await decryptAiApiKey(row2, env);
		expect(d2.apiKey).toBe("sk-secret");
	});
});
