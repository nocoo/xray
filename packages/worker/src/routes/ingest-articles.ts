import { parseArticleInput, parseArticlePageQuery } from "@xray/shared";
import type { Context } from "hono";

import { jsonErr, jsonOk, parseIdParam, readBoundedBody } from "../lib/http.js";
import { requirePushToken, touchPushToken } from "../lib/push-token-auth.js";
import {
	channelExists,
	deleteChannelArticle,
	getChannelArticle,
	ingestChannelArticle,
	listChannelArticles,
	updateChannelArticle,
} from "../repos/channels.js";
import type { AppEnv } from "../types.js";

const MAX_BODY_BYTES = 1_048_576;

/** POST /api/v1/ingest/articles — channel key (articles:write) report ingestion. */
export async function ingestArticlesRoute(c: Context<AppEnv>) {
	const cl = c.req.header("content-length");
	if (cl && Number(cl) > MAX_BODY_BYTES) {
		return c.json({ ok: false, error: "payload too large" }, 413);
	}

	const auth = await requirePushToken(c, "articles:write");
	if (auth instanceof Response) return auth;
	if (auth.channelId == null) {
		return c.json({ ok: false, error: "token not scoped to a channel" }, 403);
	}

	const exists = await channelExists(c.env.DB, auth.user.id, auth.channelId);
	if (!exists) return c.json({ ok: false, error: "channel not found" }, 404);

	const body = await readBoundedBody(c, MAX_BODY_BYTES);
	if (!body.ok) return c.json({ ok: false, error: body.error }, body.status);

	let parsedJson: unknown;
	try {
		parsedJson = JSON.parse(body.text);
	} catch {
		return c.json({ ok: false, error: "invalid JSON" }, 400);
	}

	const input = parseArticleInput(parsedJson);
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
	const url = `${browserBase}/channels/${auth.channelId}/articles/${result.article.id}`;
	return c.json(
		{
			id: result.article.id,
			channelId: auth.channelId,
			url,
			duplicate: result.status === "duplicate",
		},
		result.status === "created" ? 201 : 200,
	);
}

/** GET /api/v1/ingest/articles — channel key (articles:read) list articles in bound channel. */
export async function ingestListArticlesRoute(c: Context<AppEnv>) {
	const auth = await requirePushToken(c, "articles:read");
	if (auth instanceof Response) return auth;
	if (auth.channelId == null) {
		return c.json({ ok: false, error: "token not scoped to a channel" }, 403);
	}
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
	const auth = await requirePushToken(c, "articles:read");
	if (auth instanceof Response) return auth;
	if (auth.channelId == null) {
		return c.json({ ok: false, error: "token not scoped to a channel" }, 403);
	}
	const articleId = parseIdParam(c.req.param("articleId"));
	if (!articleId) return jsonErr(c, "invalid id", 400);
	const data = await getChannelArticle(c.env.DB, auth.user.id, auth.channelId, articleId);
	if (!data) return jsonErr(c, "Not found", 404);
	await touchPushToken(c.env.DB, auth.tokenId);
	return jsonOk(c, data);
}

/** PATCH /api/v1/ingest/articles/:articleId — channel key (articles:update) edit an article. */
export async function ingestPatchArticleRoute(c: Context<AppEnv>) {
	const auth = await requirePushToken(c, "articles:update");
	if (auth instanceof Response) return auth;
	if (auth.channelId == null) {
		return c.json({ ok: false, error: "token not scoped to a channel" }, 403);
	}
	const articleId = parseIdParam(c.req.param("articleId"));
	if (!articleId) return jsonErr(c, "invalid id", 400);
	const body = await readBoundedBody(c, MAX_BODY_BYTES);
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
	) {
		return jsonErr(c, "invalid article fields", 400);
	}
	const existing = await getChannelArticle(c.env.DB, auth.user.id, auth.channelId, articleId);
	if (!existing) return jsonErr(c, "Not found", 404);
	const parsed = parseArticleInput({ ...raw, external_id: existing.externalId });
	if (!parsed.ok) return jsonErr(c, parsed.error, parsed.status);
	const updated = await updateChannelArticle(
		c.env.DB,
		auth.user.id,
		auth.channelId,
		articleId,
		parsed.value,
	);
	if (!updated) return jsonErr(c, "Not found", 404);
	await touchPushToken(c.env.DB, auth.tokenId);
	return jsonOk(c, updated);
}

/** DELETE /api/v1/ingest/articles/:articleId — channel key (articles:delete) delete an article. */
export async function ingestDeleteArticleRoute(c: Context<AppEnv>) {
	const auth = await requirePushToken(c, "articles:delete");
	if (auth instanceof Response) return auth;
	if (auth.channelId == null) {
		return c.json({ ok: false, error: "token not scoped to a channel" }, 403);
	}
	const articleId = parseIdParam(c.req.param("articleId"));
	if (!articleId) return jsonErr(c, "invalid id", 400);
	const ok = await deleteChannelArticle(c.env.DB, auth.user.id, auth.channelId, articleId);
	if (!ok) return jsonErr(c, "Not found", 404);
	await touchPushToken(c.env.DB, auth.tokenId);
	return jsonOk(c, { deleted: true });
}
