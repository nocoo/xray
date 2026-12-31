import {
	parseTokenGroup,
	parseTokenResourceScope,
	type TokenGroup,
	type TokenResourceScope,
	type TokenScope,
} from "@xray/shared";
import type { Context } from "hono";

import { findActiveTokenByHash, touchPushToken } from "../repos/tokens.js";
import type { AppEnv, AuthUser } from "../types.js";
import { parseBearerToken, sha256Hex, timingSafeEqual } from "./push-token-crypto.js";
import { checkIngestRateLimit } from "./rate-limit.js";

export type PushTokenAuthOk = {
	ok: true;
	user: AuthUser;
	tokenId: number;
	group: TokenGroup;
	scopes: string[];
	resourceScope: TokenResourceScope;
	resourceScopeJson: string;
	label: string;
	cursorKey: string;
};

export type PushTokenAuthErr = {
	ok: false;
	status: 401 | 403 | 429;
	error: string;
};

export async function authenticatePushToken(
	c: Context<AppEnv>,
	requiredScope: TokenScope,
): Promise<PushTokenAuthOk | PushTokenAuthErr> {
	const token = parseBearerToken(c.req.header("authorization"));
	if (!token) return { ok: false, status: 401, error: "Missing Bearer token" };

	const hash = await sha256Hex(token);
	const row = await findActiveTokenByHash(c.env.DB, hash);
	if (!row || !timingSafeEqual(row.token_hash, hash)) {
		return { ok: false, status: 401, error: "Invalid token" };
	}

	let scopes: string[];
	try {
		const parsed = JSON.parse(row.scopes) as unknown;
		if (!Array.isArray(parsed)) {
			return { ok: false, status: 403, error: "Invalid token scopes" };
		}
		scopes = parsed.map(String);
	} catch {
		return { ok: false, status: 403, error: "Invalid token scopes" };
	}
	if (!scopes.includes(requiredScope)) {
		return { ok: false, status: 403, error: `Missing ${requiredScope} scope` };
	}

	let rawResourceScope: unknown;
	try {
		rawResourceScope = JSON.parse(row.resource_scope ?? "null");
	} catch {
		return { ok: false, status: 403, error: "Invalid token resource scope" };
	}
	const parsedResourceScope = parseTokenResourceScope(rawResourceScope);
	if (!parsedResourceScope.ok) {
		return { ok: false, status: 403, error: "Invalid token resource scope" };
	}

	if (requiredScope === "query:read" && !/^[a-f0-9]{64}$/.test(row.query_cursor_key ?? "")) {
		return { ok: false, status: 403, error: "Invalid query cursor key" };
	}

	const rl = await checkIngestRateLimit(c.env, `token:${row.id}`);
	if (!rl.allowed) {
		return { ok: false, status: 429, error: rl.reason || "Rate limited" };
	}

	const user: AuthUser = {
		id: row.user_id,
		email: "",
		name: null,
		image: null,
		accessIss: null,
		accessSub: null,
	};
	c.set("authUser", user);

	const parsedGroup = parseTokenGroup(row.token_group);

	return {
		ok: true,
		user,
		tokenId: row.id,
		group: parsedGroup.ok ? parsedGroup.group : "watchlist",
		scopes,
		resourceScope: parsedResourceScope.value,
		resourceScopeJson: row.resource_scope ?? "",
		label: row.label,
		cursorKey: row.query_cursor_key ?? "",
	};
}

export async function requirePushToken(
	c: Context<AppEnv>,
	requiredScope: TokenScope,
): Promise<PushTokenAuthOk | Response> {
	const auth = await authenticatePushToken(c, requiredScope);
	if (!auth.ok) return c.json({ ok: false, error: auth.error }, auth.status);
	return auth;
}

export { touchPushToken };
