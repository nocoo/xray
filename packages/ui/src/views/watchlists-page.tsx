import { Button, LayerCard } from "@nocoo/basalt";
import { Banner } from "@nocoo/basalt/components/banner";
import { Empty } from "@nocoo/basalt/components/empty";
import { PageHeader } from "@nocoo/basalt/components/page-header";
import { Brain, Eye, Languages, Plus, Server, TrendingUp, Users } from "@nocoo/basalt/icons";
import { useEffect, useMemo } from "react";
import { Link, useSearchParams } from "react-router";
import * as watchlistsApi from "@/api/watchlists";
import { useCreateDialogs } from "@/components/dialogs/create-dialogs-context";
import { useBreadcrumbs } from "@/components/layout/breadcrumbs-context";
import { CardsSkeleton } from "@/components/loading-skeletons";
import { SectionLabel } from "@/components/section-label";
import { cn, getAvatarColor } from "@/lib/utils";
import { useVm } from "@/viewmodels/use-vm";
import { createWatchlistsVm } from "@/viewmodels/watchlists-vm";

const ICONS: Record<string, typeof Eye> = {
	brain: Brain,
	server: Server,
	"trending-up": TrendingUp,
	eye: Eye,
};

export function WatchlistsPage() {
	const { setBreadcrumbs } = useBreadcrumbs();
	const { openCreateWatchlist, listVersion } = useCreateDialogs();
	const [searchParams, setSearchParams] = useSearchParams();
	const vm = useMemo(() => createWatchlistsVm(watchlistsApi), []);
	const { watchlists, loading, error } = useVm(vm);

	useEffect(() => {
		setBreadcrumbs([{ label: "Watchlists" }]);
		return () => setBreadcrumbs([]);
	}, [setBreadcrumbs]);

	useEffect(() => {
		void listVersion;
		void vm.load();
	}, [vm, listVersion]);

	useEffect(() => {
		if (searchParams.get("new") === "1") {
			openCreateWatchlist();
			setSearchParams({}, { replace: true });
		}
	}, [searchParams, setSearchParams, openCreateWatchlist]);

	return (
		<div className="space-y-basalt-layout-lg">
			<PageHeader
				title={
					<SectionLabel icon={Eye} tone="blue">
						Watchlists
					</SectionLabel>
				}
				actions={
					<Button size="sm" type="button" onClick={openCreateWatchlist}>
						<Plus className="h-4 w-4" />
						New Watchlist
					</Button>
				}
			/>

			{loading && !watchlists.length && <CardsSkeleton label="Loading watchlists" />}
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

			{!loading && watchlists.length === 0 && !error && (
				<LayerCard>
					<Empty
						icon={<Eye className="h-10 w-10" aria-hidden="true" strokeWidth={1.5} />}
						title="No watchlists yet."
						action={
							<Button size="sm" type="button" onClick={openCreateWatchlist}>
								<Plus className="h-4 w-4" />
								New Watchlist
							</Button>
						}
					/>
				</LayerCard>
			)}

			<div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
				{watchlists.map((wl) => {
					const WlIcon = ICONS[wl.icon] ?? Eye;
					const color = getAvatarColor(wl.name);
					return (
						<Link key={wl.id} to={`/watchlist/${wl.id}`} className="group">
							<LayerCard className="animate-fade-up transition-colors hover:bg-basalt-accent/50">
								<div className="flex items-center gap-3">
									<div
										className={cn("flex h-10 w-10 items-center justify-center rounded-lg", color)}
									>
										<WlIcon className="h-5 w-5 text-white" strokeWidth={1.5} />
									</div>
									<div className="min-w-0 flex-1">
										<h3 className="truncate text-sm font-medium">{wl.name}</h3>
										{wl.description && (
											<p className="truncate text-xs text-basalt-muted-foreground">
												{wl.description}
											</p>
										)}
									</div>
								</div>
								<div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-basalt-muted-foreground">
									<span className="inline-flex items-center gap-1.5">
										<Users className="h-3.5 w-3.5" aria-hidden="true" strokeWidth={1.5} />
										{wl.memberCount} member{wl.memberCount !== 1 ? "s" : ""}
									</span>
									{wl.translateEnabled ? (
										<span className="inline-flex items-center gap-1.5 text-basalt-tag-success-foreground">
											<Languages className="h-3.5 w-3.5" aria-hidden="true" strokeWidth={1.5} />
											Translate on
										</span>
									) : (
										<span className="inline-flex items-center gap-1.5">
											<Languages className="h-3.5 w-3.5" aria-hidden="true" strokeWidth={1.5} />
											Translate off
										</span>
									)}
								</div>
							</LayerCard>
						</Link>
					);
				})}
			</div>
		</div>
	);
}
