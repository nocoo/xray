/** Tweet card — layout ported from legacy/v1 (avatar, metrics, translate bar, AI insight). */

import { Badge } from "@nocoo/basalt";
import {
	AtSign,
	ExternalLink,
	Eye,
	Hash,
	Heart,
	Image as ImageIcon,
	MessageCircle,
	Play,
	Quote,
	Repeat2,
	Search,
	Video,
} from "@nocoo/basalt/icons";
import type { SourceType } from "@xray/shared";
import { memo, useCallback, useMemo, useState } from "react";
import { proxyMediaUrl } from "@/api/media";
import { ExpandableText } from "@/components/expandable-text";
import { XVerified } from "@/components/icons/x-verified";
import { useNow } from "@/hooks/use-now";
import { POST_TEXT_CLAMP_LINES, QUOTED_TEXT_CLAMP_LINES } from "@/lib/expandable-text";
import type { Tweet, TweetMedia } from "@/lib/tweet-types";
import { cn, formatCount, formatTimeAgo } from "@/lib/utils";
import type { LightboxMediaItem, LightboxSlide } from "./media-lightbox";
import { PostCardShell, type TranslationResult, usePostCardActions } from "./post-card-shell";

export interface TweetCardProps {
	tweet: Tweet;
	sourceType?: Extract<SourceType, "x.com">;
	linkToDetail?: boolean;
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
	linkToDetail = true,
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
	void linkToDetail;
	const nowMs = useNow();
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

