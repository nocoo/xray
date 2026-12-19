import type { SourceType } from "@xray/shared";

import { ExpandableText } from "@/components/expandable-text";
import { useNow } from "@/hooks/use-now";
import { POST_TEXT_CLAMP_LINES } from "@/lib/expandable-text";
import { formatTimeAgo } from "@/lib/utils";

import { PostCardShell, type TranslationResult, usePostCardActions } from "./post-card-shell";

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
	const actions = usePostCardActions({
		watchlistId,
		itemId,
		initialTranslation,
		missingContextMessage: "Translate requires watchlist context.",
		saveUrl: url,
		saveNote: title || body.slice(0, 200),
		onTranslated,
	});
	const displayBody =
		actions.lang === "zh" && actions.hasTranslation ? (actions.translatedText ?? body) : body;

	return (
		<PostCardShell
			data-testid="custom-item-card"
			sourceType={sourceType}
			translateError={actions.translateError}
			hasTranslation={actions.hasTranslation}
			showInsight={actions.lang === "zh" && Boolean(actions.summaryText)}
			insightText={actions.summaryText}
			url={url}
			translation={
				watchlistId != null || actions.hasTranslation
					? {
							showing: actions.hasTranslation
								? actions.lang === "zh"
									? "translated"
									: "original"
								: undefined,
							loading: actions.translating,
							onClick: actions.toggleTranslation,
						}
					: undefined
			}
			save={
				actions.canSave
					? { state: actions.zhetoStatus, onClick: () => void actions.save() }
					: undefined
			}
			onRemove={onRemove}
		>
			<div className="flex flex-wrap items-center gap-2 pr-16">
				{producer && (
					<span className="rounded-full bg-basalt-accent px-2 py-0.5 text-xs font-medium tracking-wide text-basalt-muted-foreground uppercase">
						{producer}
					</span>
				)}
				<span className="text-xs text-basalt-muted-foreground">
					{formatTimeAgo(createdAt, "compact", nowMs)}
				</span>
				{authorName && <span className="text-xs text-basalt-muted-foreground">· {authorName}</span>}
			</div>

			{title && <h3 className="pr-14 text-sm font-semibold">{title}</h3>}
			<ExpandableText
				key={displayBody}
				lines={POST_TEXT_CLAMP_LINES}
				className="text-sm leading-relaxed whitespace-pre-wrap text-basalt-foreground/90"
			>
				{displayBody}
			</ExpandableText>
		</PostCardShell>
	);
}
