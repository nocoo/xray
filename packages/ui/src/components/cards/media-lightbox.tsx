import { Dialog, DialogClose, DialogContent, DialogTitle } from "@nocoo/basalt";
import {
	ChevronLeft,
	ChevronRight,
	ExternalLink,
	Loader2,
	Play,
	Video,
	X,
} from "@nocoo/basalt/icons";
import { useCallback, useEffect, useRef, useState } from "react";

import { resolveXVideo } from "@/api/media";
import { cn } from "@/lib/utils";

export type LightboxSlide =
	| {
			id: string;
			kind: "image";
			src: string;
			sourceUrl?: string;
	  }
	| {
			id: string;
			kind: "video";
			src?: string;
			poster?: string;
			rawPoster?: string;
			isGif?: boolean;
			tweetId?: string;
			mediaIndex?: number;
			sourceUrl?: string;
	  };

export type LightboxMediaItem = {
	items: LightboxSlide[];
	index: number;
	opener?: HTMLElement | null;
};

const FLOATING_BUTTON =
	"flex size-10 [@media(pointer:coarse)]:size-11 items-center justify-center rounded-basalt-full border border-white/15 bg-black/65 text-white/90 transition-colors hover:bg-white/15 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80";

const IMMERSIVE_SHELL =
	"fixed inset-0 top-0 left-0 flex h-dvh w-screen max-h-none max-w-none translate-x-0 translate-y-0 flex-col overflow-hidden rounded-none border-0 p-0 text-white shadow-none ring-0 focus:outline-none sm:w-screen sm:max-w-none sm:p-0 basalt-focus";

function LightboxStageSlide({ slide, onClose }: { slide: LightboxSlide; onClose: () => void }) {
	const initialSrc = slide.kind === "video" ? slide.src : undefined;
	const tweetId = slide.kind === "video" ? slide.tweetId : undefined;
	const mediaIndex = slide.kind === "video" ? slide.mediaIndex : undefined;
	const rawPoster = slide.kind === "video" ? slide.rawPoster : undefined;
	const [resolvedSrc, setResolvedSrc] = useState<string | undefined>(initialSrc);
	const [resolving, setResolving] = useState(
		slide.kind === "video" && !initialSrc && Boolean(tweetId),
	);
	const fallbackOpenedRef = useRef(false);

	const openSourceAndClose = useCallback(() => {
		if (fallbackOpenedRef.current) return;
		fallbackOpenedRef.current = true;
		if (slide.sourceUrl) {
			window.open(slide.sourceUrl, "_blank", "noopener,noreferrer");
		}
		onClose();
	}, [slide.sourceUrl, onClose]);

	useEffect(() => {
		if (slide.kind !== "video") return;
		if (initialSrc) {
			setResolvedSrc(initialSrc);
			setResolving(false);
			return;
		}
		if (!tweetId) {
			setResolvedSrc(undefined);
			setResolving(false);
			openSourceAndClose();
			return;
		}
		const controller = new AbortController();
		setResolving(true);
		void resolveXVideo({ tweetId, mediaIndex, poster: rawPoster }, controller.signal).then(
			(url) => {
				if (controller.signal.aborted) return;
				setResolving(false);
				if (url) {
					setResolvedSrc(url);
				} else {
					setResolvedSrc(undefined);
					openSourceAndClose();
				}
			},
		);
		return () => controller.abort();
	}, [slide.kind, initialSrc, tweetId, mediaIndex, rawPoster, openSourceAndClose]);

	if (slide.kind === "image") {
		return (
			<img
				src={slide.src}
				alt=""
				draggable={false}
				className="pointer-events-auto h-full w-auto max-h-full max-w-full select-none object-contain"
				onError={openSourceAndClose}
			/>
		);
	}

	if (resolving) {
		return (
			<div className="pointer-events-auto relative flex h-full w-full items-center justify-center">
				{slide.poster ? (
					<img
						src={slide.poster}
						alt=""
						draggable={false}
						className="max-h-full max-w-full object-contain opacity-45"
					/>
				) : null}
				<div className="absolute inset-0 z-10 flex items-center justify-center p-4">
					<div className="flex items-center gap-2 rounded-basalt-full border border-white/15 bg-black/80 px-4 py-2 text-sm text-white">
						<Loader2 className="size-4 animate-spin" aria-hidden />
						<span>Loading video…</span>
					</div>
				</div>
			</div>
		);
	}

	if (!resolvedSrc) return null;

	return (
		<video
			src={resolvedSrc}
			poster={slide.poster}
			controls
			autoPlay
			playsInline
			loop={slide.isGif}
			muted={slide.isGif}
			className="pointer-events-auto h-full w-auto max-h-full max-w-full object-contain"
			onError={openSourceAndClose}
		>
			<track kind="captions" />
		</video>
	);
}

