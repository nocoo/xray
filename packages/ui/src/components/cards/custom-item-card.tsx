import { Badge } from "@nocoo/basalt";
import type { ItemPreview, SourceType } from "@xray/shared";
import { memo, type Ref, useCallback, useEffect, useMemo, useRef, useState } from "react";

import { requestItemPreview } from "@/api/item-preview";
import { ExpandableText } from "@/components/expandable-text";
import {
	hasItemPreviewData,
	hasRichPreview,
	LinkPreviewCard,
} from "@/components/link-preview-card";
import { SourceChip } from "@/components/source-chip";
import {
	POST_TEXT_CLAMP_LINES,
	PURE_TEXT_CLAMP_LINES,
	shouldOpenTextInDialog,
} from "@/lib/expandable-text";
import { compactPostText, isRedundantPreviewTitle } from "@/lib/tweet-presentation";
import { cn } from "@/lib/utils";

import { type CardTranslationData, PostCardShell, usePostCardActions } from "./post-card-shell";
import { CustomItemDetailDialog } from "./post-detail-dialog";
import { RichPostText } from "./tweet-parts";

export type CustomItemCardProps = {
	cardRef?: Ref<HTMLDivElement>;
	title: string | null;
	body: string;
	createdAt: string;
	url?: string | null;
	authorName?: string | null;
	sourceType?: Extract<SourceType, "custom">;
	producer?: string | null;
	initialPreview?: ItemPreview | null;
	onPreviewLoaded?: (preview: ItemPreview) => void;
	translation?: CardTranslationData | null;
	translating?: boolean;
	translateError?: string | null;
	onTranslate?: () => void;
	onRetranslate?: () => void;
	onRemove?: () => void;
	watchlistId?: number;
	itemId?: number;
};

/** Custom / push item card — source_type=custom, distinct from x.com tweet cards. */
export const CustomItemCard = memo(function CustomItemCard({
	cardRef,
	title,
	body,
	createdAt,
	url,
	authorName,
	sourceType = "custom",
	producer,
	initialPreview,
	onPreviewLoaded,
	translation,
	translating = false,
	translateError = null,
	onTranslate,
	onRetranslate,
	onRemove,
	watchlistId,
	itemId,
}: CustomItemCardProps) {
	const [detailOpen, setDetailOpen] = useState(false);
	const detailOpenerRef = useRef<HTMLElement | null>(null);
	const localCardRef = useRef<HTMLDivElement | null>(null);
	const [loadedPreview, setLoadedPreview] = useState<ItemPreview | null>(initialPreview ?? null);

	useEffect(() => {
		setLoadedPreview(initialPreview ?? null);
	}, [initialPreview]);

	const bindRefs = useCallback(
		(el: HTMLDivElement | null) => {
			localCardRef.current = el;
			if (typeof cardRef === "function") cardRef(el);
			else if (cardRef && "current" in cardRef) {
				(cardRef as { current: HTMLDivElement | null }).current = el;
			}
		},
		[cardRef],
	);

	const actions = usePostCardActions({
		translation,
		translating,
		onTranslate,
		onRetranslate,
		saveUrl: url,
		saveNote: title || body.slice(0, 200),
	});
	const displayBody = actions.isTranslated ? (translation?.translatedText ?? body) : body;
	const compactBody = useMemo(() => compactPostText(displayBody), [displayBody]);

	const needsPreviewFetch =
		watchlistId != null && itemId != null && !loadedPreview && Boolean(url?.startsWith("https://"));

	useEffect(() => {
		if (!needsPreviewFetch || watchlistId == null || itemId == null) return;
		let cancelled = false;
		const trigger = () => {
			void requestItemPreview(watchlistId, itemId).then((resolved) => {
				if (cancelled || !resolved) return;
				setLoadedPreview(resolved);
				if (hasItemPreviewData(resolved)) onPreviewLoaded?.(resolved);
			});
		};
		if (typeof IntersectionObserver === "undefined") {
			trigger();
			return () => {
				cancelled = true;
			};
		}
		const el = localCardRef.current;
		if (!el) return;
		const io = new IntersectionObserver(
			(entries) => {
				if (entries.some((entry) => entry.isIntersecting)) {
					io.disconnect();
					trigger();
				}
			},
			{ rootMargin: "200px 0px" },
		);
		io.observe(el);
		return () => {
			cancelled = true;
			io.disconnect();
		};
	}, [needsPreviewFetch, watchlistId, itemId, onPreviewLoaded]);

	const openDetail = useCallback((opener: HTMLElement) => {
		detailOpenerRef.current = opener;
		setDetailOpen(true);
	}, []);

	const saveControl = actions.canSave
		? { state: actions.zhetoStatus, onClick: () => void actions.save() }
		: undefined;

	return (
		<>
			<PostCardShell
				cardRef={bindRefs}
				data-testid="custom-item-card"
				sourceType={sourceType}
				translating={translating}
				translateError={translateError}
				showInsight={actions.isTranslated && Boolean(translation?.summaryText)}
				insightText={translation?.summaryText ?? null}
				insightRevealKey={actions.insightRevealKey}
				url={url}
				details={{
					createdAt,
					copyText: title ? `${title}\n\n${displayBody}` : displayBody,
				}}
				translation={actions.translationControl}
				onRetranslate={actions.retranslate}
				save={saveControl}
				onOpenDetail={openDetail}
				onRemove={onRemove}
			>
				<div className="flex min-w-0 items-center justify-between gap-2">
					<div className="flex min-w-0 flex-wrap items-center gap-2 text-xs text-basalt-muted-foreground">
						{producer && <Badge className="uppercase">{producer}</Badge>}
						{authorName && (
							<span className="truncate font-semibold text-basalt-foreground">{authorName}</span>
						)}
					</div>
					<div className="flex shrink-0 items-center gap-2">
						<SourceChip sourceType={sourceType} />
					</div>
				</div>

				{title && <h3 className="text-xs font-semibold leading-snug">{title}</h3>}
				<ExpandableText
					lines={loadedPreview?.imageUrl ? POST_TEXT_CLAMP_LINES : PURE_TEXT_CLAMP_LINES}
					contentKey={compactBody}
					revealKey={actions.bodyRevealKey}
					onOpenDialog={shouldOpenTextInDialog({ text: compactBody }) ? openDetail : undefined}
					className={cn(
						"break-words text-basalt-md leading-5 whitespace-pre-wrap text-basalt-foreground/90",
						translating && "animate-translating-pulse",
					)}
				>
					<RichPostText text={compactBody} />
				</ExpandableText>
				{url && hasRichPreview(loadedPreview) && loadedPreview && (
					<LinkPreviewCard
						url={url}
						kind={loadedPreview.kind}
						preview={loadedPreview}
						variant="card"
						hideTitle={Boolean(title && isRedundantPreviewTitle(title, loadedPreview.title))}
					/>
				)}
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
					preview={loadedPreview}
					insightText={translation?.summaryText ?? null}
					bodyRevealKey={actions.bodyRevealKey}
					insightRevealKey={actions.insightRevealKey}
					translateError={translateError}
					translation={actions.translationControl}
					onRetranslate={actions.retranslate}
					save={saveControl}
				/>
			)}
		</>
	);
});
