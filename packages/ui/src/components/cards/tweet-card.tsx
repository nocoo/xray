import { Button } from "@nocoo/basalt";
import { MessageCircle, Quote, Repeat2 } from "@nocoo/basalt/icons";
import type { ItemPreview, SourceType } from "@xray/shared";
import { memo, type Ref, useCallback, useEffect, useMemo, useRef, useState } from "react";

import { requestItemPreview } from "@/api/item-preview";
import { ExpandableText } from "@/components/expandable-text";
import { XVerified } from "@/components/icons/x-verified";
import { hasRichPreview, LinkPreviewCard } from "@/components/link-preview-card";
import { SourceChip } from "@/components/source-chip";
import { XAvatar } from "@/components/x-avatar";
import { useNow } from "@/hooks/use-now";
import {
	POST_TEXT_CLAMP_LINES,
	PURE_TEXT_CLAMP_LINES,
	shouldOpenTextInDialog,
} from "@/lib/expandable-text";
import {
	compactPostText,
	extractFallbackArticle,
	getTweetPresentation,
	isArticleBodyDuplicate,
	isRedundantPreviewTitle,
	referencedPostToTweet,
} from "@/lib/tweet-presentation";
import type { Tweet } from "@/lib/tweet-types";

import type { LightboxMediaItem, LightboxSlide } from "./media-lightbox";
import { PostCardShell, type TranslationResult, usePostCardActions } from "./post-card-shell";
import { TweetDetailDialog } from "./post-detail-dialog";
import { TweetMediaGrid } from "./tweet-media";
import { PostLinkList, QuotedTweetBlock, RichPostText } from "./tweet-parts";

export interface TweetCardProps {
	cardRef?: Ref<HTMLDivElement>;
	tweet: Tweet;
	sourceType?: Extract<SourceType, "x.com">;
	className?: string;
	showActionBar?: boolean;
	truncated?: boolean;
	initialPreview?: ItemPreview | null;
	onPreviewLoaded?: (preview: ItemPreview) => void;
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
	cardRef,
	tweet,
	sourceType = "x.com",
	className,
	showActionBar = true,
	truncated = false,
	initialPreview,
	onPreviewLoaded,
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

	const resolvedQuotedTweet = useMemo(
		() =>
			displayTweet.quoted_tweet ??
			(loadedPreview?.post ? referencedPostToTweet(loadedPreview.post) : undefined),
		[displayTweet.quoted_tweet, loadedPreview],
	);
	const resolvedTweet = useMemo(
		() =>
			resolvedQuotedTweet && !displayTweet.quoted_tweet
				? { ...displayTweet, quoted_tweet: resolvedQuotedTweet }
				: displayTweet,
		[displayTweet, resolvedQuotedTweet],
	);
	const presentation = useMemo(() => getTweetPresentation(resolvedTweet), [resolvedTweet]);
	const originalPresentation = useMemo(
		() => (resolvedTweet === tweet ? presentation : getTweetPresentation(tweet)),
		[resolvedTweet, tweet, presentation],
	);
	const isTranslated = actions.lang === "zh" && actions.hasTranslation;
	const authorInitial = tweet.author.name[0]?.toUpperCase() ?? "X";
	const hasMainMedia = Boolean(tweet.media && tweet.media.length > 0);
	const fallbackArticle = useMemo(
		() => (hasMainMedia ? null : extractFallbackArticle(originalPresentation.text, truncated)),
		[hasMainMedia, originalPresentation.text, truncated],
	);

	const needsPreviewFetch =
		watchlistId != null &&
		itemId != null &&
		!loadedPreview &&
		(Boolean(tweet.referenced_id) ||
			originalPresentation.links.length > 0 ||
			(!hasMainMedia && (truncated || tweet.text.length >= 600 || Boolean(fallbackArticle))));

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

	const effectivePreview = useMemo<ItemPreview | null>(() => {
		if (loadedPreview?.post) return null;
		if (hasRichPreview(loadedPreview)) return loadedPreview;
		if (fallbackArticle) {
			return {
				kind: "x_article",
				url: tweet.url,
				title: fallbackArticle.title,
				description: fallbackArticle.lead,
				imageUrl: null,
				siteName: "X Article",
			};
		}
		return null;
	}, [loadedPreview, fallbackArticle, tweet.url]);

