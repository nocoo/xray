import { ExternalLink, Play, Search, Video } from "@nocoo/basalt/icons";
import { useCallback, useMemo, useState } from "react";

import { proxyMediaUrl } from "@/api/media";
import { XLogo } from "@/components/icons/x-logo";
import { useGifPlayback } from "@/hooks/use-gif-playback";
import type { TweetMedia } from "@/lib/tweet-types";
import { cn } from "@/lib/utils";

import type { LightboxSlide } from "./media-lightbox";

export function buildLightboxSlides(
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

function MediaSourceLinkTile({
	kind,
	tweetUrl,
	aspectRatio,
}: {
	kind: "photo" | "video";
	tweetUrl: string;
	aspectRatio?: string;
}) {
	return (
		<a
			href={tweetUrl}
			target="_blank"
			rel="noopener noreferrer"
			onClick={(e) => e.stopPropagation()}
			aria-label={kind === "photo" ? "Open image on X" : "Open video on X"}
			style={aspectRatio ? { aspectRatio } : undefined}
			className="group/media relative flex min-h-28 w-full flex-col items-center justify-center gap-2 overflow-hidden rounded-basalt-widget border border-basalt-border/60 bg-basalt-muted text-basalt-muted-foreground transition-colors hover:border-basalt-primary/30 hover:text-basalt-foreground basalt-focus"
		>
			<XLogo
				className="pointer-events-none absolute -right-3 -bottom-3 size-24 text-basalt-foreground/[0.06]"
				aria-hidden="true"
			/>
			<ExternalLink className="size-4" strokeWidth={1.5} aria-hidden="true" />
			<span className="text-xs font-medium">Open on X</span>
		</a>
	);
}

function PhotoTile({
	media,
	tweetUrl,
	compact,
	inCollage = false,
	onClick,
}: {
	media: TweetMedia;
	tweetUrl: string;
	compact: boolean;
	inCollage?: boolean;
	onClick?: (id: string, opener: HTMLElement) => void;
}) {
	const [failed, setFailed] = useState(false);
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
	const aspectRatio = media.width && media.height ? `${media.width}/${media.height}` : undefined;
	if (failed) {
		return <MediaSourceLinkTile kind="photo" tweetUrl={tweetUrl} aspectRatio={aspectRatio} />;
	}

	const src = proxyMediaUrl(media.url);
	const imgClass = cn(
		"block h-auto w-full object-cover transition-opacity group-hover/photo:opacity-95",
		inCollage ? (compact ? "max-h-52" : "max-h-96") : compact ? "max-h-64" : "max-h-[32rem]",
	);
	const img = (
		<img
			src={src}
			alt=""
			loading="lazy"
			decoding="async"
			className={imgClass}
			style={aspectRatio ? { aspectRatio: `auto ${aspectRatio}` } : undefined}
			onError={() => setFailed(true)}
		/>
	);

	return (
		<div className="group/photo relative overflow-hidden rounded-basalt-widget border border-basalt-border/60 bg-basalt-muted">
			{onClick ? (
				<button
					type="button"
					className="relative block h-full w-full cursor-zoom-in appearance-none overflow-hidden border-0 bg-transparent p-0 basalt-focus basalt-focus-inset"
					onClick={handleClick}
					aria-label="Open image"
				>
					{img}
					<div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-basalt-scrim opacity-0 transition-opacity group-hover/photo:opacity-100">
						<Search className="size-5 text-white opacity-90 drop-shadow-md" aria-hidden="true" />
					</div>
				</button>
			) : (
				img
			)}
		</div>
	);
}

function VideoTile({
	media,
	tweetUrl,
	compact,
	onPlay,
}: {
	media: TweetMedia;
	tweetUrl: string;
	compact: boolean;
	onPlay?: (id: string, opener: HTMLElement) => void;
}) {
	const isGif = media.type === "GIF";
	const src = media.url ? proxyMediaUrl(media.url) : undefined;
	const poster = media.thumbnail_url ? proxyMediaUrl(media.thumbnail_url) : undefined;
	const [posterFailed, setPosterFailed] = useState(false);
	const [videoFailed, setVideoFailed] = useState(false);
	const gifRef = useGifPlayback(isGif && src ? src : null, videoFailed);
	const aspectRatio = media.width && media.height ? `${media.width}/${media.height}` : "16/9";
	const maxHClass = compact ? "max-h-64" : "max-h-[30rem]";

	const mediaBadge = (
		<span className="pointer-events-none absolute top-2.5 left-2.5 inline-flex items-center gap-1 rounded-full border border-white/20 bg-black/60 px-2 py-0.5 text-[11px] font-medium text-white backdrop-blur-sm">
			{isGif ? (
				"GIF"
			) : (
				<>
					<Video className="size-3" strokeWidth={1.5} aria-hidden="true" />
					<span>VIDEO</span>
				</>
			)}
		</span>
	);

	if (videoFailed) {
		return <MediaSourceLinkTile kind="video" tweetUrl={tweetUrl} aspectRatio={aspectRatio} />;
	}

	if (isGif && src) {
		return (
			<div className="relative overflow-hidden rounded-basalt-widget border border-basalt-border/60 bg-basalt-muted">
				<button
					type="button"
					className="group/media relative block w-full cursor-pointer appearance-none border-0 bg-transparent p-0 text-left basalt-focus basalt-focus-inset"
					onClick={(e) => {
						e.stopPropagation();
						e.preventDefault();
						onPlay?.(media.id, e.currentTarget);
					}}
					aria-label="Open GIF"
				>
					<video
						ref={gifRef}
						poster={poster}
						controls={false}
						loop
						muted
						playsInline
						preload="none"
						className={cn("block w-full object-cover", maxHClass)}
						style={{ aspectRatio }}
						onError={() => setVideoFailed(true)}
					>
						<track kind="captions" />
					</video>
					{mediaBadge}
				</button>
			</div>
		);
	}

	return (
		<div className="relative overflow-hidden rounded-basalt-widget border border-basalt-border/60 bg-basalt-muted">
			<button
				type="button"
				className="group/media relative block w-full cursor-pointer appearance-none border-0 bg-transparent p-0 text-left basalt-focus basalt-focus-inset"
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
						className={cn("block w-full object-cover", maxHClass)}
						style={{ aspectRatio }}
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
						className={cn(
							"pointer-events-none block w-full bg-basalt-muted object-cover",
							maxHClass,
						)}
						style={{ aspectRatio }}
						aria-hidden="true"
						onError={() => setVideoFailed(true)}
					>
						<track kind="captions" />
					</video>
				) : (
					<span
						className={cn(
							"relative block w-full overflow-hidden bg-gradient-to-br from-basalt-muted to-basalt-accent",
							maxHClass,
						)}
						style={{ aspectRatio }}
					>
						<XLogo
							className="absolute -right-3 -bottom-3 size-24 text-basalt-foreground/[0.06]"
							aria-hidden="true"
						/>
					</span>
				)}
				<span
					className="pointer-events-none absolute inset-0 flex items-center justify-center"
					aria-hidden="true"
				>
					<span className="flex size-10 items-center justify-center rounded-basalt-widget border border-white/25 bg-black/50 text-white shadow-sm backdrop-blur-sm transition-colors group-hover/media:bg-black/70">
						<Play className="ml-0.5 size-4 fill-current" aria-hidden="true" />
					</span>
				</span>
				{mediaBadge}
			</button>
		</div>
	);
}

