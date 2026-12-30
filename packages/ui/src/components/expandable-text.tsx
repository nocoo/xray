import { Button } from "@nocoo/basalt";
import { type CSSProperties, useLayoutEffect, useRef, useState } from "react";

import {
	parseLineHeightPx,
	resolveClampMaxHeight,
	textBlockOverflows,
} from "@/lib/expandable-text";
import { animateTextReveal } from "@/lib/motion";
import { cn } from "@/lib/utils";

export type ExpandableTextProps = {
	lines: number;
	contentKey?: string;
	revealKey?: number;
	className?: string;
	onOpenDialog?: (opener: HTMLElement) => void;
	moreLabel?: string;
	lessLabel?: string;
	children: React.ReactNode;
};

export function ExpandableText({
	lines,
	contentKey,
	revealKey = 0,
	className,
	onOpenDialog,
	moreLabel = "See more",
	lessLabel = "Show less",
	children,
}: ExpandableTextProps) {
	const ref = useRef<HTMLParagraphElement>(null);
	const [expanded, setExpanded] = useState(false);
	const [overflows, setOverflows] = useState(false);

	useLayoutEffect(() => {
		if (revealKey <= 0) return;
		const anim = animateTextReveal(ref.current);
		return () => {
			anim?.cancel();
		};
	}, [revealKey]);

	useLayoutEffect(() => {
		void contentKey;
		const el = ref.current;
		if (!el) return;

		const measure = () => {
			const cs = getComputedStyle(el);
			const fontSize = Number.parseFloat(cs.fontSize);
			const lineHeight = parseLineHeightPx(cs.lineHeight, fontSize);
			const maxHeight = resolveClampMaxHeight(lineHeight, lines);
			setOverflows(textBlockOverflows(el.scrollHeight, maxHeight));
		};

		measure();
		if (typeof ResizeObserver === "undefined") return;
		const ro = new ResizeObserver(measure);
		ro.observe(el);
		return () => ro.disconnect();
	}, [lines, contentKey]);

	const clampStyle: CSSProperties | undefined = expanded
		? undefined
		: {
				display: "-webkit-box",
				WebkitBoxOrient: "vertical",
				WebkitLineClamp: lines,
				overflow: "hidden",
			};

	return (
		<div className="min-w-0">
			<p
				ref={ref}
				data-testid="expandable-text"
				className={cn("min-w-0", className)}
				style={clampStyle}
			>
				{children}
			</p>
			{overflows ? (
				<Button
					type="button"
					variant="link"
					size="sm"
					data-testid="expandable-text-toggle"
					className="mt-1 h-auto px-0 text-xs"
					aria-expanded={onOpenDialog ? undefined : expanded}
					onClick={(e) => {
						e.stopPropagation();
						if (onOpenDialog) {
							onOpenDialog(e.currentTarget);
						} else {
							setExpanded((v) => !v);
						}
					}}
				>
					{!onOpenDialog && expanded ? lessLabel : moreLabel}
				</Button>
			) : null}
		</div>
	);
}
