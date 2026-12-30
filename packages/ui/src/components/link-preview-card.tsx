import { ArrowUpRight, FileText, Link2 } from "@nocoo/basalt/icons";
import type { ItemPreview, ItemPreviewKind, LinkPreview } from "@xray/shared";
import { useState } from "react";

import { proxyMediaUrl } from "@/api/media";
import { XLogo } from "@/components/icons/x-logo";
import { cn } from "@/lib/utils";

function safeHttpsImage(url: string | null | undefined): string | null {
	if (!url) return null;
	try {
		const parsed = new URL(url);
		if (parsed.protocol !== "https:") return null;
		return proxyMediaUrl(parsed.href);
	} catch {
		return null;
	}
}

function displayHostname(url: string): string {
	try {
		return new URL(url).hostname.replace(/^(www|mobile)\./i, "");
	} catch {
		return url;
	}
}

export function hasRichPreview(preview: LinkPreview | null | undefined): boolean {
	return Boolean(preview && (preview.title || preview.description || preview.imageUrl));
}

export function hasItemPreviewData(preview: ItemPreview | LinkPreview | null | undefined): boolean {
	if (!preview) return false;
	if (hasRichPreview(preview)) return true;
	return Boolean("post" in preview && preview.post);
}

export function LinkPreviewCard({
	url,
	kind = "link",
	preview,
	fallbackLabel,
	variant = "card",
	hideTitle = false,
	className,
	"data-testid": testId = "tweet-link-preview",
}: {
	url: string;
	kind?: ItemPreviewKind;
	preview?: LinkPreview | null;
	fallbackLabel?: string;
	variant?: "card" | "strip" | "detail";
	hideTitle?: boolean;
	className?: string;
	"data-testid"?: string;
}) {
	const [failedImage, setFailedImage] = useState<string | null>(null);
	const isXArticle = kind === "x_article";
	const isXPost = kind === "x_post";
	const hostname = displayHostname(url);
	const siteLabel = isXArticle
		? "X Article"
		: preview?.siteName
			? preview.siteName.toLowerCase() === hostname.toLowerCase()
				? preview.siteName
				: `${preview.siteName} · ${hostname}`
			: hostname;
	const title = preview?.title || fallbackLabel || hostname;
	const description = preview?.description || null;
	const image = safeHttpsImage(preview?.imageUrl);
	const showImage = Boolean(image && image !== failedImage && variant !== "strip");
	const Icon = isXArticle ? FileText : isXPost ? XLogo : Link2;

	if (variant === "strip") {
		return (
			<a
				href={url}
				target="_blank"
				rel="noopener noreferrer"
				title={url}
				onClick={(e) => e.stopPropagation()}
				data-testid={testId}
				aria-label={`${title} (opens in a new tab)`}
				className={cn(
					"group/link flex min-w-0 items-center gap-2 rounded-basalt-widget border border-basalt-border/60 bg-basalt-background/50 px-3 py-2 text-xs text-basalt-foreground transition-colors hover:border-basalt-primary/30 hover:bg-basalt-hover basalt-focus",
					className,
				)}
			>
				<Icon
					className="size-3.5 shrink-0 text-basalt-muted-foreground"
					strokeWidth={1.5}
					aria-hidden="true"
				/>
				<span className="min-w-0 flex-1 truncate font-medium">{title}</span>
				<span className="shrink-0 text-basalt-xs text-basalt-muted-foreground">{hostname}</span>
				<ArrowUpRight
					className="size-3.5 shrink-0 text-basalt-muted-foreground transition-colors group-hover/link:text-basalt-primary"
					strokeWidth={1.5}
					aria-hidden="true"
				/>
			</a>
		);
	}

	const isDetail = variant === "detail";

	return (
		<a
			href={url}
			target="_blank"
			rel="noopener noreferrer"
			title={url}
			onClick={(e) => e.stopPropagation()}
			data-testid={testId}
			aria-label={`${title} (opens in a new tab)`}
			className={cn(
				"group/link relative block overflow-hidden rounded-basalt-widget text-basalt-foreground no-underline transition-colors hover:border-basalt-primary/30 hover:bg-basalt-hover basalt-focus",
				isDetail
					? "border border-basalt-border/70 bg-basalt-background/60"
					: "min-w-0 border border-basalt-border/60 bg-basalt-background/50",
				className,
			)}
		>
			{showImage && image && (
				<div
					className={cn(
						"overflow-hidden bg-basalt-secondary",
						isDetail ? "border-b border-basalt-border/60" : "border-b border-basalt-border/50",
					)}
				>
					<img
						src={image}
						alt=""
						loading="lazy"
						decoding="async"
						referrerPolicy="no-referrer"
						className={
							isDetail
								? "max-h-56 w-full object-cover"
								: "aspect-[16/9] max-h-40 w-full object-cover transition-opacity group-hover/link:opacity-95"
						}
						onError={() => setFailedImage(image)}
					/>
				</div>
			)}
			<div
				className={cn(
					"relative",
					isDetail
						? "space-y-1.5 p-3"
						: showImage && hideTitle && !description
							? "px-3 py-2"
							: "space-y-1.5 p-3",
				)}
			>
				{isXArticle && !showImage && (
					<XLogo
						className={cn(
							"pointer-events-none absolute -top-2 -right-2 text-basalt-foreground/[0.04]",
							isDetail ? "size-24" : "size-20",
						)}
						aria-hidden="true"
					/>
				)}
				<div
					className={cn(
						"flex min-w-0 items-center text-basalt-xs text-basalt-muted-foreground",
						isDetail ? "gap-2 font-medium" : "gap-1.5",
					)}
				>
					<Icon
						className={cn("shrink-0", isDetail ? "size-3.5" : "size-3")}
						strokeWidth={1.5}
						aria-hidden="true"
					/>
					<span className={cn("min-w-0 truncate", !isDetail && "flex-1")}>{siteLabel}</span>
					{!isDetail && (
						<ArrowUpRight
							className="size-3.5 shrink-0 transition-colors group-hover/link:text-basalt-primary"
							strokeWidth={1.5}
							aria-hidden="true"
						/>
					)}
				</div>
				{!hideTitle && (
					<p
						className={cn(
							"break-words font-semibold [overflow-wrap:anywhere] group-hover/link:underline",
							isDetail
								? "text-sm leading-5"
								: cn(
										"line-clamp-2 leading-snug text-basalt-foreground",
										isXArticle ? "text-sm" : "text-xs",
									),
						)}
					>
						{title}
					</p>
				)}
				{description && (
					<p
						className={cn(
							"break-words text-xs text-basalt-muted-foreground [overflow-wrap:anywhere]",
							isDetail
								? "line-clamp-3 leading-5"
								: cn(
										"leading-relaxed",
										showImage ? "line-clamp-3" : isXArticle ? "line-clamp-6" : "line-clamp-4",
									),
						)}
					>
						{description}
					</p>
				)}
				{isDetail && (
					<div className="flex items-center justify-between gap-2 pt-0.5 text-xs">
						<span className="min-w-0 truncate text-basalt-muted-foreground">{hostname}</span>
						<span className="inline-flex shrink-0 items-center gap-1 font-medium text-basalt-foreground group-hover/link:text-basalt-primary">
							{isXArticle ? "Read article" : isXPost ? "Open post" : "Open link"}
							<ArrowUpRight className="size-3.5" strokeWidth={1.5} aria-hidden="true" />
						</span>
					</div>
				)}
			</div>
		</a>
	);
}
