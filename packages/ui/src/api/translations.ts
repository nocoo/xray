import type { ItemTranslationWriteInput, ItemTranslationWriteResult } from "@xray/shared";

import { apiPut } from "./client";

export function putWatchlistTranslations(
	watchlistId: number,
	items: ItemTranslationWriteInput[],
	opts?: { keepalive?: boolean; signal?: AbortSignal },
): Promise<ItemTranslationWriteResult> {
	return apiPut<ItemTranslationWriteResult>(
		`/api/watchlists/${watchlistId}/translations`,
		{ items },
		opts,
	);
}