	return (
		<PostCardShell
			sourceType={sourceType}
			className={className}
			beforeActionBar={renderBeforeActionBar}
			translateError={actions.translateError}
			hasTranslation={actions.hasTranslation}
			showInsight={actions.lang === "zh" && Boolean(actions.summaryText)}
			insightText={actions.summaryText}
			showFooter={showActionBar}
			url={tweet.url}
			metrics={tweet.metrics}
			translation={{
				showing: actions.hasTranslation
					? actions.lang === "zh"
						? "translated"
						: "original"
					: undefined,
				loading: actions.translating,
				onClick: actions.toggleTranslation,
			}}
			save={{ state: actions.zhetoStatus, onClick: () => void actions.save() }}
			onRemove={onRemove}
		>
			{(tweet.is_retweet || tweet.is_reply || tweet.is_quote) && (
				<div
					className="flex items-center gap-1.5 pr-14 text-xs font-medium text-basalt-muted-foreground"
					data-testid="tweet-context"
				>
					{tweet.is_retweet && (
						<>
							<Repeat2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden />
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
							<MessageCircle className="h-3.5 w-3.5" aria-hidden />
							<span>Replying</span>
						</>
					)}
					{tweet.is_quote && (
						<>
							<Quote className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" aria-hidden />
							<span>
								{tweet.quoted_tweet?.author.username
									? `Quoting @${tweet.quoted_tweet.author.username}`
									: "Quoted a post"}
							</span>
						</>
					)}
				</div>
			)}

			<div className="flex items-start gap-3">
				{tweet.author.profile_image_url ? (
					<a
						href={`https://x.com/${tweet.author.username}`}
						target="_blank"
						rel="noopener noreferrer"
						onClick={(e) => e.stopPropagation()}
					>
						<img
							src={tweet.author.profile_image_url}
							alt={tweet.author.name}
							className="h-10 w-10 shrink-0 rounded-full transition-opacity hover:opacity-80"
						/>
					</a>
				) : (
					<div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-basalt-muted text-sm font-medium">
						{tweet.author.name[0]}
					</div>
				)}
				<div className="min-w-0 flex-1 pr-12">
					<div className="flex flex-col">
						<div className="flex items-center gap-1.5">
							<a
								href={`https://x.com/${tweet.author.username}`}
								target="_blank"
								rel="noopener noreferrer"
								className="truncate font-medium hover:underline"
								onClick={(e) => e.stopPropagation()}
							>
								{tweet.author.name}
							</a>
							{tweet.author.is_verified && <XVerified className="h-4 w-4" />}
						</div>
						<div className="flex items-center gap-1.5 text-sm text-basalt-muted-foreground">
							<a
								href={`https://x.com/${tweet.author.username}`}
								target="_blank"
								rel="noopener noreferrer"
								className="truncate hover:underline"
								onClick={(e) => e.stopPropagation()}
							>
								@{tweet.author.username}
							</a>
							<span>·</span>
							<span className="shrink-0">{formatTimeAgo(tweet.created_at, "compact", nowMs)}</span>
						</div>
					</div>
				</div>
			</div>

			<ExpandableText
				key={displayTweet.text}
				lines={POST_TEXT_CLAMP_LINES}
				className="text-sm leading-relaxed whitespace-pre-wrap"
			>
				{linkifyText(displayTweet.text)}
			</ExpandableText>

			{tweet.media && tweet.media.length > 0 && (
				<MediaGrid
					media={tweet.media}
					tweetId={tweet.id}
					tweetUrl={tweet.url}
					onOpenSlide={openSlide}
				/>
			)}

			{tweet.entities &&
				(tweet.entities.hashtags.length > 0 || tweet.entities.mentioned_users.length > 0) && (
					<div className="flex flex-wrap gap-1.5">
						{tweet.entities.hashtags.map((tag) => (
							<Badge key={tag} className="h-5 text-xs">
								<Hash className="mr-0.5 h-2.5 w-2.5" />
								{tag}
							</Badge>
						))}
						{tweet.entities.mentioned_users.map((user) => (
							<Badge key={user} className="h-5 text-xs">
								<AtSign className="mr-0.5 h-2.5 w-2.5" />
								{user}
							</Badge>
						))}
					</div>
				)}

			{tweet.quoted_tweet && (
				<div
					data-testid="quoted-embed"
					className="relative overflow-hidden rounded-xl ring-1 ring-basalt-border/30"
				>
					<Quote
						className="pointer-events-none absolute right-1 bottom-0 h-14 w-14 text-basalt-foreground/[0.08]"
						aria-hidden
					/>
					<div className="relative flex flex-col gap-3 p-3 pr-10">
						<div className="flex items-center gap-2">
							<a
								href={`https://x.com/${tweet.quoted_tweet.author.username}`}
								target="_blank"
								rel="noopener noreferrer"
								className="flex min-w-0 items-center gap-2 hover:opacity-80"
								onClick={(e) => e.stopPropagation()}
							>
								{tweet.quoted_tweet.author.profile_image_url ? (
									<img
										src={tweet.quoted_tweet.author.profile_image_url}
										alt=""
										className="h-5 w-5 shrink-0 rounded-full"
									/>
								) : (
									<div className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-basalt-muted text-xs font-medium">
										{tweet.quoted_tweet.author.name[0]}
									</div>
								)}
								<span className="truncate text-xs font-medium">
									{tweet.quoted_tweet.author.name}
								</span>
							</a>
							{tweet.quoted_tweet.author.is_verified && <XVerified className="h-3.5 w-3.5" />}
							<a
								href={`https://x.com/${tweet.quoted_tweet.author.username}`}
								target="_blank"
								rel="noopener noreferrer"
								className="truncate text-xs text-basalt-muted-foreground hover:underline"
								onClick={(e) => e.stopPropagation()}
							>
								@{tweet.quoted_tweet.author.username}
							</a>
							{tweet.quoted_tweet.created_at ? (
								<>
									<span className="text-xs text-basalt-muted-foreground">·</span>
									<span className="shrink-0 text-xs text-basalt-muted-foreground">
										{formatTimeAgo(tweet.quoted_tweet.created_at, "compact", nowMs)}
									</span>
								</>
							) : null}
							<a
								href={tweet.quoted_tweet.url}
								target="_blank"
								rel="noopener noreferrer"
								className="ml-auto rounded-md p-0.5 text-basalt-muted-foreground transition-colors hover:bg-basalt-accent hover:text-basalt-foreground"
								title={tweet.is_quote ? "Open quoted post on X" : "Open original post on X"}
								onClick={(e) => e.stopPropagation()}
							>
								<ExternalLink className="h-3 w-3" aria-hidden />
							</a>
						</div>

						<ExpandableText
							key={displayTweet.quoted_tweet?.text ?? tweet.quoted_tweet.text}
							lines={QUOTED_TEXT_CLAMP_LINES}
							className="text-sm leading-relaxed whitespace-pre-wrap text-basalt-foreground/90"
						>
							{linkifyText(displayTweet.quoted_tweet?.text ?? tweet.quoted_tweet.text)}
						</ExpandableText>

						{tweet.quoted_tweet.media && tweet.quoted_tweet.media.length > 0 && (
							<MediaGrid
								media={tweet.quoted_tweet.media}
								tweetId={tweet.quoted_tweet.id}
								tweetUrl={tweet.quoted_tweet.url}
								compact
								onOpenSlide={openSlide}
							/>
						)}

						<div className="flex items-center gap-3 text-xs text-basalt-muted-foreground">
							<span className="flex items-center gap-0.5">
								<Heart className="h-3 w-3" /> {formatCount(tweet.quoted_tweet.metrics.like_count)}
							</span>
							<span className="flex items-center gap-0.5">
								<Repeat2 className="h-3 w-3" />{" "}
								{formatCount(tweet.quoted_tweet.metrics.retweet_count)}
							</span>
							<span className="flex items-center gap-0.5">
								<Eye className="h-3 w-3" /> {formatCount(tweet.quoted_tweet.metrics.view_count)}
							</span>
						</div>
					</div>
				</div>
			)}
		</PostCardShell>
	);
});

