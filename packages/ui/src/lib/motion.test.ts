import { afterEach, describe, expect, test } from "bun:test";

import { canAnimate, CARD_MOTION_EASING, destroyCard, staggerStyle } from "./motion";

const originalWindow = globalThis.window;

afterEach(() => {
	if (originalWindow === undefined) {
		Reflect.deleteProperty(globalThis, "window");
	} else {
		globalThis.window = originalWindow;
	}
});

function stubMatchMedia(reduced: boolean) {
	globalThis.window = {
		matchMedia: () => ({ matches: reduced }),
	} as unknown as Window & typeof globalThis;
}

describe("motion helpers", () => {
	test("staggerStyle caps delay at 12 and clamps negative indexes", () => {
		expect(staggerStyle(-3)).toEqual({ animationDelay: "calc(var(--motion-stagger) * 0)" });
		expect(staggerStyle(0)).toEqual({ animationDelay: "calc(var(--motion-stagger) * 0)" });
		expect(staggerStyle(5)).toEqual({ animationDelay: "calc(var(--motion-stagger) * 5)" });
		expect(staggerStyle(40)).toEqual({ animationDelay: "calc(var(--motion-stagger) * 12)" });
		expect(CARD_MOTION_EASING).toContain("cubic-bezier");
	});

	test("canAnimate checks animate method and prefers-reduced-motion", () => {
		stubMatchMedia(false);
		expect(canAnimate({ animate: () => ({}) } as unknown as HTMLElement)).toBe(true);
		expect(canAnimate({} as unknown as HTMLElement)).toBe(false);

		stubMatchMedia(true);
		expect(canAnimate({ animate: () => ({}) } as unknown as HTMLElement)).toBe(false);
	});

	test("destroyCard skips null or non-animatable elements", async () => {
		stubMatchMedia(false);
		await expect(destroyCard(null)).resolves.toBeUndefined();
		await expect(destroyCard({} as unknown as HTMLElement)).resolves.toBeUndefined();
	});

	test("destroyCard animates, hides element, cancels animation, and ignores rejected finish", async () => {
		stubMatchMedia(false);
		let cancelled = 0;
		const el = {
			style: { opacity: "1" },
			animate: () => ({
				finished: Promise.resolve(),
				cancel: () => {
					cancelled++;
				},
			}),
		} as unknown as HTMLElement;
		await destroyCard(el);
		expect(el.style.opacity).toBe("0");
		expect(cancelled).toBe(1);

		const el2 = {
			style: { opacity: "1" },
			animate: () => ({
				finished: Promise.reject(new Error("aborted")),
				cancel: () => {
					cancelled++;
				},
			}),
		} as unknown as HTMLElement;
		await destroyCard(el2);
		expect(el2.style.opacity).toBe("0");
		expect(cancelled).toBe(2);
	});
});
