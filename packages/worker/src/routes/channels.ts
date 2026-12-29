import {
	CHANNEL_TOKEN_SCOPES,
	parseArticleInput,
	parseArticlePageQuery,
	parseTokenLabel,
	parseTokenScopes,
} from "@xray/shared";
import type { Context } from "hono";

import {
	jsonErr,
	jsonOk,
	parseChannelBody,
	parseIdParam,
	readBoundedBody,
	requireUser,
} from "../lib/http.js";
import { mintPushToken } from "../lib/push-token-crypto.js";
import {
	channelExists,
	createChannel,
	deleteChannel,
	deleteChannelArticle,
	getChannelArticle,
	listChannelArticles,
	listChannels,
	markChannelArticlesRead,
	orderChannels,
	updateChannel,
	updateChannelArticle,
} from "../repos/channels.js";
import {
	createChannelKey,
	listChannelKeys,
	revokeChannelKey,
	updateChannelKey,
} from "../repos/tokens.js";
import type { AppEnv } from "../types.js";

const parseKeyLabel = parseTokenLabel;

export async function listChannelsRoute(c: Context<AppEnv>) {
	const user = requireUser(c);
	if (user instanceof Response) return user;
	return jsonOk(c, await listChannels(c.env.DB, user.id));
}

export async function createChannelRoute(c: Context<AppEnv>) {
	const user = requireUser(c);
	if (user instanceof Response) return user;
	const parsed = parseChannelBody(await c.req.json().catch(() => null), "create");
	if (!parsed.ok) return jsonErr(c, parsed.error, 400);
	return jsonOk(
		c,
		await createChannel(c.env.DB, user.id, {
			name: parsed.value.name as string,
			description: parsed.value.description,
		}),
		201,
	);
}

export async function deleteChannelRoute(c: Context<AppEnv>) {
	const user = requireUser(c);
	if (user instanceof Response) return user;
	const id = parseIdParam(c.req.param("id"));
	if (!id) return jsonErr(c, "invalid id", 400);
	if (!(await deleteChannel(c.env.DB, user.id, id))) return jsonErr(c, "Not found", 404);
	return jsonOk(c, { deleted: true });
}

export async function orderChannelsRoute(c: Context<AppEnv>) {
	const user = requireUser(c);
	if (user instanceof Response) return user;
	const raw = await c.req.json().catch(() => null);
	if (
		!raw ||
		typeof raw !== "object" ||
		Array.isArray(raw) ||
		Object.keys(raw).some((key) => key !== "ids") ||
		!Array.isArray(raw.ids) ||
		raw.ids.some((id: unknown) => typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0) ||
		new Set(raw.ids).size !== raw.ids.length
	)
		return jsonErr(c, "ids must be unique positive integers", 400);
	const channels = await orderChannels(c.env.DB, user.id, raw.ids);
	if (!channels) return jsonErr(c, "ids must contain every channel exactly once", 400);
	return jsonOk(c, channels);
}

export async function patchChannelRoute(c: Context<AppEnv>) {
	const user = requireUser(c);
	if (user instanceof Response) return user;
	const id = parseIdParam(c.req.param("id"));
	if (!id) return jsonErr(c, "invalid id", 400);
	const parsed = parseChannelBody(await c.req.json().catch(() => null), "patch");
	if (!parsed.ok) return jsonErr(c, parsed.error, 400);
	const data = await updateChannel(c.env.DB, user.id, id, parsed.value);
	if (!data) return jsonErr(c, "Not found", 404);
	return jsonOk(c, data);
}

export async function listChannelArticlesRoute(c: Context<AppEnv>) {
	const user = requireUser(c);
	if (user instanceof Response) return user;
	const id = parseIdParam(c.req.param("id"));
	if (!id) return jsonErr(c, "invalid id", 400);
	const q = c.req.query();
	const parsed = parseArticlePageQuery({
		date_from: q.date_from,
		date_to: q.date_to,
		q: q.q,
		tag_ids: q.tag_ids,
		before: q.before,
		limit: q.limit,
	});
	if (!parsed.ok) return jsonErr(c, parsed.error, 400);
	if (!(await channelExists(c.env.DB, user.id, id))) return jsonErr(c, "Not found", 404);
	const page = await listChannelArticles(c.env.DB, user.id, id, parsed.value);
	if (!page) return jsonErr(c, "invalid before", 400);
	return jsonOk(c, page);
}

export async function getChannelArticleRoute(c: Context<AppEnv>) {
	const user = requireUser(c);
	if (user instanceof Response) return user;
	const id = parseIdParam(c.req.param("id"));
	const articleId = parseIdParam(c.req.param("articleId"));
	if (!id || !articleId) return jsonErr(c, "invalid id", 400);
	const data = await getChannelArticle(c.env.DB, user.id, id, articleId);
	if (!data) return jsonErr(c, "Not found", 404);
	return jsonOk(c, data);
}

export async function listChannelKeysRoute(c: Context<AppEnv>) {
	const user = requireUser(c);
	if (user instanceof Response) return user;
	const id = parseIdParam(c.req.param("id"));
	if (!id) return jsonErr(c, "invalid id", 400);
	if (!(await channelExists(c.env.DB, user.id, id))) return jsonErr(c, "Not found", 404);
	return jsonOk(c, await listChannelKeys(c.env.DB, user.id, id));
}

