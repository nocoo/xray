import type { SourceType } from "@xray/shared";
import { SOURCE_TYPE_LABELS } from "@xray/shared";

import { XLogo } from "@/components/icons/x-logo";
import { cn } from "@/lib/utils";

const CHIP_STYLES: Record<SourceType, string> = {
	"x.com": "border-basalt-border/20 bg-basalt-foreground text-basalt-background",
	custom: "border-basalt-tag-violet-border bg-basalt-tag-violet text-basalt-tag-violet-foreground",
};

/** Visual discriminator for mix timeline (x.com vs custom). */
export function SourceChip({
	sourceType,
	className,
	size = "sm",
	variant = "badge",
}: {
	sourceType: SourceType;
	className?: string;
	size?: "sm" | "md";
	variant?: "badge" | "subtle";
}) {
	const isX = sourceType === "x.com";
	if (variant === "subtle" && isX) {
		return (
			<span
				data-testid="source-chip"
				data-source-type={sourceType}
				className={cn(
					"inline-flex shrink-0 items-center justify-center text-basalt-muted-foreground/70",
					className,
				)}
				title="Source: X"
			>
				<XLogo className={size === "sm" ? "size-3.5" : "size-4"} aria-label="X" />
			</span>
		);
	}

	return (
		<span
			data-testid="source-chip"
			data-source-type={sourceType}
			className={cn(
				"inline-flex shrink-0 items-center justify-center rounded-basalt-full border font-medium tracking-wide",
				isX
					? size === "sm"
						? "size-5 p-1"
						: "size-6 p-1"
					: variant === "subtle"
						? "px-2 py-0.5 text-[10.5px] leading-3.5 uppercase"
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
