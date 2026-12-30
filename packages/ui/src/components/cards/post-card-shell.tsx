import { LayerCard, toast } from "@nocoo/basalt";
import { Banner } from "@nocoo/basalt/components/banner";
import { MessageSquareQuote } from "@nocoo/basalt/icons";
import type { SourceType } from "@xray/shared";
import { type ReactNode, type Ref, useCallback, useEffect, useState } from "react";

import type { TweetMetrics } from "@/lib/tweet-types";
import { cn } from "@/lib/utils";
import { canSaveToZheto, postZhetoSave, type ZhetoSaveState } from "@/lib/zheto-save";

import {
	type PostFooterDetails,
	type PostFooterTranslation,
	WatchlistCardFooter,
} from "./watchlist-card-footer";

export type CardTranslationData = {
	translatedText: string;
	quotedTranslatedText?: string | null;
	summaryText?: string | null;
};

export function usePostCardActions({
	translation,
	translating = false,
	onTranslate,
	onRetranslate,
	saveUrl,
	saveNote,
}: {
	translation?: CardTranslationData | null;
	translating?: boolean;
	onTranslate?: () => void;
	onRetranslate?: () => void;
	saveUrl?: string | null;
	saveNote: string;
}) {
	const hasTranslation = Boolean(translation?.translatedText?.trim());
	const [showTranslated, setShowTranslated] = useState(hasTranslation);
	const [zhetoStatus, setZhetoStatus] = useState<ZhetoSaveState>("idle");

	// Switch to translated view automatically when a translation first arrives or updates.
	const translatedText = translation?.translatedText ?? null;
	const quotedTranslatedText = translation?.quotedTranslatedText ?? null;
	const summaryText = translation?.summaryText ?? null;

	useEffect(() => {
		if (translatedText?.trim()) {
			setShowTranslated(true);
		} else {
			setShowTranslated(false);
		}
	}, [translatedText, quotedTranslatedText, summaryText]);

	const toggleOrTranslate = useCallback(() => {
		if (hasTranslation) {
			setShowTranslated((prev) => !prev);
			return;
		}
		if (!translating) onTranslate?.();
	}, [hasTranslation, translating, onTranslate]);

	const retranslate = useCallback(() => {
		if (!translating) {
			setShowTranslated(true);
			onRetranslate?.();
		}
	}, [translating, onRetranslate]);

	const save = useCallback(async () => {
		if (!canSaveToZheto(saveUrl) || zhetoStatus === "saving" || zhetoStatus === "saved") return;
		setZhetoStatus("saving");
		const res = await postZhetoSave({ url: saveUrl, note: saveNote });
		if (res.ok) {
			setZhetoStatus("saved");
			toast.success("Saved to zhe.to");
		} else {
			setZhetoStatus("error");
			toast.danger(res.error ?? "Failed to save to zhe.to");
			setTimeout(() => setZhetoStatus("idle"), 3000);
		}
	}, [saveUrl, zhetoStatus, saveNote]);

	const isTranslated = hasTranslation && showTranslated;

	const translationControl: PostFooterTranslation | undefined =
		hasTranslation || onTranslate
			? {
					showing: hasTranslation ? (isTranslated ? "translated" : "original") : undefined,
					loading: translating,
					onClick: toggleOrTranslate,
				}
			: undefined;

	return {
		hasTranslation,
		isTranslated,
		translationControl,
		retranslate: hasTranslation && onRetranslate ? retranslate : undefined,
		zhetoStatus,
		canSave: canSaveToZheto(saveUrl),
		save,
	};
}

export function AiInsightStrip({ text, compact = true }: { text: string; compact?: boolean }) {
	return (
		<div
			data-testid="ai-insight"
			className={cn(
				"rounded-basalt-md border-l-2 border-basalt-tag-violet-foreground/45 bg-basalt-tag-violet/50 text-basalt-foreground/85",
				compact ? "px-3 py-2 text-xs leading-relaxed" : "px-4 py-3 text-sm leading-relaxed",
			)}
		>
			<span className="mr-2 inline-flex items-center gap-1 font-semibold text-basalt-tag-violet-foreground">
				<MessageSquareQuote className="size-3 shrink-0" aria-hidden="true" />
				AI Insight
			</span>
			<span className={compact ? "line-clamp-3" : undefined}>{text}</span>
		</div>
	);
}

export function PostCardShell({
	cardRef,
	sourceType,
	className,
	"data-testid": testId,
	children,
	beforeActionBar,
	translateError,
	showInsight,
	insightText,
	showFooter = true,
	url,
	metrics,
	details,
	translation,
	onRetranslate,
	save,
	onOpenDetail,
	onRemove,
}: {
	cardRef?: Ref<HTMLDivElement>;
	sourceType: SourceType;
	className?: string;
	"data-testid"?: string;
	children: ReactNode;
	beforeActionBar?: ReactNode;
	translateError?: string | null;
	showInsight?: boolean;
	insightText?: string | null;
	showFooter?: boolean;
	url?: string | null;
	metrics?: TweetMetrics;
	details?: PostFooterDetails;
	translation?: PostFooterTranslation;
	onRetranslate?: () => void;
	save?: { state: ZhetoSaveState; onClick: () => void };
	onOpenDetail?: (opener: HTMLElement) => void;
	onRemove?: () => void;
}) {
	return (
		<LayerCard
			ref={cardRef}
			data-testid={testId}
			data-source-type={sourceType}
			padding="none"
			outlined
			className={cn("group flex min-w-0 flex-col", className)}
		>
			<LayerCard.Body className="space-y-2">
				{children}
				{showInsight && insightText && <AiInsightStrip text={insightText} compact />}
			</LayerCard.Body>

			{beforeActionBar}

			{translateError && (
				<Banner
					role="alert"
					tone="danger"
					size="sm"
					data-testid="card-translate-error"
					description={translateError}
					className="rounded-none border-t border-basalt-danger/30 text-xs"
				/>
			)}

			{showFooter && (
				<WatchlistCardFooter
					url={url}
					metrics={metrics}
					details={details}
					translation={translation}
					onRetranslate={onRetranslate}
					save={save}
					onOpenDetail={onOpenDetail}
					onRemove={onRemove}
				/>
			)}
		</LayerCard>
	);
}