const URL_RE = /https?:\/\/[^\s<>"')\]]+/g;

function linkifyText(text: string): React.ReactNode {
	const parts: React.ReactNode[] = [];
	let lastIdx = 0;
	let key = 0;

	for (const match of text.matchAll(URL_RE)) {
		const url = match[0];
		const start = match.index;
		if (start > lastIdx) parts.push(text.slice(lastIdx, start));
		parts.push(
			<a
				key={key++}
				href={url}
				target="_blank"
				rel="noopener noreferrer"
				className="text-blue-500 hover:underline dark:text-blue-400"
				onClick={(e) => e.stopPropagation()}
			>
				{url}
			</a>,
		);
		lastIdx = start + url.length;
	}

	if (lastIdx < text.length) parts.push(text.slice(lastIdx));
	return parts.length === 0 ? text : parts;
}

function buildLightboxSlides(
	media: TweetMedia[],
	tweetId: string,
	tweetUrl: string,
): LightboxSlide[] {
	let videoIdx = 0;
	const slides: LightboxSlide[] = [];
	for (const m of media) {
		if (m.type === "PHOTO" && m.url) {
			slides.push({
				id: m.id,
				kind: "image",
				src: proxyMediaUrl(m.url),
				sourceUrl: tweetUrl,
			});
		} else if (m.type === "VIDEO" || m.type === "GIF") {
			slides.push({
				id: m.id,
				kind: "video",
				src: m.url ? proxyMediaUrl(m.url) : undefined,
				poster: m.thumbnail_url ? proxyMediaUrl(m.thumbnail_url) : undefined,
				rawPoster: m.thumbnail_url,
				isGif: m.type === "GIF",
				tweetId,
				mediaIndex: videoIdx++,
				sourceUrl: tweetUrl,
			});
		}
	}
	return slides;
}

function MediaGrid({
	media,
	tweetId,
	tweetUrl,
	compact = false,
	onOpenSlide,
}: {
	media: TweetMedia[];
	tweetId: string;
	tweetUrl: string;
	compact?: boolean;
	onOpenSlide?: (items: LightboxSlide[], index: number, opener: HTMLElement) => void;
}) {
	const photos = media.filter((m) => m.type === "PHOTO");
	const allPhotos = photos.length === media.length;
	const slides = useMemo(
		() => buildLightboxSlides(media, tweetId, tweetUrl),
		[media, tweetId, tweetUrl],
	);
	const handleOpen = onOpenSlide
		? (id: string, opener: HTMLElement) => {
				const index = slides.findIndex((slide) => slide.id === id);
				if (index !== -1) onOpenSlide(slides, index, opener);
			}
		: undefined;
	const gridHeight = compact ? "h-44" : "h-60";
	const roundedClass = compact ? "rounded-md" : "rounded-lg";

	if (allPhotos && media.length >= 2 && media.length <= 4) {
		return (
			<div className={`${gridHeight} ${roundedClass} overflow-hidden`}>
				<div className={cn("grid h-full grid-cols-2 gap-1", media.length >= 3 && "grid-rows-2")}>
					{media.map((m, i) => (
						<PhotoItem
							key={m.id}
							media={m}
							className="h-full w-full object-cover"
							containerClass={cn("min-h-0 h-full", media.length === 3 && i === 0 && "row-span-2")}
							onClick={handleOpen}
						/>
					))}
				</div>
			</div>
		);
	}

	if (allPhotos && media.length === 1 && media[0]) {
		return (
			<div className={`overflow-hidden ${roundedClass} bg-basalt-muted`}>
				<PhotoItem media={media[0]} className={`w-full ${roundedClass}`} onClick={handleOpen} />
			</div>
		);
	}

	if (media.length === 1 && media[0] && (media[0].type === "VIDEO" || media[0].type === "GIF")) {
		return (
			<div className={`overflow-hidden ${roundedClass} bg-basalt-muted`}>
				<VideoMedia
					key={media[0].id}
					media={media[0]}
					className={cn("w-full object-cover", compact ? "max-h-60" : "max-h-96", roundedClass)}
					onPlay={handleOpen}
				/>
			</div>
		);
	}

	const scrollMediaClass = compact
		? "h-28 w-auto max-w-[200px] object-cover"
		: "h-40 w-auto max-w-[280px] object-cover";

	return (
		<div className={compact ? "flex gap-1.5 overflow-x-auto" : "flex gap-2 overflow-x-auto"}>
			{media.map((m) => {
				const containerClass = `relative shrink-0 overflow-hidden ${roundedClass} bg-basalt-muted`;
				if (m.type === "PHOTO") {
					return (
						<PhotoItem
							key={m.id}
							media={m}
							className={scrollMediaClass}
							containerClass={containerClass}
							onClick={handleOpen}
						/>
					);
				}
				if (m.type === "GIF" || m.type === "VIDEO") {
					return (
						<div key={m.id} className={containerClass}>
							<VideoMedia
								key={m.id}
								media={m}
								className={scrollMediaClass}
								compactTile
								onPlay={handleOpen}
							/>
						</div>
					);
				}
				return (
					<div key={m.id} className={containerClass}>
						<div className="flex h-40 w-40 items-center justify-center">
							<ImageIcon className="h-8 w-8 text-basalt-muted-foreground" />
							<span className="ml-1 text-xs text-basalt-muted-foreground">{m.type}</span>
						</div>
					</div>
				);
			})}
		</div>
	);
}

function VideoMedia({
	media,
	className,
	compactTile = false,
	onPlay,
}: {
	media: TweetMedia;
	className: string;
	compactTile?: boolean;
	onPlay?: (id: string, opener: HTMLElement) => void;
}) {
	const isGif = media.type === "GIF";
	const src = media.url ? proxyMediaUrl(media.url) : undefined;
	const poster = media.thumbnail_url ? proxyMediaUrl(media.thumbnail_url) : undefined;
	const [posterFailed, setPosterFailed] = useState(false);
	const aspectRatio = media.width && media.height ? `${media.width}/${media.height}` : "16/9";

	const badge = (
		<span className="pointer-events-none absolute top-2.5 left-2.5 inline-flex items-center gap-1 rounded-full border border-white/20 bg-black/60 px-2 py-0.5 text-[11px] font-medium text-white backdrop-blur-sm">
			{isGif ? (
				"GIF"
			) : (
				<>
					<Video className="size-3" strokeWidth={1.5} aria-hidden />
					<span>VIDEO</span>
				</>
			)}
		</span>
	);

	if (isGif && src) {
		return (
			<button
				type="button"
				className="group relative block w-full cursor-pointer appearance-none border-0 bg-black p-0 text-left basalt-focus basalt-focus-inset"
				onClick={(e) => {
					e.stopPropagation();
					e.preventDefault();
					onPlay?.(media.id, e.currentTarget);
				}}
				aria-label="Open GIF"
			>
				<video
					src={src}
					poster={poster}
					controls={false}
					autoPlay
					loop
					muted
					playsInline
					preload="auto"
					className={className}
				>
					<track kind="captions" />
				</video>
				{badge}
			</button>
		);
	}

	return (
		<div className="relative bg-basalt-muted">
			<button
				type="button"
				className="group relative block w-full cursor-pointer appearance-none border-0 bg-transparent p-0 text-left basalt-focus basalt-focus-inset"
				onClick={(e) => {
					e.stopPropagation();
					e.preventDefault();
					onPlay?.(media.id, e.currentTarget);
				}}
				aria-label={isGif ? "Open GIF" : "Play video"}
			>
				{poster && !posterFailed ? (
					<img
						src={poster}
						alt=""
						className={cn("block", className)}
						style={compactTile ? undefined : { aspectRatio }}
						loading="lazy"
						decoding="async"
						onError={() => setPosterFailed(true)}
					/>
				) : src ? (
					<video
						src={`${src}#t=0.001`}
						muted
						playsInline
						preload="metadata"
						className={cn("pointer-events-none block bg-black", className)}
						style={compactTile ? undefined : { aspectRatio }}
						aria-hidden
					>
						<track kind="captions" />
					</video>
				) : (
					<span
						className={cn("block bg-gradient-to-br from-basalt-muted to-basalt-accent", className)}
						style={compactTile ? undefined : { aspectRatio }}
					/>
				)}
				<span className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/20 transition-colors group-hover:bg-black/35">
					<span className="flex h-12 w-12 items-center justify-center rounded-full border border-white/30 bg-black/55 text-white shadow-lg backdrop-blur-sm transition-transform group-hover:scale-105">
						<Play className="ml-0.5 h-6 w-6 fill-current" aria-hidden />
					</span>
				</span>
				{badge}
			</button>
		</div>
	);
}

function PhotoItem({
	media,
	className,
	containerClass,
	onClick,
}: {
	media: TweetMedia;
	className: string;
	containerClass?: string;
	onClick?: (id: string, opener: HTMLElement) => void;
}) {
	const handleClick = useCallback(
		(e: React.MouseEvent<HTMLButtonElement>) => {
			if (!onClick) return;
			e.stopPropagation();
			e.preventDefault();
			onClick(media.id, e.currentTarget);
		},
		[onClick, media.id],
	);
	if (!media.url) return null;
	const src = proxyMediaUrl(media.url);

	return (
		<div className={cn("group relative", containerClass)}>
			{onClick ? (
				<button
					type="button"
					className="relative block h-full w-full cursor-zoom-in appearance-none overflow-hidden border-0 bg-transparent p-0 basalt-focus basalt-focus-inset"
					onClick={handleClick}
					aria-label="Open image"
				>
					<img src={src} alt="" className={cn("block", className)} loading="lazy" />
					<div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/25 opacity-0 transition-opacity group-hover:opacity-100">
						<Search className="h-6 w-6 text-white opacity-90 drop-shadow-md" />
					</div>
				</button>
			) : (
				<img src={src} alt="" className={cn("block", className)} loading="lazy" />
			)}
		</div>
	);
}