	const compactText = useMemo(() => compactPostText(presentation.text), [presentation.text]);
	const hideBodyText = Boolean(
		(!isTranslated &&
			effectivePreview?.kind === "x_article" &&
			isArticleBodyDuplicate(presentation.text, effectivePreview.title)) ||
		(!isTranslated &&
			loadedPreview?.post?.relation === "retweeted" &&
			/^RT\s+@/i.test(presentation.text)),
	);
	const hidePreviewTitle = Boolean(
		effectivePreview &&
		effectivePreview.kind !== "x_article" &&
		!hideBodyText &&
		isRedundantPreviewTitle(presentation.text, effectivePreview.title),
	);
	const hasVisualBlock = hasMainMedia || Boolean(effectivePreview?.imageUrl);
	const bodyClampLines = hasVisualBlock ? POST_TEXT_CLAMP_LINES : PURE_TEXT_CLAMP_LINES;
	const openBodyInDialog = shouldOpenTextInDialog({
		text: compactText,
		truncated,
		isArticle: effectivePreview?.kind === "x_article",
	});
	const showArticleDialogLink = Boolean(
		hideBodyText &&
		effectivePreview?.kind === "x_article" &&
		compactText.length > (effectivePreview.description?.length ?? 0) + 80,
	);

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
				cardRef={bindRefs}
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
						className="flex items-center gap-2 text-basalt-xs font-medium text-basalt-muted-foreground"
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
								<span>
									{resolvedQuotedTweet?.author.username &&
									resolvedQuotedTweet.author.username !== "unknown"
										? `Replying to @${resolvedQuotedTweet.author.username}`
										: "Replying"}
								</span>
							</>
						)}
						{tweet.is_quote && (
							<>
								<Quote className="size-3 text-basalt-info" aria-hidden="true" />
								<span>
									{resolvedQuotedTweet?.author.username &&
									resolvedQuotedTweet.author.username !== "unknown"
										? `Quoting @${resolvedQuotedTweet.author.username}`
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
						<XAvatar
							avatarUrl={tweet.author.profile_image_url}
							handle={
								tweet.author.username.toLowerCase() !== "unknown"
									? tweet.author.username
									: undefined
							}
							alt={tweet.author.name}
							fallback={authorInitial}
							className="size-6 ring-1 ring-basalt-border/60 transition-opacity hover:opacity-85"
							fallbackClassName="text-basalt-xs font-semibold"
						/>
					</a>
					<div className="flex min-w-0 flex-1 items-center gap-2">
						<a
							href={`https://x.com/${tweet.author.username}`}
							target="_blank"
							rel="noopener noreferrer"
							title={tweet.author.name}
							className="max-w-1/2 shrink-0 truncate text-xs font-semibold text-basalt-foreground hover:underline"
							onClick={(e) => e.stopPropagation()}
						>
							{tweet.author.name}
						</a>
						{tweet.author.is_verified && <XVerified className="size-3.5" />}
						<a
							href={`https://x.com/${tweet.author.username}`}
							target="_blank"
							rel="noopener noreferrer"
							title={`@${tweet.author.username}`}
							className="min-w-0 truncate text-basalt-xs text-basalt-muted-foreground hover:underline"
							onClick={(e) => e.stopPropagation()}
						>
							@{tweet.author.username}
						</a>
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

				{compactText && !hideBodyText && (
					<ExpandableText
						lines={bodyClampLines}
						contentKey={compactText}
						onOpenDialog={openBodyInDialog ? openDetail : undefined}
						className="break-words text-basalt-md leading-5 whitespace-pre-wrap text-basalt-foreground"
					>
						<RichPostText text={compactText} urlReplacements={presentation.urlReplacements} />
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

				{effectivePreview ? (
					<div className="min-w-0">
						<LinkPreviewCard
							url={effectivePreview.url || presentation.links[0]?.url || tweet.url}
							kind={effectivePreview.kind}
							preview={effectivePreview}
							fallbackLabel={presentation.links[0]?.displayLabel}
							variant={hasMainMedia ? "strip" : "card"}
							hideTitle={hidePreviewTitle}
						/>
						{showArticleDialogLink && (
							<Button
								type="button"
								variant="link"
								size="sm"
								data-testid="expandable-text-toggle"
								className="mt-1 h-auto px-0 text-xs"
								onClick={(e) => {
									e.stopPropagation();
									openDetail(e.currentTarget);
								}}
							>
								See more
							</Button>
						)}
					</div>
				) : (
					<PostLinkList links={presentation.links} compact />
				)}

				{resolvedQuotedTweet && (
					<QuotedTweetBlock
						tweet={resolvedQuotedTweet}
						compact
						nowMs={nowMs}
						hideMedia={hasMainMedia}
						openTitle={
							tweet.is_quote
								? "Open quoted post on X"
								: tweet.is_reply
									? "Open replied post on X"
									: "Open original post on X"
						}
						onOpenSlide={openSlide}
						onOpenDetail={openDetail}
					/>
				)}
			</PostCardShell>

			{detailOpen && (
				<TweetDetailDialog
					open={detailOpen}
					onOpenChange={setDetailOpen}
					returnFocusRef={detailOpenerRef}
					tweet={resolvedTweet}
					preview={effectivePreview}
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
