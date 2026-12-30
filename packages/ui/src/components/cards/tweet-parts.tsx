import { ArrowUpRight, FileText, Link2 } from "@nocoo/basalt/icons";
import { Fragment, useLayoutEffect, useRef } from "react";

import { ExpandableText } from "@/components/expandable-text";
import { XLogo } from "@/components/icons/x-logo";
import { XVerified } from "@/components/icons/x-verified";
import { XAvatar } from "@/components/x-avatar";
import { POST_TEXT_CLAMP_LINES, shouldOpenTextInDialog } from "@/lib/expandable-text";
import { animateTextReveal } from "@/lib/motion";
import {
	compactPostText,
	getTweetPresentation,
	normalizeDetailText,
	splitTextTokens,
	type TweetLinkItem,
} from "@/lib/tweet-presentation";
import type { Tweet } from "@/lib/tweet-types";
import { cn, formatTimeAgo } from "@/lib/utils";

import type { LightboxSlide } from "./media-lightbox";
import { TweetMediaGrid } from "./tweet-media";

export function RichPostText({
	text,
	urlReplacements,
}: {
	text: string;
	urlReplacements?: ReadonlyMap<string, { href: string; label: string }>;
}) {
	const tokens = splitTextTokens(text, urlReplacements);
	if (tokens.length === 0) return null;
	return (
		<>
			{tokens.map((token, idx) => {
				if (token.kind === "text") {
					return <Fragment key={idx}>{token.value}</Fragment>;
				}
				if (token.kind === "url") {
					return (
						<a
							key={idx}
							href={token.href}
							target="_blank"
							rel="noopener noreferrer"
							title={token.href}
							className="text-basalt-link break-all hover:underline"
							onClick={(e) => e.stopPropagation()}
						>
							{token.label}
						</a>
					);
				}
				if (token.kind === "hashtag") {
					return (
						<a
							key={idx}
							href={token.href}
							target="_blank"
							rel="noopener noreferrer"
							className="text-basalt-link hover:underline"
							onClick={(e) => e.stopPropagation()}
						>
							#{token.tag}
						</a>
					);
				}
				return (
					<a
						key={idx}
						href={token.href}
						target="_blank"
						rel="noopener noreferrer"
						className="text-basalt-link hover:underline"
						onClick={(e) => e.stopPropagation()}
					>
						@{token.username}
					</a>
				);
			})}
		</>
	);
}

export function PostLinkList({
	links,
	compact = true,
}: {
	links: TweetLinkItem[];
	compact?: boolean;
}) {
	if (!links.length) return null;
	const visible = compact ? links.slice(0, 1) : links;
	return (
		<div className={compact ? "space-y-1" : "space-y-2"}>
			{visible.map((link) => {
				const Icon = link.isArticle ? FileText : Link2;
				if (compact) {
					return (
						<a
							key={link.url}
							href={link.url}
							target="_blank"
							rel="noopener noreferrer"
							title={link.url}
							onClick={(e) => e.stopPropagation()}
							data-testid="tweet-link-preview"
							className="group/link flex min-w-0 items-center gap-2 rounded-basalt-widget border border-basalt-border/60 bg-basalt-background/50 px-3 py-2 text-xs text-basalt-foreground transition-colors hover:border-basalt-primary/30 hover:bg-basalt-hover basalt-focus"
						>
							<Icon
								className="size-3.5 shrink-0 text-basalt-muted-foreground"
								strokeWidth={1.5}
								aria-hidden="true"
							/>
							<span className="min-w-0 flex-1 truncate font-medium">{link.displayLabel}</span>
							{link.isXArticle && (
								<span className="shrink-0 text-basalt-xs text-basalt-muted-foreground">
									{link.hostname}
								</span>
							)}
							<ArrowUpRight
								className="size-3.5 shrink-0 text-basalt-muted-foreground transition-colors group-hover/link:text-basalt-primary"
								strokeWidth={1.5}
								aria-hidden="true"
							/>
						</a>
					);
				}
				return (
					<a
						key={link.url}
						href={link.url}
						target="_blank"
						rel="noopener noreferrer"
						title={link.url}
						onClick={(e) => e.stopPropagation()}
						data-testid="tweet-link-preview"
						className="group/link relative block overflow-hidden rounded-basalt-widget border border-basalt-border/70 bg-basalt-background/60 p-4 text-basalt-foreground transition-colors hover:border-basalt-primary/30 hover:bg-basalt-hover basalt-focus"
					>
						{link.isXArticle && (
							<XLogo
								className="pointer-events-none absolute -top-2 -right-2 size-24 text-basalt-foreground/[0.04]"
								aria-hidden="true"
							/>
						)}
						<div className="relative space-y-2">
							<div className="flex items-center gap-2 text-basalt-xs font-medium text-basalt-muted-foreground">
								<Icon className="size-3.5 shrink-0" strokeWidth={1.5} aria-hidden="true" />
								{link.isXArticle ? "X Article" : "Shared link"}
							</div>
							<p className="break-words text-sm font-medium leading-5">{link.displayLabel}</p>
							<div className="flex items-center justify-between gap-2 text-xs">
								<span className="min-w-0 truncate text-basalt-muted-foreground">
									{link.hostname}
								</span>
								<span className="inline-flex shrink-0 items-center gap-1 font-medium text-basalt-foreground group-hover/link:text-basalt-primary">
									{link.isArticle ? "Read article" : "Open link"}
									<ArrowUpRight className="size-3.5" strokeWidth={1.5} aria-hidden="true" />
								</span>
							</div>
						</div>
					</a>
				);
			})}
		</div>
	);
}

