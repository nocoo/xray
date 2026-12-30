import type { ItemPreview } from "@xray/shared";
import { type Ref, type RefObject, useCallback, useEffect, useState } from "react";

import { requestItemPreview } from "@/api/item-preview";
import { hasItemPreviewData } from "@/components/link-preview-card";

export function useMergedRef<T>(
	localRef: { current: T | null },
	externalRef?: Ref<T>,
): (el: T | null) => void {
	return useCallback(
		(el: T | null) => {
			localRef.current = el;
			if (typeof externalRef === "function") externalRef(el);
			else if (externalRef && "current" in externalRef) {
				(externalRef as { current: T | null }).current = el;
			}
		},
		[localRef, externalRef],
	);
}

/** Lazy-loads a watchlist item preview once visible (shared strictly by TweetCard & CustomItemCard). */
export function useItemPreview({
	initialPreview,
	watchlistId,
	itemId,
	enabled,
	targetRef,
	onPreviewLoaded,
}: {
	initialPreview?: ItemPreview | null;
	watchlistId?: number;
	itemId?: number;
	enabled: boolean;
	targetRef: RefObject<HTMLElement | null>;
	onPreviewLoaded?: (preview: ItemPreview) => void;
}): ItemPreview | null {
	const [loadedPreview, setLoadedPreview] = useState<ItemPreview | null>(initialPreview ?? null);

	useEffect(() => {
		setLoadedPreview(initialPreview ?? null);
	}, [initialPreview]);

	const shouldFetch = enabled && watchlistId != null && itemId != null && !loadedPreview;

	useEffect(() => {
		if (!shouldFetch || watchlistId == null || itemId == null) return;
		let cancelled = false;
		const trigger = () => {
			void requestItemPreview(watchlistId, itemId).then((resolved) => {
				if (cancelled || !resolved) return;
				setLoadedPreview(resolved);
				if (hasItemPreviewData(resolved)) onPreviewLoaded?.(resolved);
			});
		};
		if (typeof IntersectionObserver === "undefined") {
			trigger();
			return () => {
				cancelled = true;
			};
		}
		const el = targetRef.current;
		if (!el) return;
		const io = new IntersectionObserver(
			(entries) => {
				if (entries.some((entry) => entry.isIntersecting)) {
					io.disconnect();
					trigger();
				}
			},
			{ rootMargin: "200px 0px" },
		);
		io.observe(el);
		return () => {
			cancelled = true;
			io.disconnect();
		};
	}, [shouldFetch, watchlistId, itemId, targetRef, onPreviewLoaded]);

	return loadedPreview;
}
