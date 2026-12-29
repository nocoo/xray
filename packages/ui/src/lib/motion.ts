import type { CSSProperties } from "react";

const STAGGER_CAP = 12;

export const CARD_MOTION_EASING = "cubic-bezier(0.22, 0.75, 0.25, 1)";

export function canAnimate(element: HTMLElement): boolean {
	return (
		typeof element.animate === "function" &&
		typeof window !== "undefined" &&
		!window.matchMedia("(prefers-reduced-motion: reduce)").matches
	);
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