export function MediaLightbox({
	media,
	onClose,
}: {
	media: LightboxMediaItem | null;
	onClose: () => void;
}) {
	const initialIndex = media?.index ?? 0;
	const [index, setIndex] = useState(initialIndex);
	const dialogRef = useRef<HTMLDivElement>(null);
	const [thumbnailStrip, setThumbnailStrip] = useState<HTMLDivElement | null>(null);
	const openerRef = useRef<HTMLElement | null>(null);
	openerRef.current = media?.opener ?? null;

	const slides = media?.items ?? [];
	const count = slides.length;
	const clampedIndex = count > 0 ? Math.min(Math.max(index, 0), count - 1) : 0;
	const activeSlide = slides[clampedIndex] ?? null;
	const canNav = count > 1;

	useEffect(() => {
		if (media) setIndex(media.index);
	}, [media]);

	useEffect(() => {
		if (!thumbnailStrip) return;
		const revealCurrent = () => {
			thumbnailStrip
				.querySelector(`[data-image-index="${clampedIndex}"]`)
				?.scrollIntoView({ block: "nearest", inline: "center" });
		};
		revealCurrent();
		const observer = new ResizeObserver(revealCurrent);
		observer.observe(thumbnailStrip);
		return () => observer.disconnect();
	}, [thumbnailStrip, clampedIndex]);

	const selectSlide = useCallback((next: React.SetStateAction<number>) => {
		const dialog = dialogRef.current;
		if (
			dialog?.querySelector('[data-testid="media-preview-stage"]')?.contains(document.activeElement)
		) {
			dialog.focus();
		}
		setIndex(next);
	}, []);

	const go = useCallback(
		(delta: number) => {
			if (!canNav) return;
			selectSlide((current) => (current + delta + count) % count);
		},
		[canNav, count, selectSlide],
	);

	return (
		<Dialog
			open={media != null && count > 0}
			onOpenChange={(next) => {
				if (!next) onClose();
			}}
		>
			<DialogContent
				ref={dialogRef}
				size="xl"
				showCloseButton={false}
				aria-describedby={undefined}
				className={IMMERSIVE_SHELL}
				style={{
					background: "rgb(0 0 0 / 0.92)",
					boxShadow: "none",
					width: "100vw",
					maxWidth: "none",
					height: "100dvh",
					maxHeight: "none",
				}}
				onCloseAutoFocus={(event) => {
					event.preventDefault();
					openerRef.current?.focus();
				}}
				onKeyDown={(event) => {
					if (!canNav || event.altKey || event.ctrlKey || event.metaKey) return;
					if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
						event.preventDefault();
						event.stopPropagation();
						go(event.key === "ArrowLeft" ? -1 : 1);
					}
				}}
			>
				<DialogTitle className="sr-only">
					{activeSlide?.kind === "video"
						? canNav
							? `Video ${clampedIndex + 1} of ${count}`
							: "Video player"
						: count > 0
							? `Image ${clampedIndex + 1} of ${count}`
							: "Media preview"}
				</DialogTitle>

				<button
					type="button"
					tabIndex={-1}
					aria-label="Close preview"
					onClick={onClose}
					className="absolute inset-0 z-0 cursor-default bg-transparent"
				/>

				<div className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-center justify-between p-4 sm:p-5">
					{canNav ? (
						<span
							aria-live="polite"
							aria-atomic="true"
							className="pointer-events-auto rounded-basalt-full border border-white/15 bg-black/65 px-3 py-1 text-xs font-medium text-white/90 tabular-nums"
						>
							{clampedIndex + 1} / {count}
						</span>
					) : (
						<span />
					)}

					<div className="pointer-events-auto flex items-center gap-2">
						{activeSlide?.sourceUrl ? (
							<a
								href={activeSlide.sourceUrl}
								target="_blank"
								rel="noopener noreferrer"
								aria-label="Open post on X"
								title="Open on X"
								className={FLOATING_BUTTON}
							>
								<ExternalLink className="size-5" strokeWidth={1.5} aria-hidden />
							</a>
						) : null}
						<DialogClose asChild>
							<button
								type="button"
								className={FLOATING_BUTTON}
								aria-label="Close"
								title="Close (Esc)"
							>
								<X className="size-5" strokeWidth={1.5} aria-hidden />
							</button>
						</DialogClose>
					</div>
				</div>

				<div
					className="pointer-events-none relative z-10 flex min-h-0 flex-1 items-center justify-center px-3 py-16 sm:px-16"
					data-testid="media-preview-stage"
				>
					{activeSlide ? (
						<LightboxStageSlide key={activeSlide.id} slide={activeSlide} onClose={onClose} />
					) : null}

					{canNav ? (
						<>
							<button
								type="button"
								className={cn(
									FLOATING_BUTTON,
									"pointer-events-auto absolute top-1/2 left-3 z-20 -translate-y-1/2 sm:left-5",
								)}
								aria-label="Previous media"
								aria-keyshortcuts="ArrowLeft"
								onClick={() => go(-1)}
							>
								<ChevronLeft className="size-5" strokeWidth={1.5} aria-hidden />
							</button>
							<button
								type="button"
								className={cn(
									FLOATING_BUTTON,
									"pointer-events-auto absolute top-1/2 right-3 z-20 -translate-y-1/2 sm:right-5",
								)}
								aria-label="Next media"
								aria-keyshortcuts="ArrowRight"
								onClick={() => go(1)}
							>
								<ChevronRight className="size-5" strokeWidth={1.5} aria-hidden />
							</button>
						</>
					) : null}
				</div>

				{canNav ? (
					<div
						ref={setThumbnailStrip}
						className="relative z-20 w-full shrink-0 overflow-x-auto px-4 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
					>
						<div className="mx-auto flex w-max items-center gap-2">
							{slides.map((slide, i) => {
								const isActive = i === clampedIndex;
								const thumbSrc = slide.kind === "image" ? slide.src : slide.poster;
								return (
									<button
										key={slide.id}
										type="button"
										data-image-index={i}
										aria-label={`Show media ${i + 1}`}
										aria-current={isActive ? "true" : undefined}
										className={cn(
											"relative flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-basalt-sm bg-white/10 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white sm:h-16 sm:w-16",
											isActive
												? "scale-105 opacity-100 ring-2 ring-white motion-reduce:transform-none"
												: "opacity-50 ring-1 ring-white/20 hover:opacity-85",
										)}
										onClick={() => selectSlide(i)}
									>
										{thumbSrc ? (
											<img
												src={thumbSrc}
												alt=""
												draggable={false}
												className="block h-full w-full object-cover"
											/>
										) : (
											<Video className="size-5 text-white/70" strokeWidth={1.5} aria-hidden />
										)}
										{thumbSrc && slide.kind === "video" ? (
											<span
												className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/25"
												aria-hidden
											>
												<Play className="size-4 fill-current text-white" />
											</span>
										) : null}
									</button>
								);
							})}
						</div>
					</div>
				) : null}
			</DialogContent>
		</Dialog>
	);
}
