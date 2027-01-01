import { Button, toast } from "@nocoo/basalt";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuGroup,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@nocoo/basalt/components/dropdown-menu";
import {
	ArrowLeftRight,
	ArrowUpRight,
	Bookmark,
	BookOpen,
	Check,
	Clock3,
	Copy,
	Ellipsis,
	ExternalLink,
	Eye,
	Heart,
	Languages,
	Link2,
	LinkIcon,
	MessageCircle,
	Quote,
	RefreshCw,
	Repeat2,
	Trash2,
	UserRound,
} from "@nocoo/basalt/icons";

import { ActionTooltip } from "@/components/action-tooltip";
import { CompactTime } from "@/components/relative-timestamp";
import { copyChannelText } from "@/lib/channel-reader";
import type { TweetMetrics } from "@/lib/tweet-types";
import { cn, formatCount, formatLocalDateTime } from "@/lib/utils";
import type { ZhetoSaveState } from "@/lib/zheto-save";

export type PostFooterDetails = {
	createdAt?: string;
	lang?: string;
	copyText?: string;
	authorHandle?: string;
	authorUrl?: string;
};

export type PostFooterTranslation = {
	showing?: "original" | "translated";
	loading: boolean;
	onClick: () => void;
};

export type PostSaveControl = {
	state: ZhetoSaveState;
	onClick: () => void;
};

const detailMetrics = [
	{ key: "like_count", label: "Likes", Icon: Heart },
	{ key: "retweet_count", label: "Reposts", Icon: Repeat2 },
	{ key: "reply_count", label: "Replies", Icon: MessageCircle },
	{ key: "view_count", label: "Views", Icon: Eye },
	{ key: "quote_count", label: "Quotes", Icon: Quote },
	{ key: "bookmark_count", label: "Saved", fullLabel: "Bookmarks", Icon: Bookmark },
] as const;

const SAVE_LABELS: Record<ZhetoSaveState, string> = {
	idle: "Save to zhe.to",
	saving: "Saving to zhe.to…",
	saved: "Saved to zhe.to",
	error: "Save failed — retry",
};

const toolClass =
	"text-basalt-muted-foreground max-sm:min-h-basalt-touch max-sm:min-w-basalt-touch pointer-coarse:min-h-basalt-touch pointer-coarse:min-w-basalt-touch";

