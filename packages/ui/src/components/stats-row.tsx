import { StatCard, StatGrid } from "@nocoo/basalt/components/stat-card";
import type { LucideIcon } from "@nocoo/basalt/icons";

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
			{items.map((stat) => {
				const isStringValue = typeof stat.value === "string";
				return (
					<StatCard
						key={stat.label}
						label={stat.label}
						value={isStringValue ? undefined : stat.value}
						status={
							isStringValue && !loading ? (
								<p className="text-basalt-base font-semibold tabular-nums text-basalt-foreground">
									{stat.value}
								</p>
							) : undefined
						}
						ariaLabel={
							isStringValue && !loading
								? [stat.label, stat.value, stat.subtitle].filter(Boolean).join(" ")
								: undefined
						}
						subtitle={stat.subtitle}
						loading={loading}
						icon={<stat.icon aria-hidden="true" strokeWidth={1.5} />}
						iconColor={stat.iconColor ?? defaultIconColor}
						className={cardClassName}
					/>
				);
			})}
		</StatGrid>
	);
}
