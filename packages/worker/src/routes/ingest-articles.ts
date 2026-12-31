import {
	parseArticleInput,
	parseArticlePageQuery,
	resolveSingleChannelId,
	tokenPermitsChannel,
} from "@xray/shared";
import type { Context } from "hono";

import { jsonErr, jsonOk, parseIdParam, readBoundedJson } from "../lib/http.js";
import { type PushTokenAuthOk, requirePushToken, touchPushToken } from "../lib/push-token-auth.js";
import {
	channelExists,
	deleteChannelArticle,
	getChannelArticle,
	ingestChannelArticle,
	listChannelArticles,
} from "../repos/channels.js";
import type { AppEnv } from "../types.js";
import { handlePatchChannelArticle } from "./channels.js";

const MAX_BODY_BYTES = 1_048_576;

async function requireChannelToken(
	c: Context<AppEnv>,
	scope: "articles:read" | "articles:write" | "articles:update" | "articles:delete",
): Promise<(PushTokenAuthOk & { channelId: number }) | Response> {
	const auth = await requirePushToken(c, scope);
	if (auth instanceof Response) return auth;
	const explicitParam = c.req.query("channelId");
	if (explicitParam !== undefined) {
		const explicitId = parseIdParam(explicitParam);
		if (!explicitId) return c.json({ ok: false, error: "invalid channelId" }, 400);
		if (!tokenPermitsChannel(auth.resourceScope, explicitId)) {
			return c.json({ ok: false, error: "Channel is not permitted by this token" }, 403);
		}
		return { ...auth, channelId: explicitId };
	}
	const singleId = resolveSingleChannelId(auth.resourceScope);
	if (singleId !== null) {
		return { ...auth, channelId: singleId };
	}
	if (auth.resourceScope.channels === "all" || auth.resourceScope.channels.length > 1) {
		return c.json(
			{ ok: false, error: "channelId query parameter required for multi-channel token" },
			400,
		);
	}
	return c.json({ ok: false, error: "token not scoped to a channel" }, 403);
}

/** POST /api/v1/ingest/articles — channel key (articles:write) report ingestion. */
export async function ingestArticlesRoute(c: Context<AppEnv>) {
	const cl = c.req.header("content-length");
	if (cl && Number(cl) > MAX_BODY_BYTES) {
		return c.json({ ok: false, error: "payload too large" }, 413);
	}

	const auth = await requireChannelToken(c, "articles:write");
	if (auth instanceof Response) return auth;

	if (!(await channelExists(c.env.DB, auth.user.id, auth.channelId))) {
		return c.json({ ok: false, error: "channel not found" }, 404);
	}

	const body = await readBoundedJson(c, MAX_BODY_BYTES, "invalid JSON");
	if (!body.ok) return c.json({ ok: false, error: body.error }, body.status);

	const input = parseArticleInput(body.value);
	if (!input.ok) return c.json({ ok: false, error: input.error }, input.status);

	const result = await ingestChannelArticle(
		c.env.DB,
		auth.user.id,
		auth.channelId,
		{ keyId: auth.tokenId, label: auth.label },
		input.value,
	);
	if (result.status === "conflict") {
		return c.json({ ok: false, error: "conflicting content for external_id" }, 409);
	}
	await touchPushToken(c.env.DB, auth.tokenId);

	const browserBase =
		(c.env.ENVIRONMENT || "").toLowerCase() === "production"
			? "https://xray.hexly.ai"
			: "https://xray.dev.hexly.ai";
	return c.json(
		{
			id: result.article.id,
			channelId: auth.channelId,
			url: `${browserBase}/channels/${auth.channelId}/articles/${result.article.id}`,
			duplicate: result.status === "duplicate",
		},
		result.status === "created" ? 201 : 200,
	);
}

/** GET /api/v1/ingest/articles — channel key (articles:read) list articles in bound channel. */
export async function ingestListArticlesRoute(c: Context<AppEnv>) {
	const auth = await requireChannelToken(c, "articles:read");
	if (auth instanceof Response) return auth;
	if (!(await channelExists(c.env.DB, auth.user.id, auth.channelId))) {
		return jsonErr(c, "Not found", 404);
	}
	const query = parseArticlePageQuery(c.req.query());
	if (!query.ok) return jsonErr(c, query.error, 400);
	const data = await listChannelArticles(c.env.DB, auth.user.id, auth.channelId, query.value);
	await touchPushToken(c.env.DB, auth.tokenId);
	return jsonOk(c, data);
}

/** GET /api/v1/ingest/articles/:articleId — channel key (articles:read) fetch one article. */
export async function ingestGetArticleRoute(c: Context<AppEnv>) {
	const auth = await requireChannelToken(c, "articles:read");
	if (auth instanceof Response) return auth;
	const articleId = parseIdParam(c.req.param("articleId"));
	if (!articleId) return jsonErr(c, "invalid id", 400);
	const data = await getChannelArticle(c.env.DB, auth.user.id, auth.channelId, articleId);
	if (!data) return jsonErr(c, "Not found", 404);
	await touchPushToken(c.env.DB, auth.tokenId);
	return jsonOk(c, data);
}

/** PATCH /api/v1/ingest/articles/:articleId — channel key (articles:update) edit an article. */
export async function ingestPatchArticleRoute(c: Context<AppEnv>) {
	const auth = await requireChannelToken(c, "articles:update");
	if (auth instanceof Response) return auth;
	const articleId = parseIdParam(c.req.param("articleId"));
	if (!articleId) return jsonErr(c, "invalid id", 400);
	return handlePatchChannelArticle(c, auth.user.id, auth.channelId, articleId, () =>
		touchPushToken(c.env.DB, auth.tokenId),
	);
}

/** DELETE /api/v1/ingest/articles/:articleId — channel key (articles:delete) delete an article. */
export async function ingestDeleteArticleRoute(c: Context<AppEnv>) {
	const auth = await requireChannelToken(c, "articles:delete");
	if (auth instanceof Response) return auth;
	const articleId = parseIdParam(c.req.param("articleId"));
	if (!articleId) return jsonErr(c, "invalid id", 400);
	const ok = await deleteChannelArticle(c.env.DB, auth.user.id, auth.channelId, articleId);
	if (!ok) return jsonErr(c, "Not found", 404);
	await touchPushToken(c.env.DB, auth.tokenId);
	return jsonOk(c, { deleted: true });
}
