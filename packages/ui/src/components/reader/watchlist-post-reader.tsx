import { Badge, Button, LayerCard, ThemeToggle } from "@nocoo/basalt";
import { AppHeader } from "@nocoo/basalt/components/app-header";
import { Banner } from "@nocoo/basalt/components/banner";
import { PageHeader } from "@nocoo/basalt/components/page-header";
import {
	Popover,
	PopoverContent,
	PopoverTitle,
	PopoverTrigger,
} from "@nocoo/basalt/components/popover";
import {
	ArrowLeft,
	ArrowLeftRight,
	BookOpen,
	Check,
	ChevronLeft,
	ChevronRight,
	Clock,
	Ellipsis,
	ExternalLink,
	Languages,
	LinkIcon,
	MessageCircle,
	Quote,
	RefreshCw,
	Repeat2,
	Trash2,
} from "@nocoo/basalt/icons";
import type { ItemPreview } from "@xray/shared";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import type { TimelineItem } from "@/api/watchlists";
import { ActionTooltip } from "@/components/action-tooltip";
import type { LightboxMediaItem, LightboxSlide } from "@/components/cards/media-lightbox";
import { AiInsightStrip, usePostCardActions } from "@/components/cards/post-card-shell";
import { TweetMediaGrid } from "@/components/cards/tweet-media";
import { PostLinkList, QuotedTweetBlock, RichPostText } from "@/components/cards/tweet-parts";
import { PostActionButtons } from "@/components/cards/watchlist-card-footer";
import { ChannelMarkdown } from "@/components/channel-markdown";
import { CopyTextButton } from "@/components/copy-text-button";
import { XVerified } from "@/components/icons/x-verified";
import { EnvironmentSwitch } from "@/components/layout/environment-switch";
import { hasRichPreview, LinkPreviewCard } from "@/components/link-preview-card";
import { ArticleSkeleton } from "@/components/loading-skeletons";
import { SectionLabel } from "@/components/section-label";
import { SourceChip } from "@/components/source-chip";
import { TagLabels } from "@/components/tag-labels";
import { XAvatar } from "@/components/x-avatar";
import { useAuthUserOptional } from "@/hooks/me-context";
import { useItemPreview } from "@/hooks/use-item-preview";
import { useIsMobile } from "@/hooks/use-mobile";
import { readerAction } from "@/lib/channel-reader";
import { animateTextReveal } from "@/lib/motion";
import {
	extractFallbackArticle,
	getTweetPresentation,
	hasRawTweetUrl,
	isRedundantPreviewTitle,
	looksLikeMarkdown,
	normalizeDetailText,
	prepareArticleMarkdown,
	referencedPostToTweet,
	stripDuplicateArticleHeading,
	stripTrailingMediaTco,
} from "@/lib/tweet-presentation";
import { cn, formatLocalDateTime } from "@/lib/utils";
import { resolveIcon } from "@/lib/watchlist-icons";
import { itemToTweet } from "@/viewmodels/watchlist-detail-vm";

import { PostMetricsBar } from "./post-metrics-bar";
import { ReaderPreferencesPopover, ReaderPreferencesToolbar } from "./reader-preferences-controls";
import { ReaderSurface } from "./reader-surface";
import { useReaderPreferences } from "./use-reader-preferences";

const mobileActionClassName =
	"min-h-11 w-full justify-start gap-3 px-3 text-left text-sm font-medium [&_svg]:stroke-[1.5]";

function formatDetailTimestamp(raw: string): string {
	const parsed = new Date(raw);
	return Number.isFinite(parsed.getTime()) ? formatLocalDateTime(parsed) : raw;
}

function TranslatedPill() {
	return (
		<span className="rounded-basalt-xs bg-basalt-muted px-2 py-1 text-basalt-xs font-medium leading-none text-basalt-muted-foreground">
			Translated
		</span>
	);
}

