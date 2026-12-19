import type { Context } from "hono";

import { chatCompletion, UpstreamHttpError } from "../lib/ai-client.js";
import { jsonErr, jsonOk, mapKekError, readJsonObject, requireUser } from "../lib/http.js";
import {
	AiConfigValidationError,
	decryptAiApiKey,
	getAiConfig,
	getAiConfigRow,
	upsertAiConfig,
} from "../repos/ai-configs.js";
import type { AppEnv } from "../types.js";

const optNullableStr = (v: unknown) => (typeof v === "string" ? v : v === null ? null : undefined);

export async function getAiConfigRoute(c: Context<AppEnv>) {
	const user = requireUser(c);
	if (user instanceof Response) return user;
	const data = await getAiConfig(c.env.DB, user.id);
	return jsonOk(c, data ?? { configured: false });
}

export async function putAiConfigRoute(c: Context<AppEnv>) {
	const user = requireUser(c);
	if (user instanceof Response) return user;
	const body = await readJsonObject(c);
	if (!body) return jsonErr(c, "invalid body", 400);
	if (typeof body.provider !== "string" || !body.provider.trim()) {
		return jsonErr(c, "provider required", 400);
	}
	try {
		const data = await upsertAiConfig(
			c.env.DB,
			user.id,
			{
				provider: body.provider,
				model: optNullableStr(body.model),
				baseUrl: optNullableStr(body.baseUrl),
				apiKey: typeof body.apiKey === "string" ? body.apiKey : undefined,
				translationPrompt: optNullableStr(body.translationPrompt),
				summaryPrompt: optNullableStr(body.summaryPrompt),
			},
			c.env,
		);
		return jsonOk(c, data);
	} catch (e) {
		if (e instanceof AiConfigValidationError) return jsonErr(c, e.message, 400);
		const kekErr = mapKekError(c, e);
		if (kekErr) return kekErr;
		throw e;
	}
}

const AI_TEST_TIMEOUT_MS = 12_000;
const AI_TEST_BODY_MAX = 8_192;

export async function testAiConfigRoute(c: Context<AppEnv>) {
	const user = requireUser(c);
	if (user instanceof Response) return user;

	const draft = (await readJsonObject(c)) ?? {};
	const row = await getAiConfigRow(c.env.DB, user.id);
	const provider =
		typeof draft.provider === "string" && draft.provider.trim()
			? draft.provider.trim()
			: (row?.provider ?? "");
	const model = Object.hasOwn(draft, "model")
		? typeof draft.model === "string"
			? draft.model.trim() || null
			: null
		: (row?.model ?? null);
	const baseUrl = Object.hasOwn(draft, "baseUrl")
		? typeof draft.baseUrl === "string"
			? draft.baseUrl
			: null
		: (row?.base_url ?? null);

	let apiKey: string | null = null;
	if (typeof draft.apiKey === "string" && draft.apiKey.trim()) {
		apiKey = draft.apiKey.trim();
	} else if (row) {
		try {
			apiKey = (await decryptAiApiKey(row, c.env)).apiKey;
		} catch {
			return jsonErr(c, "failed to decrypt API key", 500);
		}
	}
	if (!provider) return jsonErr(c, "AI not configured", 400);
	if (!apiKey) return jsonErr(c, "API key required (save config or pass apiKey in body)", 400);

	const ac = new AbortController();
	const timer = setTimeout(() => ac.abort(), AI_TEST_TIMEOUT_MS);
	try {
		await chatCompletion(
			{
				apiKey,
				model,
				baseUrl,
				messages: [
					{ role: "system", content: "Reply with the single word: ok" },
					{ role: "user", content: "ping" },
				],
				maxTokens: 8,
				temperature: 0,
				bodyMaxBytes: AI_TEST_BODY_MAX,
				signal: ac.signal,
			},
			c.env,
		);
		return jsonOk(c, { ok: true, status: 200, provider, model });
	} catch (e) {
		const msg = e instanceof Error ? e.message : String(e);
		if (e instanceof UpstreamHttpError) {
			return jsonOk(c, { ok: false, status: e.status, error: e.bodyError });
		}
		return jsonOk(c, { ok: false, error: /abort/i.test(msg) ? "timeout" : msg });
	} finally {
		clearTimeout(timer);
	}
}
