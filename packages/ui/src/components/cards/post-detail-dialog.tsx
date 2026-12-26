import {
	Avatar,
	AvatarFallback,
	AvatarImage,
	Badge,
	Button,
	Dialog,
	DialogContent,
	DialogDescription,
	DialogTitle,
} from "@nocoo/basalt";
import {
	ArrowLeftRight,
	BadgeCheck,
	Bookmark,
	Check,
	ExternalLink,
	Eye,
	Heart,
	Languages,
	LinkIcon,
	MessageCircle,
	Quote,
	Repeat2,
} from "@nocoo/basalt/icons";
import type { RefObject } from "react";

import { ActionTooltip } from "@/components/action-tooltip";
import { SourceChip } from "@/components/source-chip";
import { getTweetPresentation } from "@/lib/tweet-presentation";
import type { Tweet } from "@/lib/tweet-types";
import { cn, formatCount, formatLocalDateTime } from "@/lib/utils";
import type { ZhetoSaveState } from "@/lib/zheto-save";

import type { LightboxSlide } from "./media-lightbox";
import { AiInsightStrip } from "./post-card-shell";
import { TweetMediaGrid } from "./tweet-media";
import { PostLinkList, QuotedTweetBlock, RichPostText } from "./tweet-parts";

type DetailTranslation = {
	showing?: "original" | "translated";
	loading: boolean;
	onClick: () => void;
};

type DetailSave = {
	state: ZhetoSaveState;
	onClick: () => void;
};

const SAVE_LABELS: Record<ZhetoSaveState, string> = {
	idle: "Save to zhe.to",
	saving: "Saving to zhe.to…",
	saved: "Saved to zhe.to",
	error: "Save failed — retry",
};

function DetailActionBar({
	translation,
	save,
	url,
}: {
	translation?: DetailTranslation;
	save?: DetailSave;
	url?: string | null;
}) {
	const showing = translation?.showing;
	const translateLabel =
		showing === "translated"
			? "Show original"
			: showing === "original"
				? "Show translation"
				: "Translate";
	const TranslationIcon = showing ? ArrowLeftRight : Languages;

	return (
		<div className="flex shrink-0 items-center gap-1 pr-8">
			{translation && (
				<ActionTooltip label={translateLabel}>
					<Button
						variant={showing === "translated" ? "secondary" : "ghost"}
						size="icon-sm"
						aria-label={translateLabel}
						aria-pressed={showing === "translated"}
						loading={translation.loading}
						icon={<TranslationIcon aria-hidden="true" />}
						onClick={translation.onClick}
					/>
				</ActionTooltip>
			)}
			{save && (
				<ActionTooltip label={SAVE_LABELS[save.state]}>
					<Button
						variant="ghost"
						size="icon-sm"
						className={cn(
							save.state === "saved" && "text-basalt-success disabled:opacity-100",
							save.state === "error" && "text-basalt-danger hover:text-basalt-danger",
						)}
						aria-label={SAVE_LABELS[save.state]}
						loading={save.state === "saving"}
						disabled={save.state === "saved"}
						icon={
							save.state === "saved" ? (
								<Check aria-hidden="true" />
							) : (
								<LinkIcon aria-hidden="true" />
							)
						}
						onClick={save.onClick}
					/>
				</ActionTooltip>
			)}
			{url && (
				<ActionTooltip label="Open source">
					<Button asChild variant="ghost" size="icon-sm">
						<a
							href={url}
							target="_blank"
							rel="noopener noreferrer"
							aria-label="Open source (opens in a new tab)"
						>
							<ExternalLink aria-hidden="true" />
						</a>
					</Button>
				</ActionTooltip>
			)}
		</div>
	);
}

