import type { ItemPreview } from "@xray/shared";

import { apiGet } from "./client";

const MAX_CONCURRENT = 3;
const cache = new Map<string, ItemPreview>();
const inflight = new Map<string, Promise<ItemPreview | null>>();

type QueueEntry = {
	key: string;
	watchlistId: number;
	itemId: number;
	resolve: (value: ItemPreview | null) => void;
};

const queue: QueueEntry[] = [];
let activeCount = 0;

function cacheKey(watchlistId: number, itemId: number): string {
	return `${watchlistId}/${itemId}`;
}

function drain(): void {
	while (activeCount < MAX_CONCURRENT && queue.length > 0) {
		const entry = queue.shift();
		if (!entry) break;
		activeCount++;
		void (async () => {
			try {
				const preview = await apiGet<ItemPreview>(
					`/api/watchlists/${entry.watchlistId}/items/${entry.itemId}/preview`,
				);
				cache.set(entry.key, preview);
				entry.resolve(preview);
			} catch {
				entry.resolve(null);
			} finally {
				inflight.delete(entry.key);
				activeCount--;
				drain();
			}
		})();
	}
}

/** Concurrency-bounded client loader for watchlist item rich previews (mirrors article-links-vm). */
export function requestItemPreview(
	watchlistId: number,
	itemId: number,
): Promise<ItemPreview | null> {
	const key = cacheKey(watchlistId, itemId);
	const hit = cache.get(key);
	if (hit) return Promise.resolve(hit);
	const existing = inflight.get(key);
	if (existing) return existing;

	const promise = new Promise<ItemPreview | null>((resolve) => {
		queue.push({ key, watchlistId, itemId, resolve });
		drain();
	});
	inflight.set(key, promise);
	return promise;
}

export function clearItemPreviewCache(): void {
	cache.clear();
	inflight.clear();
	queue.length = 0;
	activeCount = 0;
}
