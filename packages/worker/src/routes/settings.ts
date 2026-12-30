import { parseSettingsPatch, type SettingsDto, type SettingsPatchResult } from "@xray/shared";
import type { Context } from "hono";

import { jsonErr, jsonOk, readJson, requireUser } from "../lib/http.js";
import { applySettingsPatch, getUserSettings } from "../repos/settings.js";
import type { AppEnv } from "../types.js";

export async function getSettingsRoute(c: Context<AppEnv>) {
	const user = requireUser(c);
	if (user instanceof Response) return user;
	const settings = await getUserSettings(c.env.DB, user.id);
	const data: SettingsDto = {
		email: user.email,
		name: user.name,
		image: user.image,
		...settings,
	};
	return jsonOk(c, data);
}

export async function patchSettingsRoute(c: Context<AppEnv>) {
	const user = requireUser(c);
	if (user instanceof Response) return user;
	const parsed = parseSettingsPatch(await readJson(c));
	if (!parsed.ok) return jsonErr(c, parsed.error, 400);
	const result: SettingsPatchResult = await applySettingsPatch(c.env.DB, user.id, parsed.value);
	return jsonOk(c, result);
}