export async function createChannelKeyRoute(c: Context<AppEnv>) {
	const user = requireUser(c);
	if (user instanceof Response) return user;
	const id = parseIdParam(c.req.param("id"));
	if (!id) return jsonErr(c, "invalid id", 400);
	if (!(await channelExists(c.env.DB, user.id, id))) return jsonErr(c, "Not found", 404);
	const raw = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
	const parsed = parseKeyLabel(raw);
	if (!parsed.ok) return jsonErr(c, parsed.error, 400);
	const parsedScopes = parseTokenScopes(raw?.scopes, CHANNEL_TOKEN_SCOPES, { optional: true });
	if (!parsedScopes.ok) return jsonErr(c, parsedScopes.error, 400);
	const minted = await mintPushToken();
	const key = await createChannelKey(
		c.env.DB,
		user.id,
		id,
		parsed.label,
		minted.tokenPrefix,
		minted.tokenHash,
		parsedScopes.scopes,
	);
	return jsonOk(c, { ...key, token: minted.plaintext }, 201);
}

export async function revokeChannelKeyRoute(c: Context<AppEnv>) {
	const user = requireUser(c);
	if (user instanceof Response) return user;
	const id = parseIdParam(c.req.param("id"));
	const keyId = parseIdParam(c.req.param("keyId"));
	if (!id || !keyId) return jsonErr(c, "invalid id", 400);
	if (!(await channelExists(c.env.DB, user.id, id))) return jsonErr(c, "Not found", 404);
	const ok = await revokeChannelKey(c.env.DB, user.id, id, keyId);
	if (!ok) return jsonErr(c, "Not found", 404);
	return jsonOk(c, { revoked: true });
}

export async function patchChannelKeyRoute(c: Context<AppEnv>) {
	const user = requireUser(c);
	if (user instanceof Response) return user;
	const id = parseIdParam(c.req.param("id"));
	const keyId = parseIdParam(c.req.param("keyId"));
	if (!id || !keyId) return jsonErr(c, "invalid id", 400);
	if (!(await channelExists(c.env.DB, user.id, id))) return jsonErr(c, "Not found", 404);
	const raw = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
	const parsed = parseTokenLabel(raw);
	if (!parsed.ok) return jsonErr(c, parsed.error, 400);
	const parsedScopes = parseTokenScopes(raw?.scopes, CHANNEL_TOKEN_SCOPES, { optional: true });
	if (!parsedScopes.ok) return jsonErr(c, parsedScopes.error, 400);
	const ok = await updateChannelKey(
		c.env.DB,
		user.id,
		id,
		keyId,
		parsed.label,
		parsedScopes.scopes,
	);
	if (!ok) return jsonErr(c, "Not found", 404);
	return jsonOk(c, { updated: true });
}

export async function patchChannelArticleRoute(c: Context<AppEnv>) {
	const user = requireUser(c);
	if (user instanceof Response) return user;
	const id = parseIdParam(c.req.param("id"));
	const articleId = parseIdParam(c.req.param("articleId"));
	if (!id || !articleId) return jsonErr(c, "invalid id", 400);
	const body = await readBoundedBody(c, 1_048_576);
	if (!body.ok) return jsonErr(c, body.error, body.status);
	let raw: unknown;
	try {
		raw = JSON.parse(body.text);
	} catch {
		return jsonErr(c, "invalid JSON", 400);
	}
	if (
		!raw ||
		typeof raw !== "object" ||
		Array.isArray(raw) ||
		Object.keys(raw).some(
			(k) => !["title", "report_date", "markdown", "summary", "author"].includes(k),
		)
	)
		return jsonErr(c, "invalid article fields", 400);
	const existing = await getChannelArticle(c.env.DB, user.id, id, articleId);
	if (!existing) return jsonErr(c, "Not found", 404);
	const parsed = parseArticleInput({ ...raw, external_id: existing.externalId });
	if (!parsed.ok) return jsonErr(c, parsed.error, parsed.status);
	const updated = await updateChannelArticle(c.env.DB, user.id, id, articleId, parsed.value);
	return updated ? jsonOk(c, updated) : jsonErr(c, "Not found", 404);
}

export async function deleteChannelArticleRoute(c: Context<AppEnv>) {
	const user = requireUser(c);
	if (user instanceof Response) return user;
	const id = parseIdParam(c.req.param("id"));
	const articleId = parseIdParam(c.req.param("articleId"));
	if (!id || !articleId) return jsonErr(c, "invalid id", 400);
	return (await deleteChannelArticle(c.env.DB, user.id, id, articleId))
		? jsonOk(c, { deleted: true })
		: jsonErr(c, "Not found", 404);
}

export async function markChannelArticlesReadRoute(c: Context<AppEnv>) {
	const user = requireUser(c);
	if (user instanceof Response) return user;
	const id = parseIdParam(c.req.param("id"));
	const rawArticleId = c.req.param("articleId");
	const articleId = rawArticleId === undefined ? undefined : parseIdParam(rawArticleId);
	if (!id || articleId === null) return jsonErr(c, "invalid id", 400);
	if (!(await channelExists(c.env.DB, user.id, id))) return jsonErr(c, "Not found", 404);
	const updated = await markChannelArticlesRead(c.env.DB, user.id, id, articleId);
	if (articleId !== undefined && !updated) return jsonErr(c, "Not found", 404);
	return jsonOk(c, { read: true });
}
