import {
	Button,
	ConfirmDialog,
	LayerCard,
	Switch,
	Tabs,
	TabsContent,
	TabsList,
	TabsTrigger,
	toast,
} from "@nocoo/basalt";
import { Banner } from "@nocoo/basalt/components/banner";
import { InputGroup } from "@nocoo/basalt/components/input-group";
import { PageHeader } from "@nocoo/basalt/components/page-header";
import {
	Sheet,
	SheetContent,
	SheetDescription,
	SheetHeader,
	SheetTitle,
} from "@nocoo/basalt/components/sheet";
import { Skeleton } from "@nocoo/basalt/components/skeleton";
import {
	Eye,
	Languages,
	Plus,
	RefreshCw,
	ScrollText,
	Search,
	Settings,
	Square,
	Trash2,
	Users,
} from "@nocoo/basalt/icons";
import type { ItemPreview } from "@xray/shared";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router";

import { requestItemPreview } from "@/api/item-preview";
import * as settingsApi from "@/api/settings";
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
import { EntityDetailsFields } from "@/components/entity-details-fields";
import { usePageBreadcrumbs } from "@/components/layout/breadcrumbs-context";
import { CardsSkeleton, RowsSkeleton } from "@/components/loading-skeletons";
import { WatchlistPostReader } from "@/components/reader/watchlist-post-reader";
import { SectionLabel } from "@/components/section-label";
import { SourceFilter } from "@/components/source-filter";
import { TimeRangeFilter } from "@/components/time-range-filter";
import { useAuthUserOptional } from "@/hooks/me-context";
import { useIsMobile } from "@/hooks/use-mobile";
import { translationDbScope } from "@/lib/environment";
import { destroyCard, staggerStyle } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { resolveIcon } from "@/lib/watchlist-icons";
import { useVm } from "@/viewmodels/use-vm";
import {
	createWatchlistDetailVm,
	extractMemberAvatars,
	filterMembers,
	itemToTweet,
	sourceCounts,
} from "@/viewmodels/watchlist-detail-vm";

type PostRowActions = {
	onItemPreview: (itemId: number, preview: ItemPreview) => void;
	translateItem: (itemId: number) => Promise<void> | void;
	retranslateItem: (itemId: number) => Promise<void> | void;
};

const WatchlistPostRow = memo(function WatchlistPostRow({
	item,
	index,
	isMobile,
	watchlistId,
	translating,
	translateError,
	bindCardRef,
	actions,
	onOpenDetail,
	onOpenMedia,
	onRemove,
}: {
	item: TimelineItem;
	index: number;
	isMobile: boolean;
	watchlistId: number;
	translating: boolean;
	translateError: string | null;
	bindCardRef: (itemId: number, el: HTMLDivElement | null) => void;
	actions: PostRowActions;
	onOpenDetail: (itemId: number) => void;
	onOpenMedia: (media: LightboxMediaItem | null) => void;
	onRemove: (item: TimelineItem) => void;
}) {
	const cardRef = useCallback(
		(el: HTMLDivElement | null) => bindCardRef(item.id, el),
		[bindCardRef, item.id],
	);
	const handlePreviewLoaded = useCallback(
		(preview: ItemPreview) => actions.onItemPreview(item.id, preview),
		[actions, item.id],
	);
	const handleTranslate = useCallback(() => {
		void actions.translateItem(item.id);
	}, [actions, item.id]);
	const handleRetranslate = useCallback(() => {
		void actions.retranslateItem(item.id);
	}, [actions, item.id]);
	const handleOpenDetail = useCallback(() => onOpenDetail(item.id), [onOpenDetail, item.id]);
	const handleRemove = useCallback(() => onRemove(item), [onRemove, item]);

	const translation = useMemo(
		() =>
			item.translatedText
				? {
						translatedText: item.translatedText,
						quotedTranslatedText: item.quotedTranslatedText ?? null,
						summaryText: item.summaryText ?? null,
					}
				: null,
		[item.translatedText, item.quotedTranslatedText, item.summaryText],
	);
	const tweet = useMemo(() => (item.sourceType === "custom" ? null : itemToTweet(item)), [item]);

	if (item.sourceType !== "custom" && !tweet) return null;

	return (
		<div
			data-source-type={item.sourceType}
			data-item-id={item.id}
			data-testid="posts-masonry-card"
			className={cn("animate-fade-up", isMobile && "snap-start")}
			style={staggerStyle(index)}
		>
			{item.sourceType === "custom" ? (
				<CustomItemCard
					cardRef={cardRef}
					sourceType="custom"
					title={item.title}
					body={item.text}
					createdAt={new Date(item.createdAtMs).toISOString()}
					authorName={item.authorUsername}
					url={(item.payload as { body?: { url?: string } } | null)?.body?.url ?? null}
					watchlistId={watchlistId}
					itemId={item.id}
					initialPreview={item.preview}
					onPreviewLoaded={handlePreviewLoaded}
					translation={translation}
					translating={translating}
					translateError={translateError}
					onTranslate={handleTranslate}
					onRetranslate={handleRetranslate}
					onOpenDetail={handleOpenDetail}
					onRemove={handleRemove}
				/>
			) : tweet ? (
				<TweetCard
					cardRef={cardRef}
					tweet={tweet}
					sourceType="x.com"
					watchlistId={watchlistId}
					itemId={item.id}
					truncated={Boolean(
						(item.payload as { meta?: { truncated?: boolean } } | null)?.meta?.truncated,
					)}
					initialPreview={item.preview}
					onPreviewLoaded={handlePreviewLoaded}
					translation={translation}
					translating={translating}
					translateError={translateError}
					onTranslate={handleTranslate}
					onRetranslate={handleRetranslate}
					onOpenDetail={handleOpenDetail}
					onOpenMedia={onOpenMedia}
					onRemove={handleRemove}
				/>
			) : null}
		</div>
	);
});

