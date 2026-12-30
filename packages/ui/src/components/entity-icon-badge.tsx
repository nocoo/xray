import { cn, getAvatarColor } from "@/lib/utils";
import { resolveIcon } from "@/lib/watchlist-icons";

export function EntityIconBadge({
	icon,
	colorKey,
	size = "md",
	strokeWidth,
	className,
}: {
	icon: string;
	colorKey: string;
	size?: "sm" | "md";
	strokeWidth?: number;
	className?: string;
}) {
	const Icon = resolveIcon(icon);
	const isSm = size === "sm";
	return (
		<div
			className={cn(
				"flex shrink-0 items-center justify-center",
				isSm ? "h-5 w-5 rounded-basalt-xs" : "h-10 w-10 rounded-basalt-md",
				getAvatarColor(colorKey),
				className,
			)}
		>
			<Icon
				className={isSm ? "h-3 w-3" : "h-5 w-5"}
				strokeWidth={strokeWidth ?? (isSm ? 2 : 1.5)}
				aria-hidden="true"
			/>
		</div>
	);
}
