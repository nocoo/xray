import {
	Avatar,
	AvatarFallback,
	AvatarImage,
	Sidebar as BasaltSidebar,
	SidebarBrand,
	SidebarFooter,
	SidebarGroup,
	SidebarHeader,
	SidebarIconItem,
	SidebarItem,
	SidebarNav,
	SidebarToggle,
	SidebarUser,
	Tooltip,
	TooltipContent,
	TooltipTrigger,
} from "@nocoo/basalt";
import { useSidebar } from "@nocoo/basalt/components/sidebar";
import { Plus } from "@nocoo/basalt/icons";
import { XRAY_VERSION } from "@xray/shared";
import { useCallback, useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router";

import { fetchGroups, type Group } from "@/api/groups";
import { fetchWatchlists, type Watchlist } from "@/api/watchlists";
import { useChannels } from "@/components/channels-context";
import { useCreateDialogs } from "@/components/dialogs/create-dialogs-context";
import { UnreadDot } from "@/components/unread-dot";
import { useAuthUser } from "@/hooks/me-context";
import { cn, getAvatarColor } from "@/lib/utils";
import { resolveIcon } from "@/lib/watchlist-icons";
import { useVm } from "@/viewmodels/use-vm";

import { getV2NavGroups, isActivePath, type UiNavItem } from "./nav-config";

function useSidebarUser() {
	const user = useAuthUser();
	const name = user.name?.trim() || user.email.split("@")[0] || "User";
	const email = user.email;
	const initial = (name[0] ?? email[0] ?? "?").toUpperCase();
	return { name, email, initial, image: user.image };
}

function useSidebarWatchlists(listVersion: number) {
	const [watchlists, setWatchlists] = useState<Pick<Watchlist, "id" | "name" | "icon">[]>([]);
	const refresh = useCallback(async () => {
		try {
			const data = await fetchWatchlists();
			setWatchlists(data.map((w) => ({ id: w.id, name: w.name, icon: w.icon })));
		} catch {
			/* sidebar must not break app */
		}
	}, []);
	useEffect(() => {
		void listVersion;
		void refresh();
	}, [refresh, listVersion]);
	return { watchlists };
}

function useSidebarGroups(listVersion: number) {
	const [groups, setGroups] = useState<Pick<Group, "id" | "name" | "icon">[]>([]);
	const refresh = useCallback(async () => {
		try {
			const data = await fetchGroups();
			setGroups(data.map((g) => ({ id: g.id, name: g.name, icon: g.icon })));
		} catch {
			/* sidebar must not break app */
		}
	}, []);
	useEffect(() => {
		void listVersion;
		void refresh();
	}, [refresh, listVersion]);
	return { groups };
}

function EntityNavItem({
	href,
	name,
	icon,
	pathname,
	search = "",
	unread = false,
}: {
	href: string;
	name: string;
	icon: string;
	pathname: string;
	search?: string;
	unread?: boolean;
}) {
	const Icon = resolveIcon(icon);
	const active = href.includes("?")
		? `${pathname}${search}` === href ||
			(pathname === href.split("?")[0] && search.includes(href.split("?")[1] ?? ""))
		: isActivePath(pathname, href);
	return (
		<SidebarItem href={href} active={active} data-nav-label={name}>
			<div
				className={cn(
					"flex h-5 w-5 shrink-0 items-center justify-center rounded",
					getAvatarColor(name),
				)}
			>
				<Icon className="h-3 w-3 text-white" strokeWidth={2} />
			</div>
			<span className="flex-1 truncate text-left">{name}</span>
			{unread && <UnreadDot />}
		</SidebarItem>
	);
}

function NewEntityItem({ label, onClick }: { label: string; onClick: () => void }) {
	return (
		<SidebarItem onClick={onClick} className="text-basalt-muted-foreground/70">
			<div className="flex h-5 w-5 shrink-0 items-center justify-center rounded border border-dashed border-basalt-muted-foreground/30">
				<Plus className="h-3 w-3" strokeWidth={2} />
			</div>
			<span className="flex-1 text-left">{label}</span>
		</SidebarItem>
	);
}

export function Sidebar({
	inDrawer = false,
	onDismiss,
}: {
	inDrawer?: boolean;
	onDismiss?: () => void;
}) {
	const { collapsed } = useSidebar();
	const { pathname, search } = useLocation();
	const channelsVm = useChannels();
	const { channels } = useVm(channelsVm);
	const navigate = useNavigate();
	const user = useSidebarUser();
	const { openCreateWatchlist, openCreateGroup, listVersion } = useCreateDialogs();
	const { watchlists } = useSidebarWatchlists(listVersion);
	const { groups: entityGroups } = useSidebarGroups(listVersion);
	const navGroups = getV2NavGroups();
	const flatItems = navGroups.flatMap((g) => (g.dynamic === "channels" ? [] : g.items));

	const avatar = (
		<Avatar>
			{user.image ? <AvatarImage src={user.image} alt={user.name} /> : null}
			<AvatarFallback className={cn("text-white", getAvatarColor(user.name))}>
				{user.initial}
			</AvatarFallback>
		</Avatar>
	);

	return (
		<BasaltSidebar resizable={!inDrawer} aria-label="Main navigation" data-testid="app-sidebar">
			<SidebarHeader>
				<SidebarBrand
					logo={<img src="/logo-24.png" alt="X-Ray" />}
					name="X-Ray"
					version={`v${XRAY_VERSION}`}
					action={
						<SidebarToggle
							mode={inDrawer ? "dismiss" : "toggle"}
							onDismiss={onDismiss}
							dismissLabel="Collapse sidebar"
						/>
					}
				/>
			</SidebarHeader>

			{collapsed && !inDrawer && (
				<div className="flex justify-center pb-1">
					<SidebarToggle mode="toggle" />
				</div>
			)}

			{collapsed && !inDrawer ? (
				<SidebarNav className="items-center gap-1 pt-1">
					{flatItems.map((item: UiNavItem) => {
						const hasChannelUnread =
							item.href === "/channels" && channels.some((channel) => channel.hasUnread);
						if (!hasChannelUnread) {
							return (
								<SidebarItem
									key={item.href}
									href={item.href}
									active={isActivePath(pathname, item.href)}
									icon={<item.icon aria-hidden="true" strokeWidth={1.5} />}
									label={item.label}
									data-nav-label={item.label}
								/>
							);
						}
						return (
							<Tooltip key={item.href} delayDuration={0}>
								<TooltipTrigger asChild>
									<SidebarIconItem
										href={item.href}
										active={isActivePath(pathname, item.href)}
										aria-label={item.label}
										data-nav-label={item.label}
									>
										<item.icon aria-hidden="true" strokeWidth={1.5} />
										<span className="absolute right-1 top-1">
											<UnreadDot />
										</span>
									</SidebarIconItem>
								</TooltipTrigger>
								<TooltipContent side="right" sideOffset={8}>
									{item.label}
								</TooltipContent>
							</Tooltip>
						);
					})}
				</SidebarNav>
			) : (
				<SidebarNav className="pt-1" data-testid="sidebar-nav">
					{navGroups.map((group) => {
						if (group.dynamic === "watchlists") {
							return (
								<SidebarGroup key={group.label} label={group.label} defaultOpen={group.defaultOpen}>
									{watchlists.map((wl) => (
										<EntityNavItem
											key={wl.id}
											href={`/watchlist/${wl.id}`}
											name={wl.name}
											icon={wl.icon}
											pathname={pathname}
										/>
									))}
									<NewEntityItem label="New watchlist" onClick={openCreateWatchlist} />
								</SidebarGroup>
							);
						}
						if (group.dynamic === "channels") {
							return (
								<SidebarGroup key={group.label} label={group.label} defaultOpen={group.defaultOpen}>
									{channels.map((channel) => (
										<EntityNavItem
											key={channel.id}
											href={`/channels/${channel.id}`}
											name={channel.name}
											unread={channel.hasUnread}
											icon="radio"
											pathname={pathname}
										/>
									))}
									<NewEntityItem
										label="New channel"
										onClick={() => void navigate("/channels?new=1")}
									/>
								</SidebarGroup>
							);
						}
						if (group.dynamic === "groups") {
							return (
								<SidebarGroup key={group.label} label={group.label} defaultOpen={group.defaultOpen}>
									{entityGroups.map((g) => (
										<EntityNavItem
											key={g.id}
											href={`/groups?id=${g.id}`}
											name={g.name}
											icon={g.icon}
											pathname={pathname}
											search={search}
										/>
									))}
									<NewEntityItem label="New group" onClick={openCreateGroup} />
								</SidebarGroup>
							);
						}
						return (
							<SidebarGroup key={group.label} label={group.label} defaultOpen={group.defaultOpen}>
								{group.items.map((item) => (
									<SidebarItem
										key={item.href}
										href={item.href}
										active={isActivePath(pathname, item.href)}
										icon={<item.icon aria-hidden="true" strokeWidth={1.5} />}
										label={item.label}
										data-nav-label={item.label}
									/>
								))}
							</SidebarGroup>
						);
					})}
				</SidebarNav>
			)}

			<SidebarFooter>
				<SidebarUser name={user.name} email={user.email} avatar={avatar} />
			</SidebarFooter>
		</BasaltSidebar>
	);
}
