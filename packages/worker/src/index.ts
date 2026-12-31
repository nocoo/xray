import { Hono } from "hono";

import { assertBootEnv } from "./lib/env.js";
import { classifyHost } from "./lib/hosts.js";
import { accessAuth } from "./middleware/access-auth.js";
import { observability } from "./middleware/observability.js";
import { originCheck } from "./middleware/origin-check.js";
import * as admin from "./routes/admin.js";
import * as channels from "./routes/channels.js";
import { getDashboardRoute } from "./routes/dashboard.js";
import * as groups from "./routes/groups.js";
import {
	ingestArticlesRoute,
	ingestDeleteArticleRoute,
	ingestGetArticleRoute,
	ingestListArticlesRoute,
	ingestPatchArticleRoute,
} from "./routes/ingest-articles.js";
import { ingestGraphRoute } from "./routes/ingest-graph.js";
import { listWatchlistIngestLogsRoute } from "./routes/ingest-logs.js";
import { ingestPushRoute } from "./routes/ingest-push.js";
import * as ingestWatchlists from "./routes/ingest-watchlists.js";
import { putWatchlistTranslationsRoute } from "./routes/item-translations.js";
import { deleteItemRoute, listItemsRoute } from "./routes/items.js";
import { articleLinkPreviewRoute, itemLinkPreviewRoute } from "./routes/link-preview.js";
import { liveRoute } from "./routes/live.js";
import { meRoute } from "./routes/me.js";
import { mediaProxyRoute, resolveXAvatarRoute, resolveXVideoRoute } from "./routes/media-proxy.js";
import { queryRoute } from "./routes/query.js";
import { getSettingsRoute, patchSettingsRoute } from "./routes/settings.js";
import * as tags from "./routes/tags.js";
import * as tokens from "./routes/tokens.js";
import * as watchlists from "./routes/watchlists.js";
import * as zheto from "./routes/zheto.js";
import type { AppEnv } from "./types.js";

const app = new Hono<AppEnv>();

app.use("*", observability);

app.use("*", async (c, next) => {
	try {
		assertBootEnv(c.env);
	} catch (e) {
		return c.json({ error: e instanceof Error ? e.message : String(e) }, 500);
	}
	return next();
});

app.get("/api/live", (c) => {
	if (classifyHost(c.req.header("host") || "") === "unknown") {
		return c.json({ error: "Unknown host" }, 404);
	}
	return liveRoute(c);
});

app.use("*", async (c, next) => {
	if (c.req.path.startsWith("/api/")) return next();
	const kind = classifyHost(c.req.header("host") || "");
	return kind === "ingest" || kind === "unknown" ? c.json({ error: "Not found" }, 404) : next();
});

app.use("/api/*", accessAuth);
app.use("/api/*", originCheck);

app.get("/api/me", meRoute);
app.get("/api/media/proxy", mediaProxyRoute);
app.get("/api/media/x-avatar", resolveXAvatarRoute);
app.get("/api/media/x-video", resolveXVideoRoute);

app.get("/api/watchlists", watchlists.listWatchlistsRoute);
app.post("/api/watchlists", watchlists.createWatchlistRoute);
app.get("/api/watchlists/:id", watchlists.getWatchlistRoute);
app.patch("/api/watchlists/:id", watchlists.patchWatchlistRoute);
app.delete("/api/watchlists/:id", watchlists.deleteWatchlistRoute);
app.get("/api/watchlists/:id/members", watchlists.listMembersRoute);
app.post("/api/watchlists/:id/members", watchlists.addMemberRoute);
app.patch("/api/watchlists/:id/members/:memberId", watchlists.patchMemberRoute);
app.delete("/api/watchlists/:id/members/:memberId", watchlists.deleteMemberRoute);
app.get("/api/watchlists/:id/items", listItemsRoute);
app.put("/api/watchlists/:id/translations", putWatchlistTranslationsRoute);
app.get("/api/watchlists/:id/items/:itemId/preview", itemLinkPreviewRoute);
app.get("/api/watchlists/:id/ingest-logs", listWatchlistIngestLogsRoute);
app.delete("/api/items/:itemId", deleteItemRoute);

