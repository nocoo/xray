import { useEffect, useRef } from "react";

/** Load and animate GIFs only while visible in the viewport and motion is allowed. */
export function useGifPlayback(url: string | null, failed: boolean) {
	const ref = useRef<HTMLVideoElement>(null);

	useEffect(() => {
		const video = ref.current;
		if (!url || !video || failed) return;
		const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
		let visible = false;

		const update = () => {
			if (visible && document.visibilityState === "visible" && !reducedMotion.matches) {
				if (!video.getAttribute("src")) video.src = url;
				void video.play().catch(() => {});
			} else {
				video.pause();
			}
		};

		const observer = new IntersectionObserver(
			([entry]) => {
				visible = entry?.isIntersecting ?? false;
				update();
			},
			{ threshold: 0.01 },
		);
		observer.observe(video);
		document.addEventListener("visibilitychange", update);
		reducedMotion.addEventListener("change", update);
		return () => {
			observer.disconnect();
			document.removeEventListener("visibilitychange", update);
			reducedMotion.removeEventListener("change", update);
			video.pause();
		};
	}, [url, failed]);

	return ref;
}
