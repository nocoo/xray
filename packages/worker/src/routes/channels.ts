import {
	CHANNEL_TOKEN_SCOPES,
	findUnknownKey,
	isRecord,
	isSafePositiveInt,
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
	readBoundedJson,
	readJson,
	readJsonObject,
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

const ARTICLE_PATCH_FIELDS = ["title", "report_date", "markdown", "summary", "author"] as const;
const MAX_ARTICLE_BODY_BYTES = 1_048_576;

export async function handlePatchChannelArticle(
	c: Context<AppEnv>,
	userId: string,
	channelId: number,
	articleId: number,
	onSuccess?: () => Promise<void>,
) {
	const body = await readBoundedJson(c, MAX_ARTICLE_BODY_BYTES, "invalid JSON");
	if (!body.ok) return jsonErr(c, body.error, body.status);
	if (!isRecord(body.value) || findUnknownKey(body.value, ARTICLE_PATCH_FIELDS) !== null) {
		return jsonErr(c, "invalid article fields", 400);
	}
	const existing = await getChannelArticle(c.env.DB, userId, channelId, articleId);
	if (!existing) return jsonErr(c, "Not found", 404);
	const parsed = parseArticleInput({ ...body.value, external_id: existing.externalId });
	if (!parsed.ok) return jsonErr(c, parsed.error, parsed.status);
	const updated = await updateChannelArticle(c.env.DB, userId, channelId, articleId, parsed.value);
	if (!updated) return jsonErr(c, "Not found", 404);
	if (onSuccess) await onSuccess();
	return jsonOk(c, updated);
}

export async function listChannelsRoute(c: Context<AppEnv>) {
	const user = requireUser(c);
	if (user instanceof Response) return user;
	return jsonOk(c, await listChannels(c.env.DB, user.id));
}

export async function createChannelRoute(c: Context<AppEnv>) {
	const user = requireUser(c);
	if (user instanceof Response) return user;
	const parsed = parseChannelBody(await readJson(c), "create");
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
	const raw = await readJsonObject(c);
	if (
		!raw ||
		findUnknownKey(raw, ["ids"]) !== null ||
		!Array.isArray(raw.ids) ||
		raw.ids.some((id: unknown) => !isSafePositiveInt(id)) ||
		new Set(raw.ids).size !== raw.ids.length
	)
		return jsonErr(c, "ids must be unique positive integers", 400);
	const channels = await orderChannels(c.env.DB, user.id, raw.ids as number[]);
	if (!channels) return jsonErr(c, "ids must contain every channel exactly once", 400);
	return jsonOk(c, channels);
}

export async function patchChannelRoute(c: Context<AppEnv>) {
	const user = requireUser(c);
	if (user instanceof Response) return user;
	const id = parseIdParam(c.req.param("id"));
	if (!id) return jsonErr(c, "invalid id", 400);
	const parsed = parseChannelBody(await readJson(c), "patch");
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
	const parsed = parseArticlePageQuery(c.req.query());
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
	const raw = await readJsonObject(c);
	const parsed = parseTokenLabel(raw);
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
	const raw = await readJsonObject(c);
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
	return handlePatchChannelArticle(c, user.id, id, articleId);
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