function extractCustomMeta(item: TimelineItem): {
	url: string | null;
	tags: string[];
	producer: string | null;
} {
	const payload = item.payload as {
		body?: { url?: unknown; tags?: unknown };
		meta?: { producer?: unknown };
	} | null;
	const url = typeof payload?.body?.url === "string" ? payload.body.url : null;
	const tags = Array.isArray(payload?.body?.tags)
		? payload.body.tags.filter((t): t is string => typeof t === "string" && t.trim().length > 0)
		: [];
	const producer = typeof payload?.meta?.producer === "string" ? payload.meta.producer : null;
	return { url, tags, producer };
}

export function WatchlistPostReader({
	watchlistId,
	watchlistName,
	watchlistIcon,
	item,
	loading = false,
	translating = false,
	translateError = null,
	hasPrev = false,
	hasNext = false,
	positionLabel,
	onBack,
	onPrev,
	onNext,
	onPreviewLoaded,
	onTranslate,
	onRetranslate,
	onRemove,
	onOpenMedia,
}: {
	watchlistId: number;
	watchlistName: string;
	watchlistIcon?: string;
	item: TimelineItem | null;
	loading?: boolean;
	translating?: boolean;
	translateError?: string | null;
	hasPrev?: boolean;
	hasNext?: boolean;
	positionLabel?: string;
	onBack: () => void;
	onPrev?: () => void;
	onNext?: () => void;
	onPreviewLoaded?: (itemId: number, preview: ItemPreview) => void;
	onTranslate?: (itemId: number) => void;
	onRetranslate?: (itemId: number) => void;
	onRemove?: (item: TimelineItem) => void;
	onOpenMedia?: (media: LightboxMediaItem) => void;
}) {
	const isMobile = useIsMobile();
	const authUser = useAuthUserOptional();
	const { preferences, updatePreferences } = useReaderPreferences(authUser?.id ?? "anonymous");
	const documentRef = useRef<HTMLDivElement>(null);
	const bodyRef = useRef<HTMLDivElement>(null);
	const moreButtonRef = useRef<HTMLButtonElement>(null);
	const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
	const pendingMobileAction = useRef<(() => void) | null>(null);

	const tweet = useMemo(
		() => (item && item.sourceType !== "custom" ? itemToTweet(item) : null),
		[item],
	);
	const customMeta = useMemo(
		() => (item && item.sourceType === "custom" ? extractCustomMeta(item) : null),
		[item],
	);

	const translation = useMemo(
		() =>
			item?.translatedText
				? {
						translatedText: item.translatedText,
						quotedTranslatedText: item.quotedTranslatedText ?? null,
						summaryText: item.summaryText ?? null,
					}
				: null,
		[item?.translatedText, item?.quotedTranslatedText, item?.summaryText],
	);

	const handleTranslate = useCallback(() => {
		if (item) onTranslate?.(item.id);
	}, [item, onTranslate]);

	const handleRetranslate = useCallback(() => {
		if (item) onRetranslate?.(item.id);
	}, [item, onRetranslate]);

	const saveUrl = tweet ? tweet.url : (customMeta?.url ?? null);
	const saveNote = tweet
		? `@${tweet.author.username}: ${tweet.text.slice(0, 200)}`
		: item
			? item.title || item.text.slice(0, 200)
			: "";

	const actions = usePostCardActions({
		translation,
		translating,
		onTranslate: item ? handleTranslate : undefined,
		onRetranslate: item ? handleRetranslate : undefined,
		saveUrl,
		saveNote,
	});

	const originalTweetPresentation = useMemo(
		() => (tweet ? getTweetPresentation(tweet) : null),
		[tweet],
	);
	const truncated = Boolean(
		(item?.payload as { meta?: { truncated?: boolean } } | null)?.meta?.truncated,
	);
	const hasMainMedia = Boolean(tweet?.media && tweet.media.length > 0);
	const fallbackArticle = useMemo(
		() =>
			tweet && originalTweetPresentation && !hasMainMedia
				? extractFallbackArticle(originalTweetPresentation.text, truncated)
				: null,
		[tweet, originalTweetPresentation, hasMainMedia, truncated],
	);

	const handlePreviewLoaded = useCallback(
		(preview: ItemPreview) => {
			if (item) onPreviewLoaded?.(item.id, preview);
		},
		[item, onPreviewLoaded],
	);

	const loadedPreview = useItemPreview({
		initialPreview: item?.preview ?? null,
		watchlistId,
		itemId: item?.id,
		enabled: Boolean(
			item &&
			(tweet
				? Boolean(tweet.referenced_id) ||
					(originalTweetPresentation?.links.length ?? 0) > 0 ||
					hasRawTweetUrl(originalTweetPresentation?.text ?? "") ||
					(!hasMainMedia && (truncated || tweet.text.length >= 600 || Boolean(fallbackArticle)))
				: Boolean(customMeta?.url?.startsWith("https://"))),
		),
		targetRef: documentRef,
		onPreviewLoaded: handlePreviewLoaded,
	});

	const baseQuotedTweet = useMemo(
		() =>
			tweet
				? (tweet.quoted_tweet ??
					(loadedPreview?.post ? referencedPostToTweet(loadedPreview.post) : undefined))
				: undefined,
		[tweet, loadedPreview],
	);

	const resolvedQuotedTweet = useMemo(() => {
		if (!baseQuotedTweet) return undefined;
		if (actions.isTranslated && translation?.quotedTranslatedText) {
			return { ...baseQuotedTweet, text: translation.quotedTranslatedText };
		}
		return baseQuotedTweet;
	}, [baseQuotedTweet, actions.isTranslated, translation?.quotedTranslatedText]);

	const displayTweet = useMemo(() => {
		if (!tweet) return null;
		const withText =
			actions.isTranslated && translation?.translatedText
				? { ...tweet, text: translation.translatedText }
				: tweet;
		if (resolvedQuotedTweet && resolvedQuotedTweet !== withText.quoted_tweet) {
			return { ...withText, quoted_tweet: resolvedQuotedTweet };
		}
		return withText;
	}, [tweet, actions.isTranslated, translation?.translatedText, resolvedQuotedTweet]);

	const tweetPresentation = useMemo(
		() => (displayTweet ? getTweetPresentation(displayTweet) : null),
		[displayTweet],
	);

	const effectivePreview = useMemo<ItemPreview | null>(() => {
		if (!item) return null;
		if (tweet) {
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
		}
		return hasRichPreview(loadedPreview) ? loadedPreview : null;
	}, [item, tweet, loadedPreview, fallbackArticle]);

	const openSlide = useCallback(
		(items: LightboxSlide[], index: number, opener: HTMLElement) => {
			onOpenMedia?.({ items, index, opener });
		},
		[onOpenMedia],
	);

	useLayoutEffect(() => {
		if (actions.bodyRevealKey <= 0) return;
		const anim = animateTextReveal(bodyRef.current);
		return () => {
			anim?.cancel();
		};
	}, [actions.bodyRevealKey]);

	const currentItemId = item?.id;
	useEffect(() => {
		if (!currentItemId) return;
		if (isMobile) window.scrollTo({ top: 0 });
		else documentRef.current?.scrollTo({ top: 0 });
	}, [currentItemId, isMobile]);

	useEffect(() => {
		function onKeyDown(event: KeyboardEvent) {
			if (event.defaultPrevented) return;
			const target = event.target instanceof Element ? event.target : null;
			const blocked = Boolean(
				document.querySelector('[role="dialog"], [role="menu"], [role="listbox"]') ||
				target?.closest(
					'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="combobox"]',
				),
			);
			const action = readerAction(event, blocked, false);
			if (!action) return;
			if (action === "list") {
				event.preventDefault();
				onBack();
			} else if (action === "next" && hasNext && onNext) {
				event.preventDefault();
				onNext();
			} else if (action === "previous" && hasPrev && onPrev) {
				event.preventDefault();
				onPrev();
			}
		}
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [onBack, hasNext, onNext, hasPrev, onPrev]);

	const displayCustomBody =
		item && item.sourceType === "custom"
			? actions.isTranslated
				? (translation?.translatedText ?? item.text)
				: item.text
			: "";

	const articleHeading =
		displayTweet && effectivePreview?.kind === "x_article" && effectivePreview.title
			? effectivePreview.title
			: item?.sourceType === "custom"
				? item.title
				: null;

	const copyText = useMemo(() => {
		if (!item) return "";
		if (displayTweet && tweetPresentation) {
			const parts = [articleHeading, normalizeDetailText(tweetPresentation.text)].filter(Boolean);
			return parts.join("\n\n");
		}
		return item.title ? `# ${item.title}\n\n${displayCustomBody}` : displayCustomBody;
	}, [item, displayTweet, tweetPresentation, articleHeading, displayCustomBody]);

	const saveControl =
		item && (tweet || actions.canSave)
			? { state: actions.zhetoStatus, onClick: () => void actions.save() }
			: undefined;

	const selectMobileAction = (fn: () => void) => {
		pendingMobileAction.current = fn;
		setMobileMenuOpen(false);
	};

	const translateLabel =
		actions.translationControl?.showing === "translated"
			? "Show original"
			: actions.translationControl?.showing === "original"
				? "Show translation"
				: "Translate";

	const rawDetailText =
		displayTweet && tweetPresentation
			? normalizeDetailText(
					effectivePreview || resolvedQuotedTweet
						? stripTrailingMediaTco(tweetPresentation.text)
						: tweetPresentation.text,
				)
			: normalizeDetailText(displayCustomBody);

	const detailText = useMemo(
		() => stripDuplicateArticleHeading(rawDetailText, articleHeading),
		[articleHeading, rawDetailText],
	);

	const renderAsMarkdown = Boolean(
		detailText && (effectivePreview?.kind === "x_article" || looksLikeMarkdown(detailText)),
	);

	const detailMarkdown = useMemo(
		() =>
			renderAsMarkdown
				? prepareArticleMarkdown(detailText, tweetPresentation?.urlReplacements)
				: "",
		[renderAsMarkdown, detailText, tweetPresentation?.urlReplacements],
	);

	const showRichPreview = Boolean(effectivePreview && hasRichPreview(effectivePreview));
	const hidePreviewTitle = Boolean(
		effectivePreview &&
		((articleHeading && effectivePreview.title === articleHeading) ||
			(detailText && isRedundantPreviewTitle(detailText, effectivePreview.title))),
	);

	const mobileActions = (
		<>
			<ReaderPreferencesPopover preferences={preferences} onPreferences={updatePreferences} />
			<Popover open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
				<PopoverTrigger asChild>
					<Button
						ref={moreButtonRef}
						variant="ghost"
						size="icon"
						className="h-11 w-11"
						aria-label="More post actions"
					>
						<Ellipsis className="h-5 w-5" aria-hidden="true" />
					</Button>
				</PopoverTrigger>
				<PopoverContent
					align="end"
					arrow={false}
					collisionPadding={12}
					className="max-h-[var(--radix-popover-content-available-height)] w-72 max-w-[calc(100vw-1.5rem)] overflow-y-auto p-2"
					aria-label="Post actions"
					onCloseAutoFocus={(event) => {
						const fn = pendingMobileAction.current;
						pendingMobileAction.current = null;
						if (fn) {
							event.preventDefault();
							moreButtonRef.current?.focus({ preventScroll: true });
							fn();
						}
					}}
				>
					<div className="px-3 py-2">
						<PopoverTitle className="text-sm font-semibold leading-5">Post actions</PopoverTitle>
					</div>
					<div className="flex flex-col gap-1">
						{actions.translationControl && (
							<Button
								variant="ghost"
								className={mobileActionClassName}
								disabled={translating}
								onClick={() => selectMobileAction(() => actions.translationControl?.onClick())}
							>
								{actions.translationControl.showing ? (
									<ArrowLeftRight className="h-4 w-4" aria-hidden="true" />
								) : (
									<Languages className="h-4 w-4" aria-hidden="true" />
								)}
								<span>{translateLabel}</span>
							</Button>
						)}
						{actions.retranslate && (
							<Button
								variant="ghost"
								className={mobileActionClassName}
								disabled={translating}
								onClick={() => selectMobileAction(() => actions.retranslate?.())}
							>
								<RefreshCw className="h-4 w-4" aria-hidden="true" />
								<span>Re-translate</span>
							</Button>
						)}
						<CopyTextButton
							text={copyText}
							label="Copy full post"
							disabled={!item}
							variant="ghost"
							size="md"
							className={mobileActionClassName}
						/>
						{saveControl && (
							<Button
								variant="ghost"
								className={mobileActionClassName}
								disabled={saveControl.state === "saving" || saveControl.state === "saved"}
								onClick={() => selectMobileAction(saveControl.onClick)}
							>
								{saveControl.state === "saved" ? (
									<Check className="h-4 w-4 text-basalt-success" aria-hidden="true" />
								) : (
									<LinkIcon className="h-4 w-4" aria-hidden="true" />
								)}
								<span>{saveControl.state === "saved" ? "Saved to zhe.to" : "Save to zhe.to"}</span>
							</Button>
						)}
						{saveUrl && (
							<Button variant="ghost" className={mobileActionClassName} asChild>
								<a href={saveUrl} target="_blank" rel="noopener noreferrer">
									<ExternalLink className="h-4 w-4" aria-hidden="true" />
									<span>Open source</span>
								</a>
							</Button>
						)}
						{hasPrev && onPrev && (
							<Button
								variant="ghost"
								className={mobileActionClassName}
								onClick={() => selectMobileAction(onPrev)}
							>
								<ChevronLeft className="h-4 w-4" aria-hidden="true" />
								<span>Previous post</span>
							</Button>
						)}
						{hasNext && onNext && (
							<Button
								variant="ghost"
								className={mobileActionClassName}
								onClick={() => selectMobileAction(onNext)}
							>
								<ChevronRight className="h-4 w-4" aria-hidden="true" />
								<span>Next post</span>
							</Button>
						)}
						{item && onRemove && (
							<Button
								variant="ghost"
								className={`${mobileActionClassName} text-basalt-danger`}
								onClick={() => selectMobileAction(() => onRemove(item))}
							>
								<Trash2 className="h-4 w-4" aria-hidden="true" />
								<span>Remove post</span>
							</Button>
						)}
					</div>
					<div className="mt-1 border-t border-basalt-border pt-1">
						<div className="channel-mobile-utilities flex flex-wrap items-center justify-between gap-2">
							<EnvironmentSwitch />
							<ThemeToggle />
						</div>
					</div>
				</PopoverContent>
			</Popover>
		</>
	);

	return (
		<section
			className="channel-page"
			data-testid="watchlist-post-reader"
			data-reading="true"
			aria-label="Full post reader"
		>
			{isMobile ? (
				<AppHeader
					sticky
					density="compact"
					title={articleHeading ?? watchlistName}
					actions={mobileActions}
					leading={
						<Button
							variant="ghost"
							size="icon"
							className="h-11 w-11"
							aria-label="Back to watchlist"
							onClick={onBack}
						>
							<ArrowLeft className="h-5 w-5" aria-hidden="true" />
						</Button>
					}
				/>
			) : (
				<div className="channel-header">
					<PageHeader
						title={
							<span className="flex items-center gap-2">
								<ActionTooltip label="Back to watchlist (Esc)">
									<Button
										variant="ghost"
										size="icon"
										aria-label="Back to watchlist"
										onClick={onBack}
									>
										<ArrowLeft aria-hidden="true" className="h-4 w-4" />
									</Button>
								</ActionTooltip>
								<SectionLabel icon={resolveIcon(watchlistIcon)}>{watchlistName}</SectionLabel>
								{positionLabel && (
									<Badge variant="outline" className="tabular-nums">
										{positionLabel}
									</Badge>
								)}
							</span>
						}
						actions={
							<>
								<div className="flex items-center gap-1">
									<ActionTooltip label="Previous post (k)">
										<Button
											variant="ghost"
											size="icon"
											aria-label="Previous post"
											disabled={!hasPrev || !onPrev}
											onClick={onPrev}
										>
											<ChevronLeft aria-hidden="true" className="h-4 w-4" />
										</Button>
									</ActionTooltip>
									<ActionTooltip label="Next post (j)">
										<Button
											variant="ghost"
											size="icon"
											aria-label="Next post"
											disabled={!hasNext || !onNext}
											onClick={onNext}
										>
											<ChevronRight aria-hidden="true" className="h-4 w-4" />
										</Button>
									</ActionTooltip>
								</div>
								<div className="flex items-center gap-1">
									<PostActionButtons
										translation={actions.translationControl}
										onRetranslate={actions.retranslate}
										save={saveControl}
										url={saveUrl}
									/>
									<CopyTextButton
										key={item?.id ?? "empty"}
										label="Copy full post"
										iconOnly
										text={copyText}
										disabled={!item}
									/>
									{item && onRemove && (
										<ActionTooltip label="Remove post">
											<Button
												variant="ghost"
												size="icon"
												className="text-basalt-danger"
												aria-label="Remove post"
												onClick={() => onRemove(item)}
											>
												<Trash2 aria-hidden="true" className="h-4 w-4" />
											</Button>
										</ActionTooltip>
									)}
								</div>
								<ReaderPreferencesToolbar
									preferences={preferences}
									onPreferences={updatePreferences}
								/>
							</>
						}
					/>
				</div>
			)}

			<div className="channel-panes" data-reading="true" data-has-links="false">
				<ReaderSurface
					isMobile={isMobile}
					preferences={preferences}
					documentRef={documentRef}
					ariaLabel={articleHeading || "Post content"}
					busy={loading}
					wrapArticle={Boolean(item)}
				>
					{item ? (
						<>
							{translateError && (
								<div className="mb-4 font-sans">
									<Banner
										data-testid="detail-translate-error"
										tone="danger"
										size="sm"
										description={translateError}
									/>
								</div>
							)}

							{displayTweet && tweetPresentation ? (
								<>
									<header className="mb-6 space-y-4 border-b border-basalt-border/60 pb-5 font-sans">
										{(displayTweet.is_retweet ||
											displayTweet.is_reply ||
											displayTweet.is_quote) && (
											<div className="flex items-center gap-2 text-xs font-medium text-basalt-muted-foreground">
												{displayTweet.is_retweet && (
													<>
														<Repeat2 className="size-3.5 text-basalt-success" aria-hidden="true" />
														<span>
															{displayTweet.retweeted_by
																? `@${displayTweet.retweeted_by} reposted`
																: "Reposted"}
														</span>
													</>
												)}
												{displayTweet.is_reply && (
													<>
														<MessageCircle className="size-3.5" aria-hidden="true" />
														<span>
															{resolvedQuotedTweet?.author.username &&
															resolvedQuotedTweet.author.username !== "unknown"
																? `Replying to @${resolvedQuotedTweet.author.username}`
																: "Replying"}
														</span>
													</>
												)}
												{displayTweet.is_quote && (
													<>
														<Quote className="size-3.5 text-basalt-info" aria-hidden="true" />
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

										{articleHeading && (
											<h1 className="text-2xl font-semibold leading-snug tracking-tight">
												{articleHeading}
											</h1>
										)}

										<div className="flex flex-wrap items-center justify-between gap-3">
											<div className="flex min-w-0 items-center gap-3">
												<a
													href={`https://x.com/${displayTweet.author.username}`}
													target="_blank"
													rel="noopener noreferrer"
													className="shrink-0"
												>
													<XAvatar
														avatarUrl={displayTweet.author.profile_image_url}
														handle={
															displayTweet.author.username.toLowerCase() !== "unknown"
																? displayTweet.author.username
																: undefined
														}
														alt={displayTweet.author.name}
														fallback={displayTweet.author.name[0]?.toUpperCase() ?? "X"}
														className="size-10 ring-1 ring-basalt-border/60"
														fallbackClassName="text-sm font-semibold"
													/>
												</a>
												<div className="min-w-0 space-y-0.5">
													<div className="flex flex-wrap items-center gap-2">
														<a
															href={`https://x.com/${displayTweet.author.username}`}
															target="_blank"
															rel="noopener noreferrer"
															className="truncate text-sm font-semibold text-basalt-foreground hover:underline"
														>
															{displayTweet.author.name}
														</a>
														{displayTweet.author.is_verified && <XVerified className="size-4" />}
														{actions.isTranslated && <TranslatedPill />}
													</div>
													<div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-basalt-muted-foreground">
														<span className="truncate">@{displayTweet.author.username}</span>
														<span aria-hidden="true">·</span>
														<span className="inline-flex items-center gap-1 tabular-nums">
															<Clock className="size-3.5 shrink-0" aria-hidden="true" />
															<time dateTime={displayTweet.created_at}>
																{formatDetailTimestamp(displayTweet.created_at)}
															</time>
														</span>
														{displayTweet.lang && (
															<span className="rounded-basalt-xs bg-basalt-muted px-1.5 py-0.5 font-mono text-[10px] font-medium uppercase leading-none text-basalt-muted-foreground">
																{displayTweet.lang}
															</span>
														)}
													</div>
												</div>
											</div>
											<SourceChip sourceType="x.com" />
										</div>

										<PostMetricsBar metrics={displayTweet.metrics} />
									</header>

									<div className="space-y-5">
										{showRichPreview && effectivePreview && (
											<div className="reader-widget font-sans">
												<LinkPreviewCard
													url={
														effectivePreview.url ||
														tweetPresentation.links[0]?.url ||
														displayTweet.url
													}
													kind={effectivePreview.kind}
													preview={effectivePreview}
													fallbackLabel={tweetPresentation.links[0]?.displayLabel}
													variant="detail"
													hideTitle={hidePreviewTitle}
												/>
											</div>
										)}

										{detailText &&
											(renderAsMarkdown ? (
												<div
													ref={bodyRef}
													data-testid="reader-markdown-body"
													className={cn(
														"text-basalt-foreground",
														translating && "animate-translating-pulse",
													)}
												>
													<ChannelMarkdown markdown={detailMarkdown} />
												</div>
											) : (
												<div
													ref={bodyRef}
													className={cn(
														"break-words whitespace-pre-wrap text-basalt-foreground",
														translating && "animate-translating-pulse",
													)}
												>
													<RichPostText
														text={detailText}
														urlReplacements={tweetPresentation.urlReplacements}
													/>
												</div>
											))}

										{displayTweet.media && displayTweet.media.length > 0 && (
											<div className="reader-widget font-sans">
												<TweetMediaGrid
													media={displayTweet.media}
													tweetId={displayTweet.id}
													tweetUrl={displayTweet.url}
													compact={false}
													onOpenSlide={openSlide}
												/>
											</div>
										)}

										{!showRichPreview && (
											<div className="reader-widget font-sans">
												<PostLinkList links={tweetPresentation.links} compact={false} />
											</div>
										)}

										{displayTweet.quoted_tweet && (
											<div className="reader-widget font-sans">
												<QuotedTweetBlock
													tweet={displayTweet.quoted_tweet}
													compact={false}
													revealKey={actions.quoteRevealKey}
													translating={translating}
													openTitle={
														displayTweet.is_quote
															? "Open quoted post on X"
															: "Open original post on X"
													}
													onOpenSlide={openSlide}
												/>
											</div>
										)}

										{actions.isTranslated && translation?.summaryText && (
											<div className="reader-widget font-sans">
												<AiInsightStrip
													text={translation.summaryText}
													compact={false}
													revealKey={actions.insightRevealKey}
												/>
											</div>
										)}
									</div>
								</>
							) : (
								<>
									<header className="mb-6 space-y-3 border-b border-basalt-border/60 pb-5 font-sans">
										{item.title && (
											<h1 className="text-2xl font-semibold leading-snug tracking-tight">
												{item.title}
											</h1>
										)}
										{customMeta && customMeta.tags.length > 0 && (
											<TagLabels tags={customMeta.tags} />
										)}
										<div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-basalt-muted-foreground">
											<SourceChip sourceType="custom" />
											{customMeta?.producer && (
												<Badge className="uppercase">{customMeta.producer}</Badge>
											)}
											{actions.isTranslated && <TranslatedPill />}
											{item.authorUsername && (
												<span className="font-medium text-basalt-foreground">
													{item.authorUsername}
												</span>
											)}
											<span className="inline-flex items-center gap-1 tabular-nums">
												<Clock className="size-3.5 shrink-0" aria-hidden="true" />
												<time dateTime={new Date(item.createdAtMs).toISOString()}>
													{formatDetailTimestamp(new Date(item.createdAtMs).toISOString())}
												</time>
											</span>
										</div>
									</header>

									<div className="space-y-5">
										{detailText &&
											(renderAsMarkdown ? (
												<div
													ref={bodyRef}
													data-testid="reader-markdown-body"
													className={cn(
														"text-basalt-foreground/95",
														translating && "animate-translating-pulse",
													)}
												>
													<ChannelMarkdown markdown={detailMarkdown} />
												</div>
											) : (
												<div
													ref={bodyRef}
													className={cn(
														"break-words whitespace-pre-wrap text-basalt-foreground/95",
														translating && "animate-translating-pulse",
													)}
												>
													<RichPostText text={detailText} />
												</div>
											))}

										{customMeta?.url && showRichPreview && effectivePreview && (
											<div className="reader-widget font-sans">
												<LinkPreviewCard
													url={customMeta.url}
													kind={effectivePreview.kind}
													preview={effectivePreview}
													variant="detail"
													hideTitle={hidePreviewTitle}
												/>
											</div>
										)}

										{actions.isTranslated && translation?.summaryText && (
											<div className="reader-widget font-sans">
												<AiInsightStrip
													text={translation.summaryText}
													compact={false}
													revealKey={actions.insightRevealKey}
												/>
											</div>
										)}
									</div>
								</>
							)}

							<footer className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-basalt-border/60 pt-5 font-sans">
								<Button
									variant="outline"
									size="sm"
									className="shrink-0 whitespace-nowrap"
									onClick={onBack}
								>
									<ArrowLeft className="h-4 w-4" aria-hidden="true" />
									Back to watchlist
								</Button>
								{(hasPrev || hasNext) && (
									<div className="flex items-center gap-2">
										<Button
											variant="outline"
											size="sm"
											className="shrink-0 whitespace-nowrap"
											disabled={!hasPrev || !onPrev}
											onClick={onPrev}
										>
											<ChevronLeft className="h-4 w-4" aria-hidden="true" />
											Previous
										</Button>
										<Button
											variant="outline"
											size="sm"
											className="shrink-0 whitespace-nowrap"
											disabled={!hasNext || !onNext}
											onClick={onNext}
										>
											Next
											<ChevronRight className="h-4 w-4" aria-hidden="true" />
										</Button>
									</div>
								)}
							</footer>
						</>
					) : loading ? (
						<ArticleSkeleton />
					) : (
						<LayerCard.Empty
							className="channel-empty"
							role="status"
							icon={<BookOpen aria-hidden="true" />}
							title="Post not found"
							description="This post may have been removed or is outside the current filter."
							action={
								<Button variant="outline" size="sm" onClick={onBack}>
									Back to watchlist
								</Button>
							}
						/>
					)}
				</ReaderSurface>
			</div>
		</section>
	);
}
