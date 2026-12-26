import { Avatar, AvatarFallback, AvatarImage } from "@nocoo/basalt";
import { BadgeCheck, MessageCircle, Quote, Repeat2 } from "@nocoo/basalt/icons";
import type { SourceType } from "@xray/shared";
import { memo, useCallback, useMemo, useRef, useState } from "react";

import { ExpandableText } from "@/components/expandable-text";
import { SourceChip } from "@/components/source-chip";
import { useNow } from "@/hooks/use-now";
import { POST_TEXT_CLAMP_LINES } from "@/lib/expandable-text";
import { getTweetPresentation } from "@/lib/tweet-presentation";
import type { Tweet } from "@/lib/tweet-types";
import { formatLocalDateTime, formatTimeAgo } from "@/lib/utils";

import type { LightboxMediaItem, LightboxSlide } from "./media-lightbox";
import { PostCardShell, type TranslationResult, usePostCardActions } from "./post-card-shell";
import { TweetDetailDialog } from "./post-detail-dialog";
import { TweetMediaGrid } from "./tweet-media";
import { PostLinkList, QuotedTweetBlock, RichPostText } from "./tweet-parts";

export interface TweetCardProps {
	tweet: Tweet;
	sourceType?: Extract<SourceType, "x.com">;
	className?: string;
	showActionBar?: boolean;
	initialTranslation?: {
		translatedText: string;
		commentText?: string | null;
		quotedTranslatedText?: string | null;
	};
	renderBeforeActionBar?: React.ReactNode;
	onRemove?: () => void;
	watchlistId?: number;
	itemId?: number;
	onTranslated?: (result: TranslationResult) => void;
	onOpenMedia?: (media: LightboxMediaItem) => void;
}