export function TweetDetailDialog({
	open,
	onOpenChange,
	returnFocusRef,
	tweet,
	nowMs,
	insightText,
	translation,
	save,
	onOpenSlide,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	returnFocusRef: RefObject<HTMLElement | null>;
	tweet: Tweet;
	nowMs: number;
	insightText?: string | null;
	translation?: DetailTranslation;
	save?: DetailSave;
	onOpenSlide?: (items: LightboxSlide[], index: number, opener: HTMLElement) => void;
}) {
	const presentation = getTweetPresentation(tweet);
	const initial = tweet.author.name[0]?.toUpperCase() ?? "X";
	const parsedDate = new Date(tweet.created_at);
	const fullDate = Number.isFinite(parsedDate.getTime())
		? formatLocalDateTime(parsedDate)
		: tweet.created_at;
	const isTranslated = translation?.showing === "translated";

	const metrics = [
		{ icon: Heart, label: "Likes", count: tweet.metrics.like_count },
		{ icon: Repeat2, label: "Reposts", count: tweet.metrics.retweet_count },
		{ icon: MessageCircle, label: "Replies", count: tweet.metrics.reply_count },
		{ icon: Eye, label: "Views", count: tweet.metrics.view_count },
	];
	const secondaryMetrics = [
		{ icon: Quote, label: "Quotes", count: tweet.metrics.quote_count },
		{ icon: Bookmark, label: "Bookmarks", count: tweet.metrics.bookmark_count },
	].filter((item) => item.count > 0);

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent
				size="xl"
				className="flex max-h-[88dvh] flex-col gap-0 overflow-hidden p-0 sm:p-0"
				onCloseAutoFocus={(event) => {
					event.preventDefault();
					returnFocusRef.current?.focus();
				}}
			>
				<DialogTitle className="sr-only">
					Post by {tweet.author.name} (@{tweet.author.username})
				</DialogTitle>
				<DialogDescription className="sr-only">
					Full post content, attachments, and metrics.
				</DialogDescription>

				<div className="flex shrink-0 items-center justify-between gap-3 border-b border-basalt-border/60 px-5 py-4">
					<div className="flex min-w-0 items-center gap-3">
						<a
							href={`https://x.com/${tweet.author.username}`}
							target="_blank"
							rel="noopener noreferrer"
							className="shrink-0"
						>
							<Avatar className="size-10 ring-1 ring-basalt-border/60">
								{tweet.author.profile_image_url && (
									<AvatarImage
										src={tweet.author.profile_image_url}
										alt={tweet.author.name}
										className="object-cover [dynamic-range-limit:standard]"
									/>
								)}
								<AvatarFallback className="text-sm font-semibold">{initial}</AvatarFallback>
							</Avatar>
						</a>
						<div className="min-w-0 space-y-0.5">
							<div className="flex items-center gap-1.5">
								<a
									href={`https://x.com/${tweet.author.username}`}
									target="_blank"
									rel="noopener noreferrer"
									className="truncate text-sm font-semibold hover:underline"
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
								{isTranslated && (
									<span className="rounded-basalt-xs bg-basalt-muted px-1.5 py-0.5 text-[10px] font-medium leading-none text-basalt-muted-foreground">
										Translated
									</span>
								)}
							</div>
							<div className="flex flex-wrap items-center gap-x-1.5 text-xs text-basalt-muted-foreground">
								<span className="truncate">@{tweet.author.username}</span>
								<span aria-hidden="true">·</span>
								<time dateTime={tweet.created_at} className="tabular-nums">
									{fullDate}
								</time>
							</div>
						</div>
					</div>
					<div className="flex shrink-0 items-center gap-2">
						<SourceChip sourceType="x.com" variant="subtle" />
						<DetailActionBar translation={translation} save={save} url={tweet.url} />
					</div>
				</div>

				<div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
					{presentation.text && (
						<p className="break-words text-sm leading-6 whitespace-pre-wrap text-basalt-foreground">
							<RichPostText
								text={presentation.text}
								urlReplacements={presentation.urlReplacements}
							/>
						</p>
					)}

					{tweet.media && tweet.media.length > 0 && (
						<TweetMediaGrid
							media={tweet.media}
							tweetId={tweet.id}
							tweetUrl={tweet.url}
							compact={false}
							onOpenSlide={onOpenSlide}
						/>
					)}

					<PostLinkList links={presentation.links} compact={false} />

					{tweet.quoted_tweet && (
						<QuotedTweetBlock
							tweet={tweet.quoted_tweet}
							compact={false}
							nowMs={nowMs}
							openTitle={tweet.is_quote ? "Open quoted post on X" : "Open original post on X"}
							onOpenSlide={onOpenSlide}
						/>
					)}

					{isTranslated && insightText && <AiInsightStrip text={insightText} compact={false} />}

					<section
						aria-label="Post statistics"
						className="space-y-2 border-t border-basalt-border/60 pt-3 text-xs text-basalt-muted-foreground"
					>
						<div className="grid grid-cols-4 gap-2">
							{metrics.map(({ icon: Icon, label, count }) => (
								<span
									key={label}
									title={`${label} ${count.toLocaleString()}`}
									className="inline-flex items-center justify-center gap-1.5 tabular-nums first:justify-start last:justify-end"
								>
									<Icon className="size-3.5 shrink-0" strokeWidth={1.5} aria-hidden="true" />
									<span className="font-medium text-basalt-foreground">{formatCount(count)}</span>
									<span className="sr-only">{label}</span>
								</span>
							))}
						</div>
						{secondaryMetrics.length > 0 && (
							<div className="flex items-center gap-4 text-[11px] tabular-nums">
								{secondaryMetrics.map(({ icon: Icon, label, count }) => (
									<span key={label} className="inline-flex items-center gap-1">
										<Icon className="size-3 shrink-0" strokeWidth={1.5} aria-hidden="true" />
										<span>{formatCount(count)}</span>
										<span>{label}</span>
									</span>
								))}
							</div>
						)}
					</section>
				</div>
			</DialogContent>
		</Dialog>
	);
}

