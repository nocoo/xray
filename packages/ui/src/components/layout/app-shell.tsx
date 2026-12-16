import { ContentIsland, SidebarDrawer, SidebarProvider, ThemeToggle } from "@nocoo/basalt";
import { AppHeader, AppHeaderMenuButton, ProjectLinks } from "@nocoo/basalt/components/app-header";
import {
	AppMain,
	AppSkipLink,
	AppShell as BasaltAppShell,
} from "@nocoo/basalt/components/app-shell";
import { useTheme } from "@nocoo/basalt/providers/theme";
import {
	createContext,
	type ReactNode,
	useCallback,
	useContext,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { matchPath, useLocation } from "react-router";
import { useIsMobile } from "@/hooks/use-mobile";
import { documentTitle, SITE_TITLE } from "@/lib/document-title";
import { BreadcrumbsProvider, useBreadcrumbs } from "./breadcrumbs-context";
import { EnvironmentSwitch } from "./environment-switch";
import { PageAsideProvider, usePageAsideHost } from "./page-aside";
import { Sidebar } from "./sidebar";

const NavigationContext = createContext<(() => void) | null>(null);

export function useAppNavigation() {
	const open = useContext(NavigationContext);
	if (!open) throw new Error("AppShell is required");
	return open;
}

function headerChrome(pathname: string, crumbs: { label: string; href?: string }[]) {
	const last = crumbs[crumbs.length - 1];
	const ancestors = crumbs.slice(0, -1);
	const title = last?.label ?? (pathname === "/" ? "Dashboard" : "X-Ray");
	const breadcrumbs = [
		...(pathname === "/" ? [] : [{ href: "/", label: "Home" }]),
		...ancestors.map((item) => ({ label: item.label, href: item.href })),
	];
	return { title, breadcrumbs };
}

function AppShellInner({ children }: { children: ReactNode }) {
	const isMobile = useIsMobile();
	const [collapsed, setCollapsed] = useState(false);
	const [mobileOpen, setMobileOpen] = useState(false);
	const menuButtonRef = useRef<HTMLButtonElement>(null);
	const { pathname, search } = useLocation();
	const channelRoute = Boolean(
		matchPath("/channels/:channelId", pathname) ||
			matchPath("/channels/:channelId/articles/:articleId", pathname),
	);
	const immersive = channelRoute && isMobile;
	const openNavigation = useCallback(() => setMobileOpen(true), []);
	const { breadcrumbs } = useBreadcrumbs();
	const { theme } = useTheme();
	const chrome = headerChrome(pathname, breadcrumbs);
	const { setSlot, open: asideOpen } = usePageAsideHost();

	useEffect(() => {
		document.title = documentTitle(chrome.title);
		return () => {
			document.title = SITE_TITLE;
		};
	}, [chrome.title]);

	useEffect(() => {
		const previous = window.history.scrollRestoration;
		window.history.scrollRestoration = "manual";
		return () => {
			window.history.scrollRestoration = previous;
		};
	}, []);

	useLayoutEffect(() => {
		void pathname;
		void search;
		if (!channelRoute) window.scrollTo({ top: 0, behavior: "instant" });
	}, [channelRoute, search, pathname]);

	// biome-ignore lint/correctness/useExhaustiveDependencies: close drawer on route or search change
	useEffect(() => {
		setMobileOpen(false);
	}, [pathname, search]);

	useEffect(() => {
		if (!isMobile) setMobileOpen(false);
	}, [isMobile]);

	return (
		<NavigationContext.Provider value={openNavigation}>
			<BasaltAppShell layout={channelRoute ? "responsive" : "workspace"}>
				<AppSkipLink>Skip to main content</AppSkipLink>
				{!isMobile ? (
					<SidebarProvider collapsed={collapsed} onCollapsedChange={setCollapsed}>
						<Sidebar />
					</SidebarProvider>
				) : (
					<SidebarDrawer
						open={mobileOpen}
						onOpenChange={setMobileOpen}
						returnFocusRef={menuButtonRef}
						title="Navigation"
					>
						<Sidebar inDrawer onDismiss={() => setMobileOpen(false)} />
					</SidebarDrawer>
				)}
				<AppMain>
					{!immersive && (
						<AppHeader
							leading={
								isMobile ? (
									<AppHeaderMenuButton
										ref={menuButtonRef}
										label="Open navigation menu"
										onClick={() => setMobileOpen(true)}
									/>
								) : null
							}
							breadcrumbs={isMobile ? [] : chrome.breadcrumbs}
							title={chrome.title}
							actions={
								<>
									<EnvironmentSwitch />
									{!isMobile && <ProjectLinks github="nocoo/xray" hexly="xray" name="Xray" />}
									<ThemeToggle aria-label={`Toggle theme (now ${theme})`} />
								</>
							}
						/>
					)}
					<div
						className={
							channelRoute
								? "flex min-h-0 min-w-0 flex-1 flex-col md:flex-row md:px-basalt-layout-sm md:pb-basalt-layout-sm"
								: asideOpen
									? "flex min-h-0 flex-1 gap-basalt-content-gap px-basalt-space-lg pb-basalt-space-lg md:gap-basalt-layout-sm md:px-basalt-layout-sm md:pb-basalt-layout-sm"
									: "flex min-h-0 flex-1 px-basalt-space-lg pb-basalt-space-lg md:px-basalt-layout-sm md:pb-basalt-layout-sm"
						}
					>
						<ContentIsland
							mobileSurface={channelRoute ? "edge-to-edge" : "inset"}
							className="flex min-w-0 flex-1 flex-col"
						>
							{children}
						</ContentIsland>
						{!channelRoute && (
							<div
								ref={(el) => {
									setSlot(el);
								}}
								className="flex h-full min-h-0 shrink-0"
							/>
						)}
					</div>
				</AppMain>
			</BasaltAppShell>
		</NavigationContext.Provider>
	);
}

export function AppShell({ children }: { children: ReactNode }) {
	return (
		<BreadcrumbsProvider>
			<PageAsideProvider>
				<AppShellInner>{children}</AppShellInner>
			</PageAsideProvider>
		</BreadcrumbsProvider>
	);
}
