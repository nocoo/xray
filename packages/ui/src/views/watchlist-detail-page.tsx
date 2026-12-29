import {
	Button,
	ConfirmDialog,
	Field,
	Input,
	LayerCard,
	Switch,
	Tabs,
	TabsContent,
	TabsList,
	TabsTrigger,
	toast,
} from "@nocoo/basalt";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from "@nocoo/basalt/components/alert-dialog";
import { Banner } from "@nocoo/basalt/components/banner";
import { Dock, DockBody } from "@nocoo/basalt/components/dock";
import { InputGroup } from "@nocoo/basalt/components/input-group";
import { PageHeader } from "@nocoo/basalt/components/page-header";
import { Skeleton } from "@nocoo/basalt/components/skeleton";
import { Textarea } from "@nocoo/basalt/components/textarea";
import {
	Eye,
	Languages,
	Plus,
	RefreshCw,
	ScrollText,
	Search,
	Settings,
	Trash2,
	Users,
	X,
} from "@nocoo/basalt/icons";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router";

import * as aiApi from "@/api/ai";
import { proxyMediaUrl } from "@/api/media";
import type { Member, TimelineItem } from "@/api/watchlists";
import * as watchlistsApi from "@/api/watchlists";
import { ActionTooltip } from "@/components/action-tooltip";
import { AnimatedCardList, POST_FEED_GRID_CLASS } from "@/components/animated-card-list";
import { CustomItemCard } from "@/components/cards/custom-item-card";
import { type LightboxMediaItem, MediaLightbox } from "@/components/cards/media-lightbox";
import { MemberCard } from "@/components/cards/member-card";
import { TweetCard } from "@/components/cards/tweet-card";
import { useCreateDialogs } from "@/components/dialogs/create-dialogs-context";
import { MemberDialog } from "@/components/dialogs/member-dialog";
import { usePageBreadcrumbs } from "@/components/layout/breadcrumbs-context";
import { PageAside } from "@/components/layout/page-aside";
import { CardsSkeleton, RowsSkeleton } from "@/components/loading-skeletons";
import { SectionLabel } from "@/components/section-label";
import { SourceFilter } from "@/components/source-filter";
import { TimeRangeFilter } from "@/components/time-range-filter";
import { WatchlistIconPicker } from "@/components/watchlist-icon-picker";
import { useRestoreDialogFocus } from "@/hooks/restore-dialog-focus";
import { useIsMobile } from "@/hooks/use-mobile";
import { destroyCard, staggerStyle } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { resolveIcon } from "@/lib/watchlist-icons";
import { useVm } from "@/viewmodels/use-vm";
import {
	createWatchlistDetailVm,
	filterMembers,
	itemToTweet,
	sourceCounts,
} from "@/viewmodels/watchlist-detail-vm";