export function CustomItemDetailDialog({
	open,
	onOpenChange,
	returnFocusRef,
	title,
	body,
	createdAt,
	authorName,
	producer,
	url,
	insightText,
	translation,
	save,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	returnFocusRef: RefObject<HTMLElement | null>;
	title: string | null;
	body: string;
	createdAt: string;
	authorName?: string | null;
	producer?: string | null;
	url?: string | null;
	insightText?: string | null;
	translation?: DetailTranslation;
	save?: DetailSave;
}) {
	const parsedDate = new Date(createdAt);
	const fullDate = Number.isFinite(parsedDate.getTime())
		? formatLocalDateTime(parsedDate)
		: createdAt;
	const isTranslated = translation?.showing === "translated";

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent
				size="xl"
				className="flex max-h-[88dvh] flex-col gap-0 overflow-hidden p-0 sm:p-0"
				onCloseAutoFocus={(event) => {
					event.preventDefault();
					returnFocusRef.current?.focus();
				}}
			>
				<DialogTitle className="sr-only">{title || "Custom post"}</DialogTitle>
				<DialogDescription className="sr-only">Full custom post content.</DialogDescription>

				<div className="flex shrink-0 items-center justify-between gap-3 border-b border-basalt-border/60 px-5 py-4">
					<div className="min-w-0 space-y-1">
						<div className="flex flex-wrap items-center gap-2">
							<SourceChip sourceType="custom" variant="subtle" />
							{producer && <Badge className="uppercase">{producer}</Badge>}
							{isTranslated && (
								<span className="rounded-basalt-xs bg-basalt-muted px-1.5 py-0.5 text-[10px] font-medium leading-none text-basalt-muted-foreground">
									Translated
								</span>
							)}
						</div>
						<div className="flex flex-wrap items-center gap-x-1.5 text-xs text-basalt-muted-foreground">
							{authorName && (
								<span className="font-medium text-basalt-foreground">{authorName}</span>
							)}
							{authorName && <span aria-hidden="true">·</span>}
							<time dateTime={createdAt} className="tabular-nums">
								{fullDate}
							</time>
						</div>
					</div>
					<DetailActionBar translation={translation} save={save} url={url} />
				</div>

				<div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
					{title && <h2 className="text-base font-semibold leading-6">{title}</h2>}
					<p className="break-words text-sm leading-6 whitespace-pre-wrap text-basalt-foreground/90">
						<RichPostText text={body} />
					</p>
					{isTranslated && insightText && <AiInsightStrip text={insightText} compact={false} />}
				</div>
			</DialogContent>
		</Dialog>
	);
}
