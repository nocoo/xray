import { Bookmark, Eye, Heart, MessageCircle, Quote, Repeat2 } from "@nocoo/basalt/icons";

import type { TweetMetrics } from "@/lib/tweet-types";
import { cn, formatCount } from "@/lib/utils";

const METRIC_ITEMS = [
	{ key: "view_count", label: "Views", Icon: Eye, alwaysShow: true },
	{ key: "like_count", label: "Likes", Icon: Heart, alwaysShow: true },
	{ key: "retweet_count", label: "Reposts", Icon: Repeat2, alwaysShow: true },
	{ key: "reply_count", label: "Replies", Icon: MessageCircle, alwaysShow: true },
	{ key: "quote_count", label: "Quotes", Icon: Quote, alwaysShow: false },
	{ key: "bookmark_count", label: "Bookmarks", Icon: Bookmark, alwaysShow: false },
] as const;

export function PostMetricsBar({
	metrics,
	className,
}: {
	metrics: TweetMetrics;
	className?: string;
}) {
	const visible = METRIC_ITEMS.filter((item) => item.alwaysShow || metrics[item.key] > 0);
	return (
		<dl
			aria-label="Post statistics"
			className={cn(
				"flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-basalt-muted-foreground tabular-nums",
				className,
			)}
		>
			{visible.map(({ key, label, Icon }) => {
				const count = metrics[key];
				return (
					<div
						key={key}
						title={`${label}: ${count.toLocaleString()}`}
						className="inline-flex items-center gap-1.5"
					>
						<dt className="inline-flex items-center gap-1">
							<Icon className="size-3.5 shrink-0" strokeWidth={1.5} aria-hidden="true" />
							<span className="sr-only">{label}</span>
						</dt>
						<dd className="font-medium text-basalt-foreground">{formatCount(count)}</dd>
						<span className="text-basalt-muted-foreground/80" aria-hidden="true">
							{label}
						</span>
					</div>
				);
			})}
		</dl>
	);
}
