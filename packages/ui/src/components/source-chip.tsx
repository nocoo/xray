import type { SourceType } from "@xray/shared";
import { SOURCE_TYPE_LABELS } from "@xray/shared";

import { XLogo } from "@/components/icons/x-logo";
import { cn } from "@/lib/utils";

const CHIP_STYLES: Record<SourceType, string> = {
	// X brand: inverted high-contrast foreground/background mark
	"x.com": "border-basalt-border/20 bg-basalt-foreground text-basalt-background",
	custom: "border-basalt-tag-violet-border bg-basalt-tag-violet text-basalt-tag-violet-foreground",
};

/** Visual discriminator for mix timeline (v2 vs v1 pure-X feeds). */
export function SourceChip({
	sourceType,
	className,
	size = "sm",
}: {
	sourceType: SourceType;
	className?: string;
	size?: "sm" | "md";
}) {
	const isX = sourceType === "x.com";
	return (
		<span
			data-testid="source-chip"
			data-source-type={sourceType}
			className={cn(
				"inline-flex items-center justify-center rounded-basalt-full border font-medium tracking-wide",
				// Logo-only X chip needs equal padding so the mark isn't flush to the edge.
				isX
					? size === "sm"
						? "size-5 p-1"
						: "size-6 p-1"
					: size === "sm"
						? "px-2 py-0 text-xs leading-4 uppercase"
						: "px-2 py-1 text-xs leading-5 uppercase",
				CHIP_STYLES[sourceType],
				className,
			)}
			title={`source_type=${sourceType}`}
		>
			{isX ? (
				<XLogo className={size === "sm" ? "h-3 w-3" : "h-3.5 w-3.5"} aria-label="X" />
			) : (
				SOURCE_TYPE_LABELS[sourceType]
			)}
		</span>
	);
}
