import { Badge } from "@nocoo/basalt";
import type { SourceType } from "@xray/shared";
import { useCallback, useRef, useState } from "react";

import { ExpandableText } from "@/components/expandable-text";
import { SourceChip } from "@/components/source-chip";
import { useNow } from "@/hooks/use-now";
import { POST_TEXT_CLAMP_LINES } from "@/lib/expandable-text";
import { formatLocalDateTime, formatTimeAgo } from "@/lib/utils";

import { PostCardShell, type TranslationResult, usePostCardActions } from "./post-card-shell";
import { CustomItemDetailDialog } from "./post-detail-dialog";
import { RichPostText } from "./tweet-parts";

export type CustomItemCardProps = {
	title: string | null;
	body: string;
	createdAt: string;
	url?: string | null;
	authorName?: string | null;
	sourceType?: Extract<SourceType, "custom">;
	producer?: string | null;
	onRemove?: () => void;
	watchlistId?: number;
	itemId?: number;
	initialTranslation?: {
		translatedText: string;
		summaryText?: string | null;
	};
	onTranslated?: (result: TranslationResult) => void;
};

/** Custom / push item card — source_type=custom, distinct from x.com tweet cards. */
export function CustomItemCard({
	title,
	body,
	createdAt,
	url,
	authorName,
	sourceType = "custom",
	producer,
	onRemove,
	watchlistId,
	itemId,
	initialTranslation,
	onTranslated,
}: CustomItemCardProps) {
	const nowMs = useNow();
	const [detailOpen, setDetailOpen] = useState(false);
	const detailOpenerRef = useRef<HTMLElement | null>(null);

	const actions = usePostCardActions({
		watchlistId,
		itemId,
		initialTranslation,
		missingContextMessage: "Translate requires watchlist context.",
		saveUrl: url,
		saveNote: title || body.slice(0, 200),
		onTranslated,
	});
	const isTranslated = actions.lang === "zh" && actions.hasTranslation;
	const displayBody = isTranslated ? (actions.translatedText ?? body) : body;
	const parsedDate = new Date(createdAt);
	const fullDateTitle = Number.isFinite(parsedDate.getTime())
		? formatLocalDateTime(parsedDate)
		: undefined;

	const openDetail = useCallback((opener: HTMLElement) => {
		detailOpenerRef.current = opener;
		setDetailOpen(true);
	}, []);

	const translationControl =
		watchlistId != null || actions.hasTranslation
			? {
					showing: actions.hasTranslation
						? ((actions.lang === "zh" ? "translated" : "original") as "translated" | "original")
						: undefined,
					loading: actions.translating,
					onClick: actions.toggleTranslation,
				}
			: undefined;
	const saveControl = actions.canSave
		? { state: actions.zhetoStatus, onClick: () => void actions.save() }
		: undefined;

	return (
		<>
			<PostCardShell
				data-testid="custom-item-card"
				sourceType={sourceType}
				translateError={actions.translateError}
				hasTranslation={actions.hasTranslation}
				showInsight={isTranslated && Boolean(actions.summaryText)}
				insightText={actions.summaryText}
				url={url}
				details={{
					createdAt,
					copyText: title ? `${title}\n\n${displayBody}` : displayBody,
				}}
				translation={translationControl}
				save={saveControl}
				onOpenDetail={openDetail}
				onRemove={onRemove}
			>
				<div className="flex min-w-0 items-center justify-between gap-2">
					<div className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs text-basalt-muted-foreground">
						{producer && <Badge className="uppercase">{producer}</Badge>}
						{authorName && (
							<span className="truncate font-medium text-basalt-foreground">{authorName}</span>
						)}
						{authorName && <span aria-hidden="true">·</span>}
						<time dateTime={createdAt} title={fullDateTitle} className="shrink-0 tabular-nums">
							{formatTimeAgo(createdAt, "compact", nowMs)}
						</time>
					</div>
					<div className="flex shrink-0 items-center gap-1.5">
						{isTranslated && (
							<span className="rounded-basalt-xs bg-basalt-muted px-1.5 py-0.5 text-[10px] font-medium leading-none text-basalt-muted-foreground">
								Translated
							</span>
						)}
						<SourceChip sourceType={sourceType} variant="subtle" />
					</div>
				</div>

				{title && <h3 className="text-[13.5px] font-semibold leading-snug">{title}</h3>}
				<ExpandableText
					key={displayBody}
					lines={POST_TEXT_CLAMP_LINES}
					className="break-words text-[13.5px] leading-[1.5] whitespace-pre-wrap text-basalt-foreground/90"
				>
					<RichPostText text={displayBody} />
				</ExpandableText>
			</PostCardShell>

			{detailOpen && (
				<CustomItemDetailDialog
					open={detailOpen}
					onOpenChange={setDetailOpen}
					returnFocusRef={detailOpenerRef}
					title={title}
					body={displayBody}
					createdAt={createdAt}
					authorName={authorName}
					producer={producer}
					url={url}
					insightText={actions.summaryText}
					translation={translationControl}
					save={saveControl}
				/>
			)}
		</>
	);
}
