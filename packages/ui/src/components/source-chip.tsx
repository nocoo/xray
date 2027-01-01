import { TagBadge } from "@nocoo/basalt/components/tag-badge";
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
		<TagBadge
			name={SOURCE_TYPE_LABELS[sourceType]}
			color="violet"
			size="sm"
			data-testid="source-chip"
			data-source-type={sourceType}
			title={`source_type=${sourceType}`}
			className={cn("shrink-0 uppercase", className)}
		/>
	);
}
