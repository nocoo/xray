import { Button, ConfirmDialog, LayerCard, toast } from "@nocoo/basalt";
import { Banner } from "@nocoo/basalt/components/banner";
import { PageHeader } from "@nocoo/basalt/components/page-header";
import { Eye, Languages, Pencil, Plus, Trash2, Users } from "@nocoo/basalt/icons";
import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";

import type { Watchlist } from "@/api/watchlists";
import * as watchlistsApi from "@/api/watchlists";
import { useCreateDialogs } from "@/components/dialogs/create-dialogs-context";
import { EditEntityDialog } from "@/components/dialogs/create-entity-dialog";
import { InlineAction } from "@/components/inline-action";
import { usePageBreadcrumbs } from "@/components/layout/breadcrumbs-context";
import { CardsSkeleton } from "@/components/loading-skeletons";
import { SectionLabel } from "@/components/section-label";
import { cn, getAvatarColor } from "@/lib/utils";
import { resolveIcon } from "@/lib/watchlist-icons";
import { useVm } from "@/viewmodels/use-vm";
import { createWatchlistsVm } from "@/viewmodels/watchlists-vm";

export function WatchlistsPage() {
	usePageBreadcrumbs([{ label: "Watchlists" }]);
	const { openCreateWatchlist, listVersion, notifyListsChanged } = useCreateDialogs();
	const [searchParams, setSearchParams] = useSearchParams();
	const vm = useMemo(() => createWatchlistsVm(watchlistsApi), []);
	const { watchlists, loading, error } = useVm(vm);
	const [editTarget, setEditTarget] = useState<Watchlist | null>(null);
	const [deleteTarget, setDeleteTarget] = useState<Watchlist | null>(null);
	const [deleteBusy, setDeleteBusy] = useState(false);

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

	const onDelete = async () => {
		if (!deleteTarget) return;
		setDeleteBusy(true);
		try {
			const ok = await vm.deleteWatchlist(deleteTarget.id);
			if (ok) {
				notifyListsChanged();
				toast.success("Watchlist deleted");
			} else {
				toast.danger("Failed to delete watchlist");
			}
			setDeleteTarget(null);
		} finally {
			setDeleteBusy(false);
		}
	};

	return (
		<div className="space-y-basalt-layout-lg">
			<PageHeader
				title={
					<SectionLabel icon={Eye} tone="blue">
						Watchlists
					</SectionLabel>
				}
				actions={
					<Button type="button" onClick={openCreateWatchlist}>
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
					<LayerCard.Empty
						icon={<Eye aria-hidden="true" strokeWidth={1.5} />}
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
					const WlIcon = resolveIcon(wl.icon);
					const color = getAvatarColor(wl.name);
					return (
						<LayerCard key={wl.id} padding="none" className="group relative animate-fade-up">
							<Link
								to={`/watchlist/${wl.id}`}
								className="basalt-focus basalt-focus-inset block p-basalt-card"
							>
								<div className="flex items-center gap-3 pr-16">
									<div
										className={cn(
											"flex h-10 w-10 shrink-0 items-center justify-center rounded-basalt-md",
											color,
										)}
									>
										<WlIcon className="h-5 w-5" strokeWidth={1.5} />
									</div>
									<div className="min-w-0 flex-1">
										<h3 className="truncate text-sm font-medium group-hover:underline">
											{wl.name}
										</h3>
										{wl.description && (
											<p className="truncate text-xs text-basalt-muted-foreground">
												{wl.description}
											</p>
										)}
									</div>
								</div>
								<div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-basalt-muted-foreground">
									<span className="inline-flex items-center gap-1">
										<Users className="h-3.5 w-3.5" aria-hidden="true" strokeWidth={1.5} />
										{wl.memberCount} member{wl.memberCount !== 1 ? "s" : ""}
									</span>
									{wl.translateEnabled ? (
										<span className="inline-flex items-center gap-1 text-basalt-tag-success-foreground">
											<Languages className="h-3.5 w-3.5" aria-hidden="true" strokeWidth={1.5} />
											Translate on
										</span>
									) : (
										<span className="inline-flex items-center gap-1">
											<Languages className="h-3.5 w-3.5" aria-hidden="true" strokeWidth={1.5} />
											Translate off
										</span>
									)}
								</div>
							</Link>
							<div className="absolute top-3 right-3 flex items-center gap-1">
								<InlineAction
									aria-label={`Edit ${wl.name}`}
									title="Edit watchlist"
									onClick={() => setEditTarget(wl)}
								>
									<Pencil aria-hidden="true" />
								</InlineAction>
								<InlineAction
									destructive
									aria-label={`Delete ${wl.name}`}
									title="Delete watchlist"
									onClick={() => setDeleteTarget(wl)}
								>
									<Trash2 aria-hidden="true" />
								</InlineAction>
							</div>
						</LayerCard>
					);
				})}
			</div>

			<EditEntityDialog
				kind="watchlist"
				entity={editTarget}
				open={editTarget != null}
				onOpenChange={(open) => {
					if (!open) setEditTarget(null);
				}}
				onSubmit={async (values) => {
					if (!editTarget) return false;
					const ok = await vm.updateWatchlist(editTarget.id, values);
					if (ok) {
						notifyListsChanged();
						toast.success("Watchlist updated");
					}
					return ok;
				}}
			/>

			<ConfirmDialog
				open={deleteTarget != null}
				onOpenChange={(open) => {
					if (!open && !deleteBusy) setDeleteTarget(null);
				}}
				title="Delete watchlist?"
				description={
					deleteTarget
						? `Permanently delete “${deleteTarget.name}” along with all of its members and posts?`
						: "Permanently delete this watchlist?"
				}
				confirmLabel="Delete"
				variant="destructive"
				loading={deleteBusy}
				onConfirm={() => void onDelete()}
			/>
		</div>
	);
}
