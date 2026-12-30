import { lazy, Suspense } from "react";
import { BrowserRouter, Navigate, Outlet, Route, Routes, useLocation } from "react-router";

import { AppProviders } from "@/components/app-providers";
import { ChannelsProvider } from "@/components/channels-context";
import { CreateDialogsProvider } from "@/components/dialogs/create-dialogs-context";
import { AppShell } from "@/components/layout/app-shell";
import { RouteErrorBoundary, RouteLoadingFallback } from "@/components/route-error-boundary";
import { SessionGate } from "@/components/session-gate";
import { TagsProvider } from "@/components/tags-context";

const DashboardPage = lazy(() =>
	import("@/views/dashboard-page").then((m) => ({ default: m.DashboardPage })),
);
const WatchlistsPage = lazy(() =>
	import("@/views/watchlists-page").then((m) => ({ default: m.WatchlistsPage })),
);
const WatchlistDetailPage = lazy(() =>
	import("@/views/watchlist-detail-page").then((m) => ({ default: m.WatchlistDetailPage })),
);
const ChannelsManagePage = lazy(() =>
	import("@/views/channels-manage-page").then((m) => ({ default: m.ChannelsManagePage })),
);
const ChannelSettingsPage = lazy(() =>
	import("@/views/channel-settings-page").then((m) => ({ default: m.ChannelSettingsPage })),
);
const ChannelsPage = lazy(() =>
	import("@/views/channels-page").then((m) => ({ default: m.ChannelsPage })),
);
const GroupsPage = lazy(() =>
	import("@/views/groups-page").then((m) => ({ default: m.GroupsPage })),
);
const IntegrationsZhetoPage = lazy(() =>
	import("@/views/integrations-zheto-page").then((m) => ({ default: m.IntegrationsZhetoPage })),
);
const TagsPage = lazy(() => import("@/views/tags-page").then((m) => ({ default: m.TagsPage })));
const TokensPage = lazy(() =>
	import("@/views/tokens-page").then((m) => ({ default: m.TokensPage })),
);
const SettingsPage = lazy(() =>
	import("@/views/settings-page").then((m) => ({ default: m.SettingsPage })),
);

function ShellLayout() {
	const location = useLocation();
	return (
		<SessionGate>
			<TagsProvider>
				<ChannelsProvider>
					<CreateDialogsProvider>
						<AppShell>
							<RouteErrorBoundary resetKey={`${location.pathname}${location.search}`}>
								<Suspense fallback={<RouteLoadingFallback />}>
									<Outlet />
								</Suspense>
							</RouteErrorBoundary>
						</AppShell>
					</CreateDialogsProvider>
				</ChannelsProvider>
			</TagsProvider>
		</SessionGate>
	);
}

export function App() {
	return (
		<AppProviders>
			<BrowserRouter>
				<Routes>
					<Route element={<ShellLayout />}>
						<Route path="/" element={<DashboardPage />} />
						<Route path="/watchlist" element={<WatchlistsPage />} />
						<Route path="/watchlist/:id" element={<WatchlistDetailPage />} />
						<Route path="/watchlist/:id/items/:itemId" element={<WatchlistDetailPage />} />
						<Route path="/channels" element={<ChannelsManagePage />} />
						<Route path="/channels/:channelId/settings" element={<ChannelSettingsPage />} />
						<Route path="/channels/:channelId" element={<ChannelsPage />} />
						<Route path="/channels/:channelId/articles/:articleId" element={<ChannelsPage />} />
						<Route path="/groups" element={<GroupsPage />} />
						<Route path="/integrations/zheto" element={<IntegrationsZhetoPage />} />
						<Route path="/tags" element={<TagsPage />} />
						<Route path="/tokens" element={<TokensPage />} />
						<Route path="/settings" element={<SettingsPage />} />
					</Route>
					<Route path="*" element={<Navigate to="/" replace />} />
				</Routes>
			</BrowserRouter>
		</AppProviders>
	);
}
