import { SOURCE_TYPE_LABELS, type SourceType } from "@xray/shared";

import { XLogo } from "@/components/icons/x-logo";
import { cn } from "@/lib/utils";

/** Visual discriminator for mixed timeline (x.com vs custom). */
export function SourceChip({
	sourceType,
	className,
}: {
	sourceType: SourceType;
	className?: string;
}) {
	if (sourceType === "x.com") {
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
				<XLogo className="size-3.5" aria-label="X" />
			</span>
		);
	}

	return (
		<span
			data-testid="source-chip"
			data-source-type={sourceType}
			className={cn(
				"inline-flex shrink-0 items-center justify-center rounded-basalt-full border border-basalt-tag-violet-border bg-basalt-tag-violet px-2 py-0.5 text-[10.5px] leading-3.5 font-medium tracking-wide text-basalt-tag-violet-foreground uppercase",
				className,
			)}
			title={`source_type=${sourceType}`}
		>
			{SOURCE_TYPE_LABELS[sourceType]}
		</span>
	);
}
