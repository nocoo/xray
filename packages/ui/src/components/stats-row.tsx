import { StatCard, StatGrid } from "@nocoo/basalt/components/stat-card";
import type { LucideIcon } from "@nocoo/basalt/icons";

import { cn } from "@/lib/utils";

export type StatRowItem = {
	label: string;
	value: string | number;
	icon: LucideIcon;
	iconColor?: string;
	subtitle?: string;
};

export function StatsRow({
	items,
	columns = 3,
	gridClassName,
	loading = false,
	cardClassName,
	defaultIconColor = "hidden text-basalt-muted-foreground sm:block",
}: {
	items: readonly StatRowItem[];
	columns?: 2 | 3 | 4;
	gridClassName?: string;
	loading?: boolean;
	cardClassName?: string;
	defaultIconColor?: string;
}) {
	return (
		<StatGrid columns={columns} className={gridClassName}>
			{items.map((stat) => (
				<StatCard
					key={stat.label}
					label={stat.label}
					value={stat.value}
					subtitle={stat.subtitle}
					loading={loading}
					icon={<stat.icon aria-hidden="true" strokeWidth={1.5} />}
					iconColor={stat.iconColor ?? defaultIconColor}
					className={cn(
						"max-sm:p-3 max-sm:[&_[data-slot=stat-card-heading]_p]:text-xs",
						typeof stat.value === "string"
							? "[&_[data-slot=stat-card-value]]:text-base"
							: "max-sm:[&_[data-slot=stat-card-value]]:text-2xl",
						cardClassName,
					)}
				/>
			))}
		</StatGrid>
	);
}