export function QuotedTweetBlock({
	tweet,
	compact = true,
	nowMs,
	hideMedia = false,
	revealKey = 0,
	translating = false,
	openTitle = "Open quoted post on X",
	onOpenSlide,
	onOpenDetail,
}: {
	tweet: Tweet;
	compact?: boolean;
	nowMs: number;
	hideMedia?: boolean;
	revealKey?: number;
	translating?: boolean;
	openTitle?: string;
	onOpenSlide?: (items: LightboxSlide[], index: number, opener: HTMLElement) => void;
	onOpenDetail?: (opener: HTMLElement) => void;
}) {
	const presentation = getTweetPresentation(tweet);
	const compactText = compact ? compactPostText(presentation.text) : "";
	const initial = tweet.author.name[0]?.toUpperCase() ?? "?";
	const detailTextRef = useRef<HTMLParagraphElement>(null);

	useLayoutEffect(() => {
		if (compact || revealKey <= 0) return;
		const anim = animateTextReveal(detailTextRef.current);
		return () => {
			anim?.cancel();
		};
	}, [compact, revealKey]);

	return (
		<blockquote
			data-testid="quoted-embed"
			aria-label="Quoted post"
			className={cn(
				"min-w-0 rounded-basalt-widget border border-basalt-border/60 bg-basalt-background/40",
				compact ? "space-y-1 p-2" : "space-y-2 p-4",
			)}
		>
			<div className={cn("flex min-w-0 items-center", compact ? "gap-1" : "gap-2")}>
				<a
					href={`https://x.com/${tweet.author.username}`}
					target="_blank"
					rel="noopener noreferrer"
					className="flex min-w-0 items-center gap-2 hover:opacity-80"
					onClick={(e) => e.stopPropagation()}
				>
					<XAvatar
						avatarUrl={tweet.author.profile_image_url}
						handle={
							tweet.author.username.toLowerCase() !== "unknown" ? tweet.author.username : undefined
						}
						alt=""
						fallback={initial}
						className={cn("shrink-0 ring-1 ring-basalt-border/50", compact ? "size-5" : "size-6")}
						fallbackClassName="text-basalt-xs font-semibold"
					/>
					<span className="truncate text-xs font-semibold text-basalt-foreground">
						{tweet.author.name}
					</span>
				</a>
				{tweet.author.is_verified && <XVerified className="size-3.5" />}
				<a
					href={`https://x.com/${tweet.author.username}`}
					target="_blank"
					rel="noopener noreferrer"
					className="min-w-0 truncate text-xs text-basalt-muted-foreground hover:underline"
					onClick={(e) => e.stopPropagation()}
				>
					@{tweet.author.username}
				</a>
				{tweet.created_at ? (
					<>
						<span className="text-xs text-basalt-muted-foreground" aria-hidden="true">
							·
						</span>
						<time
							dateTime={tweet.created_at}
							className="shrink-0 text-xs text-basalt-muted-foreground tabular-nums"
						>
							{formatTimeAgo(tweet.created_at, "compact", nowMs)}
						</time>
					</>
				) : null}
				<a
					href={tweet.url}
					target="_blank"
					rel="noopener noreferrer"
					className="ml-auto shrink-0 rounded-basalt-sm p-1 text-basalt-muted-foreground transition-colors hover:bg-basalt-hover hover:text-basalt-foreground"
					title={openTitle}
					aria-label={openTitle}
					onClick={(e) => e.stopPropagation()}
				>
					<ArrowUpRight className="size-3.5" strokeWidth={1.5} aria-hidden="true" />
				</a>
			</div>

			{presentation.text &&
				(compact ? (
					<ExpandableText
						lines={POST_TEXT_CLAMP_LINES}
						contentKey={compactText}
						revealKey={revealKey}
						onOpenDialog={
							onOpenDetail && shouldOpenTextInDialog({ text: compactText })
								? onOpenDetail
								: undefined
						}
						className={cn(
							"break-words text-basalt-md leading-5 whitespace-pre-wrap text-basalt-foreground/90",
							translating && "animate-translating-pulse",
						)}
					>
						<RichPostText text={compactText} urlReplacements={presentation.urlReplacements} />
					</ExpandableText>
				) : (
					<p
						ref={detailTextRef}
						className={cn(
							"break-words text-sm leading-6 whitespace-pre-wrap text-basalt-foreground/90",
							translating && "animate-translating-pulse",
						)}
					>
						<RichPostText
							text={normalizeDetailText(presentation.text)}
							urlReplacements={presentation.urlReplacements}
						/>
					</p>
				))}

			{!compact && <PostLinkList links={presentation.links} compact={false} />}

			{!hideMedia && tweet.media && tweet.media.length > 0 && (
				<TweetMediaGrid
					media={tweet.media}
					tweetId={tweet.id}
					tweetUrl={tweet.url}
					compact={compact}
					onOpenSlide={onOpenSlide}
				/>
			)}
		</blockquote>
	);
}
