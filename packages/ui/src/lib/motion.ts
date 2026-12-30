import type { CSSProperties } from "react";

const STAGGER_CAP = 12;

export const CARD_MOTION_EASING = "cubic-bezier(0.22, 1, 0.36, 1)";

export function canAnimate(element: HTMLElement): boolean {
	return (
		typeof element.animate === "function" &&
		typeof window !== "undefined" &&
		!window.matchMedia("(prefers-reduced-motion: reduce)").matches
	);
}

/** Subtle blur-dissolve and upward settle when translated text replaces or toggles copy. */
export function animateTextReveal(element: HTMLElement | null): Animation | null {
	if (!element || !canAnimate(element)) return null;
	const animation = element.animate(
		[
			{ opacity: 0.15, transform: "translateY(4px)", filter: "blur(2px)" },
			{ opacity: 1, transform: "translateY(0)", filter: "blur(0px)" },
		],
		{ duration: 280, easing: CARD_MOTION_EASING },
	);
	animation.id = "translation-text-reveal";
	return animation;
}

/** Soft unfold and fade when an AI Insight strip appears or updates. */
export function animateInsightReveal(element: HTMLElement | null): Animation | null {
	if (!element || !canAnimate(element)) return null;
	const animation = element.animate(
		[
			{ opacity: 0, transform: "translateY(6px)" },
			{ opacity: 1, transform: "translateY(0)" },
		],
		{ duration: 300, delay: 40, easing: CARD_MOTION_EASING, fill: "backwards" },
	);
	animation.id = "translation-insight-reveal";
	return animation;
}

/** Keep the card in its layout slot until the exit animation finishes. */
export async function destroyCard(element: HTMLElement | null): Promise<void> {
	if (!element || !canAnimate(element)) return;
	const animation = element.animate(
		[
			{ opacity: 1, transform: "translateY(0) scale(1)", filter: "blur(0px)" },
			{ opacity: 1, transform: "translateY(-4px) scale(1.015)", offset: 0.2 },
			{
				opacity: 0,
				transform: "translateY(24px) scale(0.86) rotate(2deg)",
				filter: "blur(12px)",
			},
		],
		{ duration: 380, easing: "cubic-bezier(0.4, 0, 1, 1)", fill: "forwards" },
	);
	await animation.finished.catch(() => {});
	element.style.opacity = "0";
	animation.cancel();
}

export function staggerStyle(index: number): CSSProperties {
	return {
		animationDelay: `calc(var(--motion-stagger) * ${Math.min(Math.max(0, index), STAGGER_CAP)})`,
	};
}
