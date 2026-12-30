export function restoreReadingPosition(
	element: HTMLElement,
	top: number,
	save: (top: number) => void,
	mode: "element" | "document" = "element",
	isCurrentOwner: () => boolean = () => true,
) {
	const target = mode === "document" ? window : element;
	const position = () => (mode === "document" ? window.scrollY : element.scrollTop);
	let active = true;
	let applied = position();
	function restore() {
		if (!active || !isCurrentOwner()) return;
		if (mode === "document") window.scrollTo({ top, behavior: "instant" });
		else element.scrollTop = top;
		applied = position();
	}
	function intent() {
		active = false;
	}
	function scroll() {
		if (!isCurrentOwner()) return;
		if (active && position() === applied) return;
		active = false;
		save(position());
	}
	const events = ["wheel", "touchstart", "pointerdown", "keydown"] as const;
	for (const event of events) target.addEventListener(event, intent, { passive: true });
	target.addEventListener("scroll", scroll);
	const observer = new ResizeObserver(restore);
	restore();
	// Only keep delayed layout restores active when restoring a non-zero offset;
	// at top=0 the initial reset already landed and late images must not yank the reader back to 0.
	if (top <= 0) {
		active = false;
	} else {
		element.addEventListener("load", restore, true);
		element.addEventListener("error", restore, true);
		if (element.firstElementChild) observer.observe(element.firstElementChild);
		void document.fonts?.ready.then(restore);
	}
	return () => {
		active = false;
		observer.disconnect();
		for (const event of events) target.removeEventListener(event, intent);
		target.removeEventListener("scroll", scroll);
		element.removeEventListener("load", restore, true);
		element.removeEventListener("error", restore, true);
	};
}
