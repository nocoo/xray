import {
	Eye,
	KeyRound,
	LayoutDashboard,
	Link as LinkIcon,
	type LucideIcon,
	Radio,
	Settings,
	Tag,
	Users,
} from "@nocoo/basalt/icons";

export type UiNavItem = {
	href: string;
	label: string;
	icon: LucideIcon;
};

export type UiNavGroup = {
	label: string;
	defaultOpen: boolean;
	dynamic?: "watchlists" | "groups" | "channels";
	items: UiNavItem[];
};

const V2_NAV_GROUPS: readonly UiNavGroup[] = [
	{
		label: "Dashboard",
		defaultOpen: true,
		items: [{ href: "/", label: "Dashboard", icon: LayoutDashboard }],
	},
	{
		label: "Watchlists",
		defaultOpen: true,
		dynamic: "watchlists",
		items: [{ href: "/watchlist", label: "All watchlists", icon: Eye }],
	},
	{
		label: "Groups",
		defaultOpen: true,
		dynamic: "groups",
		items: [{ href: "/groups", label: "All groups", icon: Users }],
	},
	{
		label: "Channels",
		defaultOpen: true,
		dynamic: "channels",
		items: [{ href: "/channels", label: "All channels", icon: Radio }],
	},
	{
		label: "Integrations",
		defaultOpen: true,
		items: [{ href: "/integrations/zheto", label: "zhe.to", icon: LinkIcon }],
	},
	{
		label: "Settings",
		defaultOpen: true,
		items: [
			{ href: "/channels", label: "Channels", icon: Radio },
			{ href: "/tags", label: "Tags", icon: Tag },
			{ href: "/tokens", label: "Tokens", icon: KeyRound },
			{ href: "/settings", label: "Settings", icon: Settings },
		],
	},
];

export function getV2NavGroups(): UiNavGroup[] {
	return [...V2_NAV_GROUPS];
}

export function isActivePath(pathname: string, href: string): boolean {
	if (href === "/") return pathname === "/";
	return pathname === href || pathname.startsWith(`${href}/`);
}