export function PostActionButtons({
	translation,
	onRetranslate,
	onOpenDetail,
	save,
	url,
	buttonClassName,
	stopPropagation = false,
}: {
	translation?: PostFooterTranslation;
	onRetranslate?: () => void;
	onOpenDetail?: (opener: HTMLElement) => void;
	save?: PostSaveControl;
	url?: string | null;
	buttonClassName?: string;
	stopPropagation?: boolean;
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
		<>
			{translation && (
				<ActionTooltip label={translateLabel}>
					<Button
						variant={showing === "translated" ? "secondary" : "ghost"}
						size="icon-sm"
						className={cn(
							buttonClassName,
							showing === "translated" && buttonClassName && "text-basalt-foreground",
						)}
						aria-label={translateLabel}
						aria-pressed={showing === "translated"}
						loading={translation.loading}
						icon={<TranslationIcon aria-hidden="true" />}
						onClick={(e) => {
							if (stopPropagation) e.stopPropagation();
							translation.onClick();
						}}
					/>
				</ActionTooltip>
			)}
			{onRetranslate && (
				<ActionTooltip label="Re-translate">
					<Button
						variant="ghost"
						size="icon-sm"
						className={buttonClassName}
						aria-label="Re-translate"
						disabled={translation?.loading}
						onClick={onRetranslate}
					>
						<RefreshCw
							className={cn("size-4", translation?.loading && "animate-spin")}
							aria-hidden="true"
						/>
					</Button>
				</ActionTooltip>
			)}
			{onOpenDetail && (
				<ActionTooltip label="Read full post">
					<Button
						variant="ghost"
						size="icon-sm"
						className={buttonClassName}
						aria-label="Read full post"
						onClick={(e) => {
							if (stopPropagation) e.stopPropagation();
							onOpenDetail(e.currentTarget);
						}}
					>
						<BookOpen aria-hidden="true" />
					</Button>
				</ActionTooltip>
			)}
			{save && (
				<ActionTooltip label={SAVE_LABELS[save.state]}>
					<Button
						variant="ghost"
						size="icon-sm"
						className={cn(
							buttonClassName,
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
					<Button asChild variant="ghost" size="icon-sm" className={buttonClassName}>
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
		</>
	);
}

async function copyWithToast(text: string, successLabel: string) {
	const result = await copyChannelText(text, navigator.clipboard);
	if (result === "Copied") toast.success(successLabel);
	else toast.danger(result);
}

export function WatchlistCardFooter({
	url,
	metrics,
	details,
	translation,
	onRetranslate,
	save,
	onOpenDetail,
	onRemove,
}: {
	url?: string | null;
	metrics?: TweetMetrics;
	details?: PostFooterDetails;
	translation?: PostFooterTranslation;
	onRetranslate?: () => void;
	save?: PostSaveControl;
	onOpenDetail?: (opener: HTMLElement) => void;
	onRemove?: () => void;
}) {
	const copyText = details?.copyText?.trim() || undefined;
	const hasAuthorLink = Boolean(details?.authorUrl && details?.authorHandle);
	const parsedDate = details?.createdAt ? new Date(details.createdAt) : null;
	const validDate = parsedDate && Number.isFinite(parsedDate.getTime()) ? parsedDate : null;
	const fullTimestamp = validDate ? formatLocalDateTime(validDate) : null;
	const formattedDate = fullTimestamp ? fullTimestamp.slice(0, 16) : null;
	const hasMetaHeader = Boolean(formattedDate || details?.lang);
	const hasTopPanel = Boolean(hasMetaHeader || metrics);
	const hasCopyOrNav = Boolean(copyText || url || hasAuthorLink || onRetranslate);
	const hasMore = Boolean(hasTopPanel || hasCopyOrNav || onRemove);

	if (!url && !translation && !save && !onOpenDetail && !hasMore && !validDate) return null;

	return (
		<div
			data-slot="card-footer"
			className="mt-auto flex min-h-8 shrink-0 flex-wrap items-center justify-between gap-2 border-t border-basalt-border/60 px-3 py-1"
		>
			{validDate && fullTimestamp && details?.createdAt ? (
				<ActionTooltip label={`${fullTimestamp} · Click to copy`}>
					<Button
						variant="ghost"
						size="sm"
						className="-ml-2 min-w-0 px-2 text-basalt-xs font-normal text-basalt-muted-foreground tabular-nums pointer-coarse:min-h-basalt-touch"
						aria-label="Copy post time"
						onClick={() => void copyWithToast(fullTimestamp, "Post time copied")}
					>
						<CompactTime iso={details.createdAt} />
					</Button>
				</ActionTooltip>
			) : null}
			<div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-1">
				<PostActionButtons
					translation={translation}
					onOpenDetail={onOpenDetail}
					save={save}
					url={url}
					buttonClassName={toolClass}
					stopPropagation
				/>
				{hasMore && (
					<DropdownMenu>
						<DropdownMenuTrigger asChild>
							<Button
								variant="ghost"
								size="icon-sm"
								className={toolClass}
								aria-label="More post details"
								title="More post details"
							>
								<Ellipsis aria-hidden="true" />
							</Button>
						</DropdownMenuTrigger>
						<DropdownMenuContent
							align="end"
							className="w-64 max-w-[calc(100vw-1rem)]"
							aria-label="Post details"
						>
							{hasMetaHeader && (
								<div className="mx-basalt-menu-inset flex items-center justify-between gap-2 px-basalt-menu-x py-2 text-basalt-xs text-basalt-muted-foreground">
									{formattedDate ? (
										<span className="inline-flex min-w-0 items-center gap-2 tabular-nums">
											<Clock3 className="size-3 shrink-0" strokeWidth={1.5} aria-hidden="true" />
											<time dateTime={details?.createdAt} className="truncate">
												{formattedDate}
											</time>
										</span>
									) : (
										<span />
									)}
									{details?.lang && (
										<span className="shrink-0 rounded-basalt-xs bg-basalt-muted px-2 py-1 font-mono text-basalt-xs font-medium uppercase leading-none text-basalt-muted-foreground">
											{details.lang}
										</span>
									)}
								</div>
							)}

							{metrics && (
								<dl
									aria-label="Post statistics"
									className="mx-basalt-menu-inset grid grid-cols-3 gap-1 pb-1"
								>
									{detailMetrics.map((item) => {
										const { key, label, Icon } = item;
										const fullLabel = "fullLabel" in item ? item.fullLabel : label;
										const value = metrics[key];
										return (
											<div
												key={key}
												title={`${fullLabel}: ${value.toLocaleString()}`}
												className="flex min-w-0 flex-col gap-1 rounded-basalt-sm bg-basalt-muted/65 px-2 py-2"
											>
												<dt className="flex items-center gap-1 text-basalt-xs leading-none text-basalt-muted-foreground">
													<Icon className="size-3 shrink-0" strokeWidth={1.5} aria-hidden="true" />
													<span className="truncate">{label}</span>
												</dt>
												<dd className="text-xs font-semibold leading-tight text-basalt-foreground tabular-nums">
													{formatCount(value)}
												</dd>
											</div>
										);
									})}
								</dl>
							)}

							{hasTopPanel && (hasCopyOrNav || onRemove) && <DropdownMenuSeparator />}

							{hasCopyOrNav && (
								<DropdownMenuGroup>
									{onRetranslate && (
										<DropdownMenuItem disabled={translation?.loading} onSelect={onRetranslate}>
											<RefreshCw
												className="size-basalt-icon shrink-0 text-basalt-muted-foreground"
												strokeWidth={1.5}
												aria-hidden="true"
											/>
											<span>Re-translate</span>
										</DropdownMenuItem>
									)}
									{copyText && (
										<DropdownMenuItem
											onSelect={() => void copyWithToast(copyText, "Post text copied")}
										>
											<Copy
												className="size-basalt-icon shrink-0 text-basalt-muted-foreground"
												strokeWidth={1.5}
												aria-hidden="true"
											/>
											<span>Copy post text</span>
										</DropdownMenuItem>
									)}
									{url && (
										<DropdownMenuItem onSelect={() => void copyWithToast(url, "Link copied")}>
											<Link2
												className="size-basalt-icon shrink-0 text-basalt-muted-foreground"
												strokeWidth={1.5}
												aria-hidden="true"
											/>
											<span>Copy link</span>
										</DropdownMenuItem>
									)}
									{hasAuthorLink && details?.authorUrl && details?.authorHandle && (
										<DropdownMenuItem asChild>
											<a
												href={details.authorUrl}
												target="_blank"
												rel="noopener noreferrer"
												className="flex items-center"
											>
												<UserRound
													className="size-basalt-icon shrink-0 text-basalt-muted-foreground"
													strokeWidth={1.5}
													aria-hidden="true"
												/>
												<span className="min-w-0 flex-1 truncate">@{details.authorHandle}</span>
												<ArrowUpRight
													className="ms-auto size-3.5 shrink-0 text-basalt-muted-foreground"
													strokeWidth={1.5}
													aria-hidden="true"
												/>
											</a>
										</DropdownMenuItem>
									)}
								</DropdownMenuGroup>
							)}

							{onRemove && (
								<>
									{hasCopyOrNav && <DropdownMenuSeparator />}
									<DropdownMenuItem variant="destructive" onSelect={onRemove}>
										<Trash2
											className="size-basalt-icon shrink-0"
											strokeWidth={1.5}
											aria-hidden="true"
										/>
										<span>Remove post</span>
									</DropdownMenuItem>
								</>
							)}
						</DropdownMenuContent>
					</DropdownMenu>
				)}
			</div>
		</div>
	);
}
