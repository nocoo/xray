import { Button, ConfirmDialog, LayerCard, toast } from "@nocoo/basalt";
import { Banner } from "@nocoo/basalt/components/banner";
import { Empty } from "@nocoo/basalt/components/empty";
import { PageHeader } from "@nocoo/basalt/components/page-header";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@nocoo/basalt/components/select";
import { Textarea } from "@nocoo/basalt/components/textarea";
import { Check, Copy, Pencil, Plus, Trash2, Upload, Users } from "@nocoo/basalt/icons";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router";

import type { Group } from "@/api/groups";
import * as groupsApi from "@/api/groups";
import * as watchlistsApi from "@/api/watchlists";
import { useCreateDialogs } from "@/components/dialogs/create-dialogs-context";
import { EditEntityDialog } from "@/components/dialogs/create-entity-dialog";
import { InlineAction } from "@/components/inline-action";
import { usePageBreadcrumbs } from "@/components/layout/breadcrumbs-context";
import { CardsSkeleton, RowsSkeleton } from "@/components/loading-skeletons";
import { SectionLabel } from "@/components/section-label";
import { cn, getAvatarColor } from "@/lib/utils";
import { resolveIcon } from "@/lib/watchlist-icons";
import { createGroupsVm } from "@/viewmodels/groups-vm";
import { useVm } from "@/viewmodels/use-vm";