export function TweetMediaGrid({
	media,
	tweetId,
	tweetUrl,
	compact = true,
	onOpenSlide,
}: {
	media: TweetMedia[];
	tweetId: string;
	tweetUrl: string;
	compact?: boolean;
	onOpenSlide?: (items: LightboxSlide[], index: number, opener: HTMLElement) => void;
}) {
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

	if (!media.length) return null;

	const allPhotos = media.every((m) => m.type === "PHOTO");
	const collage = allPhotos && media.length > 1;
	const visible = compact ? media.slice(0, collage ? 4 : 1) : media;

	return (
		<div
			className={cn("relative", collage ? "columns-2 gap-1 space-y-1" : "grid gap-2")}
			data-testid="tweet-media-grid"
		>
			{visible.map((m) => (
				<div key={m.id} className="min-h-0 min-w-0 break-inside-avoid">
					{m.type === "PHOTO" ? (
						<PhotoTile
							media={m}
							tweetUrl={tweetUrl}
							compact={compact}
							inCollage={collage}
							onClick={handleOpen}
						/>
					) : (
						<VideoTile media={m} tweetUrl={tweetUrl} compact={compact} onPlay={handleOpen} />
					)}
				</div>
			))}
			{visible.length < media.length && (
				<span className="pointer-events-none absolute top-2.5 right-2.5 rounded-full border border-white/15 bg-black/65 px-2 py-0.5 text-[11px] font-medium text-white backdrop-blur-sm tabular-nums">
					{media.length} items
				</span>
			)}
		</div>
	);
}
