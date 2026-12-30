import { extractArticleLinks, type ItemPreview, type LinkPreview } from "@xray/shared";
import type { Context } from "hono";

import { jsonErr, jsonOk, parseIdParam, requireUser } from "../lib/http.js";
import { hasItemPreviewContent, resolveItemPreview } from "../lib/item-preview.js";
import { publicPreviewUrl } from "../lib/link-preview-url.js";
import { fetchLinkPreview, previewCacheKey, unavailablePreview } from "../lib/link-preview.js";
import { getChannelArticle } from "../repos/channels.js";
import { getItem, setItemPreview } from "../repos/items.js";
import type { AppEnv } from "../types.js";

async function cachedPreview<T>(
	c: Context<AppEnv>,
	userId: string,
	cacheSubject: string,
	resolve: () => Promise<{ value: T; maxAge: number }>,
): Promise<Response> {
	const key = await previewCacheKey(userId, cacheSubject);
	let cached: Response | undefined;
	try {
		cached = await caches.default.match(key);
	} catch {
		/* Cache failure must not block reading. */
	}
	if (cached) return jsonOk(c, await cached.json<T>());

	const { value, maxAge } = await resolve();
	try {
		c.executionCtx.waitUntil(
			caches.default
				.put(
					key,
					new Response(JSON.stringify(value), {
						headers: {
							"Content-Type": "application/json",
							"Cache-Control": `public, max-age=${maxAge}`,
						},
					}),
				)
				.catch(() => {}),
		);
	} catch {
		/* Unit tests without executionCtx skip background cache write. */
	}
	return jsonOk(c, value);
}

export async function articleLinkPreviewRoute(c: Context<AppEnv>): Promise<Response> {
	const user = requireUser(c);
	if (user instanceof Response) return user;
	c.header("Cache-Control", "private, no-store");
	const channelId = parseIdParam(c.req.param("id"));
	const articleId = parseIdParam(c.req.param("articleId"));
	if (!channelId || !articleId) return jsonErr(c, "invalid id", 400);
	const article = await getChannelArticle(c.env.DB, user.id, channelId, articleId);
	if (!article) return jsonErr(c, "Not found", 404);
	const raw = c.req.query("url");
	if (!raw || raw.length > 4096 || !URL.canParse(raw)) return jsonErr(c, "invalid url", 400);
	const normalized = new URL(raw);
	normalized.hash = "";
	if (!extractArticleLinks(article.markdown).some((link) => link.url === normalized.href))
		return jsonErr(c, "URL is not an article link", 400);
	const url = publicPreviewUrl(normalized.href);
	if (!url) return jsonOk(c, unavailablePreview(normalized.href));
	return cachedPreview<LinkPreview>(c, user.id, normalized.href, async () => ({
		value: await fetchLinkPreview(normalized.href, c.env),
		maxAge: 900,
	}));
}

export async function itemLinkPreviewRoute(c: Context<AppEnv>): Promise<Response> {
	const user = requireUser(c);
	if (user instanceof Response) return user;
	c.header("Cache-Control", "private, no-store");
	const watchlistId = parseIdParam(c.req.param("id"));
	const itemId = parseIdParam(c.req.param("itemId"));
	if (!watchlistId || !itemId) return jsonErr(c, "invalid id", 400);
	const item = await getItem(c.env.DB, user.id, itemId, { watchlistId });
	if (!item) return jsonErr(c, "Not found", 404);
	if (item.preview && hasItemPreviewContent(item.preview)) {
		return jsonOk(c, item.preview);
	}
	return cachedPreview<ItemPreview>(c, user.id, `item:${item.id}`, async () => {
		const preview = await resolveItemPreview(item, c.env);
		const hasContent = hasItemPreviewContent(preview);
		if (hasContent) {
			await setItemPreview(c.env.DB, user.id, item.id, preview).catch(() => {});
		}
		return { value: preview, maxAge: hasContent ? 3600 : 600 };
	});
}
