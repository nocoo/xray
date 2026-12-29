import { Avatar, AvatarFallback, AvatarImage, Button, LayerCard } from "@nocoo/basalt";
import { ExternalLink, Pencil, Trash2 } from "@nocoo/basalt/icons";
import { memo } from "react";

import type { Member } from "@/api/watchlists";
import { ActionTooltip } from "@/components/action-tooltip";
import { InlineAction } from "@/components/inline-action";
import { RelativeTimestamp } from "@/components/relative-timestamp";
import { SourceChip } from "@/components/source-chip";
import { TagLabels } from "@/components/tag-labels";
import { cn, getAvatarColor } from "@/lib/utils";

export const MemberCard = memo(function MemberCard({
	member,
	avatarUrl,
	onEdit,
	onDelete,
}: {
	member: Member;
	avatarUrl?: string;
	onEdit?: () => void;
	onDelete?: () => void;
}) {
	const displayName = member.displayName?.trim() || null;
	const isX = member.sourceType === "x.com";
	const profileHref = isX ? `https://x.com/${member.handle}` : undefined;
	const handleLabel = isX ? `@${member.handle}` : member.handle;
	const primaryLabel = displayName ?? handleLabel;
	const secondaryLabel = displayName ? handleLabel : isX ? "X account" : "Custom source";
	const letter = (displayName ?? member.handle)[0]?.toUpperCase() ?? "?";

	const avatar = (
		<Avatar className="size-9 shrink-0 ring-1 ring-basalt-border/60 transition-opacity hover:opacity-85">
			{avatarUrl && (
				<AvatarImage
					src={avatarUrl}
					alt={primaryLabel}
					className="object-cover [dynamic-range-limit:standard]"
				/>
			)}
			<AvatarFallback className={cn("text-xs font-semibold", getAvatarColor(primaryLabel))}>
				{letter}
			</AvatarFallback>
		</Avatar>
	);

	return (
		<LayerCard
			padding="none"
			outlined
			className="group flex h-full min-w-0 flex-col"
			data-source-type={member.sourceType}
		>
			<LayerCard.Body className="flex flex-1 flex-col gap-3">
				<div className="flex min-w-0 items-center gap-3">
					{profileHref ? (
						<a
							href={profileHref}
							target="_blank"
							rel="noopener noreferrer"
							className="shrink-0"
							aria-label={`Open ${handleLabel} on X`}
						>
							{avatar}
						</a>
					) : (
						avatar
					)}

					<div className="min-w-0 flex-1">
						<div className="flex min-w-0 items-center gap-2">
							{profileHref ? (
								<a
									href={profileHref}
									target="_blank"
									rel="noopener noreferrer"
									title={primaryLabel}
									className="truncate text-sm font-semibold leading-5 text-basalt-foreground hover:underline"
								>
									{primaryLabel}
								</a>
							) : (
								<p
									title={primaryLabel}
									className="truncate text-sm font-semibold leading-5 text-basalt-foreground"
								>
									{primaryLabel}
								</p>
							)}
						</div>
						<p
							title={secondaryLabel}
							className="truncate text-xs leading-4 text-basalt-muted-foreground"
						>
							{secondaryLabel}
						</p>
					</div>

					<SourceChip sourceType={member.sourceType} variant="subtle" />
				</div>

				{member.note && (
					<p className="line-clamp-2 break-words text-xs leading-5 text-basalt-muted-foreground">
						{member.note}
					</p>
				)}

				{member.tags.length > 0 && <TagLabels tags={member.tags} />}
			</LayerCard.Body>

			<div className="mt-auto flex min-h-8 items-center justify-between gap-2 border-t border-basalt-border/60 px-3 py-1">
				<span className="truncate text-basalt-xs text-basalt-muted-foreground tabular-nums">
					Added <RelativeTimestamp timestamp={member.addedAtMs} />
				</span>
				<div className="flex shrink-0 items-center gap-1">
					{profileHref && (
						<ActionTooltip label="Open on X">
							<Button
								asChild
								variant="ghost"
								size="icon-sm"
								className="size-7 text-basalt-muted-foreground max-sm:min-h-basalt-touch max-sm:min-w-basalt-touch pointer-coarse:min-h-basalt-touch pointer-coarse:min-w-basalt-touch"
							>
								<a
									href={profileHref}
									target="_blank"
									rel="noopener noreferrer"
									aria-label={`Open ${handleLabel} on X`}
								>
									<ExternalLink aria-hidden="true" strokeWidth={1.5} />
								</a>
							</Button>
						</ActionTooltip>
					)}
					{onEdit && (
						<InlineAction aria-label={`Edit ${handleLabel}`} title="Edit member" onClick={onEdit}>
							<Pencil aria-hidden="true" />
						</InlineAction>
					)}
					{onDelete && (
						<InlineAction
							destructive
							aria-label={`Remove ${handleLabel}`}
							title="Remove member"
							onClick={onDelete}
						>
							<Trash2 aria-hidden="true" />
						</InlineAction>
					)}
				</div>
			</div>
		</LayerCard>
	);
});
