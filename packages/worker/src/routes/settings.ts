import { parseSettingsPatch, type SettingsDto, type SettingsPatchResult } from "@xray/shared";
import type { Context } from "hono";

import { jsonErr, jsonOk, requireUser } from "../lib/http.js";
import { applySettingsPatch, getAiPrompts, getWindowHours } from "../repos/settings.js";
import type { AppEnv } from "../types.js";

export async function getSettingsRoute(c: Context<AppEnv>) {
	const user = requireUser(c);
	if (user instanceof Response) return user;
	const [windowHours, ai] = await Promise.all([
		getWindowHours(c.env.DB, user.id),
		getAiPrompts(c.env.DB, user.id),
	]);
	const data: SettingsDto = {
		email: user.email,
		name: user.name,
		image: user.image,
		ingest: { windowHours },
		ai,
	};
	return jsonOk(c, data);
}

export async function patchSettingsRoute(c: Context<AppEnv>) {
	const user = requireUser(c);
	if (user instanceof Response) return user;
	const raw = await c.req.json().catch(() => null);
	const parsed = parseSettingsPatch(raw);
	if (!parsed.ok) return jsonErr(c, parsed.error, 400);
	const result: SettingsPatchResult = await applySettingsPatch(c.env.DB, user.id, parsed.value);
	return jsonOk(c, result);
}
