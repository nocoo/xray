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
} from "@nocoo/basalt/icons";
import type { SourceType } from "@xray/shared";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ExpandableText } from "@/components/expandable-text";
import { XVerified } from "@/components/icons/x-verified";
import { useNow } from "@/hooks/use-now";
import { apiPath } from "@/lib/environment";
import { POST_TEXT_CLAMP_LINES, QUOTED_TEXT_CLAMP_LINES } from "@/lib/expandable-text";
import type { Tweet, TweetMedia } from "@/lib/tweet-types";
import { cn, formatCount, formatTimeAgo } from "@/lib/utils";
import type { LightboxMediaItem, LightboxPhoto } from "./media-lightbox";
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

	const openLightbox = useCallback(
		(photos: LightboxPhoto[], index: number, opener: HTMLElement) => {
			onOpenMedia?.({ kind: "image", photos, index, opener });
		},
		[onOpenMedia],
	);

	const openVideo = useCallback(
		(src: string, poster: string | undefined, opener: HTMLElement) => {
			onOpenMedia?.({ kind: "video", src, poster, opener });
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
				<MediaGrid media={tweet.media} onPhotoClick={openLightbox} onVideoPlay={openVideo} />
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
								compact
								onPhotoClick={openLightbox}
								onVideoPlay={openVideo}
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

const TWIMG_HOSTS = new Set(["video.twimg.com", "pbs.twimg.com", "abs.twimg.com"]);

/** Route Twitter CDN media through worker proxy (Referer hotlink protection). */
function proxyUrl(url: string): string {
	try {
		const host = new URL(url).hostname.toLowerCase();
		if (TWIMG_HOSTS.has(host)) {
			return apiPath(`/api/media/proxy?url=${encodeURIComponent(url)}`);
		}
	} catch {
		return url;
	}
	return url;
}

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

function MediaGrid({
	media,
	compact = false,
	onPhotoClick,
	onVideoPlay,
}: {
	media: TweetMedia[];
	compact?: boolean;
	onPhotoClick?: (photos: LightboxPhoto[], index: number, opener: HTMLElement) => void;
	onVideoPlay?: (src: string, poster: string | undefined, opener: HTMLElement) => void;
}) {
	const photos = media.filter((m) => m.type === "PHOTO");
	const allPhotos = photos.length === media.length;
	const galleryPhotos = photos.map((m) => ({ id: m.id, src: proxyUrl(m.url) }));
	const handlePhotoClick = onPhotoClick
		? (id: string, opener: HTMLElement) => {
				const index = galleryPhotos.findIndex((photo) => photo.id === id);
				onPhotoClick(galleryPhotos, Math.max(index, 0), opener);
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
							onClick={handlePhotoClick}
						/>
					))}
				</div>
			</div>
		);
	}

	if (allPhotos && media.length === 1 && media[0]) {
		return (
			<div className={`overflow-hidden ${roundedClass} bg-basalt-muted`}>
				<PhotoItem
					media={media[0]}
					className={`w-full ${roundedClass}`}
					onClick={handlePhotoClick}
				/>
			</div>
		);
	}

	if (media.length === 1 && media[0] && (media[0].type === "VIDEO" || media[0].type === "GIF")) {
		return (
			<div className={`overflow-hidden ${roundedClass} bg-basalt-muted`}>
				<VideoMedia
					key={media[0].id}
					media={media[0]}
					className={`w-full ${roundedClass}`}
					onPlay={onVideoPlay}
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
							onClick={handlePhotoClick}
						/>
					);
				}
				if (m.type === "GIF" || m.type === "VIDEO") {
					return (
						<div key={m.id} className={containerClass}>
							<VideoMedia key={m.id} media={m} className={scrollMediaClass} onPlay={onVideoPlay} />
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
	onPlay,
}: {
	media: TweetMedia;
	className: string;
	onPlay?: (src: string, poster: string | undefined, opener: HTMLElement) => void;
}) {
	const isGif = media.type === "GIF";
	const src = proxyUrl(media.url);
	const givenPoster = media.thumbnail_url ? proxyUrl(media.thumbnail_url) : undefined;
	const videoRef = useRef<HTMLVideoElement>(null);
	const [capturedPoster, setCapturedPoster] = useState<string | undefined>(undefined);
	const poster = givenPoster ?? capturedPoster;

	// media.url is the clip identity; swapping src reuses this element.
	// biome-ignore lint/correctness/useExhaustiveDependencies: media.url is the intentional identity key
	useEffect(() => {
		if (isGif || givenPoster) return;
		const v = videoRef.current;
		if (!v) return;
		let cancelled = false;
		setCapturedPoster(undefined);

		const snap = () => {
			if (cancelled || !v.videoWidth || !v.videoHeight) return;
			try {
				const maxEdge = 720;
				const scale = Math.min(1, maxEdge / Math.max(v.videoWidth, v.videoHeight));
				const w = Math.max(1, Math.round(v.videoWidth * scale));
				const h = Math.max(1, Math.round(v.videoHeight * scale));
				const canvas = document.createElement("canvas");
				canvas.width = w;
				canvas.height = h;
				const ctx = canvas.getContext("2d");
				if (!ctx) return;
				ctx.drawImage(v, 0, 0, w, h);
				const dataUrl = canvas.toDataURL("image/jpeg", 0.72);
				if (!cancelled && dataUrl.startsWith("data:image")) setCapturedPoster(dataUrl);
			} catch {
				/* tainted canvas / decode race */
			}
		};

		const onSeeked = () => {
			snap();
			try {
				v.pause();
				v.currentTime = 0;
			} catch {
				/* ignore */
			}
		};

		const kick = () => {
			if (cancelled) return;
			v.addEventListener("seeked", onSeeked, { once: true });
			try {
				const t =
					Number.isFinite(v.duration) && v.duration > 0 ? Math.min(0.25, v.duration * 0.05) : 0.1;
				v.currentTime = t;
			} catch {
				snap();
			}
		};

		if (v.readyState >= 2) kick();
		else v.addEventListener("loadeddata", kick, { once: true });

		return () => {
			cancelled = true;
			v.removeEventListener("seeked", onSeeked);
			v.removeEventListener("loadeddata", kick);
		};
	}, [media.url, isGif, givenPoster]);

	if (isGif) {
		return (
			<div className="relative bg-black">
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
					onClick={(e) => e.stopPropagation()}
				>
					<track kind="captions" />
				</video>
			</div>
		);
	}

	return (
		<div className="relative bg-black">
			<button
				type="button"
				className="group relative block w-full cursor-pointer appearance-none border-0 bg-transparent p-0 basalt-focus basalt-focus-inset"
				onClick={(e) => {
					e.stopPropagation();
					e.preventDefault();
					onPlay?.(src, poster, e.currentTarget);
				}}
				aria-label="Play video"
			>
				{givenPoster ? null : (
					<video
						ref={videoRef}
						src={`${src}#t=0.001`}
						muted
						playsInline
						preload="metadata"
						className={cn("pointer-events-none block", className, poster ? "hidden" : null)}
						aria-hidden
					>
						<track kind="captions" />
					</video>
				)}
				{poster ? (
					<img src={poster} alt="" className={cn("block", className)} loading="lazy" />
				) : null}
				<span className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/25 opacity-80 transition-opacity group-hover:opacity-100">
					<span className="flex h-14 w-14 items-center justify-center rounded-full bg-black/60 text-white shadow-lg ring-1 ring-white/30 backdrop-blur-sm">
						<Play className="ml-0.5 h-7 w-7 fill-current" aria-hidden />
					</span>
				</span>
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
	const src = proxyUrl(media.url);
	const handleClick = useCallback(
		(e: React.MouseEvent<HTMLButtonElement>) => {
			if (!onClick) return;
			e.stopPropagation();
			e.preventDefault();
			onClick(media.id, e.currentTarget);
		},
		[onClick, media.id],
	);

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
