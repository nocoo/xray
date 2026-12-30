import { afterEach, describe, expect, test, vi } from "bun:test";

import { cleanup, render } from "@testing-library/react";

import { AnimatedCardList } from "./animated-card-list";

type RecordedAnim = {
	el: HTMLElement;
	keyframes: Keyframe[];
	id: string;
	cancelled: boolean;
	resolveFinished: () => void;
	anim: Animation;
};

const origResizeObserver = globalThis.ResizeObserver;
const origGetComputedStyle = window.getComputedStyle;
const origMatchMedia = window.matchMedia;
const origAnimate = HTMLElement.prototype.animate;
const origGetBCR = HTMLElement.prototype.getBoundingClientRect;
const origClientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
const origOffsetLeft = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetLeft");
const origOffsetTop = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetTop");

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
	globalThis.ResizeObserver = origResizeObserver;
	window.getComputedStyle = origGetComputedStyle;
	window.matchMedia = origMatchMedia;
	HTMLElement.prototype.animate = origAnimate;
	HTMLElement.prototype.getBoundingClientRect = origGetBCR;
	if (origClientWidth) Object.defineProperty(HTMLElement.prototype, "clientWidth", origClientWidth);
	if (origOffsetLeft) Object.defineProperty(HTMLElement.prototype, "offsetLeft", origOffsetLeft);
	if (origOffsetTop) Object.defineProperty(HTMLElement.prototype, "offsetTop", origOffsetTop);
});

function setupMasonryEnv(initialHeights: Record<string, number>, initialWidth = 320) {
	let roCallback: ResizeObserverCallback | null = null;
	const observed = new Set<Element>();
	const heights = new Map<string, number>(Object.entries(initialHeights));
	let containerWidth = initialWidth;
	const gap = 16;
	const recorded: RecordedAnim[] = [];

	globalThis.ResizeObserver = class {
		constructor(cb: ResizeObserverCallback) {
			roCallback = cb;
		}
		observe(el: Element) {
			observed.add(el);
		}
		unobserve(el: Element) {
			observed.delete(el);
		}
		disconnect() {
			observed.clear();
		}
	} as unknown as typeof ResizeObserver;

	window.matchMedia = ((query: string) => ({
		matches: false,
		media: query,
		onchange: null,
		addListener() {},
		removeListener() {},
		addEventListener() {},
		removeEventListener() {},
		dispatchEvent() {
			return false;
		},
	})) as typeof window.matchMedia;

	window.getComputedStyle = ((el: Element) => {
		const orig = origGetComputedStyle(el);
		return new Proxy(orig, {
			get(target, prop) {
				if (prop === "columnGap") return `${gap}px`;
				return Reflect.get(target, prop, target);
			},
		});
	}) as typeof window.getComputedStyle;

	const cardHeight = (el: HTMLElement): number => {
		const id = el.getAttribute("data-card");
		if (id && heights.has(id)) return heights.get(id) ?? 100;
		const child = el.firstElementChild as HTMLElement | null;
		const cid = child?.getAttribute("data-card");
		if (cid && heights.has(cid)) return heights.get(cid) ?? 100;
		return 100;
	};

	const topOfItem = (target: HTMLElement): number => {
		const parent = target.parentElement;
		if (!parent) return 0;
		let y = 0;
		for (const child of parent.children) {
			if (!(child instanceof HTMLElement) || !child.hasAttribute("data-card-layout-item")) continue;
			if (child === target) return y;
			const match = /^span\s+(\d+)$/.exec(child.style.gridRowEnd);
			y += match ? Number(match[1]) : cardHeight(child) + gap;
		}
		return y;
	};

	HTMLElement.prototype.animate = function (
		keyframes: Keyframe[] | PropertyIndexedKeyframes | null,
	) {
		let resolveFinished!: () => void;
		const finished = new Promise<Animation>((r) => {
			resolveFinished = () => r(entry.anim);
		});
		const entry: RecordedAnim = {
			el: this,
			keyframes: Array.isArray(keyframes) ? keyframes : [],
			id: "",
			cancelled: false,
			resolveFinished,
			anim: null as unknown as Animation,
		};
		const anim = {
			get id() {
				return entry.id;
			},
			set id(v: string) {
				entry.id = v;
			},
			cancel() {
				entry.cancelled = true;
				resolveFinished();
			},
			finished,
		} as unknown as Animation;
		entry.anim = anim;
		recorded.push(entry);
		return anim;
	} as HTMLElement["animate"];

	Object.defineProperty(HTMLElement.prototype, "clientWidth", {
		configurable: true,
		get(this: HTMLElement) {
			return this.getAttribute("data-testid") === "masonry" ? containerWidth : 300;
		},
	});
	Object.defineProperty(HTMLElement.prototype, "offsetLeft", {
		configurable: true,
		get() {
			return 0;
		},
	});
	Object.defineProperty(HTMLElement.prototype, "offsetTop", {
		configurable: true,
		get(this: HTMLElement) {
			return this.hasAttribute("data-card-layout-item") ? topOfItem(this) : 0;
		},
	});
	HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
		if (this.getAttribute("data-testid") === "masonry") {
			return {
				left: 0,
				top: 0,
				right: containerWidth,
				bottom: 1000,
				width: containerWidth,
				height: 1000,
			} as DOMRect;
		}
		if (this.hasAttribute("data-card-layout-item")) {
			const top = topOfItem(this);
			const h = cardHeight(this);
			return { left: 0, top, right: 300, bottom: top + h, width: 300, height: h } as DOMRect;
		}
		const h = cardHeight(this);
		return { left: 0, top: 0, right: 300, bottom: h, width: 300, height: h } as DOMRect;
	};

	return {
		gap,
		recorded,
		observed,
		setHeight(id: string, h: number) {
			heights.set(id, h);
		},
		setWidth(w: number) {
			containerWidth = w;
		},
		triggerResize() {
			roCallback?.([], {} as ResizeObserver);
		},
	};
}

