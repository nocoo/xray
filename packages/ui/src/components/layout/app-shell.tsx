import { ContentIsland, SidebarDrawer, SidebarProvider, ThemeToggle } from "@nocoo/basalt";
import { AppHeader, AppHeaderMenuButton, ProjectLinks } from "@nocoo/basalt/components/app-header";
import {
	AppMain,
	AppShell as BasaltAppShell,
	AppSkipLink,
} from "@nocoo/basalt/components/app-shell";
import { useTheme } from "@nocoo/basalt/providers/theme";
import {
	createContext,
	type ReactNode,
	useCallback,
	useContext,
	useEffect,
	useId,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { matchPath, useLocation } from "react-router";

import { useIsMobile } from "@/hooks/use-mobile";
import { documentTitle, SITE_TITLE } from "@/lib/document-title";

import { BreadcrumbsProvider, useBreadcrumbs } from "./breadcrumbs-context";
import { EnvironmentSwitch } from "./environment-switch";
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
	const [mobileOpen, setMobileOpen] = useState(false);
	const menuButtonRef = useRef<HTMLButtonElement>(null);
	const mobileNavId = useId();
	const { pathname, search } = useLocation();
	const channelRoute = Boolean(
		matchPath("/channels/:channelId", pathname) ||
		matchPath("/channels/:channelId/articles/:articleId", pathname),
	);
	const readerRoute = channelRoute || Boolean(matchPath("/watchlist/:id/items/:itemId", pathname));
	const immersive = readerRoute && isMobile;
	const openNavigation = useCallback(() => setMobileOpen(true), []);
	const { breadcrumbs } = useBreadcrumbs();
	const { theme } = useTheme();
	const chrome = headerChrome(pathname, breadcrumbs);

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

	useEffect(() => {
		setMobileOpen(false);
	}, [pathname, search]);

	return (
		<NavigationContext.Provider value={openNavigation}>
			<BasaltAppShell>
				<AppSkipLink>Skip to main content</AppSkipLink>
				<div className="hidden shrink-0 md:flex">
					<SidebarProvider>
						<Sidebar />
					</SidebarProvider>
				</div>
				<SidebarDrawer
					id={mobileNavId}
					open={mobileOpen}
					onOpenChange={setMobileOpen}
					returnFocusRef={menuButtonRef}
					title="Navigation"
				>
					<Sidebar inDrawer onDismiss={() => setMobileOpen(false)} />
				</SidebarDrawer>
				<AppMain>
					{!immersive && (
						<AppHeader
							leading={
								<AppHeaderMenuButton
									ref={menuButtonRef}
									className="md:hidden"
									aria-expanded={mobileOpen}
									aria-controls={mobileNavId}
									label="Open navigation menu"
									onClick={() => setMobileOpen(true)}
								/>
							}
							breadcrumbs={isMobile ? [] : chrome.breadcrumbs}
							title={chrome.title}
							titleAs="span"
							actions={
								<>
									<EnvironmentSwitch />
									{!isMobile && <ProjectLinks github="nocoo/xray" hexly="xray" name="Xray" />}
									<ThemeToggle aria-label={`Toggle theme (now ${theme})`} />
								</>
							}
						/>
					)}
					<ContentIsland
						mobileSurface={readerRoute ? "edge-to-edge" : "inset"}
						className="flex min-w-0 flex-1 flex-col"
					>
						{children}
					</ContentIsland>
				</AppMain>
			</BasaltAppShell>
		</NavigationContext.Provider>
	);
}

export function AppShell({ children }: { children: ReactNode }) {
	return (
		<BreadcrumbsProvider>
			<AppShellInner>{children}</AppShellInner>
		</BreadcrumbsProvider>
	);
}
