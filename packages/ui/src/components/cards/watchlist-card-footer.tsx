import { Button } from "@nocoo/basalt";
import { Popover, PopoverContent, PopoverTrigger } from "@nocoo/basalt/components/popover";
import {
	ArrowLeftRight,
	BookOpen,
	Check,
	Ellipsis,
	ExternalLink,
	Eye,
	Heart,
	Languages,
	LinkIcon,
	Trash2,
} from "@nocoo/basalt/icons";

import { ActionTooltip } from "@/components/action-tooltip";
import type { TweetMetrics } from "@/lib/tweet-types";
import { cn, formatCount } from "@/lib/utils";
import type { ZhetoSaveState } from "@/lib/zheto-save";

const summaryMetrics = [
	{ key: "like_count", label: "Likes", Icon: Heart },
	{ key: "view_count", label: "Views", Icon: Eye },
] as const;

const metricLabels = {
	like_count: "Likes",
	view_count: "Views",
	reply_count: "Replies",
	retweet_count: "Reposts",
	quote_count: "Quotes",
	bookmark_count: "Bookmarks",
} satisfies Record<keyof TweetMetrics, string>;

const saveLabels = {
	idle: "Save to zhe.to",
	saving: "Saving to zhe.to…",
	saved: "Saved to zhe.to",
	error: "Save failed — retry",
} satisfies Record<ZhetoSaveState, string>;

const toolClass =
	"text-basalt-muted-foreground max-sm:min-h-basalt-touch max-sm:min-w-basalt-touch pointer-coarse:min-h-basalt-touch pointer-coarse:min-w-basalt-touch";

export function WatchlistCardFooter({
	url,
	metrics,
	translation,
	save,
	onOpenDetail,
	onRemove,
}: {
	url?: string | null;
	metrics?: TweetMetrics;
	translation?: { showing?: "original" | "translated"; loading: boolean; onClick: () => void };
	save?: { state: ZhetoSaveState; onClick: () => void };
	onOpenDetail?: (opener: HTMLElement) => void;
	onRemove?: () => void;
}) {
	const hasMore = Boolean(metrics || onRemove);
	if (!url && !translation && !save && !onOpenDetail && !hasMore) return null;

	const showing = translation?.showing;
	const translateLabel =
		showing === "translated"
			? "Show original"
			: showing === "original"
				? "Show translation"
				: "Translate";
	const TranslationIcon = showing ? ArrowLeftRight : Languages;

	return (
		<div
			data-slot="card-footer"
			className="mt-auto flex min-h-9 flex-nowrap items-center justify-between gap-2 border-t border-basalt-border/60 px-3 py-1"
		>
			{metrics && (
				<dl
					aria-label="Key post statistics"
					className="flex items-center gap-2.5 whitespace-nowrap text-xs text-basalt-muted-foreground tabular-nums"
				>
					{summaryMetrics.map(({ key, label, Icon }) => (
						<div key={key} className="flex items-center gap-1">
							<dt className="sr-only">{label}</dt>
							<Icon className="size-3.5 shrink-0" strokeWidth={1.5} aria-hidden="true" />
							<dd>{formatCount(metrics[key])}</dd>
						</div>
					))}
				</dl>
			)}
			<div className="ml-auto flex shrink-0 items-center gap-0.5">
				{onOpenDetail && (
					<ActionTooltip label="Read full post">
						<Button
							variant="ghost"
							size="icon-sm"
							className={toolClass}
							aria-label="Read full post"
							onClick={(e) => {
								e.stopPropagation();
								onOpenDetail(e.currentTarget);
							}}
						>
							<BookOpen aria-hidden="true" />
						</Button>
					</ActionTooltip>
				)}
				{translation && (
					<ActionTooltip label={translateLabel}>
						<Button
							variant={showing === "translated" ? "secondary" : "ghost"}
							size="icon-sm"
							className={toolClass}
							aria-label={translateLabel}
							aria-pressed={showing === "translated"}
							loading={translation.loading}
							icon={<TranslationIcon aria-hidden="true" />}
							onClick={translation.onClick}
						/>
					</ActionTooltip>
				)}
				{save && (
					<ActionTooltip label={saveLabels[save.state]}>
						<Button
							variant="ghost"
							size="icon-sm"
							className={cn(
								toolClass,
								save.state === "saved" && "text-basalt-success disabled:opacity-100",
								save.state === "error" && "text-basalt-danger hover:text-basalt-danger",
							)}
							aria-label={saveLabels[save.state]}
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
						<Button asChild variant="ghost" size="icon-sm" className={toolClass}>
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
				{hasMore && (
					<Popover>
						<PopoverTrigger asChild>
							<Button
								variant="ghost"
								size="icon-sm"
								className={toolClass}
								aria-label="More post details"
								title="More post details"
							>
								<Ellipsis aria-hidden="true" />
							</Button>
						</PopoverTrigger>
						<PopoverContent
							align="end"
							arrow={false}
							aria-label="Post details"
							className="w-52 p-2"
						>
							{metrics && (
								<dl aria-label="Post statistics" className="grid gap-1 px-2 py-1.5 text-xs">
									{(Object.keys(metricLabels) as Array<keyof TweetMetrics>).map((key) => (
										<div key={key} className="flex items-center justify-between gap-2">
											<dt className="text-basalt-muted-foreground">{metricLabels[key]}</dt>
											<dd className="tabular-nums">{metrics[key].toLocaleString()}</dd>
										</div>
									))}
								</dl>
							)}
							{onRemove && (
								<div
									className={cn("grid gap-1", metrics && "mt-1 border-t border-basalt-border pt-1")}
								>
									<Button
										variant="ghost"
										size="sm"
										className="justify-start text-basalt-danger hover:text-basalt-danger max-sm:min-h-basalt-touch pointer-coarse:min-h-basalt-touch"
										icon={<Trash2 aria-hidden="true" />}
										onClick={onRemove}
									>
										Remove post
									</Button>
								</div>
							)}
						</PopoverContent>
					</Popover>
				)}
			</div>
		</div>
	);
}
