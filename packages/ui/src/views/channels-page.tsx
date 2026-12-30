import { Badge, Button, ConfirmDialog, LayerCard, ThemeToggle } from "@nocoo/basalt";
import { AppHeader } from "@nocoo/basalt/components/app-header";
import { Banner } from "@nocoo/basalt/components/banner";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@nocoo/basalt/components/dialog";
import { PageHeader } from "@nocoo/basalt/components/page-header";
import {
	AArrowDown,
	AArrowUp,
	ArrowLeft,
	BookOpen,
	Bot,
	CalendarDays,
	CheckCheck,
	Clock,
	Columns2,
	Inbox,
	Link2,
	ListFilter,
	Maximize2,
	Menu,
	Pencil,
	Radio,
	RefreshCw,
	SearchX,
	Settings,
	Trash2,
	TriangleAlert,
	Type,
	UserRound,
} from "@nocoo/basalt/icons";
import { type ChannelArticle, type ChannelArticleSummary, extractArticleLinks } from "@xray/shared";
import {
	memo,
	type ReactNode,
	type RefObject,
	useCallback,
	useEffect,
	useId,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import {
	Link,
	useLocation,
	useNavigate,
	useNavigationType,
	useParams,
	useSearchParams,
} from "react-router";

import { ActionTooltip } from "@/components/action-tooltip";
import { ArticleEditor } from "@/components/article-editor";
import { ArticleFiltersBar } from "@/components/article-filters-bar";
import { ArticleLinksPanel } from "@/components/article-links-panel";
import { ChannelMarkdown } from "@/components/channel-markdown";
import { useChannels } from "@/components/channels-context";
import { CopyTextButton } from "@/components/copy-text-button";
import { useAppNavigation } from "@/components/layout/app-shell";
import { usePageBreadcrumbs } from "@/components/layout/breadcrumbs-context";
import { EnvironmentSwitch } from "@/components/layout/environment-switch";
import { ArticleSkeleton, RowsSkeleton } from "@/components/loading-skeletons";
import { MobileReaderActions } from "@/components/mobile-reader-actions";
import { SectionLabel } from "@/components/section-label";
import { TagLabels } from "@/components/tag-labels";
import { UnreadDot } from "@/components/unread-dot";
import { useAuthUser } from "@/hooks/me-context";
import { restoreReadingPosition } from "@/hooks/reading-position";
import { useIsMobile } from "@/hooks/use-mobile";
import {
	adjacentArticle,
	articlePath,
	initialArticle,
	readerAction,
	readerStorageKey,
	readPosition,
	readPreferences,
	writeReaderValue,
} from "@/lib/channel-reader";
import { formatLocalDateTime } from "@/lib/utils";
import { useVm } from "@/viewmodels/use-vm";

function PaneSurface({
	isMobile,
	className,
	children,
}: {
	isMobile: boolean;
	className: string;
	children: ReactNode;
}) {
	return isMobile ? (
		<div className={className}>{children}</div>
	) : (
		<LayerCard outlined padding="none" className={className}>
			{children}
		</LayerCard>
	);
}

const ChannelListPane = memo(function ChannelListPane({
	channelId,
	articleId,
	filterQuery,
	hasUnread,
	matchingList,
	listLoading,
	catalogLoading,
	controlsDisabled,
	items,
	nextCursor,
	error,
	listRef,
	selectedButtonRef,
	onMarkAllRead,
	onRefreshReports,
	onApplyFilter,
	onSelectArticle,
	onRetryReports,
	onLoadMore,
}: {
	channelId: number;
	articleId: number;
	filterQuery: string;
	hasUnread: boolean;
	matchingList: boolean;
	listLoading: boolean;
	catalogLoading: boolean;
	controlsDisabled: boolean;
	items: ChannelArticleSummary[];
	nextCursor: number | null;
	error: string | null;
	listRef: RefObject<HTMLElement | null>;
	selectedButtonRef: RefObject<HTMLButtonElement | null>;
	onMarkAllRead: () => void;
	onRefreshReports: () => void;
	onApplyFilter: (next: string) => void;
	onSelectArticle: (id: number) => void;
	onRetryReports: () => void;
	onLoadMore: () => void;
}) {
	return (
		<>
			<div className="channel-panel-heading">
				<h2 className="inline-flex items-center gap-2 text-sm font-semibold">
					<ListFilter className="h-4 w-4 text-basalt-muted-foreground" aria-hidden="true" />
					Reports
				</h2>
				<div className="flex items-center gap-2">
					<ActionTooltip label="Mark all channel articles as read">
						<Button
							variant="ghost"
							size="icon"
							aria-label="Mark all channel articles as read"
							disabled={!hasUnread || listLoading || controlsDisabled}
							onClick={onMarkAllRead}
						>
							<CheckCheck className="h-4 w-4" aria-hidden="true" />
						</Button>
					</ActionTooltip>
					<ActionTooltip label="Refresh articles">
						<Button
							variant="ghost"
							size="icon"
							aria-label="Refresh articles"
							disabled={listLoading || catalogLoading || controlsDisabled}
							onClick={onRefreshReports}
						>
							<RefreshCw className="h-4 w-4" aria-hidden="true" />
						</Button>
					</ActionTooltip>
					<Badge variant="outline" className="tabular-nums">
						{matchingList ? items.length : 0}
						{matchingList && nextCursor !== null ? "+" : ""}
						<span className="sr-only"> reports loaded</span>
					</Badge>
				</div>
			</div>
			<ArticleFiltersBar
				key={channelId}
				filterQuery={filterQuery}
				disabled={controlsDisabled}
				onApply={onApplyFilter}
			/>
			<section
				className="channel-list"
				ref={listRef}
				aria-label="Articles"
				aria-busy={listLoading}
				tabIndex={-1}
			>
				{(matchingList ? items : []).map((item) => (
					<Button
						key={item.id}
						ref={item.id === articleId ? selectedButtonRef : undefined}
						variant="ghost"
						className="channel-list-item"
						disabled={controlsDisabled}
						aria-current={item.id === articleId ? "true" : undefined}
						onClick={() => onSelectArticle(item.id)}
					>
						<span className="flex w-full min-w-0 flex-col gap-1 text-left">
							<span className="flex items-center gap-1 text-xs text-basalt-muted-foreground">
								<CalendarDays className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
								<span className="min-w-0 flex-1 truncate">
									{item.reportDate} · {item.sourceLabel}
								</span>
								{!item.isRead && <UnreadDot />}
							</span>
							<span className="whitespace-normal font-medium">{item.title}</span>
							{item.summary && (
								<span className="line-clamp-2 whitespace-normal text-sm font-normal text-basalt-muted-foreground">
									{item.summary}
								</span>
							)}
						</span>
					</Button>
				))}
				{listLoading && (!matchingList || !items.length) && (
					<RowsSkeleton label="Loading reports" />
				)}
				{!listLoading && items.length === 0 && (
					<LayerCard.Empty
						className="channel-empty"
						role="status"
						icon={
							error ? (
								<TriangleAlert aria-hidden="true" />
							) : filterQuery ? (
								<SearchX aria-hidden="true" />
							) : (
								<Inbox aria-hidden="true" />
							)
						}
						title={
							error ? "Reports unavailable" : filterQuery ? "No matching reports" : "No reports yet"
						}
						action={
							error ? (
								<Button variant="outline" size="sm" onClick={onRetryReports}>
									Retry reports
								</Button>
							) : undefined
						}
					/>
				)}
				{matchingList && nextCursor !== null && (
					<Button variant="ghost" disabled={listLoading} className="m-2" onClick={onLoadMore}>
						Load more
					</Button>
				)}
			</section>
		</>
	);
});

const ChannelReaderPane = memo(function ChannelReaderPane({
	article,
	articleId,
	articleLoading,
	listLoading,
	emptyList,
	filterQuery,
	error,
	preferences,
	documentRef,
	stackedLinksPanel,
	onRetryReport,
}: {
	article: ChannelArticle | null;
	articleId: number;
	articleLoading: boolean;
	listLoading: boolean;
	emptyList: boolean;
	filterQuery: string;
	error: string | null;
	preferences: ReturnType<typeof readPreferences>;
	documentRef: RefObject<HTMLDivElement | null>;
	stackedLinksPanel: ReactNode;
	onRetryReport: () => void;
}) {
	return (
		<div className="channel-detail">
			<div
				ref={documentRef}
				role="document"
				aria-label="Article content"
				tabIndex={-1}
				className="channel-document"
				data-full-width={preferences.fullWidth}
				aria-busy={articleLoading || (!article && listLoading)}
			>
				{article ? (
					<article
						className={`channel-prose${preferences.sans ? " channel-sans" : ""}`}
						style={{ fontSize: preferences.size }}
					>
						<header className="mb-6 space-y-3 font-sans">
							<h1 className="text-xl font-semibold leading-snug">{article.title}</h1>
							<TagLabels tags={article.tags} />
							<div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-basalt-muted-foreground">
								<span className="inline-flex items-center gap-1">
									<CalendarDays className="h-3.5 w-3.5" aria-hidden="true" />
									<time dateTime={article.reportDate} title="Report date">
										{article.reportDate}
									</time>
								</span>
								<span className="inline-flex items-center gap-1" title="Received">
									<Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
									<span className="sr-only">Received</span>
									<time dateTime={new Date(article.createdAtMs).toISOString()}>
										{formatLocalDateTime(new Date(article.createdAtMs))}
									</time>
								</span>
								{article.author && (
									<span className="inline-flex items-center gap-1">
										<UserRound className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
										<span className="sr-only">Author:</span>
										<span>{article.author}</span>
									</span>
								)}
								<span className="inline-flex items-center gap-1">
									<Bot className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
									<span className="sr-only">Agent:</span>
									<span>{article.sourceLabel}</span>
								</span>
							</div>
						</header>
						<ChannelMarkdown markdown={article.markdown} />
					</article>
				) : articleLoading || listLoading ? (
					<ArticleSkeleton />
				) : (
					<LayerCard.Empty
						className="channel-empty"
						role="status"
						icon={
							error ? (
								<TriangleAlert aria-hidden="true" />
							) : emptyList && filterQuery ? (
								<SearchX aria-hidden="true" />
							) : (
								<BookOpen aria-hidden="true" />
							)
						}
						title={
							error
								? "Report unavailable"
								: emptyList
									? filterQuery
										? "No matching reports"
										: "Ready for your first report"
									: "Select a report"
						}
						action={
							error && articleId ? (
								<Button variant="outline" size="sm" onClick={onRetryReport}>
									Retry report
								</Button>
							) : undefined
						}
					/>
				)}
				{stackedLinksPanel}
			</div>
		</div>
	);
});

export function ChannelsPage() {
	const vm = useChannels();
	const isMobile = useIsMobile();
	const openNavigation = useAppNavigation();
	const moreButton = useRef<HTMLButtonElement>(null);
	const state = useVm(vm);
	const params = useParams();
	const channelId = Number(params.channelId) || 0;
	const articleId = Number(params.articleId) || 0;
	const [query] = useSearchParams();
	const filterQuery = query.toString();
	const navigate = useNavigate();
	const { key: navigationKey } = useLocation();
	const navigationType = useNavigationType();
	const user = useAuthUser();
	const scope = readerStorageKey(user.id);
	const [preferences, setPreferences] = useState(() =>
		readPreferences(sessionStorage, `${scope}:preferences`),
	);
	const [mobileList, setMobileList] = useState(false);
	const [editing, setEditing] = useState(false);
	const [deleting, setDeleting] = useState(false);
	const pageRef = useRef<HTMLElement>(null);
	const linksButton = useRef<HTMLButtonElement>(null);
	const [stackedLinks, setStackedLinks] = useState(false);
	const linksId = useId();
	const [showLinks, setShowLinks] = useState(true);
	const editButton = useRef<HTMLButtonElement>(null);
	const deleteButton = useRef<HTMLButtonElement>(null);
	const headerFocus = useRef<HTMLElement | null>(null);
	const list = useRef<HTMLElement>(null);
	const documentRef = useRef<HTMLDivElement>(null);
	const focusListSelection = useRef(false);
	const previousArticleId = useRef(articleId);
	const selectedButton = useRef<HTMLButtonElement>(null);
	const channel = state.channels.find((c) => c.id === channelId);
	const article =
		state.article?.channelId === channelId && state.article.id === articleId ? state.article : null;
	const links = useMemo(() => extractArticleLinks(article?.markdown ?? ""), [article?.markdown]);
	const hasLinks = Boolean(article && links.length > 0);
	useEffect(() => {
		const observer = new ResizeObserver(([entry]) =>
			setStackedLinks(isMobile || entry.contentRect.width <= 560),
		);
		if (pageRef.current) observer.observe(pageRef.current);
		return () => observer.disconnect();
	}, [isMobile]);
	const matchingList = state.channelId === channelId && state.filterQuery === filterQuery;
	const listLoading = state.loading || !matchingList;
	const emptyList = !listLoading && state.items.length === 0;
	const reading = Boolean(articleId && !mobileList);
	const listKey = `${scope}:list:${channelId}:${filterQuery}`;
	const positionKey = `${scope}:article:${article?.channelId}:${article?.id}`;
	const articleReady = Boolean(article);
	const articleMarkdown = article?.markdown;
	useLayoutEffect(() => {
		const previous = headerFocus.current;
		if (
			previous &&
			!previous.isConnected &&
			document.activeElement === document.body &&
			!editing &&
			!deleting
		) {
			const label = previous.getAttribute("aria-label");
			const controls = pageRef.current?.querySelectorAll<HTMLButtonElement>("header button");
			const equivalent = [...(controls ?? [])].find(
				(button) => button.getAttribute("aria-label") === label,
			);
			(equivalent ?? (isMobile ? moreButton.current : editButton.current))?.focus({
				preventScroll: true,
			});
		}
	}, [isMobile, editing, deleting]);

	usePageBreadcrumbs([
		{ label: "Channels", href: "/channels" },
		...(channel ? [{ label: channel.name }] : []),
	]);
	useEffect(() => {
		void vm.loadArticles(
			channelId,
			filterQuery,
			false,
			readPosition(sessionStorage, `${listKey}:pages`) || 1,
		);
	}, [vm, channelId, filterQuery, listKey]);
	useEffect(() => {
		if (state !== vm.getState()) return;
		const first = initialArticle(state, channelId, articleId, filterQuery);
		if (first !== undefined)
			void navigate(articlePath(channelId, first, filterQuery), { replace: true });
	}, [vm, state, channelId, articleId, filterQuery, navigate]);
	useEffect(() => {
		void channelId;
		setMobileList(false);
	}, [channelId]);
	useEffect(() => {
		void navigationKey;
		if (navigationType === "POP") setMobileList(false);
	}, [navigationKey, navigationType]);
	useEffect(() => {
		void vm.selectArticle(channelId, articleId);
		setEditing(false);
		setDeleting(false);
		return () => {
			void vm.selectArticle(0, 0);
		};
	}, [vm, channelId, articleId]);
	useLayoutEffect(() => {
		if (state.loading || !list.current || !matchingList) return;
		writeReaderValue(sessionStorage, `${listKey}:pages`, String(state.pageCount));
		if (isMobile && reading) return;
		return restoreReadingPosition(
			list.current,
			readPosition(sessionStorage, listKey),
			(top) => writeReaderValue(sessionStorage, listKey, String(top)),
			isMobile ? "document" : "element",
			() => window.matchMedia("(max-width: 767px)").matches === isMobile,
		);
	}, [state.loading, state.pageCount, matchingList, listKey, isMobile, reading]);
	useLayoutEffect(() => {
		void articleMarkdown;
		if (!articleReady || !documentRef.current || (isMobile && !reading)) return;
		return restoreReadingPosition(
			documentRef.current,
			readPosition(sessionStorage, positionKey),
			(top) => writeReaderValue(sessionStorage, positionKey, String(top)),
			isMobile ? "document" : "element",
			() => window.matchMedia("(max-width: 767px)").matches === isMobile,
		);
	}, [articleReady, articleMarkdown, positionKey, isMobile, reading]);
	useLayoutEffect(() => {
		if (
			(previousArticleId.current !== articleId || focusListSelection.current) &&
			state.items.some((item) => item.id === articleId) &&
			(focusListSelection.current || list.current?.contains(document.activeElement))
		) {
			selectedButton.current?.focus({ preventScroll: true });
			selectedButton.current?.scrollIntoView({ block: "nearest" });
			focusListSelection.current = false;
		}
		previousArticleId.current = articleId;
	}, [articleId, state.items]);
	useEffect(() => {
		function keydown(event: KeyboardEvent) {
			if (event.defaultPrevented || editing || deleting || state.busy) return;
			const target = event.target instanceof Element ? event.target : null;
			const blocked = Boolean(
				document.querySelector('[role="dialog"], [role="menu"], [role="listbox"]') ||
				target?.closest(
					'.channel-related-links, .channel-list-filters, input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="combobox"]',
				),
			);
			const inList = Boolean(list.current?.contains(target));
			const action = readerAction(event, blocked, inList);
			if (!action) return;
			if (action === "next" || action === "previous") {
				if (!matchingList || state.loading) return;
				const next = adjacentArticle(
					state.items.map((item) => item.id),
					articleId,
					action,
				);
				if (next === undefined) return;
				event.preventDefault();
				focusListSelection.current = inList;
				void navigate(articlePath(channelId, next, filterQuery));
			} else if (action === "read") {
				if (!articleId) return;
				event.preventDefault();
				setMobileList(false);
				documentRef.current?.focus({ preventScroll: true });
			} else {
				event.preventDefault();
				setMobileList(true);
				requestAnimationFrame(() => {
					(selectedButton.current ?? list.current)?.focus({ preventScroll: true });
				});
			}
		}
		window.addEventListener("keydown", keydown);
		return () => window.removeEventListener("keydown", keydown);
	}, [
		articleId,
		channelId,
		filterQuery,
		navigate,
		matchingList,
		state.loading,
		state.items,
		editing,
		deleting,
		state.busy,
	]);
	const select = useCallback(
		(id: number) => {
			writeReaderValue(
				sessionStorage,
				listKey,
				String(isMobile ? window.scrollY : (list.current?.scrollTop ?? 0)),
			);
			setMobileList(false);
			void navigate(articlePath(channelId, id, filterQuery));
		},
		[listKey, isMobile, navigate, channelId, filterQuery],
	);
	const handleMarkAllRead = useCallback(() => {
		void vm.markAllRead(channelId);
	}, [vm, channelId]);
	const handleRefreshReports = useCallback(() => {
		void vm.refreshReports(channelId);
	}, [vm, channelId]);
	const handleApplyFilter = useCallback(
		(next: string) => {
			setMobileList(true);
			void navigate(articlePath(channelId, 0, next));
		},
		[navigate, channelId],
	);
	const handleRetryReports = useCallback(() => {
		void vm.loadArticles(channelId, filterQuery);
	}, [vm, channelId, filterQuery]);
	const handleLoadMore = useCallback(() => {
		void vm.loadArticles(channelId, filterQuery, true);
	}, [vm, channelId, filterQuery]);
	const handleRetryReport = useCallback(() => {
		void vm.selectArticle(channelId, articleId);
	}, [vm, channelId, articleId]);
	function changePreferences(next: typeof preferences) {
		setPreferences(next);
		writeReaderValue(sessionStorage, `${scope}:preferences`, JSON.stringify(next));
	}

	const linksPanel = article && hasLinks && (
		<ArticleLinksPanel
			key={`${channelId}/${articleId}`}
			id={linksId}
			article={article}
			links={links}
			open={showLinks}
			onClose={() => {
				setShowLinks(false);
				(isMobile ? moreButton : linksButton).current?.focus({ preventScroll: true });
			}}
		/>
	);

	const mobileActions = (
		<>
			<MobileReaderActions
				key={`${channelId}/${articleId}`}
				channelId={channelId}
				text={article ? `# ${article.title}\n\n${article.markdown}` : ""}
				disabled={!article || state.articleLoading || state.busy || editing || deleting}
				preferences={preferences}
				onPreferences={changePreferences}
				onEdit={() => {
					vm.setState({ error: null });
					setEditing(true);
				}}
				onDelete={() => {
					vm.setState({ error: null });
					setDeleting(true);
				}}
				linkCount={links.length}
				showLinks={showLinks}
				onToggleLinks={() => setShowLinks(!showLinks)}
				triggerRef={moreButton}
				onNavigate={openNavigation}
			>
				<div className="channel-mobile-utilities flex flex-wrap items-center justify-between gap-2">
					<EnvironmentSwitch />
					<ThemeToggle />
				</div>
			</MobileReaderActions>
		</>
	);

	return (
		<section ref={pageRef} className="channel-page" data-reading={reading}>
			{isMobile ? (
				<AppHeader
					sticky
					density="compact"
					onFocusCapture={(event) => {
						headerFocus.current = event.target;
					}}
					title={channel?.name ?? "Channel"}
					actions={mobileActions}
					leading={
						<Button
							variant="ghost"
							size="icon"
							className="h-11 w-11"
							aria-label={reading ? "Back to reports" : "Open navigation menu"}
							onClick={() => {
								if (!reading) {
									openNavigation();
									return;
								}
								setMobileList(true);
								requestAnimationFrame(() => selectedButton.current?.focus({ preventScroll: true }));
							}}
						>
							{reading ? (
								<ArrowLeft className="h-5 w-5" aria-hidden="true" />
							) : (
								<Menu className="h-5 w-5" aria-hidden="true" />
							)}
						</Button>
					}
				/>
			) : (
				<div
					className="channel-header"
					onFocusCapture={(event) => {
						headerFocus.current = event.target;
					}}
				>
					<PageHeader
						title={
							<span className="flex items-center gap-2" title={channel?.name}>
								<SectionLabel icon={Radio} tone="rose">
									{channel?.name ?? "Channel"}
								</SectionLabel>
							</span>
						}
						actions={
							<>
								<div className="flex items-center gap-2">
									<CopyTextButton
										key={`${channelId}/${articleId}`}
										label="Copy full article"
										iconOnly
										text={article ? `# ${article.title}\n\n${article.markdown}` : ""}
										disabled={!article || state.articleLoading}
									/>
									<ActionTooltip label="Edit article">
										<Button
											variant="ghost"
											size="icon"
											aria-label="Edit article"
											disabled={
												!article || state.articleLoading || state.busy || editing || deleting
											}
											ref={editButton}
											onClick={() => {
												vm.setState({ error: null });
												setEditing(true);
											}}
										>
											<Pencil aria-hidden="true" className="h-4 w-4" />
										</Button>
									</ActionTooltip>
									<ActionTooltip label="Delete article">
										<Button
											variant="ghost"
											size="icon"
											className="text-basalt-danger"
											aria-label="Delete article"
											ref={deleteButton}
											disabled={
												!article || state.articleLoading || state.busy || editing || deleting
											}
											onClick={() => {
												vm.setState({ error: null });
												setDeleting(true);
											}}
										>
											<Trash2 aria-hidden="true" className="h-4 w-4" />
										</Button>
									</ActionTooltip>
								</div>
								{articleId > 0 && !mobileList && (
									<ActionTooltip label="Back to reports">
										<Button
											variant="ghost"
											className="channel-back"
											size="icon"
											aria-label="Back to reports"
											onClick={() => {
												setMobileList(true);
												requestAnimationFrame(() => selectedButton.current?.focus());
											}}
										>
											<ArrowLeft aria-hidden="true" className="h-4 w-4" />
										</Button>
									</ActionTooltip>
								)}
								<div className="flex items-center gap-2">
									<fieldset
										className="flex min-w-0 items-center gap-2"
										aria-label="Reading preferences"
									>
										<ActionTooltip
											label={preferences.sans ? "Use serif font" : "Use sans-serif font"}
										>
											<Button
												variant={preferences.sans ? "secondary" : "ghost"}
												size="icon"
												aria-label="Use sans-serif font"
												aria-pressed={preferences.sans}
												onClick={() =>
													changePreferences({ ...preferences, sans: !preferences.sans })
												}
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
												onClick={() =>
													changePreferences({ ...preferences, size: preferences.size - 2 })
												}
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
												onClick={() =>
													changePreferences({ ...preferences, size: preferences.size + 2 })
												}
											>
												<AArrowUp aria-hidden="true" className="h-4 w-4" />
											</Button>
										</ActionTooltip>
										<ActionTooltip
											label={preferences.fullWidth ? "Use readable width" : "Use full width"}
										>
											<Button
												variant={preferences.fullWidth ? "secondary" : "ghost"}
												size="icon"
												aria-label="Use full reading width"
												aria-pressed={preferences.fullWidth}
												onClick={() =>
													changePreferences({ ...preferences, fullWidth: !preferences.fullWidth })
												}
											>
												{preferences.fullWidth ? (
													<Columns2 aria-hidden="true" className="h-4 w-4" />
												) : (
													<Maximize2 aria-hidden="true" className="h-4 w-4" />
												)}
											</Button>
										</ActionTooltip>
									</fieldset>
									<ActionTooltip label={`Related links (${links.length})`}>
										<Button
											ref={linksButton}
											variant={hasLinks && showLinks ? "secondary" : "ghost"}
											size="icon"
											aria-label="Related links"
											aria-expanded={hasLinks && showLinks}
											aria-controls={hasLinks ? linksId : undefined}
											disabled={!article || links.length === 0}
											onClick={() => setShowLinks(!showLinks)}
										>
											<Link2 className="h-4 w-4" aria-hidden="true" />
										</Button>
									</ActionTooltip>
									<ActionTooltip label="Manage channel">
										<Button variant="ghost" size="icon" asChild>
											<Link to={`/channels/${channelId}/settings`} aria-label="Manage channel">
												<Settings aria-hidden="true" className="h-4 w-4" />
											</Link>
										</Button>
									</ActionTooltip>
								</div>
							</>
						}
					/>
				</div>
			)}
			{isMobile && !reading && channel?.description && (
				<p className="px-4 py-2 text-sm text-basalt-muted-foreground">{channel.description}</p>
			)}
			{state.error && !editing && !deleting && (
				<p role="alert" className="px-3 py-2 text-sm text-basalt-danger">
					{state.error}
				</p>
			)}

			<div
				className="channel-panes"
				data-reading={reading}
				data-has-links={hasLinks && !stackedLinks}
			>
				<PaneSurface isMobile={isMobile} className="channel-list-column">
					<ChannelListPane
						channelId={channelId}
						articleId={articleId}
						filterQuery={filterQuery}
						hasUnread={Boolean(channel?.hasUnread)}
						matchingList={matchingList}
						listLoading={listLoading}
						catalogLoading={state.catalogLoading}
						controlsDisabled={editing || deleting || state.busy}
						items={state.items}
						nextCursor={state.nextCursor}
						error={state.error}
						listRef={list}
						selectedButtonRef={selectedButton}
						onMarkAllRead={handleMarkAllRead}
						onRefreshReports={handleRefreshReports}
						onApplyFilter={handleApplyFilter}
						onSelectArticle={select}
						onRetryReports={handleRetryReports}
						onLoadMore={handleLoadMore}
					/>
				</PaneSurface>
				<PaneSurface isMobile={isMobile} className="channel-reading-panel">
					<ChannelReaderPane
						article={article}
						articleId={articleId}
						articleLoading={state.articleLoading}
						listLoading={listLoading}
						emptyList={emptyList}
						filterQuery={filterQuery}
						error={state.error}
						preferences={preferences}
						documentRef={documentRef}
						stackedLinksPanel={stackedLinks ? linksPanel : null}
						onRetryReport={handleRetryReport}
					/>
				</PaneSurface>
				{!stackedLinks && linksPanel}
			</div>
			{article && (
				<>
					<Dialog
						open={editing}
						onOpenChange={(open) => {
							if (!state.busy) setEditing(open);
						}}
					>
						<DialogContent
							size="xl"
							disablePointerDismissal
							aria-describedby={undefined}
							onCloseAutoFocus={(event) => {
								event.preventDefault();
								(isMobile ? moreButton : editButton).current?.focus({ preventScroll: true });
							}}
						>
							<DialogHeader>
								<DialogTitle>Edit article</DialogTitle>
							</DialogHeader>
							{state.error && (
								<Banner role="alert" tone="danger" size="sm" description={state.error} />
							)}
							<ArticleEditor
								key={article.id}
								article={article}
								busy={state.busy}
								onCancel={() => setEditing(false)}
								onSave={async (input) => {
									if (await vm.editArticle(channelId, articleId, input)) {
										setEditing(false);
										const refreshed = vm.getState();
										if (
											filterQuery &&
											!refreshed.error &&
											!refreshed.items.some((item) => item.id === articleId)
										) {
											setMobileList(true);
											void navigate(articlePath(channelId, 0, filterQuery), { replace: true });
											requestAnimationFrame(() => list.current?.focus({ preventScroll: true }));
										}
									}
								}}
							/>
						</DialogContent>
					</Dialog>
					<ConfirmDialog
						open={deleting}
						onOpenChange={setDeleting}
						onCloseAutoFocus={(event) => {
							event.preventDefault();
							(isMobile ? moreButton : deleteButton).current?.focus({ preventScroll: true });
						}}
						title="Delete article?"
						description={
							<>
								<span>
									Delete “{article.title}”? This permanently removes the article. Its producer can
									submit it again.
								</span>
								{state.error && (
									<span role="alert" className="mt-2 block text-basalt-danger">
										{state.error}
									</span>
								)}
							</>
						}
						confirmLabel="Delete article"
						variant="destructive"
						loading={state.busy}
						onConfirm={async () => {
							const sourceUrl = window.location.href;
							if (
								(await vm.removeArticle(channelId, articleId)) &&
								window.location.href === sourceUrl
							) {
								setDeleting(false);
								void navigate(articlePath(channelId, 0, filterQuery), { replace: true });
							}
						}}
					/>
				</>
			)}
		</section>
	);
}
