import type { ZhetoSettingsPublic } from "@xray/shared";

import { decryptSecret, encryptSecret, maskSecret, resolveKeks } from "../lib/secrets-crypto.js";

export type { ZhetoSettingsPublic };

export type IntegrationSecretRow = {
	user_id: string;
	integration: string;
	ciphertext: ArrayBuffer;
	key_version: number;
	meta_json: string | null;
	updated_at_ms: number;
};

const ZHETO = "zheto";
const ZHETO_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isZhetoProdPath(pathname: string): boolean {
	const path = pathname.replace(/\/+$/, "") || "/";
	if (path.includes("..")) return false;
	const link = path.match(/^\/api\/link\/create\/([^/]+)$/i);
	if (link) return ZHETO_UUID.test(link[1] ?? "");
	const webhook = path.match(/^\/api\/webhook\/(.+)$/i);
	return Boolean(webhook?.[1] && !webhook[1].includes("?"));
}

function parseFolder(metaJson: string | null | undefined): string | null {
	if (!metaJson) return null;
	try {
		const meta = JSON.parse(metaJson) as { folder?: string };
		return typeof meta.folder === "string" ? meta.folder : null;
	} catch {
		return null;
	}
}

export function assertZhetoWebhookUrl(url: string, allowHosts?: string[]): void {
	let parsed: URL;
	try {
		parsed = new URL(url.trim());
	} catch {
		throw new IntegrationValidationError("webhookUrl invalid");
	}
	if (parsed.protocol !== "https:")
		throw new IntegrationValidationError("webhookUrl must be https");
	if (parsed.username || parsed.password) {
		throw new IntegrationValidationError("webhookUrl must not include credentials");
	}
	if (parsed.search || parsed.hash) {
		throw new IntegrationValidationError("webhookUrl must not include query or fragment");
	}
	if (parsed.port !== "" && parsed.port !== "443") {
		throw new IntegrationValidationError("webhookUrl must use default https port");
	}
	const host = parsed.hostname.toLowerCase();
	if (allowHosts?.length) {
		if (!allowHosts.some((h) => host === h || host.endsWith(`.${h}`))) {
			throw new IntegrationValidationError("webhookUrl host not allowlisted");
		}
		return;
	}
	if (host !== "zhe.to" || !isZhetoProdPath(parsed.pathname)) {
		throw new IntegrationValidationError(
			"webhookUrl must match https://zhe.to/api/link/create/<uuid> (or legacy /api/webhook/…)",
		);
	}
}

async function getZhetoRow(db: D1Database, userId: string): Promise<IntegrationSecretRow | null> {
	return db
		.prepare(`SELECT * FROM integration_secrets WHERE user_id = ? AND integration = ? LIMIT 1`)
		.bind(userId, ZHETO)
		.first<IntegrationSecretRow>();
}

function rowToZhetoPublic(
	row: Pick<IntegrationSecretRow, "meta_json" | "updated_at_ms"> | null,
): ZhetoSettingsPublic {
	if (!row) return { configured: false, webhookUrlMasked: "", folder: null, updatedAtMs: null };
	return {
		configured: true,
		webhookUrlMasked: maskSecret(true),
		folder: parseFolder(row.meta_json),
		updatedAtMs: row.updated_at_ms,
	};
}

export async function getZhetoSettings(
	db: D1Database,
	userId: string,
): Promise<ZhetoSettingsPublic> {
	return rowToZhetoPublic(await getZhetoRow(db, userId));
}

export async function upsertZhetoSettings(
	db: D1Database,
	userId: string,
	input: { webhookUrl?: string; folder?: string | null },
	env: {
		XRAY_SECRETS_KEK?: string;
		XRAY_SECRETS_KEK_PREV?: string;
		XRAY_SECRETS_KEY_VERSION?: string;
		ZHETO_WEBHOOK_ALLOW_HOSTS?: string;
	},
): Promise<ZhetoSettingsPublic> {
	const trimmedWebhook = input.webhookUrl?.trim();
	const hasFolder = input.folder !== undefined;
	const folder = hasFolder ? input.folder?.trim().slice(0, 50) || null : null;
	const now = Date.now();

	if (!trimmedWebhook) {
		// Scoped partial UPDATE never reads or rewrites ciphertext/key_version.
		const written = hasFolder
			? await db
					.prepare(
						`UPDATE integration_secrets
             SET meta_json = ?, updated_at_ms = ?
             WHERE user_id = ? AND integration = ?
             RETURNING meta_json, updated_at_ms`,
					)
					.bind(JSON.stringify({ folder }), now, userId, ZHETO)
					.first<Pick<IntegrationSecretRow, "meta_json" | "updated_at_ms">>()
			: await db
					.prepare(
						`UPDATE integration_secrets
             SET updated_at_ms = ?
             WHERE user_id = ? AND integration = ?
             RETURNING meta_json, updated_at_ms`,
					)
					.bind(now, userId, ZHETO)
					.first<Pick<IntegrationSecretRow, "meta_json" | "updated_at_ms">>();
		if (!written) throw new IntegrationValidationError("webhookUrl required");
		return rowToZhetoPublic(written);
	}

	const allowHosts = env.ZHETO_WEBHOOK_ALLOW_HOSTS?.split(",")
		.map((s) => s.trim())
		.filter(Boolean);
	assertZhetoWebhookUrl(trimmedWebhook, allowHosts);
	const current = resolveKeks(env)[0];
	if (!current) throw new Error("KEK missing");
	const ciphertext = await encryptSecret(trimmedWebhook, current, `${userId}:zheto.webhook_url`);

	const conflictSet = hasFolder
		? "ciphertext=excluded.ciphertext, key_version=excluded.key_version, meta_json=excluded.meta_json, updated_at_ms=excluded.updated_at_ms"
		: "ciphertext=excluded.ciphertext, key_version=excluded.key_version, updated_at_ms=excluded.updated_at_ms";
	const written = await db
		.prepare(
			`INSERT INTO integration_secrets
        (user_id, integration, ciphertext, key_version, meta_json, updated_at_ms)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, integration) DO UPDATE SET ${conflictSet}
       RETURNING meta_json, updated_at_ms`,
		)
		.bind(userId, ZHETO, ciphertext, current.version, JSON.stringify({ folder }), now)
		.first<Pick<IntegrationSecretRow, "meta_json" | "updated_at_ms">>();
	return rowToZhetoPublic(written);
}

export async function decryptZhetoWebhookUrl(
	db: D1Database,
	userId: string,
	env: {
		XRAY_SECRETS_KEK?: string;
		XRAY_SECRETS_KEK_PREV?: string;
		XRAY_SECRETS_KEY_VERSION?: string;
	},
): Promise<{ webhookUrl: string; folder: string | null } | null> {
	const row = await getZhetoRow(db, userId);
	if (!row) return null;
	const { plaintext } = await decryptSecret(
		row.ciphertext,
		resolveKeks(env),
		`${userId}:zheto.webhook_url`,
	);
	return { webhookUrl: plaintext, folder: parseFolder(row.meta_json) };
}

export class IntegrationValidationError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "IntegrationValidationError";
	}
}