app.get("/api/tags", watchlists.listTagsRoute);
app.post("/api/tags", watchlists.createTagRoute);
app.patch("/api/tags/:id", tags.patchTagRoute);
app.delete("/api/tags/:id", tags.deleteTagRoute);
app.put("/api/channels/:id/tags", tags.putChannelTagsRoute);
app.put("/api/tokens/:id/tags", tags.putTokenTagsRoute);
app.put("/api/channels/:id/articles/read", channels.markChannelArticlesReadRoute);
app.put("/api/channels/:id/articles/:articleId/read", channels.markChannelArticlesReadRoute);
app.patch("/api/channels/:id/articles/:articleId", channels.patchChannelArticleRoute);
app.delete("/api/channels/:id/articles/:articleId", channels.deleteChannelArticleRoute);

app.get("/api/groups", groups.listGroupsRoute);
app.post("/api/groups", groups.createGroupRoute);
app.get("/api/groups/:id", groups.getGroupRoute);
app.patch("/api/groups/:id", groups.patchGroupRoute);
app.delete("/api/groups/:id", groups.deleteGroupRoute);
app.get("/api/groups/:id/members", groups.listGroupMembersRoute);
app.post("/api/groups/:id/members", groups.addGroupMemberRoute);
app.post("/api/groups/:id/members/import", groups.bulkImportGroupMembersRoute);
app.post("/api/groups/:id/copy-to-watchlist", groups.copyGroupToWatchlistRoute);
app.delete("/api/groups/:id/members/:memberId", groups.deleteGroupMemberRoute);

app.get("/api/settings", getSettingsRoute);
app.patch("/api/settings", patchSettingsRoute);

app.get("/api/dashboard", getDashboardRoute);

app.get("/api/integrations/zheto", zheto.getZhetoSettingsRoute);
app.put("/api/integrations/zheto", zheto.putZhetoSettingsRoute);
app.post("/api/integrations/zheto/save", zheto.zhetoSaveRoute);

app.get("/api/tokens", tokens.listManagedTokensRoute);
app.post("/api/tokens", tokens.createTokenRoute);
app.patch("/api/tokens/:id", tokens.patchTokenRoute);
app.delete("/api/tokens/:id", tokens.revokeTokenRoute);

app.get("/api/channels", channels.listChannelsRoute);
app.post("/api/channels", channels.createChannelRoute);
app.put("/api/channels/order", channels.orderChannelsRoute);
app.get("/api/channels/:id", channels.getChannelRoute);
app.delete("/api/channels/:id", channels.deleteChannelRoute);
app.patch("/api/channels/:id", channels.patchChannelRoute);
app.get("/api/channels/:id/articles", channels.listChannelArticlesRoute);
app.get("/api/channels/:id/articles/:articleId", channels.getChannelArticleRoute);
app.get("/api/channels/:id/articles/:articleId/link-preview", articleLinkPreviewRoute);

app.get("/api/v1/ingest/graph", ingestGraphRoute);
app.post("/api/v1/ingest/push", ingestPushRoute);
app.get("/api/v1/ingest/watchlists/:id/items", ingestWatchlists.ingestListItemsRoute);
app.get("/api/v1/ingest/watchlists/:id/items/:itemId", ingestWatchlists.ingestGetItemRoute);
app.patch("/api/v1/ingest/watchlists/:id/items/:itemId", ingestWatchlists.ingestPatchItemRoute);
app.delete("/api/v1/ingest/watchlists/:id/items/:itemId", ingestWatchlists.ingestDeleteItemRoute);
app.get("/api/v1/ingest/watchlists/:id/members", ingestWatchlists.ingestListMembersRoute);
app.post("/api/v1/ingest/watchlists/:id/members", ingestWatchlists.ingestAddMemberRoute);
app.patch(
	"/api/v1/ingest/watchlists/:id/members/:memberId",
	ingestWatchlists.ingestPatchMemberRoute,
);
app.delete(
	"/api/v1/ingest/watchlists/:id/members/:memberId",
	ingestWatchlists.ingestDeleteMemberRoute,
);
app.get("/api/v1/ingest/articles", ingestListArticlesRoute);
app.post("/api/v1/ingest/articles", ingestArticlesRoute);
app.get("/api/v1/ingest/articles/:articleId", ingestGetArticleRoute);
app.patch("/api/v1/ingest/articles/:articleId", ingestPatchArticleRoute);
app.delete("/api/v1/ingest/articles/:articleId", ingestDeleteArticleRoute);
app.get("/api/v1/query", queryRoute);
app.get("/api/v1/query/sources", queryRoute);

