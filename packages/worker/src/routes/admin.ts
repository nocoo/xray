import type { AdminTokenScope } from "@xray/shared";
import type { Context } from "hono";

import { requirePushToken, touchPushToken } from "../lib/push-token-auth.js";
import type { AppEnv } from "../types.js";
import * as channels from "./channels.js";
import * as groups from "./groups.js";
import { getSettingsRoute, patchSettingsRoute } from "./settings.js";
import * as tags from "./tags.js";
import * as watchlists from "./watchlists.js";

type RouteHandler = (c: Context<AppEnv>) => Promise<Response> | Response;

function withAdminScope(scope: AdminTokenScope, handler: RouteHandler): RouteHandler {
	return async (c: Context<AppEnv>) => {
		const auth = await requirePushToken(c, scope);
		if (auth instanceof Response) return auth;
		const res = await handler(c);
		await touchPushToken(c.env.DB, auth.tokenId);
		return res;
	};
}

export const adminListWatchlistsRoute = withAdminScope(
	"watchlists:manage",
	watchlists.listWatchlistsRoute,
);
export const adminCreateWatchlistRoute = withAdminScope(
	"watchlists:manage",
	watchlists.createWatchlistRoute,
);
export const adminGetWatchlistRoute = withAdminScope(
	"watchlists:manage",
	watchlists.getWatchlistRoute,
);
export const adminPatchWatchlistRoute = withAdminScope(
	"watchlists:manage",
	watchlists.patchWatchlistRoute,
);
export const adminDeleteWatchlistRoute = withAdminScope(
	"watchlists:manage",
	watchlists.deleteWatchlistRoute,
);

export const adminListChannelsRoute = withAdminScope("channels:manage", channels.listChannelsRoute);
export const adminCreateChannelRoute = withAdminScope(
	"channels:manage",
	channels.createChannelRoute,
);
export const adminOrderChannelsRoute = withAdminScope(
	"channels:manage",
	channels.orderChannelsRoute,
);
export const adminGetChannelRoute = withAdminScope("channels:manage", channels.getChannelRoute);
export const adminPatchChannelRoute = withAdminScope("channels:manage", channels.patchChannelRoute);
export const adminDeleteChannelRoute = withAdminScope(
	"channels:manage",
	channels.deleteChannelRoute,
);
export const adminPutChannelTagsRoute = withAdminScope("channels:manage", tags.putChannelTagsRoute);

export const adminListGroupsRoute = withAdminScope("groups:manage", groups.listGroupsRoute);
export const adminCreateGroupRoute = withAdminScope("groups:manage", groups.createGroupRoute);
export const adminGetGroupRoute = withAdminScope("groups:manage", groups.getGroupRoute);
export const adminPatchGroupRoute = withAdminScope("groups:manage", groups.patchGroupRoute);
export const adminDeleteGroupRoute = withAdminScope("groups:manage", groups.deleteGroupRoute);
export const adminListGroupMembersRoute = withAdminScope(
	"groups:manage",
	groups.listGroupMembersRoute,
);
export const adminAddGroupMemberRoute = withAdminScope("groups:manage", groups.addGroupMemberRoute);
export const adminBulkImportGroupMembersRoute = withAdminScope(
	"groups:manage",
	groups.bulkImportGroupMembersRoute,
);
export const adminCopyGroupToWatchlistRoute = withAdminScope(
	"groups:manage",
	groups.copyGroupToWatchlistRoute,
);
export const adminDeleteGroupMemberRoute = withAdminScope(
	"groups:manage",
	groups.deleteGroupMemberRoute,
);

export const adminListTagsRoute = withAdminScope("tags:manage", watchlists.listTagsRoute);
export const adminCreateTagRoute = withAdminScope("tags:manage", watchlists.createTagRoute);
export const adminPatchTagRoute = withAdminScope("tags:manage", tags.patchTagRoute);
export const adminDeleteTagRoute = withAdminScope("tags:manage", tags.deleteTagRoute);

export const adminGetSettingsRoute = withAdminScope("settings:manage", getSettingsRoute);
export const adminPatchSettingsRoute = withAdminScope("settings:manage", patchSettingsRoute);