export function GroupsPage() {
	usePageBreadcrumbs([{ label: "Groups" }]);
	const { openCreateGroup, openAddMember, listVersion, notifyListsChanged } = useCreateDialogs();
	const [searchParams, setSearchParams] = useSearchParams();
	const vm = useMemo(
		() =>
			createGroupsVm({
				fetchGroups: groupsApi.fetchGroups,
				fetchWatchlists: watchlistsApi.fetchWatchlists,
				fetchGroupMembers: groupsApi.fetchGroupMembers,
				deleteGroup: groupsApi.deleteGroup,
				updateGroup: groupsApi.updateGroup,
				deleteGroupMember: groupsApi.deleteGroupMember,
				bulkImportGroupMembers: groupsApi.bulkImportGroupMembers,
				copyGroupToWatchlist: groupsApi.copyGroupToWatchlist,
			}),
		[],
	);
	const s = useVm(vm);
	const [editTarget, setEditTarget] = useState<Group | null>(null);
	const [deleteTarget, setDeleteTarget] = useState<Group | null>(null);
	const [deleteBusy, setDeleteBusy] = useState(false);

	useEffect(() => {
		const raw = searchParams.get("id");
		const n = raw ? Number(raw) : NaN;
		const id = Number.isFinite(n) ? n : null;
		if (id !== s.selectedId) vm.selectGroup(id);
		if (searchParams.get("new") === "1") {
			openCreateGroup();
			const next = new URLSearchParams(searchParams);
			next.delete("new");
			setSearchParams(next, { replace: true });
		}
	}, [searchParams, setSearchParams, openCreateGroup, vm, s.selectedId]);

	const selectGroup = (id: number | null) => {
		vm.selectGroup(id);
		if (id == null) setSearchParams({}, { replace: true });
		else setSearchParams({ id: String(id) }, { replace: true });
	};

	useEffect(() => {
		void listVersion;
		void vm.load();
	}, [vm, listVersion]);

	useEffect(() => {
		if (s.selectedId != null) void vm.loadMembers(s.selectedId);
	}, [s.selectedId, vm]);

	const onDelete = async () => {
		if (!deleteTarget) return;
		setDeleteBusy(true);
		try {
			const ok = await vm.deleteGroup(deleteTarget);
			if (ok) {
				if (s.selectedId === deleteTarget.id) selectGroup(null);
				notifyListsChanged();
				toast.success("Group deleted");
			} else {
				toast.danger("Failed to delete group");
			}
			setDeleteTarget(null);
		} finally {
			setDeleteBusy(false);
		}
	};

	const onImport = async () => {
		await vm.importMembers();
		const info = vm.getState().importInfo;
		if (info) toast.success(info);
		notifyListsChanged();
	};

	const onCopyToWl = async () => {
		await vm.copyToWatchlist();
		const info = vm.getState().importInfo;
		if (info) toast.success(info);
		notifyListsChanged();
	};

	const onAddMember = () => {
		if (s.selectedId == null) return;
		const g = s.groups.find((x) => x.id === s.selectedId);
		openAddMember(
			{ kind: "group", id: s.selectedId, name: g?.name },
			{
				onAdded: () => {
					const id = s.selectedId;
					if (id != null) void vm.loadMembers(id);
					void vm.load();
				},
			},
		);
	};

	return (
		<div className="space-y-basalt-layout-lg">
			<PageHeader
				title={
					<SectionLabel icon={Users} tone="green">
						Groups
					</SectionLabel>
				}
				actions={
					<Button type="button" onClick={openCreateGroup}>
						<Plus className="h-4 w-4" />
						New Group
					</Button>
				}
			/>
			{s.loading && !s.groups.length && (
				<CardsSkeleton
					label="Loading groups"
					className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3"
				/>
			)}
			{s.error && <Banner role="alert" tone="danger" size="sm" description={s.error} />}
			{!s.loading && s.groups.length === 0 && !s.error && (
				<LayerCard>
					<LayerCard.Empty
						icon={<Users aria-hidden="true" strokeWidth={1.5} />}
						title="No groups yet."
						action={
							<Button size="sm" type="button" onClick={openCreateGroup}>
								<Plus className="h-4 w-4" />
								New Group
							</Button>
						}
					/>
				</LayerCard>
			)}
			<ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
				{s.groups.map((g) => {
					const GroupIcon = resolveIcon(g.icon);
					const selected = s.selectedId === g.id;
					return (
						<li key={g.id}>
							<LayerCard
								padding="none"
								outlined={selected}
								className="group relative animate-fade-up"
							>
								<Button
									type="button"
									variant="ghost"
									size="lg"
									onClick={() => selectGroup(g.id)}
									aria-pressed={selected}
									className="basalt-focus-inset h-auto w-full justify-start gap-3 p-basalt-card pr-20 text-left active:scale-100"
								>
									<div
										className={cn(
											"flex h-10 w-10 shrink-0 items-center justify-center rounded-basalt-md",
											getAvatarColor(g.name),
										)}
									>
										<GroupIcon className="h-5 w-5" strokeWidth={1.5} />
									</div>
									<div className="min-w-0 flex-1">
										<div className="flex items-center gap-2">
											<span
												className={cn(
													"truncate text-sm font-medium",
													selected ? "text-basalt-primary" : "text-basalt-foreground",
												)}
											>
												{g.name}
											</span>
											{selected && (
												<Check
													className="h-3.5 w-3.5 shrink-0 text-basalt-primary"
													aria-hidden="true"
													strokeWidth={2}
												/>
											)}
										</div>
										{g.description && (
											<p className="truncate text-xs text-basalt-muted-foreground">
												{g.description}
											</p>
										)}
										<p className="text-xs text-basalt-muted-foreground tabular-nums">
											{g.memberCount} {g.memberCount === 1 ? "member" : "members"}
										</p>
									</div>
								</Button>
								<div className="absolute top-1/2 right-3 flex -translate-y-1/2 items-center gap-1">
									<InlineAction
										aria-label={`Rename ${g.name}`}
										title="Edit group"
										onClick={() => setEditTarget(g)}
									>
										<Pencil aria-hidden="true" />
									</InlineAction>
									<InlineAction
										destructive
										aria-label={`Delete ${g.name}`}
										title="Delete group"
										onClick={() => setDeleteTarget(g)}
									>
										<Trash2 aria-hidden="true" />
									</InlineAction>
								</div>
							</LayerCard>
						</li>
					);
				})}
			</ul>

			<ConfirmDialog
				open={deleteTarget != null}
				onOpenChange={(open) => {
					if (!open && !deleteBusy) setDeleteTarget(null);
				}}
				title="Delete group"
				description={deleteTarget ? `Delete group “${deleteTarget.name}”?` : "Delete this group?"}
				confirmLabel="Delete"
				variant="destructive"
				loading={deleteBusy}
				onConfirm={() => void onDelete()}
			/>

			<EditEntityDialog
				kind="group"
				entity={editTarget}
				open={editTarget != null}
				onOpenChange={(o) => {
					if (!o) setEditTarget(null);
				}}
				onSubmit={async (values) => {
					if (!editTarget) return false;
					const ok = await vm.update(editTarget.id, values);
					if (ok) {
						notifyListsChanged();
						toast.success("Group updated");
					}
					return ok;
				}}
			/>

			{s.selectedId != null && (
				<LayerCard>
					<LayerCard.Header divided>
						<LayerCard.Title asChild>
							<h2>
								<SectionLabel icon={Users} tone="green">
									{(() => {
										const selectedGroup = s.groups.find((g) => g.id === s.selectedId);
										return selectedGroup ? `${selectedGroup.name} · Members` : "Members";
									})()}
								</SectionLabel>
							</h2>
						</LayerCard.Title>
						<Button size="sm" type="button" onClick={onAddMember}>
							<Plus aria-hidden="true" strokeWidth={1.5} />
							Add
						</Button>
					</LayerCard.Header>
					{!s.membersLoading && s.membersError && !s.members.length && (
						<Empty
							size="sm"
							icon={<Users aria-hidden="true" strokeWidth={1.5} />}
							title="Members unavailable"
							action={
								<Button
									variant="outline"
									size="sm"
									onClick={() => {
										if (s.selectedId != null) void vm.loadMembers(s.selectedId);
									}}
								>
									Retry members
								</Button>
							}
						/>
					)}
					<LayerCard.Body className="space-y-basalt-layout">
						{s.membersLoading && !s.members.length ? (
							<RowsSkeleton label="Loading members" count={3} />
						) : s.membersError && !s.members.length ? null : s.members.length === 0 ? (
							<p className="text-sm text-basalt-muted-foreground">No members in this group.</p>
						) : (
							<ul className="space-y-2">
								{s.members.map((m) => (
									<li
										key={m.id}
										className="flex items-center justify-between rounded-basalt-md bg-basalt-muted/40 px-3 py-2 text-sm"
									>
										<span className="min-w-0 truncate">
											<span className="text-basalt-muted-foreground">{m.sourceType}</span> ·{" "}
											{m.displayName ? (
												<>
													<span className="font-medium text-basalt-foreground">
														{m.displayName}
													</span>{" "}
													<span className="text-basalt-muted-foreground">@{m.handle}</span>
												</>
											) : (
												<>@{m.handle}</>
											)}
										</span>
										<InlineAction
											destructive
											onClick={() => void vm.removeMember(m.id)}
											aria-label="Remove member"
											title="Remove member"
										>
											<Trash2 aria-hidden="true" />
										</InlineAction>
									</li>
								))}
							</ul>
						)}

						<div className="space-y-2 border-t border-basalt-border pt-3">
							<p className="text-xs font-medium text-basalt-muted-foreground">
								Bulk import (@handles / export with screen_name)
							</p>
							<Textarea
								value={s.importText}
								onChange={(e) => vm.setImportText(e.target.value)}
								placeholder={"Paste Twitter export following.js, or one @handle per line"}
								rows={4}
								className="font-mono text-xs"
							/>
							<Button
								size="sm"
								type="button"
								disabled={s.importBusy || !s.importText.trim()}
								onClick={() => void onImport()}
							>
								<Upload className="h-4 w-4" aria-hidden="true" strokeWidth={1.5} />
								{s.importBusy ? "Importing…" : "Import members"}
							</Button>
						</div>

						<div className="flex flex-wrap items-end gap-2 border-t border-basalt-border pt-3">
							<div className="min-w-48 flex-1 space-y-1">
								<p className="text-xs font-medium text-basalt-muted-foreground">
									Copy into watchlist
								</p>
								<Select
									value={s.copyWlId === "" ? undefined : String(s.copyWlId)}
									onValueChange={(v) => vm.setCopyWlId(v ? Number(v) : "")}
								>
									<SelectTrigger>
										<SelectValue placeholder="Select watchlist…" />
									</SelectTrigger>
									<SelectContent>
										{s.watchlists.map((w) => (
											<SelectItem key={w.id} value={String(w.id)}>
												{w.name}
											</SelectItem>
										))}
									</SelectContent>
								</Select>
							</div>
							<Button
								size="sm"
								type="button"
								disabled={s.copyBusy || s.copyWlId === "" || s.members.length === 0}
								onClick={() => void onCopyToWl()}
							>
								<Copy className="h-4 w-4" aria-hidden="true" strokeWidth={1.5} />
								{s.copyBusy ? "Copying…" : "Copy members"}
							</Button>
						</div>
					</LayerCard.Body>
				</LayerCard>
			)}
		</div>
	);
}
