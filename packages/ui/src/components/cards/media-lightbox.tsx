import { Button, Dialog, DialogClose, DialogContent, DialogTitle } from "@nocoo/basalt";
import { ChevronLeft, ChevronRight, X } from "@nocoo/basalt/icons";
import { useCallback, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

export type LightboxPhoto = { id: string; src: string };

export type LightboxMediaItem =
	| { kind: "image"; photos: LightboxPhoto[]; index: number; opener?: HTMLElement | null }
	| { kind: "video"; src: string; poster?: string; opener?: HTMLElement | null };

const LIGHTBOX_SHELL =
	"h-[80dvh] w-[80vw] max-h-[80dvh] max-w-[80vw] overflow-visible rounded-none border-0 bg-transparent p-0 shadow-none ring-0 sm:w-[80vw] sm:max-w-[80vw]";

const LIGHTBOX_BUTTON =
	"rounded-full bg-black/50 text-white hover:bg-black/70 hover:text-white focus-visible:ring-offset-0";

function LightboxMedia({
	src,
	poster,
	kind,
}: {
	src: string;
	poster?: string;
	kind: "image" | "video";
}) {
	const [failed, setFailed] = useState(false);

	if (failed) {
		return (
			<div className="flex h-full w-full flex-col items-center justify-center gap-3 text-white">
				<p role="alert" className="text-sm">
					Unable to load this {kind}.
				</p>
				<Button variant="secondary" onClick={() => setFailed(false)}>
					Retry
				</Button>
			</div>
		);
	}

	if (kind === "image") {
		return (
			<img
				src={src}
				alt=""
				draggable={false}
				className="block h-full w-full object-contain"
				onError={() => setFailed(true)}
			/>
		);
	}

	return (
		<video
			src={src}
			poster={poster}
			controls
			autoPlay
			playsInline
			className="block h-full w-full object-contain"
			onError={() => setFailed(true)}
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
	const initialIndex = media?.kind === "image" ? media.index : 0;
	const [index, setIndex] = useState(initialIndex);
	const dialogRef = useRef<HTMLDivElement>(null);
	const [thumbnailStrip, setThumbnailStrip] = useState<HTMLDivElement | null>(null);
	const openerRef = useRef<HTMLElement | null>(null);
	openerRef.current = media?.opener ?? null;

	const photos = media?.kind === "image" ? media.photos : [];
	const count = photos.length;
	const canNav = media?.kind === "image" && count > 1;

	useEffect(() => {
		if (media?.kind === "image") setIndex(media.index);
	}, [media]);

	useEffect(() => {
		if (!thumbnailStrip) return;
		const revealCurrent = () => {
			thumbnailStrip
				.querySelector(`[data-image-index="${index}"]`)
				?.scrollIntoView({ block: "nearest", inline: "nearest" });
		};
		revealCurrent();
		const observer = new ResizeObserver(revealCurrent);
		observer.observe(thumbnailStrip);
		return () => observer.disconnect();
	}, [thumbnailStrip, index]);

	const selectImage = useCallback((next: React.SetStateAction<number>) => {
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
			selectImage((current) => (current + delta + count) % count);
		},
		[canNav, count, selectImage],
	);

	return (
		<Dialog
			open={media != null}
			onOpenChange={(next) => {
				if (!next) onClose();
			}}
		>
			<DialogContent
				ref={dialogRef}
				size="xl"
				showCloseButton={false}
				aria-describedby={undefined}
				className={cn("basalt-focus", LIGHTBOX_SHELL)}
				style={{ background: "transparent" }}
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
					{media?.kind === "video"
						? "Video player"
						: count > 0
							? `Image ${index + 1} of ${count}`
							: "Image preview"}
				</DialogTitle>
				<DialogClose asChild>
					<Button
						variant="ghost"
						size="icon"
						className={cn(
							LIGHTBOX_BUTTON,
							"absolute right-0 bottom-full z-10 mb-[min(0.5rem,1dvh)] h-[min(2rem,8dvh)] w-[min(2rem,8dvh)]",
						)}
						aria-label="Close"
					>
						<X className="h-5 w-5" />
					</Button>
				</DialogClose>
				{media?.kind === "video" ? (
					<div className="h-full w-full" data-testid="media-preview-stage">
						<LightboxMedia key={media.src} src={media.src} poster={media.poster} kind="video" />
					</div>
				) : (
					<>
						<div className="h-full w-full overflow-hidden" data-testid="media-preview-stage">
							<div
								className="flex h-full w-full transition-transform duration-300 ease-out motion-reduce:transition-none"
								style={{ transform: `translateX(-${index * 100}%)` }}
							>
								{photos.map((photo, i) => (
									<div
										key={photo.id}
										aria-hidden={i !== index}
										inert={i !== index}
										className={cn(
											"flex h-full w-full min-w-0 shrink-0 items-center justify-center transition-opacity duration-300 motion-reduce:transition-none",
											i === index ? "opacity-100" : "opacity-0",
										)}
									>
										<LightboxMedia key={photo.src} src={photo.src} kind="image" />
									</div>
								))}
							</div>
						</div>
						{canNav ? (
							<>
								<Button
									variant="ghost"
									size="icon"
									className={cn(
										LIGHTBOX_BUTTON,
										"absolute top-1/2 left-0 z-10 h-10 w-10 -translate-x-1/2 -translate-y-1/2",
									)}
									aria-label="Previous image"
									aria-keyshortcuts="ArrowLeft"
									onClick={() => go(-1)}
								>
									<ChevronLeft className="h-6 w-6" />
								</Button>
								<Button
									variant="ghost"
									size="icon"
									className={cn(
										LIGHTBOX_BUTTON,
										"absolute top-1/2 right-0 z-10 h-10 w-10 translate-x-1/2 -translate-y-1/2",
									)}
									aria-label="Next image"
									aria-keyshortcuts="ArrowRight"
									onClick={() => go(1)}
								>
									<ChevronRight className="h-6 w-6" />
								</Button>
								<p
									aria-live="polite"
									aria-atomic="true"
									className="absolute bottom-full left-1/2 mb-[min(0.5rem,1dvh)] flex h-[min(2rem,8dvh)] -translate-x-1/2 items-center text-xs text-white/90 tabular-nums"
								>
									{index + 1} / {count}
								</p>
								<div className="absolute top-full left-0 mt-[min(0.5rem,1dvh)] flex h-[min(4rem,8dvh)] w-full justify-center">
									<div
										ref={setThumbnailStrip}
										className="flex h-full min-w-0 max-w-full gap-2 overflow-x-auto p-[min(0.25rem,0.5dvh)] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
									>
										{photos.map((photo, i) => (
											<Button
												key={photo.id}
												variant="ghost"
												size="icon"
												data-image-index={i}
												aria-label={`Show image ${i + 1}`}
												aria-current={i === index ? "true" : undefined}
												className={cn(
													"aspect-square h-full w-auto shrink-0 overflow-hidden rounded-md border-2 p-0 transition-opacity hover:bg-transparent focus-visible:ring-offset-0",
													i === index
														? "border-white opacity-100"
														: "border-transparent opacity-50 hover:opacity-80",
												)}
												onClick={() => selectImage(i)}
											>
												<img
													src={photo.src}
													alt=""
													draggable={false}
													className="block h-full w-full object-cover"
												/>
											</Button>
										))}
									</div>
								</div>
							</>
						) : null}
					</>
				)}
			</DialogContent>
		</Dialog>
	);
}
