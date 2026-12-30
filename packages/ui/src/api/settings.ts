import type { SettingsDto, SettingsPatchInput, SettingsPatchResult } from "@xray/shared";

import { apiGet, apiPatch } from "./client";

export type { SettingsDto, SettingsPatchInput, SettingsPatchResult };

export function fetchSettings() {
	return apiGet<SettingsDto>("/api/settings");
}

export function patchSettings(input: SettingsPatchInput) {
	return apiPatch<SettingsPatchResult>("/api/settings", input);
}
