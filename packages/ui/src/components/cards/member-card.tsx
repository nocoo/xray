import { Avatar, AvatarFallback, LayerCard } from "@nocoo/basalt";
import { Pencil, Trash2 } from "@nocoo/basalt/icons";
import { memo } from "react";

import type { Member } from "@/api/watchlists";
import { InlineAction } from "@/components/inline-action";
import { SourceChip } from "@/components/source-chip";
import { TagLabels } from "@/components/tag-labels";

export const MemberCard = memo(function MemberCard({
	member,
	onEdit,
	onDelete,
}: {
	member: Member;
	onEdit?: () => void;
	onDelete?: () => void;
}) {
	const displayName = member.displayName ?? null;
	const isX = member.sourceType === "x.com";
	const profileHref = isX ? `https://x.com/${member.handle}` : undefined;
	const handleLabel = isX ? `@${member.handle}` : member.handle;
	const letter = (displayName ?? member.handle)[0]?.toUpperCase() ?? "?";

	const nameBlock = (
		<div className="flex min-w-0 items-center gap-1">
			<span className="truncate text-sm font-semibold leading-tight">
				{displayName ?? handleLabel}
			</span>
		</div>
	);

	const handleBlock = displayName ? (
		profileHref ? (
			<a
				href={profileHref}
				target="_blank"
				rel="noopener noreferrer"
				className="truncate text-xs text-basalt-muted-foreground leading-tight hover:underline"
				onClick={(e) => e.stopPropagation()}
			>
				{handleLabel}
			</a>
		) : (
			<span className="truncate text-xs text-basalt-muted-foreground leading-tight">
				{handleLabel}
			</span>
		)
	) : null;

	const avatar = (
		<Avatar className="h-11 w-11">
			<AvatarFallback className="bg-basalt-muted text-sm font-medium">{letter}</AvatarFallback>
		</Avatar>
	);

	return (
		<LayerCard
			className="group relative flex animate-fade-up items-start gap-3"
			padding="sm"
			data-source-type={member.sourceType}
		>
			{profileHref ? (
				<a
					href={profileHref}
					target="_blank"
					rel="noopener noreferrer"
					className="shrink-0"
					aria-label={handleLabel}
					onClick={(e) => e.stopPropagation()}
				>
					{avatar}
				</a>
			) : (
				<div className="shrink-0">{avatar}</div>
			)}

			<div className="min-w-0 flex-1 pr-6">
				<div className="mb-1 flex flex-wrap items-center gap-1.5">
					<SourceChip sourceType={member.sourceType} />
				</div>

				{profileHref && displayName ? (
					<a
						href={profileHref}
						target="_blank"
						rel="noopener noreferrer"
						className="block min-w-0 hover:underline"
						onClick={(e) => e.stopPropagation()}
					>
						{nameBlock}
					</a>
				) : (
					nameBlock
				)}
				{handleBlock}

				{member.tags.length > 0 && (
					<div className="mt-1.5">
						<TagLabels tags={member.tags} />
					</div>
				)}

				{member.note && (
					<p className="mt-0.5 line-clamp-1 text-basalt-xs text-basalt-muted-foreground/70 italic">
						{member.note}
					</p>
				)}
			</div>

			{(onEdit || onDelete) && (
				<div className="absolute top-2 right-2 flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 pointer-coarse:opacity-100 max-sm:opacity-100">
					{onEdit && (
						<InlineAction aria-label={`Edit ${handleLabel}`} title="Edit" onClick={onEdit}>
							<Pencil aria-hidden="true" className="h-3.5 w-3.5" />
						</InlineAction>
					)}
					{onDelete && (
						<InlineAction
							destructive
							aria-label={`Remove ${handleLabel}`}
							title="Remove"
							onClick={onDelete}
						>
							<Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
						</InlineAction>
					)}
				</div>
			)}
		</LayerCard>
	);
});