export function WatchlistDetailPage() {
	const { id } = useParams();
	const watchlistId = Number(id);
	const navigate = useNavigate();
	const { openAddMember, notifyListsChanged } = useCreateDialogs();
	const [editMember, setEditMember] = useState<Member | null>(null);
	const [memberQuery, setMemberQuery] = useState("");
	const [deleteMemberTarget, setDeleteMemberTarget] = useState<Member | null>(null);
	const [deletingMember, setDeletingMember] = useState(false);
	const [deleteTarget, setDeleteTarget] = useState<TimelineItem | null>(null);
	const [deletingItem, setDeletingItem] = useState(false);
	const [confirmDeleteWl, setConfirmDeleteWl] = useState(false);
	const [wlName, setWlName] = useState("");
	const [wlDescription, setWlDescription] = useState("");
	const [wlIcon, setWlIcon] = useState("eye");
	const [lightboxMedia, setLightboxMedia] = useState<LightboxMediaItem | null>(null);
	const [panel, setPanel] = useState<"settings" | "activity" | null>(null);
	useRestoreDialogFocus(panel != null);
	const isMobile = useIsMobile();
	const [wideEnoughForPush, setWideEnoughForPush] = useState(false);
	const cardRefs = useRef(new Map<number, HTMLDivElement>());
	const postsScrollRef = useRef<HTMLDivElement>(null);
	const loadMoreSentinelRef = useRef<HTMLDivElement>(null);

	const bindCardRef = useCallback((itemId: number, el: HTMLDivElement | null) => {
		if (el) cardRefs.current.set(itemId, el);
		else cardRefs.current.delete(itemId);
	}, []);

	const vm = useMemo(
		() =>
			createWatchlistDetailVm(
				{
					fetchWatchlist: watchlistsApi.fetchWatchlist,
					fetchMembers: watchlistsApi.fetchMembers,
					fetchItems: watchlistsApi.fetchItems,
					fetchWatchlistIngestLogs: watchlistsApi.fetchWatchlistIngestLogs,
					deleteMember: watchlistsApi.deleteMember,
					deleteItem: watchlistsApi.deleteItem,
					deleteWatchlist: watchlistsApi.deleteWatchlist,
					updateWatchlist: watchlistsApi.updateWatchlist,
					translateWatchlist: aiApi.translateWatchlist,
				},
				watchlistId,
			),
		[watchlistId],
	);
	const s = useVm(vm);

	useEffect(() => {
		if (!s.wl) return;
		setWlName(s.wl.name);
		setWlDescription(s.wl.description ?? "");
		setWlIcon(s.wl.icon || "eye");
	}, [s.wl]);

	const wlDetailsDirty =
		Boolean(s.wl) &&
		(wlName.trim() !== (s.wl?.name ?? "") ||
			(wlDescription.trim() || null) !== (s.wl?.description ?? null) ||
			wlIcon !== (s.wl?.icon || "eye"));

	const saveWlDetails = async (event: React.FormEvent) => {
		event.preventDefault();
		const trimmed = wlName.trim();
		if (!trimmed || s.settingsSaving) return;
		const ok = await vm.updateDetails({
			name: trimmed,
			description: wlDescription.trim() || null,
			icon: wlIcon,
		});
		if (ok) {
			notifyListsChanged();
			toast.success("Watchlist updated");
		}
	};

	const confirmDeleteWatchlist = async () => {
		const ok = await vm.deleteCurrentWatchlist();
		if (ok) {
			setConfirmDeleteWl(false);
			notifyListsChanged();
			toast.success("Watchlist deleted");
			navigate("/watchlist", { replace: true });
		}
	};

	const confirmRemoveMember = async () => {
		if (!deleteMemberTarget || deletingMember) return;
		setDeletingMember(true);
		try {
			await vm.removeMember(deleteMemberTarget.id);
			setDeleteMemberTarget(null);
			notifyListsChanged();
		} finally {
			setDeletingMember(false);
		}
	};

	const confirmRemoveItem = useCallback(async () => {
		if (!deleteTarget || deletingItem) return;
		const target = deleteTarget;
		setDeletingItem(true);
		try {
			const ok = await vm.removeItem(target.id, async () => {
				setDeleteTarget(null);
				setDeletingItem(false);
				await destroyCard(cardRefs.current.get(target.id) ?? null);
			});
			if (ok) {
				toast.success("Post removed");
			} else {
				toast.danger("Failed to remove post");
			}
		} finally {
			setDeletingItem(false);
		}
	}, [deleteTarget, deletingItem, vm]);

	useEffect(() => {
		void vm.load();
	}, [vm]);

	usePageBreadcrumbs([
		{ label: "Watchlists", href: "/watchlist" },
		{ label: s.wl?.name ?? `#${watchlistId}` },
	]);

	useEffect(() => {
		if (s.activeTab !== "posts" || !s.nextCursor) return;
		const root = postsScrollRef.current;
		const target = loadMoreSentinelRef.current;
		if (!root || !target) return;
		const io = new IntersectionObserver(
			(entries) => {
				if (entries.some((e) => e.isIntersecting)) {
					void vm.loadMore();
				}
			},
			{ root, rootMargin: "240px 0px", threshold: 0 },
		);
		io.observe(target);
		return () => io.disconnect();
	}, [s.activeTab, s.nextCursor, vm]);

	const filteredMembers = useMemo(
		() => filterMembers(s.members, s.sourceFilter, memberQuery),
		[s.members, s.sourceFilter, memberQuery],
	);
	const counts = useMemo(() => sourceCounts(s.items), [s.items]);
	const memberCounts = useMemo(() => sourceCounts(s.members), [s.members]);
	const memberAvatars = useMemo(() => {
		const byId = new Map<number, string>();
		const byHandle = new Map<string, string>();
		for (const item of s.items) {
			if (item.sourceType !== "x.com") continue;
			const tweet = itemToTweet(item);
			const raw = tweet?.author.profile_image_url;
			if (!raw) continue;
			const proxied = proxyMediaUrl(raw);
			if (item.memberId != null && !byId.has(item.memberId)) byId.set(item.memberId, proxied);
			const handle = tweet.author.username.toLowerCase();
			if (handle && !byHandle.has(handle)) byHandle.set(handle, proxied);
		}
		return { byId, byHandle };
	}, [s.items]);

	const onAddMember = () => {
		openAddMember(
			{ kind: "watchlist", id: watchlistId, name: s.wl?.name },
			{ onAdded: () => void vm.load() },
		);
	};

	const closePanel = () => setPanel(null);

	const toggleActivity = () => {
		setPanel((current) => (current === "activity" ? null : "activity"));
	};

	useEffect(() => {
		if (panel === "activity") void vm.loadLogs();
	}, [panel, vm]);

	useEffect(() => {
		if (!panel) return;
		const onKey = (event: KeyboardEvent) => {
			if (event.key === "Escape") setPanel(null);
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [panel]);

	useEffect(() => {
		const mql = window.matchMedia("(min-width: 1280px)");
		const apply = () => setWideEnoughForPush(mql.matches);
		apply();
		mql.addEventListener("change", apply);
		return () => mql.removeEventListener("change", apply);
	}, []);

	const postsFeedActive = s.activeTab === "posts" && s.items.length > 0;
	const title = s.wl?.name ?? "Watchlist";
	const panelTitle = panel === "activity" ? "Activity" : "Settings";
	const usePushDock = !isMobile && wideEnoughForPush;

	const dock = (
		<Dock
			open={panel != null}
			mode={usePushDock ? "push" : "overlay"}
			width={usePushDock ? "20rem" : "min(20rem, 100%)"}
			onDismiss={closePanel}
			aria-label={panelTitle}
			className={usePushDock ? "h-full rounded-basalt-island" : "h-full"}
		>
			<div className="flex shrink-0 items-center justify-between border-b border-basalt-border px-4 py-3">
				<p className="text-sm font-semibold">{panelTitle}</p>
				<Button
					type="button"
					variant="ghost"
					size="icon-sm"
					onClick={closePanel}
					aria-label="Close panel"
				>
					<X className="h-4 w-4" />
				</Button>
			</div>
			{panel === "settings" ? (
				<DockBody>
					<div className="space-y-6" data-testid="settings-panel">
						{s.settingsError && <Banner tone="danger" size="sm" description={s.settingsError} />}
						<form className="space-y-4" onSubmit={(event) => void saveWlDetails(event)}>
							<Field label="Name" required>
								<Input
									value={wlName}
									onChange={(event) => setWlName(event.target.value)}
									maxLength={80}
									disabled={!s.wl || s.settingsSaving}
									placeholder="Watchlist name"
								/>
							</Field>
							<Field label="Description">
								<Textarea
									value={wlDescription}
									onChange={(event) => setWlDescription(event.target.value)}
									rows={2}
									maxLength={280}
									disabled={!s.wl || s.settingsSaving}
									placeholder="Optional note about this list"
								/>
							</Field>
							<Field label="Icon">
								<WatchlistIconPicker value={wlIcon} onValueChange={setWlIcon} />
							</Field>
							<Button
								type="submit"
								size="sm"
								className="w-full"
								loading={s.settingsSaving}
								disabled={!s.wl || !wlName.trim() || !wlDetailsDirty || s.settingsSaving}
							>
								Save changes
							</Button>
						</form>
						<div className="space-y-2 border-t border-basalt-border pt-4">
							<p className="flex items-center gap-2 text-sm font-medium">
								<Languages className="h-4 w-4 text-basalt-muted-foreground" />
								Auto translate
							</p>
							<p className="text-xs text-basalt-muted-foreground">
								Runs when you open this watchlist.
							</p>
							<Switch
								aria-label="Auto translate"
								checked={s.wl?.translateEnabled ?? false}
								disabled={!s.wl || s.settingsSaving}
								onCheckedChange={(next) => void vm.setTranslateEnabled(next === true)}
							/>
						</div>
						<div className="space-y-2 border-t border-basalt-border pt-4">
							<p className="text-sm font-medium text-basalt-danger">Danger zone</p>
							<p className="text-xs text-basalt-muted-foreground">
								Deleting removes all members and stored posts in this watchlist.
							</p>
							<Button
								type="button"
								size="sm"
								variant="outline"
								className="w-full text-basalt-danger"
								disabled={!s.wl || s.settingsSaving}
								onClick={() => setConfirmDeleteWl(true)}
							>
								<Trash2 aria-hidden="true" strokeWidth={1.5} />
								Delete watchlist
							</Button>
						</div>
					</div>
				</DockBody>
			) : panel === "activity" ? (
				<div className="flex min-h-0 flex-1 flex-col" data-testid="activity-panel">
					<div className="flex items-center justify-between border-b border-basalt-border px-4 py-2">
						<p className="text-xs text-basalt-muted-foreground">Recent ingest pushes</p>
						<Button
							variant="outline"
							size="sm"
							type="button"
							disabled={s.logsLoading}
							onClick={() => void vm.loadLogs()}
							title="Refresh logs"
						>
							<RefreshCw className={cn("h-3.5 w-3.5", s.logsLoading && "animate-spin")} />
							Refresh
						</Button>
					</div>
					<DockBody className="gap-0 p-0">
						<div data-testid="ingest-logs">
							{s.logsError && <Banner tone="danger" size="sm" description={s.logsError} />}
							{s.logsLoading && s.logs.length === 0 ? (
								<RowsSkeleton label="Loading activity" count={3} />
							) : s.logs.length === 0 ? (
								<p className="p-4 text-xs text-basalt-muted-foreground">No pushes logged yet.</p>
							) : (
								<ul className="divide-y divide-basalt-border">
									{s.logs.map((log) => (
										<li key={log.id} className="space-y-1 px-4 py-3 text-xs">
											<div className="flex items-center justify-between gap-2">
												<span className="font-medium text-basalt-foreground tabular-nums">
													+{log.accepted}
													<span className="font-normal text-basalt-muted-foreground">
														{" "}
														/ dup {log.deduped} / rej {log.rejected}
													</span>
												</span>
												<span className="shrink-0 text-basalt-muted-foreground tabular-nums">
													of {log.attempted}
												</span>
											</div>
											<p className="text-basalt-muted-foreground tabular-nums">
												{new Date(log.createdAtMs).toLocaleString()}
											</p>
										</li>
									))}
								</ul>
							)}
						</div>
					</DockBody>
				</div>
			) : null}
		</Dock>
	);

	return (
		<>
			<div className="relative flex min-h-0 flex-1 flex-col">
				<Tabs
					value={s.activeTab}
					onValueChange={(v) => vm.setActiveTab(v as "members" | "posts")}
					className={cn("flex flex-col gap-basalt-layout", postsFeedActive && "min-h-0 flex-1")}
				>
					<PageHeader
						title={<SectionLabel icon={resolveIcon(s.wl?.icon)}>{title}</SectionLabel>}
						description={s.wl?.description ?? undefined}
						actions={
							<>
								<ActionTooltip label="Reload">
									<Button
										variant="ghost"
										size="icon"
										type="button"
										disabled={s.loading}
										onClick={() => void vm.load()}
										aria-label="Reload"
									>
										<RefreshCw
											className={cn(
												"h-4 w-4",
												s.loading && "animate-spin motion-reduce:animate-none",
											)}
											aria-hidden="true"
										/>
									</Button>
								</ActionTooltip>
								<ActionTooltip label="Activity & ingest logs">
									<Button
										variant={panel === "activity" ? "secondary" : "ghost"}
										size="icon"
										type="button"
										onClick={toggleActivity}
										aria-label="Open activity panel"
										aria-pressed={panel === "activity"}
									>
										<ScrollText className="h-4 w-4" aria-hidden="true" />
									</Button>
								</ActionTooltip>
								<ActionTooltip label="Settings">
									<Button
										variant={panel === "settings" ? "secondary" : "ghost"}
										size="icon"
										type="button"
										onClick={() =>
											setPanel((current) => (current === "settings" ? null : "settings"))
										}
										aria-label="Open settings panel"
										aria-pressed={panel === "settings"}
									>
										<Settings className="h-4 w-4" aria-hidden="true" />
									</Button>
								</ActionTooltip>
								{s.activeTab === "members" && (
									<Button type="button" onClick={onAddMember}>
										<Plus className="h-4 w-4" aria-hidden="true" />
										Add member
									</Button>
								)}
								{s.activeTab === "posts" && (
									<ActionTooltip label="Translate posts">
										<Button
											variant="ghost"
											size="icon"
											type="button"
											loading={s.translating}
											icon={<Languages className="h-4 w-4" aria-hidden="true" />}
											onClick={() => void vm.translate()}
											aria-label="Translate posts"
										/>
									</ActionTooltip>
								)}
							</>
						}
						filters={
							<div className="flex w-full flex-wrap items-center justify-between gap-basalt-space-lg">
								<TabsList aria-label="Watchlist view" className="shrink-0 flex-nowrap">
									<TabsTrigger value="members" className="gap-basalt-control-gap">
										<Users className="size-4" strokeWidth={1.5} aria-hidden="true" />
										Members ({s.members.length})
									</TabsTrigger>
									<TabsTrigger value="posts" className="gap-basalt-control-gap">
										<ScrollText className="size-4" strokeWidth={1.5} aria-hidden="true" />
										Posts ({s.items.length})
									</TabsTrigger>
								</TabsList>
								<div className="flex flex-wrap items-center gap-basalt-space-lg">
									{s.activeTab === "members" && (
										<InputGroup className="w-full sm:w-56">
											<InputGroup.Addon>
												<Search aria-hidden="true" strokeWidth={1.5} />
											</InputGroup.Addon>
											<InputGroup.Input
												aria-label="Filter members"
												placeholder="Filter members…"
												value={memberQuery}
												onChange={(event) => setMemberQuery(event.target.value)}
											/>
										</InputGroup>
									)}
									<SourceFilter
										value={s.sourceFilter}
										onChange={(v) => vm.setSourceFilter(v)}
										counts={s.activeTab === "members" ? memberCounts : counts}
									/>
									{s.activeTab === "posts" && (
										<TimeRangeFilter value={s.timeRange} onChange={(v) => vm.setTimeRange(v)} />
									)}
								</div>
							</div>
						}
					/>

					{s.error && <Banner tone="danger" size="sm" description={s.error} />}

					<TabsContent value="members" className="mt-0">
						{s.loading && !s.wl ? (
							<CardsSkeleton label="Loading members" className={POST_FEED_GRID_CLASS} />
						) : (
							<div>
								{filteredMembers.length > 0 ? (
									<div className={POST_FEED_GRID_CLASS}>
										{filteredMembers.map((m, index) => (
											<div key={m.id} className="animate-fade-up" style={staggerStyle(index)}>
												<MemberCard
													member={m}
													avatarUrl={
														memberAvatars.byId.get(m.id) ??
														memberAvatars.byHandle.get(m.handle.toLowerCase())
													}
													onEdit={() => setEditMember(m)}
													onDelete={() => setDeleteMemberTarget(m)}
												/>
											</div>
										))}
									</div>
								) : (
									<LayerCard>
										<LayerCard.Empty
											icon={<Users aria-hidden="true" strokeWidth={1.5} />}
											title={s.members.length > 0 ? "No matching members." : "No members yet."}
											description={
												s.members.length > 0
													? "Try a different search query or source filter."
													: "Add X accounts or custom sources to track in this watchlist."
											}
											action={
												s.members.length > 0 ? (
													<Button
														variant="outline"
														size="sm"
														type="button"
														onClick={() => {
															setMemberQuery("");
															vm.setSourceFilter("all");
														}}
													>
														Clear filters
													</Button>
												) : (
													<Button size="sm" type="button" onClick={onAddMember}>
														<Plus aria-hidden="true" strokeWidth={1.5} />
														Add member
													</Button>
												)
											}
										/>
									</LayerCard>
								)}
								<MemberDialog
									mode="edit"
									open={editMember != null}
									onOpenChange={(o) => {
										if (!o) setEditMember(null);
									}}
									watchlistId={watchlistId}
									member={editMember}
									onSaved={() => void vm.load()}
								/>
							</div>
						)}
					</TabsContent>

					<TabsContent
						value="posts"
						className={cn("mt-0", postsFeedActive && "flex min-h-0 flex-1 flex-col")}
					>
						{s.loading && !s.items.length && <CardsSkeleton label="Loading posts" feed />}
						{!s.loading && s.items.length === 0 && (
							<LayerCard>
								{s.sourceFilter !== "all" || s.timeRange !== "all" ? (
									<LayerCard.Empty
										icon={<Eye aria-hidden="true" strokeWidth={1.5} />}
										title="No matching posts."
										description="Try a wider time range or another source."
										action={
											<Button variant="outline" type="button" onClick={() => vm.resetFilters()}>
												Show all
											</Button>
										}
									/>
								) : (
									<LayerCard.Empty
										icon={<Eye aria-hidden="true" strokeWidth={1.5} />}
										title="No items yet."
										description="Push posts with a watchlist token."
									/>
								)}
							</LayerCard>
						)}

						{postsFeedActive && (
							<div
								ref={postsScrollRef}
								data-testid="posts-scroll"
								aria-busy={s.loading || s.loadingMore}
								className={cn(
									"min-h-0 flex-1 overflow-y-auto scroll-smooth",
									"-mx-3 -mt-2 -mb-3 px-3 pt-2 scroll-pt-2 md:-mx-5 md:-mt-2 md:-mb-5 md:px-5 md:pt-2",
									isMobile && "snap-y snap-proximity",
								)}
							>
								<AnimatedCardList
									className={POST_FEED_GRID_CLASS}
									masonry
									data-testid="posts-masonry"
								>
									{s.items.map((item, index) => {
										const snap = isMobile ? "snap-start" : undefined;
										if (item.sourceType === "custom") {
											return (
												<div
													key={item.id}
													data-source-type="custom"
													data-testid="posts-masonry-card"
													className={cn("animate-fade-up", snap)}
													style={staggerStyle(index)}
												>
													<CustomItemCard
														cardRef={(el) => bindCardRef(item.id, el)}
														sourceType="custom"
														title={item.title}
														body={item.text}
														createdAt={new Date(item.createdAtMs).toISOString()}
														authorName={item.authorUsername}
														url={
															(item.payload as { body?: { url?: string } } | null)?.body?.url ??
															null
														}
														watchlistId={watchlistId}
														itemId={item.id}
														initialTranslation={
															item.translatedText
																? {
																		translatedText: item.translatedText,
																		summaryText: item.summaryText,
																	}
																: undefined
														}
														onTranslated={(result) => vm.onItemTranslated(item.id, result)}
														onRemove={() => setDeleteTarget(item)}
													/>
												</div>
											);
										}
										const tweet = itemToTweet(item);
										if (!tweet) return null;
										return (
											<div
												key={item.id}
												data-source-type="x.com"
												data-testid="posts-masonry-card"
												className={cn("animate-fade-up", snap)}
												style={staggerStyle(index)}
											>
												<TweetCard
													cardRef={(el) => bindCardRef(item.id, el)}
													tweet={tweet}
													sourceType="x.com"
													watchlistId={watchlistId}
													itemId={item.id}
													initialTranslation={
														item.translatedText
															? {
																	translatedText: item.translatedText,
																	commentText: item.summaryText,
																	quotedTranslatedText: item.quotedTranslatedText,
																}
															: undefined
													}
													onTranslated={(result) => vm.onItemTranslated(item.id, result)}
													onOpenMedia={setLightboxMedia}
													onRemove={() => setDeleteTarget(item)}
												/>
											</div>
										);
									})}
								</AnimatedCardList>

								{s.nextCursor ? (
									<div
										ref={loadMoreSentinelRef}
										data-testid="load-more-sentinel"
										className="flex h-12 items-center justify-center"
										aria-hidden
									>
										{s.loadingMore ? (
											<Skeleton className="h-3" style={{ width: "calc(var(--spacing) * 32)" }} />
										) : null}
									</div>
								) : (
									<div
										data-testid="feed-end"
										className="flex min-h-40 flex-col items-center justify-center gap-3 py-16 text-center"
									>
										<div className="h-px w-10 bg-basalt-border" aria-hidden />
										<p className="text-xs tracking-wide text-basalt-muted-foreground/80">
											End of feed
										</p>
									</div>
								)}
							</div>
						)}
					</TabsContent>
				</Tabs>
				{usePushDock ? null : dock}
			</div>
			{usePushDock ? <PageAside open={panel != null}>{dock}</PageAside> : null}
			<MediaLightbox media={lightboxMedia} onClose={() => setLightboxMedia(null)} />
			<AlertDialog
				open={deleteTarget != null}
				onOpenChange={(open) => {
					if (!open && !deletingItem) setDeleteTarget(null);
				}}
			>
				<AlertDialogContent
					onEscapeKeyDown={(event) => {
						if (deletingItem) event.preventDefault();
					}}
				>
					<AlertDialogHeader>
						<AlertDialogTitle>Remove post?</AlertDialogTitle>
						<AlertDialogDescription>
							This permanently removes the post from this watchlist.
						</AlertDialogDescription>
					</AlertDialogHeader>
					{deleteTarget && (
						<p className="line-clamp-3 break-words text-sm text-basalt-muted-foreground">
							{deleteTarget.title || deleteTarget.text}
						</p>
					)}
					<AlertDialogFooter>
						<AlertDialogCancel disabled={deletingItem}>Cancel</AlertDialogCancel>
						<AlertDialogAction
							disabled={deletingItem}
							onClick={(event) => {
								event.preventDefault();
								void confirmRemoveItem();
							}}
						>
							{deletingItem ? "Removing…" : "Remove"}
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
			<ConfirmDialog
				open={confirmDeleteWl}
				onOpenChange={(open) => {
					if (!open && !s.settingsSaving) setConfirmDeleteWl(false);
				}}
				title="Delete watchlist?"
				description={`Permanently delete “${title}” along with all of its members and posts?`}
				confirmLabel="Delete"
				variant="destructive"
				loading={s.settingsSaving}
				onConfirm={() => void confirmDeleteWatchlist()}
			/>
			<ConfirmDialog
				open={deleteMemberTarget != null}
				onOpenChange={(open) => {
					if (!open && !deletingMember) setDeleteMemberTarget(null);
				}}
				title="Remove member?"
				description={
					deleteMemberTarget
						? `Remove @${deleteMemberTarget.handle} from “${title}”?`
						: "Remove this member?"
				}
				confirmLabel="Remove"
				variant="destructive"
				loading={deletingMember}
				onConfirm={() => void confirmRemoveMember()}
			/>
		</>
	);
}
