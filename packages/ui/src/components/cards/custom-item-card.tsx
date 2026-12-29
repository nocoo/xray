import { Badge } from "@nocoo/basalt";
import type { ItemPreview, SourceType } from "@xray/shared";
import { type Ref, useCallback, useEffect, useMemo, useRef, useState } from "react";

import { requestItemPreview } from "@/api/item-preview";
import { ExpandableText } from "@/components/expandable-text";
import { hasRichPreview, LinkPreviewCard } from "@/components/link-preview-card";
import { SourceChip } from "@/components/source-chip";
import {
	POST_TEXT_CLAMP_LINES,
	PURE_TEXT_CLAMP_LINES,
	shouldOpenTextInDialog,
} from "@/lib/expandable-text";
import { compactPostText, isRedundantPreviewTitle } from "@/lib/tweet-presentation";

import { PostCardShell, type TranslationResult, usePostCardActions } from "./post-card-shell";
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
	onRemove,
	watchlistId,
	itemId,
	initialTranslation,
	onTranslated,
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
				if (hasRichPreview(resolved)) onPreviewLoaded?.(resolved);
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
				cardRef={bindRefs}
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
					<div className="flex min-w-0 flex-wrap items-center gap-2 text-xs text-basalt-muted-foreground">
						{producer && <Badge className="uppercase">{producer}</Badge>}
						{authorName && (
							<span className="truncate font-semibold text-basalt-foreground">{authorName}</span>
						)}
					</div>
					<div className="flex shrink-0 items-center gap-2">
						{isTranslated && (
							<span className="rounded-basalt-xs bg-basalt-muted px-2 py-1 text-basalt-xs font-medium leading-none text-basalt-muted-foreground">
								Translated
							</span>
						)}
						<SourceChip sourceType={sourceType} variant="subtle" />
					</div>
				</div>

				{title && <h3 className="text-xs font-semibold leading-snug">{title}</h3>}
				<ExpandableText
					lines={loadedPreview?.imageUrl ? POST_TEXT_CLAMP_LINES : PURE_TEXT_CLAMP_LINES}
					contentKey={compactBody}
					onOpenDialog={shouldOpenTextInDialog({ text: compactBody }) ? openDetail : undefined}
					className="break-words text-basalt-md leading-5 whitespace-pre-wrap text-basalt-foreground/90"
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
					insightText={actions.summaryText}
					translation={translationControl}
					save={saveControl}
				/>
			)}
		</>
	);
}
