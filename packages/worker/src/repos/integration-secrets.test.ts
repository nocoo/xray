import { describe, expect, test } from "bun:test";

import { createSqliteD1, seedUsers } from "../test/sqlite-d1.js";
import {
	assertZhetoWebhookUrl,
	decryptZhetoWebhookUrl,
	getZhetoSettings,
	upsertZhetoSettings,
} from "./integration-secrets.js";

const KEK = "0123456789abcdef0123456789abcdef";

describe("integration-secrets zheto", () => {
	test("assert allowlist and encrypt round trip", async () => {
		expect(() => assertZhetoWebhookUrl("http://zhe.to/api/webhook/x")).toThrow(/https/);
		expect(() => assertZhetoWebhookUrl("https://evil.com/x", ["example.com"])).toThrow(/allowlist/);
		assertZhetoWebhookUrl("https://example.com/api/webhook/t", ["example.com"]);

		const db = createSqliteD1();
		await seedUsers(db, "u1");
		const env = {
			XRAY_SECRETS_KEK: KEK,
			XRAY_SECRETS_KEY_VERSION: "1",
			ZHETO_WEBHOOK_ALLOW_HOSTS: "example.com",
		};
		const pub = await upsertZhetoSettings(
			db,
			"u1",
			{ webhookUrl: "https://example.com/api/webhook/tok", folder: "f" },
			env,
		);
		expect(pub.configured).toBe(true);
		const settings = await getZhetoSettings(db, "u1");
		expect(settings.folder).toBe("f");
		const dec = await decryptZhetoWebhookUrl(db, "u1", env);
		expect(dec?.webhookUrl).toBe("https://example.com/api/webhook/tok");
		expect(dec?.folder).toBe("f");
	});

	test("accepts link/create uuid and legacy webhook; folder optional", async () => {
		const link = "https://zhe.to/api/link/create/d64e9289-ae8a-417f-9d0a-0daccdc1e3ee";
		assertZhetoWebhookUrl(link);
		assertZhetoWebhookUrl(`${link}/`);
		assertZhetoWebhookUrl("https://zhe.to/api/webhook/legacy-token");
		expect(() => assertZhetoWebhookUrl("https://zhe.to/api/link/create/not-a-uuid")).toThrow(
			/link\/create/,
		);
		expect(() => assertZhetoWebhookUrl("https://zhe.to/api/other/x")).toThrow(/link\/create/);
		expect(() => assertZhetoWebhookUrl("https://zhe.to/api/webhook/../admin")).toThrow(
			/link\/create/,
		);
		expect(() => assertZhetoWebhookUrl("https://zhe.to/api/webhook/tok?x=1")).toThrow(
			/query or fragment/,
		);
		expect(() => assertZhetoWebhookUrl("https://zhe.to/api/webhook/tok#frag")).toThrow(
			/query or fragment/,
		);
		expect(() => assertZhetoWebhookUrl("https://user:pass@zhe.to/api/webhook/tok")).toThrow(
			/credentials/,
		);
		expect(() => assertZhetoWebhookUrl("not a url at all")).toThrow(/invalid/);
		expect(() => assertZhetoWebhookUrl("https://zhe.to:8443/api/webhook/tok")).toThrow(
			/default https port/,
		);

		const db = createSqliteD1();
		await seedUsers(db, "u2", "u3");
		const env = { XRAY_SECRETS_KEK: KEK, XRAY_SECRETS_KEY_VERSION: "1" };
		const pub = await upsertZhetoSettings(db, "u2", { webhookUrl: link, folder: "" }, env);
		expect(pub.configured).toBe(true);
		expect(pub.folder).toBeNull();
		const dec = await decryptZhetoWebhookUrl(db, "u2", env);
		expect(dec?.webhookUrl).toBe(link);
		expect(dec?.folder).toBeNull();

		assertZhetoWebhookUrl("https://hook.example.com/x", ["example.com"]);
		await upsertZhetoSettings(db, "u2", { folder: "keep-me" }, env);
		expect((await getZhetoSettings(db, "u2")).folder).toBe("keep-me");
		await upsertZhetoSettings(db, "u2", {}, env);
		expect((await getZhetoSettings(db, "u2")).folder).toBe("keep-me");
		await upsertZhetoSettings(db, "u2", { folder: null }, env);
		expect((await getZhetoSettings(db, "u2")).folder).toBeNull();
		expect(() => assertZhetoWebhookUrl("https://zhe.to/api/webhook/")).toThrow(/link\/create/);
		expect(() =>
			assertZhetoWebhookUrl(
				"https://evil.com/api/link/create/d64e9289-ae8a-417f-9d0a-0daccdc1e3ee",
			),
		).toThrow(/link\/create/);
		await upsertZhetoSettings(db, "u2", { folder: ` ${"a".repeat(60)} ` }, env);
		expect((await getZhetoSettings(db, "u2")).folder?.length).toBe(50);

		await db
			.prepare("UPDATE integration_secrets SET meta_json = ? WHERE user_id = ?")
			.bind("{not-json", "u2")
			.run();
		expect((await getZhetoSettings(db, "u2")).folder).toBeNull();
		await upsertZhetoSettings(db, "u2", {}, env);
		expect((await getZhetoSettings(db, "u2")).folder).toBeNull();
		await db
			.prepare("UPDATE integration_secrets SET meta_json = ? WHERE user_id = ?")
			.bind(JSON.stringify({ folder: 99 }), "u2")
			.run();
		expect((await getZhetoSettings(db, "u2")).folder).toBeNull();
		expect(() =>
			assertZhetoWebhookUrl(
				"https://zhe.to/api/link/create/d64e9289-ae8a-417f-9d0a-0daccdc1e3ee/extra",
			),
		).toThrow(/link\/create/);

		await upsertZhetoSettings(db, "u3", { webhookUrl: link, folder: "inbox" }, env);
		expect((await decryptZhetoWebhookUrl(db, "u3", env))?.folder).toBe("inbox");
		await db
			.prepare("UPDATE integration_secrets SET meta_json = ? WHERE user_id = ?")
			.bind("nope", "u3")
			.run();
		expect((await decryptZhetoWebhookUrl(db, "u3", env))?.folder).toBeNull();
		expect(await decryptZhetoWebhookUrl(db, "missing", env)).toBeNull();
		expect(await getZhetoSettings(db, "missing")).toMatchObject({ configured: false });

		// Partial updates never overwrite concurrently updated sibling fields (webhook vs folder)
		await expect(upsertZhetoSettings(db, "missing", { folder: "orphan" }, env)).rejects.toThrow(
			/webhookUrl required/,
		);
		const link2 = "https://zhe.to/api/link/create/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
		await upsertZhetoSettings(db, "u3", { webhookUrl: link, folder: "alpha" }, env);
		await Promise.all([
			upsertZhetoSettings(db, "u3", { webhookUrl: link2 }, env),
			upsertZhetoSettings(db, "u3", { folder: "beta" }, env),
		]);
		expect(await decryptZhetoWebhookUrl(db, "u3", env)).toEqual({
			webhookUrl: link2,
			folder: "beta",
		});
		// Webhook-only update after folder update preserves folder; explicit null still clears folder
		const link3 = "https://zhe.to/api/link/create/11111111-2222-4333-8444-555555555555";
		await upsertZhetoSettings(db, "u3", { webhookUrl: link3 }, env);
		expect(await decryptZhetoWebhookUrl(db, "u3", env)).toEqual({
			webhookUrl: link3,
			folder: "beta",
		});
		await upsertZhetoSettings(db, "u3", { folder: null }, env);
		expect(await decryptZhetoWebhookUrl(db, "u3", env)).toEqual({
			webhookUrl: link3,
			folder: null,
		});
	});
});
