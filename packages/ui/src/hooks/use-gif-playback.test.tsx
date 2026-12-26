import { afterEach, beforeEach, describe, expect, test, vi } from "bun:test";

import { act, render } from "@testing-library/react";

import { useGifPlayback } from "./use-gif-playback";

function GifHarness({ url, failed = false }: { url: string | null; failed?: boolean }) {
	const ref = useGifPlayback(url, failed);
	return <video ref={ref} data-testid="gif" />;
}

describe("useGifPlayback", () => {
	let ioCallback: ((entries: Array<{ isIntersecting: boolean }>) => void) | null = null;
	let reducedMatches = false;
	let reducedListener: (() => void) | null = null;
	const origIO = globalThis.IntersectionObserver;
	const origMatchMedia = window.matchMedia;

	beforeEach(() => {
		ioCallback = null;
		reducedMatches = false;
		reducedListener = null;
		globalThis.IntersectionObserver = class {
			constructor(cb: (entries: Array<{ isIntersecting: boolean }>) => void) {
				ioCallback = cb;
			}
			observe() {}
			disconnect() {}
			unobserve() {}
		} as unknown as typeof IntersectionObserver;
		window.matchMedia = vi.fn().mockImplementation(() => ({
			get matches() {
				return reducedMatches;
			},
			addEventListener: (_event: string, fn: () => void) => {
				reducedListener = fn;
			},
			removeEventListener: vi.fn(),
		})) as unknown as typeof window.matchMedia;
	});

	afterEach(() => {
		globalThis.IntersectionObserver = origIO;
		window.matchMedia = origMatchMedia;
		Object.defineProperty(document, "visibilityState", {
			configurable: true,
			value: "visible",
		});
	});

	test("loads and plays only while visible, pausing offscreen, hidden, or reduced-motion", () => {
		const { getByTestId, unmount } = render(<GifHarness url="https://example.com/a.mp4" />);
		const video = getByTestId("gif") as HTMLVideoElement;
		const play = vi.spyOn(video, "play").mockResolvedValue(undefined);
		const pause = vi.spyOn(video, "pause").mockImplementation(() => {});

		expect(video.getAttribute("src")).toBeNull();
		act(() => ioCallback?.([{ isIntersecting: true }]));
		expect(video.getAttribute("src")).toBe("https://example.com/a.mp4");
		expect(play).toHaveBeenCalledTimes(1);

		act(() => ioCallback?.([{ isIntersecting: false }]));
		expect(pause).toHaveBeenCalled();

		act(() => ioCallback?.([{ isIntersecting: true }]));
		expect(play).toHaveBeenCalledTimes(2);

		Object.defineProperty(document, "visibilityState", {
			configurable: true,
			value: "hidden",
		});
		act(() => {
			document.dispatchEvent(new Event("visibilitychange"));
		});
		expect(pause).toHaveBeenCalledTimes(2);

		Object.defineProperty(document, "visibilityState", {
			configurable: true,
			value: "visible",
		});
		reducedMatches = true;
		act(() => {
			reducedListener?.();
		});
		expect(pause).toHaveBeenCalledTimes(3);

		unmount();
	});

	test("skips observer when url is null or failed", () => {
		render(<GifHarness url={null} />);
		expect(ioCallback).toBeNull();
		render(<GifHarness url="https://example.com/b.mp4" failed />);
		expect(ioCallback).toBeNull();
	});
});
