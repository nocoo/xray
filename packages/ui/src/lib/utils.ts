import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
	return twMerge(clsx(inputs));
}

/** Format a large number compactly: 1200 → "1.2K", 1500000 → "1.5M". */
export function formatCount(n: number): string {
	if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
	if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
	return n.toLocaleString();
}

export function formatLocalDateTime(date: Date): string {
	const twoDigits = (part: number) => String(part).padStart(2, "0");
	const year = String(date.getFullYear()).padStart(4, "0");
	const monthDay = [date.getMonth() + 1, date.getDate()].map(twoDigits).join("-");
	const time = [date.getHours(), date.getMinutes(), date.getSeconds()].map(twoDigits).join(":");
	return `${year}-${monthDay} ${time}`;
}

export type TimeAgoStyle = "compact" | "long" | "coarse";

const relativeTime = new Intl.RelativeTimeFormat("en");

/**
 * Relative time for tweet cards / lists (legacy v1 parity).
 * Diff is always `nowMs − postTime` — pass `nowMs` from a ticking hook so the
 * label tracks wall clock, not collection/ingest time and not a frozen render.
 */
export function formatTimeAgo(
	iso: string,
	style: TimeAgoStyle = "long",
	nowMs: number = Date.now(),
): string {
	const postMs = new Date(iso).getTime();
	const diff = Number.isFinite(postMs) ? nowMs - postMs : 0;
	const mins = Math.floor(Math.max(0, diff) / 60_000);
	const hours = Math.floor(mins / 60);
	const days = Math.floor(hours / 24);

	if (style === "compact") {
		if (mins < 1) return "now";
		if (mins < 60) return `${mins}m`;
		if (hours < 24) return `${hours}h`;
		if (days < 7) return `${days}d`;
		return new Date(iso).toLocaleDateString("en-US", {
			month: "short",
			day: "numeric",
		});
	}

	if (style === "coarse") {
		if (days < 1) return "today";
		if (days === 1) return "1d ago";
		if (days < 30) return `${days}d ago`;
		const months = Math.floor(days / 30);
		if (months < 12) return `${months}mo ago`;
		return `${Math.floor(days / 365)}y ago`;
	}

	if (mins < 1) return "just now";
	if (mins < 60) return relativeTime.format(-mins, "minute");
	if (hours < 24) return relativeTime.format(-hours, "hour");
	return relativeTime.format(-days, "day");
}

const AVATAR_COLORS = [
	"bg-basalt-tag-rose text-basalt-tag-rose-foreground",
	"bg-basalt-tag-blue text-basalt-tag-blue-foreground",
	"bg-basalt-tag-violet text-basalt-tag-violet-foreground",
	"bg-basalt-tag-teal text-basalt-tag-teal-foreground",
	"bg-basalt-tag-amber text-basalt-tag-amber-foreground",
	"bg-basalt-tag-slate text-basalt-tag-slate-foreground",
	"bg-basalt-tag-success text-basalt-tag-success-foreground",
	"bg-basalt-tag-warning text-basalt-tag-warning-foreground",
	"bg-basalt-tag-danger text-basalt-tag-danger-foreground",
	"bg-basalt-tag-info text-basalt-tag-info-foreground",
] as const;

function hashString(str: string): number {
	let hash = 0;
	for (let i = 0; i < str.length; i++) {
		hash = (hash << 5) - hash + str.charCodeAt(i);
		hash |= 0;
	}
	return Math.abs(hash);
}

/** Stable avatar background from a name/email. */
export function getAvatarColor(name: string): string {
	return AVATAR_COLORS[hashString(name) % AVATAR_COLORS.length] ?? AVATAR_COLORS[0];
}
