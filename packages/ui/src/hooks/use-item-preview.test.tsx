import { afterEach, describe, expect, test, vi } from "bun:test";

import { act, cleanup, render, screen } from "@testing-library/react";
import type { ItemPreview } from "@xray/shared";
import { useRef } from "react";

import * as previewApi from "@/api/item-preview";

import { useItemPreview, useMergedRef } from "./use-item-preview";

const samplePreview: ItemPreview = {
	kind: "link",
	url: "https://example.com/post",
	title: "Example Post",
	description: "Preview description",
	imageUrl: null,
	siteName: "example.com",
};

const emptyPreview: ItemPreview = {
	kind: "link",
	url: "https://example.com/empty",
	title: null,
	description: null,
	imageUrl: null,
	siteName: null,
};

const originalIO = globalThis.IntersectionObserver;

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
	globalThis.IntersectionObserver = originalIO;
});

function Harness({
	initialPreview,
	watchlistId,
	itemId,
	enabled,
	onPreviewLoaded,
	externalRef,
}: {
	initialPreview?: ItemPreview | null;
	watchlistId?: number;
	itemId?: number;
	enabled: boolean;
	onPreviewLoaded?: (preview: ItemPreview) => void;
	externalRef?: React.Ref<HTMLDivElement>;
}) {
	const localRef = useRef<HTMLDivElement | null>(null);
	const merged = useMergedRef(localRef, externalRef);
	const preview = useItemPreview({
		initialPreview,
		watchlistId,
		itemId,
		enabled,
		targetRef: localRef,
		onPreviewLoaded,
	});
	return (
		<div ref={merged} data-testid="card">
			{preview?.title ?? (preview ? "empty-preview" : "none")}
		</div>
	);
}

describe("useItemPreview & useMergedRef", () => {
	test("loads on intersection, notifies VM on rich preview, and resets when initialPreview changes", async () => {
		let observerCallback: ((entries: IntersectionObserverEntry[]) => void) | null = null;
		const disconnect = vi.fn();
		const observe = vi.fn();
		globalThis.IntersectionObserver = class {
			constructor(cb: (entries: IntersectionObserverEntry[]) => void) {
				observerCallback = cb;
			}
			observe = observe;
			disconnect = disconnect;
			unobserve() {}
			takeRecords() {
				return [];
			}
			root = null;
			rootMargin = "";
			thresholds = [];
		} as unknown as typeof IntersectionObserver;

		const spy = vi.spyOn(previewApi, "requestItemPreview").mockResolvedValue(samplePreview);
		const onLoaded = vi.fn();
		const extRef = { current: null as HTMLDivElement | null };

		const { rerender } = render(
			<Harness
				watchlistId={1}
				itemId={10}
				enabled
				onPreviewLoaded={onLoaded}
				externalRef={extRef}
			/>,
		);
		expect(extRef.current).toBe(screen.getByTestId("card"));
		expect(observe).toHaveBeenCalledTimes(1);
		expect(spy).not.toHaveBeenCalled();

		await act(async () => {
			observerCallback?.([{ isIntersecting: true } as IntersectionObserverEntry]);
		});

		expect(disconnect).toHaveBeenCalled();
		expect(spy).toHaveBeenCalledWith(1, 10);
		expect(screen.getByTestId("card").textContent).toBe("Example Post");
		expect(onLoaded).toHaveBeenCalledWith(samplePreview);

		// Resetting initialPreview prop updates returned preview immediately
		rerender(
			<Harness
				initialPreview={{ ...samplePreview, title: "Updated Initial" }}
				watchlistId={1}
				itemId={10}
				enabled
				onPreviewLoaded={onLoaded}
			/>,
		);
		expect(screen.getByTestId("card").textContent).toBe("Updated Initial");
	});

	test("falls back without IntersectionObserver, skips VM callback on empty preview, and ignores late unmount resolution", async () => {
		// @ts-expect-error simulate environment without IntersectionObserver
		globalThis.IntersectionObserver = undefined;

		let resolveLate!: (p: ItemPreview | null) => void;
		const latePromise = new Promise<ItemPreview | null>((r) => {
			resolveLate = r;
		});
		const spy = vi
			.spyOn(previewApi, "requestItemPreview")
			.mockResolvedValueOnce(emptyPreview)
			.mockReturnValueOnce(latePromise);
		const onLoaded = vi.fn();
		const fnRef = vi.fn();

		const { unmount } = render(
			<Harness
				watchlistId={2}
				itemId={20}
				enabled
				onPreviewLoaded={onLoaded}
				externalRef={fnRef}
			/>,
		);
		await act(async () => {
			await Promise.resolve();
		});
		expect(fnRef).toHaveBeenCalled();
		expect(screen.getByTestId("card").textContent).toBe("empty-preview");
		expect(onLoaded).not.toHaveBeenCalled();
		unmount();

		// Late completion after unmount must not call onPreviewLoaded
		const r2 = render(<Harness watchlistId={2} itemId={21} enabled onPreviewLoaded={onLoaded} />);
		expect(spy).toHaveBeenCalledWith(2, 21);
		r2.unmount();
		await act(async () => {
			resolveLate(samplePreview);
			await Promise.resolve();
		});
		expect(onLoaded).not.toHaveBeenCalled();
	});
});
