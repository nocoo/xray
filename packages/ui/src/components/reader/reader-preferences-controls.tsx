import { Button } from "@nocoo/basalt";
import {
	Popover,
	PopoverContent,
	PopoverTitle,
	PopoverTrigger,
} from "@nocoo/basalt/components/popover";
import { AArrowDown, AArrowUp, Columns2, Maximize2, Type } from "@nocoo/basalt/icons";

import { ActionTooltip } from "@/components/action-tooltip";

import type { ReaderPreferences } from "./use-reader-preferences";

export function ReaderPreferencesToolbar({
	preferences,
	onPreferences,
}: {
	preferences: ReaderPreferences;
	onPreferences: (next: ReaderPreferences) => void;
}) {
	return (
		<fieldset className="flex min-w-0 items-center gap-2" aria-label="Reading preferences">
			<ActionTooltip label={preferences.sans ? "Use serif font" : "Use sans-serif font"}>
				<Button
					variant={preferences.sans ? "secondary" : "ghost"}
					size="icon"
					aria-label="Use sans-serif font"
					aria-pressed={preferences.sans}
					onClick={() => onPreferences({ ...preferences, sans: !preferences.sans })}
				>
					<Type aria-hidden="true" className="h-4 w-4" />
				</Button>
			</ActionTooltip>
			<ActionTooltip label={`Decrease font size · ${preferences.size}px`}>
				<Button
					variant="ghost"
					size="icon"
					aria-label="Decrease font size"
					disabled={preferences.size <= 16}
					onClick={() => onPreferences({ ...preferences, size: preferences.size - 2 })}
				>
					<AArrowDown aria-hidden="true" className="h-4 w-4" />
				</Button>
			</ActionTooltip>
			<ActionTooltip label={`Increase font size · ${preferences.size}px`}>
				<Button
					variant="ghost"
					size="icon"
					aria-label="Increase font size"
					disabled={preferences.size >= 22}
					onClick={() => onPreferences({ ...preferences, size: preferences.size + 2 })}
				>
					<AArrowUp aria-hidden="true" className="h-4 w-4" />
				</Button>
			</ActionTooltip>
			<ActionTooltip label={preferences.fullWidth ? "Use readable width" : "Use full width"}>
				<Button
					variant={preferences.fullWidth ? "secondary" : "ghost"}
					size="icon"
					aria-label="Use full reading width"
					aria-pressed={preferences.fullWidth}
					onClick={() => onPreferences({ ...preferences, fullWidth: !preferences.fullWidth })}
				>
					{preferences.fullWidth ? (
						<Columns2 aria-hidden="true" className="h-4 w-4" />
					) : (
						<Maximize2 aria-hidden="true" className="h-4 w-4" />
					)}
				</Button>
			</ActionTooltip>
		</fieldset>
	);
}

export function ReaderPreferencesPopover({
	preferences,
	onPreferences,
}: {
	preferences: ReaderPreferences;
	onPreferences: (next: ReaderPreferences) => void;
}) {
	return (
		<Popover>
			<PopoverTrigger asChild>
				<Button variant="ghost" size="icon" className="h-11 w-11" aria-label="Reading settings">
					<Type className="h-5 w-5" aria-hidden="true" />
				</Button>
			</PopoverTrigger>
			<PopoverContent
				align="end"
				arrow={false}
				collisionPadding={12}
				className="w-64 max-w-[calc(100vw-1.5rem)] p-3"
				aria-label="Reading settings"
			>
				<PopoverTitle className="text-sm font-semibold leading-5">Reading settings</PopoverTitle>
				<fieldset className="mt-3 space-y-3" aria-label="Reading preferences">
					<div className="flex items-center justify-between gap-3">
						<Button
							variant="outline"
							size="icon"
							className="h-11 w-11"
							aria-label="Decrease font size"
							disabled={preferences.size <= 16}
							onClick={() => onPreferences({ ...preferences, size: preferences.size - 2 })}
						>
							<AArrowDown className="h-5 w-5" aria-hidden="true" />
						</Button>
						<output className="text-sm tabular-nums" aria-live="polite">
							{preferences.size}px
						</output>
						<Button
							variant="outline"
							size="icon"
							className="h-11 w-11"
							aria-label="Increase font size"
							disabled={preferences.size >= 22}
							onClick={() => onPreferences({ ...preferences, size: preferences.size + 2 })}
						>
							<AArrowUp className="h-5 w-5" aria-hidden="true" />
						</Button>
					</div>
					<Button
						variant="outline"
						className="min-h-11 w-full"
						aria-label="Use sans-serif font"
						aria-pressed={preferences.sans}
						onClick={() => onPreferences({ ...preferences, sans: !preferences.sans })}
					>
						{preferences.sans ? "Sans-serif font" : "Serif font"}
					</Button>
				</fieldset>
			</PopoverContent>
		</Popover>
	);
}