function parsePx(raw: unknown): number {
	const m = /-?\d+(?:\.\d+)?/.exec(String(raw ?? "0"));
	return m ? Number(m[0]) : 0;
}

function parseTranslateY(raw: unknown): number {
	const m = /translate\([^,]+,\s*(-?\d+(?:\.\d+)?)px\)/.exec(String(raw ?? ""));
	return m ? Number(m[1]) : 0;
}

describe("AnimatedCardList masonry motion", () => {
	test("initial mount snaps spans cleanly without animations, and expansion maintains zero frame-by-frame same-column overlap", async () => {
		const env = setupMasonryEnv({ a: 100, b: 120 });
		const { container } = render(
			<AnimatedCardList data-testid="masonry">
				<div key="a" data-card="a" />
				<div key="b" data-card="b" />
			</AnimatedCardList>,
		);
		const root = container.firstElementChild as HTMLElement;
		const items = [...root.querySelectorAll<HTMLElement>("[data-card-layout-item]")];
		const cardA = root.querySelector('[data-card="a"]') as HTMLElement;

		// Initial mount snaps masonry spans with zero spurious animations
		expect(items[0]?.style.gridRowEnd).toBe("span 116");
		expect(items[1]?.style.gridRowEnd).toBe("span 136");
		expect(env.recorded).toHaveLength(0);

		// Expand card A from 100px -> 240px (+140px); card B shifts down from y=116 -> y=256
		env.setHeight("a", 240);
		env.triggerResize();

		expect(items[0]?.style.gridRowEnd).toBe("span 256");
		const heightAnim = env.recorded.find((r) => r.el === cardA && r.id === "card-height");
		const flipAnim = env.recorded.find((r) => r.el === items[1] && r.id === "card-reflow");
		expect(heightAnim).toBeDefined();
		expect(flipAnim).toBeDefined();

		// Verify frame-by-frame along identical easing progress t in [0, 1] that card A never overlaps card B
		const hStart = parsePx(heightAnim?.keyframes[0]?.height);
		const hEnd = parsePx(heightAnim?.keyframes[1]?.height);
		const dyStart = parseTranslateY(flipAnim?.keyframes[0]?.transform);
		const dyEnd = parseTranslateY(flipAnim?.keyframes[1]?.transform);
		const destTopB = items[1]?.offsetTop ?? 0;

		expect(hStart).toBe(100);
		expect(hEnd).toBe(240);
		expect(dyStart).toBe(-140);
		expect(dyEnd).toBe(0);

		for (const progress of [0, 0.25, 0.5, 0.75, 1]) {
			const visualBottomA = hStart + (hEnd - hStart) * progress;
			const visualTopB = destTopB + dyStart + (dyEnd - dyStart) * progress;
			expect(visualTopB - visualBottomA).toBeCloseTo(env.gap, 5);
			expect(visualBottomA).toBeLessThanOrEqual(visualTopB);
		}

		// Completing height animation detects follow-up growth, animates 240->260, then re-observes card A once settled
		env.setHeight("a", 260);
		heightAnim?.resolveFinished();
		await Promise.resolve();
		await Promise.resolve();
		expect(items[0]?.style.gridRowEnd).toBe("span 276");
		const followUpAnim = [...env.recorded]
			.reverse()
			.find((r) => r.el === cardA && r.id === "card-height");
		expect(followUpAnim).toBeDefined();
		followUpAnim?.resolveFinished();
		await Promise.resolve();
		await Promise.resolve();
		expect(env.observed.has(cardA)).toBe(true);
	});

	test("width resize stops in-flight animations and recalculates masonry spans without FLIP", () => {
		const env = setupMasonryEnv({ a: 100, b: 100 });
		const { container } = render(
			<AnimatedCardList data-testid="masonry">
				<div key="a" data-card="a" />
				<div key="b" data-card="b" />
			</AnimatedCardList>,
		);
		const root = container.firstElementChild as HTMLElement;
		const items = [...root.querySelectorAll<HTMLElement>("[data-card-layout-item]")];

		env.setHeight("a", 200);
		env.triggerResize();
		const activeAnims = [...env.recorded];
		expect(activeAnims.length).toBeGreaterThanOrEqual(2);

		// Width change must cancel active animations and snap without starting new animations
		env.setWidth(640);
		env.setHeight("a", 150);
		env.triggerResize();
		expect(activeAnims.every((a) => a.cancelled)).toBe(true);
		expect(env.recorded.length).toBe(activeAnims.length);
		expect(items[0]?.style.gridRowEnd).toBe("span 166");
	});

	test("removing a card cancels its active height animation and glides remaining sibling", () => {
		const env = setupMasonryEnv({ a: 100, b: 120 });
		const { container, rerender } = render(
			<AnimatedCardList data-testid="masonry">
				<div key="a" data-card="a" />
				<div key="b" data-card="b" />
			</AnimatedCardList>,
		);
		const root = container.firstElementChild as HTMLElement;
		const cardA = root.querySelector('[data-card="a"]') as HTMLElement;

		env.setHeight("a", 180);
		env.triggerResize();
		const heightAnimA = env.recorded.find((r) => r.el === cardA && r.id === "card-height");
		expect(heightAnimA?.cancelled).toBe(false);

		// Removing card A mid-animation cancels its height animation and triggers a FLIP glide on card B
		rerender(
			<AnimatedCardList data-testid="masonry">
				<div key="b" data-card="b" />
			</AnimatedCardList>,
		);
		expect(heightAnimA?.cancelled).toBe(true);
		const remainingItem = root.querySelector("[data-card-layout-item]") as HTMLElement;
		const removalFlip = env.recorded.filter(
			(r) => r.el === remainingItem && r.id === "card-reflow",
		);
		expect(removalFlip.length).toBeGreaterThanOrEqual(2);
	});

	test("unmounting during an active height animation never re-observes disconnected ResizeObserver", () => {
		const env = setupMasonryEnv({ a: 100, b: 120 });
		const { container, unmount } = render(
			<AnimatedCardList data-testid="masonry">
				<div key="a" data-card="a" />
				<div key="b" data-card="b" />
			</AnimatedCardList>,
		);
		const root = container.firstElementChild as HTMLElement;
		const cardA = root.querySelector('[data-card="a"]') as HTMLElement;

		env.setHeight("a", 220);
		env.triggerResize();
		const heightAnimA = env.recorded.find((r) => r.el === cardA && r.id === "card-height");
		expect(heightAnimA?.cancelled).toBe(false);

		unmount();
		expect(heightAnimA?.cancelled).toBe(true);
		expect(env.observed.size).toBe(0);
	});
});
