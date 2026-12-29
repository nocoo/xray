import { LayerCard } from "@nocoo/basalt";
import { MessageSquareQuote } from "@nocoo/basalt/icons";
import type { SourceType } from "@xray/shared";
import { type ReactNode, type Ref, useCallback, useEffect, useState } from "react";

import { translateWatchlist } from "@/api/ai";
import { readTranslateRow } from "@/lib/translate-result";
import type { TweetMetrics } from "@/lib/tweet-types";
import { cn } from "@/lib/utils";
import { canSaveToZheto, postZhetoSave, type ZhetoSaveState } from "@/lib/zheto-save";

import { type PostFooterDetails, WatchlistCardFooter } from "./watchlist-card-footer";

export type TranslationResult = {
	translatedText: string;
	quotedTranslatedText?: string | null;
	summaryText?: string | null;
};

export function usePostCardActions({
	watchlistId,
	itemId,
	initialTranslation,
	missingContextMessage,
	saveUrl,
	saveNote,
	onTranslated,
}: {
	watchlistId?: number;
	itemId?: number;
	initialTranslation?: {
		translatedText: string;
		summaryText?: string | null;
		quotedTranslatedText?: string | null;
	};
	missingContextMessage: string;
	saveUrl?: string | null;
	saveNote: string;
	onTranslated?: (result: TranslationResult) => void;
}) {
	const [lang, setLang] = useState<"zh" | "en">(initialTranslation?.translatedText ? "zh" : "en");
	const [translatedText, setTranslatedText] = useState(initialTranslation?.translatedText ?? null);
	const [summaryText, setSummaryText] = useState(initialTranslation?.summaryText ?? null);
	const [quotedTranslatedText, setQuotedTranslatedText] = useState(
		initialTranslation?.quotedTranslatedText ?? null,
	);
	const [translating, setTranslating] = useState(false);
	const [translateError, setTranslateError] = useState<string | null>(null);
	const [zhetoStatus, setZhetoStatus] = useState<ZhetoSaveState>("idle");

	useEffect(() => {
		if (!initialTranslation?.translatedText) return;
		setTranslatedText(initialTranslation.translatedText);
		setSummaryText(initialTranslation.summaryText ?? null);
		setQuotedTranslatedText(initialTranslation.quotedTranslatedText ?? null);
		setLang("zh");
		setTranslateError(null);
	}, [
		initialTranslation?.translatedText,
		initialTranslation?.summaryText,
		initialTranslation?.quotedTranslatedText,
	]);

	const translate = useCallback(async () => {
		if (translating) return;
		if (watchlistId == null || itemId == null) {
			setTranslateError(missingContextMessage);
			return;
		}
		setTranslating(true);
		setTranslateError(null);
		try {
			const res = await translateWatchlist(watchlistId, { item_ids: [itemId], limit: 1 });
			const row = res.results.find((r) => r.id === itemId) ?? res.results[0];
			const parsed = readTranslateRow(row);
			if (parsed.status === "pending") return;
			if (parsed.status === "failed") throw new Error(parsed.error);
			setTranslatedText(parsed.translatedText);
			setSummaryText(parsed.summaryText);
			setQuotedTranslatedText(parsed.quotedTranslatedText);
			setLang("zh");
			onTranslated?.({
				translatedText: parsed.translatedText,
				quotedTranslatedText: parsed.quotedTranslatedText,
				summaryText: parsed.summaryText,
			});
		} catch (e) {
			setTranslateError(e instanceof Error ? e.message : String(e));
		} finally {
			setTranslating(false);
		}
	}, [translating, watchlistId, itemId, missingContextMessage, onTranslated]);

	const save = useCallback(async () => {
		if (!canSaveToZheto(saveUrl) || zhetoStatus === "saving" || zhetoStatus === "saved") return;
		setZhetoStatus("saving");
		const res = await postZhetoSave({ url: saveUrl, note: saveNote });
		if (res.ok) {
			setZhetoStatus("saved");
		} else {
			setZhetoStatus("error");
			setTimeout(() => setZhetoStatus("idle"), 3000);
		}
	}, [saveUrl, zhetoStatus, saveNote]);

	const hasTranslation = Boolean(translatedText);
	return {
		lang,
		hasTranslation,
		translatedText,
		summaryText,
		quotedTranslatedText,
		translating,
		translateError,
		zhetoStatus,
		canSave: canSaveToZheto(saveUrl),
		toggleTranslation: () => {
			if (hasTranslation) setLang((current) => (current === "zh" ? "en" : "zh"));
			else void translate();
		},
		save,
	};
}

export function AiInsightStrip({ text, compact = true }: { text: string; compact?: boolean }) {
	return (
		<div
			data-testid="ai-insight"
			className={cn(
				"rounded-basalt-md border-l-2 border-basalt-tag-violet-foreground/45 bg-basalt-tag-violet/50 text-basalt-foreground/85",
				compact ? "px-2.5 py-1.5 text-xs leading-relaxed" : "px-3.5 py-2.5 text-sm leading-relaxed",
			)}
		>
			<span className="mr-1.5 inline-flex items-center gap-1 font-semibold text-basalt-tag-violet-foreground">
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
	hasTranslation,
	showInsight,
	insightText,
	showFooter = true,
	url,
	metrics,
	details,
	translation,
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
	translateError: string | null;
	hasTranslation: boolean;
	showInsight: boolean;
	insightText: string | null;
	showFooter?: boolean;
	url?: string | null;
	metrics?: TweetMetrics;
	details?: PostFooterDetails;
	translation?: { showing?: "original" | "translated"; loading: boolean; onClick: () => void };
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
			className={cn("group flex min-w-0 flex-col overflow-hidden", className)}
		>
			<LayerCard.Body className="space-y-2 p-3">
				{children}
				{showInsight && insightText && <AiInsightStrip text={insightText} compact />}
			</LayerCard.Body>

			{beforeActionBar}

			{translateError && !hasTranslation && (
				<div className="border-t border-basalt-danger/30 bg-basalt-danger-tint px-3 py-1.5">
					<p className="break-all text-xs text-basalt-danger">{translateError}</p>
				</div>
			)}

			{showFooter && (
				<WatchlistCardFooter
					url={url}
					metrics={metrics}
					details={details}
					translation={translation}
					save={save}
					onOpenDetail={onOpenDetail}
					onRemove={onRemove}
				/>
			)}
		</LayerCard>
	);
}