export function WatchlistDetailPage() {
	const { id, itemId: itemIdParam } = useParams();
	const watchlistId = Number(id);
	const activeItemId = Number(itemIdParam) || 0;
	const navigate = useNavigate();
	const authUser = useAuthUserOptional();
	const userId = authUser?.id ?? "anonymous";
	const dbScope = translationDbScope();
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
	const [renderedPanel, setRenderedPanel] = useState<"settings" | "activity">("settings");
	const isMobile = useIsMobile();
	const cardRefs = useRef(new Map<number, HTMLDivElement>());
	const postsScrollRef = useRef<HTMLDivElement>(null);
	const savedScrollTopRef = useRef<number | null>(null);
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
				},
				watchlistId,
				{
					storage: window.localStorage,
					fetchImpl: (input, init) => window.fetch(input, init),
					dbScope,
					userId,
					fetchSettings: settingsApi.fetchSettings,
					putTranslations: watchlistsApi.putWatchlistTranslations,
					requestPreview: requestItemPreview,
				},
			),
		[watchlistId, dbScope, userId],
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
		const wasReadingTarget = activeItemId === target.id;
		setDeletingItem(true);
		try {
			const ok = await vm.removeItem(target.id, async () => {
				setDeleteTarget(null);
				setDeletingItem(false);
				if (wasReadingTarget) {
					navigate(`/watchlist/${watchlistId}`, { replace: true });
				} else {
					await destroyCard(cardRefs.current.get(target.id) ?? null);
				}
			});
			if (ok) {
				toast.success("Post removed");
			} else {
				toast.danger("Failed to remove post");
			}
		} finally {
			setDeletingItem(false);
		}
	}, [deleteTarget, deletingItem, vm, activeItemId, navigate, watchlistId]);

	useEffect(() => {
		vm.mount();
		void vm.load();
		const onVisibility = () => {
			if (document.visibilityState === "hidden") vm.flushKeepalive();
		};
		const onPageHide = () => vm.flushKeepalive();
		document.addEventListener("visibilitychange", onVisibility);
		window.addEventListener("pagehide", onPageHide);
		return () => {
			document.removeEventListener("visibilitychange", onVisibility);
			window.removeEventListener("pagehide", onPageHide);
			vm.unmount();
		};
	}, [vm]);

	const activeItemIndex = useMemo(
		() => (activeItemId > 0 ? s.items.findIndex((item) => item.id === activeItemId) : -1),
		[activeItemId, s.items],
	);
	const activeItem = activeItemIndex >= 0 ? (s.items[activeItemIndex] ?? null) : null;

	const openPostReader = useCallback(
		(targetItemId: number) => {
			savedScrollTopRef.current = isMobile
				? window.scrollY
				: (postsScrollRef.current?.scrollTop ?? 0);
			void navigate(`/watchlist/${watchlistId}/items/${targetItemId}`);
		},
		[isMobile, navigate, watchlistId],
	);

	const closePostReader = useCallback(() => {
		void navigate(`/watchlist/${watchlistId}`);
	}, [navigate, watchlistId]);

	const openAdjacentPost = useCallback(
		(offset: -1 | 1) => {
			if (activeItemIndex < 0) return;
			const next = s.items[activeItemIndex + offset];
			if (next) void navigate(`/watchlist/${watchlistId}/items/${next.id}`, { replace: true });
		},
		[activeItemIndex, s.items, navigate, watchlistId],
	);

	useLayoutEffect(() => {
		if (activeItemId > 0 || savedScrollTopRef.current === null) return;
		const top = savedScrollTopRef.current;
		savedScrollTopRef.current = null;
		if (isMobile) window.scrollTo({ top });
		else if (postsScrollRef.current) postsScrollRef.current.scrollTop = top;
	}, [activeItemId, isMobile]);

	usePageBreadcrumbs([
		{ label: "Watchlists", href: "/watchlist" },
		activeItemId > 0
			? { label: s.wl?.name ?? `#${watchlistId}`, href: `/watchlist/${watchlistId}` }
			: { label: s.wl?.name ?? `#${watchlistId}` },
		...(activeItem
			? [
					{
						label:
							activeItem.title ||
							(activeItem.authorUsername
								? `@${activeItem.authorUsername}`
								: `Post #${activeItem.id}`),
					},
				]
			: []),
	]);

	useEffect(() => {
		if (activeItemId > 0 || s.activeTab !== "posts" || !s.nextCursor) return;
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
	}, [activeItemId, s.activeTab, s.nextCursor, vm]);

	const filteredMembers = useMemo(
		() => filterMembers(s.members, s.sourceFilter, memberQuery),
		[s.members, s.sourceFilter, memberQuery],
	);
	const counts = useMemo(() => sourceCounts(s.items), [s.items]);
	const memberCounts = useMemo(() => sourceCounts(s.members), [s.members]);
	const memberAvatars = useMemo(() => extractMemberAvatars(s.items), [s.items]);

	const onAddMember = () => {
		openAddMember(
			{ kind: "watchlist", id: watchlistId, name: s.wl?.name },
			{ onAdded: () => void vm.load() },
		);
	};

	const openPanel = (next: "settings" | "activity") => {
		setRenderedPanel(next);
		setPanel((current) => (current === next ? null : next));
	};

	const toggleActivity = () => openPanel("activity");

	useEffect(() => {
		if (panel === "activity") void vm.loadLogs();
	}, [panel, vm]);

	const postsFeedActive = s.activeTab === "posts" && s.items.length > 0;
	const title = s.wl?.name ?? "Watchlist";
	const activePanel = panel ?? renderedPanel;
	const panelTitle = activePanel === "activity" ? "Activity" : "Settings";
	const stopTooltip =
		s.translationTotal > 0
			? `Translating (${s.translationCompleted}/${s.translationTotal}) · Click to stop`
			: "Translating… · Click to stop";

	const panelSheet = (
		<Sheet
			open={panel != null}
			onOpenChange={(open) => {
				if (!open) setPanel(null);
			}}
		>
			<SheetContent
				side="right"
				closeLabel="Close panel"
				className="w-[min(22rem,100vw)] max-w-full gap-0 p-0 sm:p-0"
			>
				<SheetHeader className="shrink-0 border-b border-basalt-border px-4 py-3 pr-12">
					<SheetTitle className="text-sm font-semibold">{panelTitle}</SheetTitle>
					<SheetDescription className="sr-only">
						{activePanel === "activity"
							? "Recent watchlist ingest pushes and delivery logs."
							: "Watchlist name, description, auto-translation, and deletion controls."}
					</SheetDescription>
				</SheetHeader>
				{activePanel === "settings" ? (
					<div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
						<div className="space-y-6" data-testid="settings-panel">
							{s.settingsError && (
								<Banner role="alert" tone="danger" size="sm" description={s.settingsError} />
							)}
							<form className="space-y-4" onSubmit={(event) => void saveWlDetails(event)}>
								<EntityDetailsFields
									name={wlName}
									onNameChange={setWlName}
									description={wlDescription}
									onDescriptionChange={setWlDescription}
									icon={wlIcon}
									onIconChange={setWlIcon}
									namePlaceholder="Watchlist name"
									descPlaceholder="Optional note about this list"
									disabled={!s.wl || s.settingsSaving}
									nameRequired
								/>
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
									<Languages className="h-4 w-4 text-basalt-muted-foreground" aria-hidden="true" />
									Auto translate
								</p>
								<p className="text-xs text-basalt-muted-foreground">
									Translates untranslated posts locally via Magpie when opening or scrolling this
									watchlist.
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
					</div>
				) : (
					<div className="flex min-h-0 flex-1 flex-col" data-testid="activity-panel">
						<div className="flex items-center justify-between gap-2 border-b border-basalt-border px-4 py-2">
							<p className="text-xs text-basalt-muted-foreground">Recent ingest pushes</p>
							<Button
								variant="outline"
								size="sm"
								type="button"
								className="shrink-0 whitespace-nowrap"
								disabled={s.logsLoading}
								onClick={() => void vm.loadLogs()}
								title="Refresh logs"
							>
								<RefreshCw className={cn("h-3.5 w-3.5", s.logsLoading && "animate-spin")} />
								Refresh
							</Button>
						</div>
						<div className="min-h-0 flex-1 overflow-y-auto" data-testid="ingest-logs">
							{s.logsError && (
								<Banner role="alert" tone="danger" size="sm" description={s.logsError} />
							)}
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
					</div>
				)}
			</SheetContent>
		</Sheet>
	);

	return (
		<>
			{activeItemId > 0 ? (
				<WatchlistPostReader
					watchlistId={watchlistId}
					watchlistName={title}
					watchlistIcon={s.wl?.icon}
					item={activeItem}
					loading={s.loading && !activeItem}
					translating={activeItem ? s.translatingIds.has(activeItem.id) : false}
					translateError={activeItem ? (s.itemTranslateErrors.get(activeItem.id) ?? null) : null}
					hasPrev={activeItemIndex > 0}
					hasNext={activeItemIndex >= 0 && activeItemIndex < s.items.length - 1}
					positionLabel={
						activeItemIndex >= 0 ? `${activeItemIndex + 1} / ${s.items.length}` : undefined
					}
					onBack={closePostReader}
					onPrev={() => openAdjacentPost(-1)}
					onNext={() => openAdjacentPost(1)}
					onPreviewLoaded={vm.onItemPreview}
					onTranslate={(idToTranslate) => void vm.translateItem(idToTranslate)}
					onRetranslate={(idToRetranslate) => void vm.retranslateItem(idToRetranslate)}
					onRemove={setDeleteTarget}
					onOpenMedia={setLightboxMedia}
				/>
			) : (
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
											onClick={() => openPanel("settings")}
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
									{s.activeTab === "posts" &&
										(s.translating ? (
											<ActionTooltip label={stopTooltip}>
												<Button
													variant="secondary"
													size="sm"
													type="button"
													data-testid="stop-translate-btn"
													onClick={() => void vm.stopTranslate()}
													aria-label="Stop translation"
													className="shrink-0 whitespace-nowrap gap-1.5 tabular-nums"
												>
													<Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
													{s.translationTotal > 0
														? `${s.translationCompleted}/${s.translationTotal}`
														: "Stop"}
												</Button>
											</ActionTooltip>
										) : (
											<ActionTooltip label="Translate untranslated posts">
												<Button
													variant="ghost"
													size="icon"
													type="button"
													data-testid="translate-all-btn"
													onClick={() => void vm.translateAll()}
													aria-label="Translate posts"
												>
													<Languages className="h-4 w-4" aria-hidden="true" />
												</Button>
											</ActionTooltip>
										))}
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

						{s.error && <Banner role="alert" tone="danger" size="sm" description={s.error} />}
						{s.translateError && (
							<Banner
								role="alert"
								data-testid="translate-error-banner"
								tone="danger"
								size="sm"
								description={s.translateError}
							/>
						)}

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
															m.avatarUrl ??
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
									<AnimatedCardList className={POST_FEED_GRID_CLASS} data-testid="posts-masonry">
										{s.items.map((item, index) => (
											<WatchlistPostRow
												key={item.id}
												item={item}
												index={index}
												isMobile={isMobile}
												watchlistId={watchlistId}
												translating={s.translatingIds.has(item.id)}
												translateError={s.itemTranslateErrors.get(item.id) ?? null}
												bindCardRef={bindCardRef}
												actions={vm}
												onOpenDetail={openPostReader}
												onOpenMedia={setLightboxMedia}
												onRemove={setDeleteTarget}
											/>
										))}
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
				</div>
			)}
			{panelSheet}
			<MediaLightbox media={lightboxMedia} onClose={() => setLightboxMedia(null)} />
			<ConfirmDialog
				open={deleteTarget != null}
				onOpenChange={(open) => {
					if (!open && !deletingItem) setDeleteTarget(null);
				}}
				title="Remove post?"
				description={
					<>
						<span>This permanently removes the post from this watchlist.</span>
						{deleteTarget && (
							<span className="mt-2 line-clamp-3 block break-words text-sm text-basalt-muted-foreground">
								{deleteTarget.title || deleteTarget.text}
							</span>
						)}
					</>
				}
				confirmLabel="Remove"
				variant="destructive"
				loading={deletingItem}
				onConfirm={() => void confirmRemoveItem()}
			/>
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
