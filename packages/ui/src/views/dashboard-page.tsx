import { Button, LayerCard } from "@nocoo/basalt";
import { Banner } from "@nocoo/basalt/components/banner";
import { PageHeader } from "@nocoo/basalt/components/page-header";
import { SectionRule } from "@nocoo/basalt/components/section-rule";
import { Activity, ChartNoAxesCombined, Eye, Layers, Radio, TrendingUp } from "@nocoo/basalt/icons";
import { useEffect, useMemo } from "react";

import type { DashboardAggregates } from "@/api/dashboard";
import * as dashboardApi from "@/api/dashboard";
import { ContentTrendChart } from "@/components/dashboard/charts";
import { IngestTable } from "@/components/dashboard/ingest-table";
import { ChartSkeleton } from "@/components/dashboard/skeletons";
import { usePageBreadcrumbs } from "@/components/layout/breadcrumbs-context";
import { LoadingSkeleton, RowsSkeleton } from "@/components/loading-skeletons";
import { SectionLabel } from "@/components/section-label";
import { type StatRowItem, StatsRow } from "@/components/stats-row";
import { createDashboardVm, type DashboardVm } from "@/viewmodels/dashboard-vm";
import { useVm } from "@/viewmodels/use-vm";

const CARD_META = {
	content: { icon: Layers, iconColor: "hidden sm:block text-basalt-tag-blue-foreground" },
	recent: { icon: TrendingUp, iconColor: "hidden sm:block text-basalt-tag-teal-foreground" },
	watchlists: { icon: Eye, iconColor: "hidden sm:block text-basalt-tag-amber-foreground" },
	channels: { icon: Radio, iconColor: "hidden sm:block text-basalt-tag-rose-foreground" },
} as const;

const LOADING_STATS: readonly StatRowItem[] = [
	{ label: "Total content", value: 0, ...CARD_META.content },
	{ label: "Added (24h)", value: 0, ...CARD_META.recent },
	{ label: "Watchlists", value: 0, ...CARD_META.watchlists },
	{ label: "Channels", value: 0, ...CARD_META.channels },
];

export function DashboardPage() {
	usePageBreadcrumbs([]);
	const vm = useMemo(() => createDashboardVm(dashboardApi), []);
	const { data, error, loading } = useVm(vm);

	useEffect(() => {
		void vm.load();
	}, [vm]);

	return (
		<div className="space-y-basalt-layout-lg">
			<PageHeader
				title={<SectionLabel icon={ChartNoAxesCombined}>Dashboard</SectionLabel>}
				description="Content across your watchlists and channels."
			/>
			{error && (
				<Banner
					role="alert"
					tone="danger"
					size="sm"
					description={error}
					action={
						<Button size="sm" variant="outline" type="button" onClick={() => void vm.load()}>
							Retry
						</Button>
					}
				/>
			)}
			{loading && !data ? (
				<DashboardSkeleton />
			) : data ? (
				<DashboardBody data={data} vm={vm} />
			) : null}
		</div>
	);
}

function DashboardSkeleton() {
	return (
		<LoadingSkeleton label="Loading dashboard" className="space-y-basalt-layout-lg">
			<StatsRow columns={4} gridClassName="grid-cols-2" loading items={LOADING_STATS} />
			<ChartSkeleton />
			<LayerCard>
				<RowsSkeleton label="Loading recent ingest" count={3} />
			</LayerCard>
		</LoadingSkeleton>
	);
}

function DashboardBody({ data, vm }: { data: DashboardAggregates; vm: DashboardVm }) {
	const statItems: StatRowItem[] = vm.cards().map((card) => ({
		label: card.label,
		value: card.value,
		subtitle: card.subtitle,
		...CARD_META[card.key],
	}));
	return (
		<div className="space-y-basalt-layout-lg">
			<StatsRow columns={4} gridClassName="grid-cols-2" items={statItems} />
			<LayerCard>
				<LayerCard.Header divided>
					<LayerCard.Title asChild>
						<h2>
							<SectionLabel icon={TrendingUp} tone="green">
								Content added (14d)
							</SectionLabel>
						</h2>
					</LayerCard.Title>
					<span className="shrink-0 text-xs font-normal text-basalt-muted-foreground">UTC</span>
				</LayerCard.Header>
				<LayerCard.Body>
					<ContentTrendChart activity={vm.activity()} />
				</LayerCard.Body>
			</LayerCard>
			<SectionRule
				title={
					<SectionLabel icon={Activity} tone="amber">
						Watchlist ingest diagnostics
					</SectionLabel>
				}
				hint="Watchlist retries and rejections are separate from content counts."
				actions={
					<span className="text-xs text-basalt-muted-foreground">
						Pending AI{" "}
						<span className="font-medium text-basalt-foreground tabular-nums">
							{data.pendingAi.toLocaleString("en-US")}
						</span>
					</span>
				}
			>
				<LayerCard padding="none">
					<IngestTable logs={data.recentIngestLogs} />
				</LayerCard>
			</SectionRule>
		</div>
	);
}
