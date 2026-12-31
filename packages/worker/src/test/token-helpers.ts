import {
	ADMIN_TOKEN_SCOPES,
	CHANNEL_TOKEN_SCOPES,
	type ManagedToken,
	type TokenGroup,
	type TokenResourceScope,
	type TokenScope,
	WATCHLIST_TOKEN_SCOPES,
} from "@xray/shared";

import { mintPushToken } from "../lib/push-token-crypto.js";
import { createToken } from "../repos/tokens.js";

export async function mintTestToken(
	db: D1Database,
	userId: string,
	opts: {
		label?: string;
		group: TokenGroup;
		scopes: TokenScope[];
		resourceScope: TokenResourceScope;
	},
): Promise<{ token: string; meta: ManagedToken }> {
	const minted = await mintPushToken();
	const meta = await createToken(
		db,
		userId,
		{
			label: opts.label ?? `${opts.group}-token`,
			group: opts.group,
			scopes: opts.scopes,
			resourceScope: opts.resourceScope,
		},
		minted,
	);
	if (!meta) throw new Error("failed to create test token");
	return { token: minted.plaintext, meta };
}

export function mintWatchlistToken(
	db: D1Database,
	userId: string,
	label = "Watchlist Agent",
	scopes: TokenScope[] = [...WATCHLIST_TOKEN_SCOPES],
	watchlists: "all" | number[] = "all",
) {
	return mintTestToken(db, userId, {
		label,
		group: "watchlist",
		scopes,
		resourceScope: { watchlists, channels: [] },
	});
}

export function mintChannelToken(
	db: D1Database,
	userId: string,
	channelId: number | number[] | "all",
	label = "Channel Agent",
	scopes: TokenScope[] = [...CHANNEL_TOKEN_SCOPES],
) {
	const channels = typeof channelId === "number" ? [channelId] : channelId;
	return mintTestToken(db, userId, {
		label,
		group: "channel",
		scopes,
		resourceScope: { watchlists: [], channels },
	});
}

export function mintQueryToken(
	db: D1Database,
	userId: string,
	resourceScope: TokenResourceScope = { watchlists: "all", channels: "all" },
	label = "Query Reader",
) {
	return mintTestToken(db, userId, {
		label,
		group: "query",
		scopes: ["query:read"],
		resourceScope,
	});
}

export function mintAdminToken(
	db: D1Database,
	userId: string,
	scopes: TokenScope[] = [...ADMIN_TOKEN_SCOPES],
	label = "Site Admin",
) {
	return mintTestToken(db, userId, {
		label,
		group: "admin",
		scopes,
		resourceScope: { watchlists: "all", channels: "all" },
	});
}
