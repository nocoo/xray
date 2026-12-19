import { apiPath } from "@/lib/environment";

import { apiGet } from "./client";

const TWIMG_HOSTS = new Set(["video.twimg.com", "pbs.twimg.com", "abs.twimg.com"]);
const xVideoCache = new Map<string, string>();

/** Route Twitter CDN media through worker proxy (Referer hotlink protection). */
export function proxyMediaUrl(url: string): string {
	try {
		const parsed = new URL(url);
		if (parsed.protocol === "https:" && TWIMG_HOSTS.has(parsed.hostname.toLowerCase())) {
			return apiPath(`/api/media/proxy?url=${encodeURIComponent(url)}`);
		}
	} catch {
		return url;
	}
	return url;
}

/** Resolve a preview-only X video URL on demand and cache resolved hits in memory. */
export async function resolveXVideo(
	params: { tweetId: string; mediaIndex?: number; poster?: string },
	signal?: AbortSignal,
): Promise<string | null> {
	const mediaIndex = params.mediaIndex ?? 0;
	const cacheKey = `${params.tweetId}:${mediaIndex}:${params.poster ?? ""}`;
	const cached = xVideoCache.get(cacheKey);
	if (cached) return cached;

	const query = new URLSearchParams({ tweetId: params.tweetId });
	if (mediaIndex > 0) query.set("mediaIndex", String(mediaIndex));
	if (params.poster) query.set("poster", params.poster);

	try {
		const res = await apiGet<{ videoUrl: string | null }>(
			`/api/media/x-video?${query.toString()}`,
			signal,
		);
		if (!res.videoUrl) return null;
		const proxied = proxyMediaUrl(res.videoUrl);
		xVideoCache.set(cacheKey, proxied);
		return proxied;
	} catch {
		return null;
	}
}

export function clearXVideoCache(): void {
	xVideoCache.clear();
}
