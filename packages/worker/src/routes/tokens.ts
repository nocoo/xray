import { parseTokenInput } from "@xray/shared";
import type { Context } from "hono";

import { jsonErr, jsonOk, parseIdParam, readJson, requireUser } from "../lib/http.js";
import { mintPushToken } from "../lib/push-token-crypto.js";
import { createToken, listManagedTokens, revokeToken, updateToken } from "../repos/tokens.js";
import type { AppEnv } from "../types.js";

export async function listManagedTokensRoute(c: Context<AppEnv>) {
	const user = requireUser(c);
	if (user instanceof Response) return user;
	return jsonOk(c, await listManagedTokens(c.env.DB, user.id));
}

export async function createTokenRoute(c: Context<AppEnv>) {
	c.header("Cache-Control", "no-store");
	const user = requireUser(c);
	if (user instanceof Response) return user;
	const ct = c.req.header("content-type") || "";
	if (!ct.includes("application/json")) {
		return jsonErr(c, "Content-Type must be application/json", 400);
	}
	const input = parseTokenInput(await readJson(c));
	if (!input.ok) return jsonErr(c, input.error, 400);
	const minted = await mintPushToken();
	const created = await createToken(c.env.DB, user.id, input.value, minted);
	if (!created) return jsonErr(c, "Invalid or unowned resources", 400);
	return jsonOk(c, { ...created, token: minted.plaintext }, 201);
}

export async function patchTokenRoute(c: Context<AppEnv>) {
	const user = requireUser(c);
	if (user instanceof Response) return user;
	const id = parseIdParam(c.req.param("id"));
	if (!id) return jsonErr(c, "invalid id", 400);
	const input = parseTokenInput(await readJson(c));
	if (!input.ok) return jsonErr(c, input.error, 400);
	if (!(await updateToken(c.env.DB, user.id, id, input.value))) {
		return jsonErr(c, "Token or selected resources not found", 404);
	}
	return jsonOk(c, { updated: true });
}

export async function revokeTokenRoute(c: Context<AppEnv>) {
	const user = requireUser(c);
	if (user instanceof Response) return user;
	const id = parseIdParam(c.req.param("id"));
	if (!id) return jsonErr(c, "invalid id", 400);
	if (!(await revokeToken(c.env.DB, user.id, id))) return jsonErr(c, "Not found", 404);
	return jsonOk(c, { revoked: true });
}