export const TweetCard = memo(function TweetCard({
	tweet,
	sourceType = "x.com",
	className,
	showActionBar = true,
	initialTranslation,
	renderBeforeActionBar,
	onRemove,
	watchlistId,
	itemId,
	onTranslated,
	onOpenMedia,
}: TweetCardProps) {
	const nowMs = useNow();
	const [detailOpen, setDetailOpen] = useState(false);
	const detailOpenerRef = useRef<HTMLElement | null>(null);

	const actions = usePostCardActions({
		watchlistId,
		itemId,
		initialTranslation: initialTranslation
			? {
					translatedText: initialTranslation.translatedText,
					summaryText: initialTranslation.commentText ?? null,
					quotedTranslatedText: initialTranslation.quotedTranslatedText ?? null,
				}
			: undefined,
		missingContextMessage: "Translate requires watchlist context (open item from a watchlist).",
		saveUrl: tweet.url,
		saveNote: `@${tweet.author.username}: ${tweet.text.slice(0, 200)}`,
		onTranslated,
	});

	const openSlide = useCallback(
		(items: LightboxSlide[], index: number, opener: HTMLElement) => {
			onOpenMedia?.({ items, index, opener });
		},
		[onOpenMedia],
	);

	const openDetail = useCallback((opener: HTMLElement) => {
		detailOpenerRef.current = opener;
		setDetailOpen(true);
	}, []);

	const displayTweet = useMemo(() => {
		if (actions.lang !== "zh" || !actions.hasTranslation) return tweet;
		const t = { ...tweet, text: actions.translatedText ?? tweet.text };
		if (t.quoted_tweet && actions.quotedTranslatedText) {
			t.quoted_tweet = { ...t.quoted_tweet, text: actions.quotedTranslatedText };
		}
		return t;
	}, [
		actions.lang,
		actions.hasTranslation,
		tweet,
		actions.translatedText,
		actions.quotedTranslatedText,
	]);

	const presentation = useMemo(() => getTweetPresentation(displayTweet), [displayTweet]);
	const isTranslated = actions.lang === "zh" && actions.hasTranslation;
	const authorInitial = tweet.author.name[0]?.toUpperCase() ?? "X";
	const parsedDate = new Date(tweet.created_at);
	const fullDateTitle = Number.isFinite(parsedDate.getTime())
		? formatLocalDateTime(parsedDate)
		: undefined;
	const hasMainMedia = Boolean(tweet.media && tweet.media.length > 0);

	const translationControl = {
		showing: actions.hasTranslation
			? ((actions.lang === "zh" ? "translated" : "original") as "translated" | "original")
			: undefined,
		loading: actions.translating,
		onClick: actions.toggleTranslation,
	};
	const saveControl = { state: actions.zhetoStatus, onClick: () => void actions.save() };

	return (
		<>
			<PostCardShell
				sourceType={sourceType}
				className={className}
				beforeActionBar={renderBeforeActionBar}
				translateError={actions.translateError}
				hasTranslation={actions.hasTranslation}
				showInsight={isTranslated && Boolean(actions.summaryText)}
				insightText={actions.summaryText}
				showFooter={showActionBar}
				url={tweet.url}
				metrics={tweet.metrics}
				details={{
					createdAt: tweet.created_at,
					lang: tweet.lang,
					copyText: presentation.text || displayTweet.text,
					authorHandle: tweet.author.username,
					authorUrl: `https://x.com/${tweet.author.username}`,
				}}
				translation={translationControl}
				save={saveControl}
				onOpenDetail={openDetail}
				onRemove={onRemove}
			>
				{(tweet.is_retweet || tweet.is_reply || tweet.is_quote) && (
					<div
						className="flex items-center gap-1.5 text-[11px] font-medium text-basalt-muted-foreground"
						data-testid="tweet-context"
					>
						{tweet.is_retweet && (
							<>
								<Repeat2 className="size-3 text-basalt-success" aria-hidden="true" />
								{tweet.retweeted_by ? (
									<span>
										<a
											href={`https://x.com/${tweet.retweeted_by}`}
											target="_blank"
											rel="noopener noreferrer"
											className="hover:underline"
										>
											@{tweet.retweeted_by}
										</a>{" "}
										reposted
									</span>
								) : (
									<span>Reposted</span>
								)}
							</>
						)}
						{tweet.is_reply && (
							<>
								<MessageCircle className="size-3" aria-hidden="true" />
								<span>Replying</span>
							</>
						)}
						{tweet.is_quote && (
							<>
								<Quote className="size-3 text-basalt-info" aria-hidden="true" />
								<span>
									{tweet.quoted_tweet?.author.username
										? `Quoting @${tweet.quoted_tweet.author.username}`
										: "Quoted a post"}
								</span>
							</>
						)}
					</div>
				)}

				<div className="flex min-w-0 items-center gap-2">
					<a
						href={`https://x.com/${tweet.author.username}`}
						target="_blank"
						rel="noopener noreferrer"
						className="shrink-0"
						onClick={(e) => e.stopPropagation()}
					>
						<Avatar className="size-7 ring-1 ring-basalt-border/60 transition-opacity hover:opacity-85">
							{tweet.author.profile_image_url && (
								<AvatarImage
									src={tweet.author.profile_image_url}
									alt={tweet.author.name}
									className="object-cover [dynamic-range-limit:standard]"
								/>
							)}
							<AvatarFallback className="text-[11px] font-semibold">{authorInitial}</AvatarFallback>
						</Avatar>
					</a>
					<div className="flex min-w-0 flex-1 items-center gap-1.5 text-xs">
						<a
							href={`https://x.com/${tweet.author.username}`}
							target="_blank"
							rel="noopener noreferrer"
							title={tweet.author.name}
							className="max-w-[48%] shrink-0 truncate text-[13px] font-semibold text-basalt-foreground hover:underline"
							onClick={(e) => e.stopPropagation()}
						>
							{tweet.author.name}
						</a>
						{tweet.author.is_verified && (
							<BadgeCheck
								className="size-3.5 shrink-0 text-basalt-muted-foreground"
								strokeWidth={1.6}
								aria-label="Verified"
							/>
						)}
						<a
							href={`https://x.com/${tweet.author.username}`}
							target="_blank"
							rel="noopener noreferrer"
							title={`@${tweet.author.username}`}
							className="min-w-0 truncate text-basalt-muted-foreground hover:underline"
							onClick={(e) => e.stopPropagation()}
						>
							@{tweet.author.username}
						</a>
						<span className="shrink-0 text-basalt-muted-foreground" aria-hidden="true">
							·
						</span>
						<time
							dateTime={tweet.created_at}
							title={fullDateTitle}
							className="shrink-0 text-basalt-muted-foreground tabular-nums"
						>
							{formatTimeAgo(tweet.created_at, "compact", nowMs)}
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

				{presentation.text && (
					<ExpandableText
						key={presentation.text}
						lines={POST_TEXT_CLAMP_LINES}
						className="break-words text-[13.5px] leading-[1.5] whitespace-pre-wrap text-basalt-foreground"
					>
						<RichPostText text={presentation.text} urlReplacements={presentation.urlReplacements} />
					</ExpandableText>
				)}

				{hasMainMedia && tweet.media && (
					<TweetMediaGrid
						media={tweet.media}
						tweetId={tweet.id}
						tweetUrl={tweet.url}
						compact
						onOpenSlide={openSlide}
					/>
				)}

				<PostLinkList links={presentation.links} compact />

				{displayTweet.quoted_tweet && (
					<QuotedTweetBlock
						tweet={displayTweet.quoted_tweet}
						compact
						nowMs={nowMs}
						hideMedia={hasMainMedia}
						openTitle={tweet.is_quote ? "Open quoted post on X" : "Open original post on X"}
						onOpenSlide={openSlide}
					/>
				)}
			</PostCardShell>

			{detailOpen && (
				<TweetDetailDialog
					open={detailOpen}
					onOpenChange={setDetailOpen}
					returnFocusRef={detailOpenerRef}
					tweet={displayTweet}
					nowMs={nowMs}
					insightText={actions.summaryText}
					translation={translationControl}
					save={saveControl}
					onOpenSlide={openSlide}
				/>
			)}
		</>
	);
});
