import { LayerCard, toast } from "@nocoo/basalt";
import { Banner } from "@nocoo/basalt/components/banner";
import { MessageSquareQuote } from "@nocoo/basalt/icons";
import type { SourceType } from "@xray/shared";
import {
	type ReactNode,
	type Ref,
	useCallback,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";

import { animateInsightReveal } from "@/lib/motion";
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
	const [bodyRevealKey, setBodyRevealKey] = useState(0);
	const [quoteRevealKey, setQuoteRevealKey] = useState(0);
	const [insightRevealKey, setInsightRevealKey] = useState(0);

	const translatedText = translation?.translatedText ?? null;
	const quotedTranslatedText = translation?.quotedTranslatedText ?? null;
	const summaryText = translation?.summaryText ?? null;

	const prevBodyRef = useRef<string | null>(translatedText);
	const prevQuoteRef = useRef<string | null>(quotedTranslatedText);
	const prevSummaryRef = useRef<string | null>(summaryText);

	useEffect(() => {
		const bodyChanged = prevBodyRef.current !== translatedText;
		const quoteChanged = prevQuoteRef.current !== quotedTranslatedText;
		const summaryChanged = prevSummaryRef.current !== summaryText;
		prevBodyRef.current = translatedText;
		prevQuoteRef.current = quotedTranslatedText;
		prevSummaryRef.current = summaryText;

		if (!bodyChanged && !quoteChanged && !summaryChanged) return;

		if (translatedText?.trim()) {
			setShowTranslated(true);
		} else {
			setShowTranslated(false);
		}
		if (bodyChanged) setBodyRevealKey((k) => k + 1);
		if (quoteChanged) setQuoteRevealKey((k) => k + 1);
		if (summaryChanged) setInsightRevealKey((k) => k + 1);
	}, [translatedText, quotedTranslatedText, summaryText]);

	const toggleOrTranslate = useCallback(() => {
		if (hasTranslation) {
			setShowTranslated((prev) => !prev);
			setBodyRevealKey((k) => k + 1);
			setQuoteRevealKey((k) => k + 1);
			setInsightRevealKey((k) => k + 1);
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
		bodyRevealKey,
		quoteRevealKey,
		insightRevealKey,
		translationControl,
		retranslate: hasTranslation && onRetranslate ? retranslate : undefined,
		zhetoStatus,
		canSave: canSaveToZheto(saveUrl),
		save,
	};
}

export function AiInsightStrip({
	text,
	compact = true,
	revealKey = 0,
}: {
	text: string;
	compact?: boolean;
	revealKey?: number;
}) {
	const ref = useRef<HTMLDivElement>(null);

	useLayoutEffect(() => {
		if (revealKey <= 0) return;
		const anim = animateInsightReveal(ref.current);
		return () => {
			anim?.cancel();
		};
	}, [revealKey]);

	return (
		<div
			ref={ref}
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
	translating = false,
	translateError,
	showInsight,
	insightText,
	insightRevealKey = 0,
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
	translating?: boolean;
	translateError?: string | null;
	showInsight?: boolean;
	insightText?: string | null;
	insightRevealKey?: number;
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
			data-translating={translating ? "true" : undefined}
			padding="none"
			outlined
			className={cn(
				"group flex min-w-0 flex-col transition-shadow duration-300",
				translating && "ring-basalt-primary/30",
				className,
			)}
		>
			<LayerCard.Body className="min-h-0 flex-1 space-y-2 overflow-hidden">
				{children}
				{showInsight && insightText && (
					<AiInsightStrip text={insightText} compact revealKey={insightRevealKey} />
				)}
			</LayerCard.Body>

			{beforeActionBar}

			{translateError && (
				<Banner
					role="alert"
					tone="danger"
					size="sm"
					data-testid="card-translate-error"
					description={translateError}
					className="shrink-0 rounded-none border-t border-basalt-danger/30 text-xs"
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