app.get("/api/v1/admin/watchlists", admin.adminListWatchlistsRoute);
app.post("/api/v1/admin/watchlists", admin.adminCreateWatchlistRoute);
app.get("/api/v1/admin/watchlists/:id", admin.adminGetWatchlistRoute);
app.patch("/api/v1/admin/watchlists/:id", admin.adminPatchWatchlistRoute);
app.delete("/api/v1/admin/watchlists/:id", admin.adminDeleteWatchlistRoute);
app.get("/api/v1/admin/channels", admin.adminListChannelsRoute);
app.post("/api/v1/admin/channels", admin.adminCreateChannelRoute);
app.put("/api/v1/admin/channels/order", admin.adminOrderChannelsRoute);
app.get("/api/v1/admin/channels/:id", admin.adminGetChannelRoute);
app.patch("/api/v1/admin/channels/:id", admin.adminPatchChannelRoute);
app.delete("/api/v1/admin/channels/:id", admin.adminDeleteChannelRoute);
app.put("/api/v1/admin/channels/:id/tags", admin.adminPutChannelTagsRoute);
app.get("/api/v1/admin/groups", admin.adminListGroupsRoute);
app.post("/api/v1/admin/groups", admin.adminCreateGroupRoute);
app.get("/api/v1/admin/groups/:id", admin.adminGetGroupRoute);
app.patch("/api/v1/admin/groups/:id", admin.adminPatchGroupRoute);
app.delete("/api/v1/admin/groups/:id", admin.adminDeleteGroupRoute);
app.get("/api/v1/admin/groups/:id/members", admin.adminListGroupMembersRoute);
app.post("/api/v1/admin/groups/:id/members", admin.adminAddGroupMemberRoute);
app.post("/api/v1/admin/groups/:id/members/import", admin.adminBulkImportGroupMembersRoute);
app.post("/api/v1/admin/groups/:id/copy-to-watchlist", admin.adminCopyGroupToWatchlistRoute);
app.delete("/api/v1/admin/groups/:id/members/:memberId", admin.adminDeleteGroupMemberRoute);
app.get("/api/v1/admin/tags", admin.adminListTagsRoute);
app.post("/api/v1/admin/tags", admin.adminCreateTagRoute);
app.patch("/api/v1/admin/tags/:id", admin.adminPatchTagRoute);
app.delete("/api/v1/admin/tags/:id", admin.adminDeleteTagRoute);
app.get("/api/v1/admin/settings", admin.adminGetSettingsRoute);
app.patch("/api/v1/admin/settings", admin.adminPatchSettingsRoute);

app.all("/api/*", (c) => c.json({ error: "Not found" }, 404));

app.all("*", async (c) => {
	const kind = classifyHost(c.req.header("host") || "");
	if (kind === "ingest" || kind === "unknown") return c.json({ error: "Not found" }, 404);
	const assets = c.env.ASSETS;
	if (!assets) return c.text("xray worker ok (no ASSETS binding)", 200);
	const res = await assets.fetch(c.req.raw);
	if (res.status === 404 && c.req.method === "GET") {
		const accept = c.req.header("accept") || "";
		if (accept.includes("text/html") || accept === "" || accept.includes("*/*")) {
			const indexRes = await assets.fetch(
				new Request(new URL("/index.html", c.req.url).toString(), c.req.raw),
			);
			if (indexRes.ok) return indexRes;
		}
	}
	return res;
});

export default app;
