import { Button } from "@nocoo/basalt";
import type { ButtonProps } from "@nocoo/basalt/components/button";
import { Check, Copy, TriangleAlert } from "@nocoo/basalt/icons";
import { useEffect, useState } from "react";

import { ActionTooltip } from "@/components/action-tooltip";
import { copyChannelText } from "@/lib/channel-reader";
import { cn } from "@/lib/utils";

export function CopyTextButton({
	text,
	label,
	ariaLabel,
	disabled,
	className,
	iconOnly = false,
	variant,
	size,
}: {
	text: string;
	label: string;
	ariaLabel?: string;
	disabled?: boolean;
	className?: string;
	iconOnly?: boolean;
	variant?: ButtonProps["variant"];
	size?: ButtonProps["size"];
}) {
	const [status, setStatus] = useState("");
	const [copying, setCopying] = useState(false);
	useEffect(() => {
		if (!status) return;
		const timer = setTimeout(() => setStatus(""), 2500);
		return () => clearTimeout(timer);
	}, [status]);
	const Icon = status === "Copied" ? Check : status ? TriangleAlert : Copy;
	const button = (
		<Button
			variant={variant ?? (iconOnly ? "ghost" : "outline")}
			size={size ?? (iconOnly ? "icon" : "sm")}
			className={cn(!iconOnly && "shrink-0 whitespace-nowrap", className)}
			disabled={disabled || copying}
			aria-label={ariaLabel}
			title={iconOnly ? undefined : status || ariaLabel || label}
			onClick={async () => {
				setStatus("");
				setCopying(true);
				setStatus(await copyChannelText(text, navigator.clipboard));
				setCopying(false);
			}}
		>
			<Icon strokeWidth={1.5} aria-hidden="true" />
			<span aria-live="polite" className={iconOnly ? "sr-only" : undefined}>
				{status ? (status === "Copied" ? status : "Copy failed") : label}
			</span>
		</Button>
	);
	return iconOnly ? <ActionTooltip label={status || label}>{button}</ActionTooltip> : button;
}
