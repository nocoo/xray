import { Button } from "@nocoo/basalt";
import {
	Collapsible,
	CollapsibleContent,
	CollapsibleTrigger,
} from "@nocoo/basalt/components/collapsible";
import { DataTable, type DataTableColumn } from "@nocoo/basalt/components/data-table";
import { TagBadge } from "@nocoo/basalt/components/tag-badge";
import {
	Activity,
	ArrowUpRight,
	ChevronDown,
	Clock3,
	Eye,
	KeyRound,
	Pencil,
	Radio,
	ScanSearch,
	ShieldCheck,
	Tags,
	Trash2,
} from "@nocoo/basalt/icons";
import {
	hasAdminScope,
	hasChannelScope,
	hasWriteScope,
	type ManagedToken,
	resolveSingleChannelId,
	type Tag,
	type TokenGroup,
} from "@xray/shared";
import type { MouseEvent } from "react";
import { Link } from "react-router";

import type { TagsVm } from "@/viewmodels/tags-vm";

import { InlineAction } from "./inline-action";
import { RelativeTimestamp } from "./relative-timestamp";
import { TagAssignment } from "./tag-assignment";

function describeResourceScope(token: ManagedToken, sources: Map<string, string>): string {
	const parts: string[] = [];
	const { watchlists, channels } = token.resourceScope;
	if (watchlists === "all") parts.push("All watchlists");
	else if (watchlists.length > 0) {
		parts.push(
			watchlists.map((id) => sources.get(`watchlist:${id}`) ?? `Watchlist #${id}`).join(", "),
		);
	}
	if (channels === "all") parts.push("All channels");
	else if (channels.length > 0) {
		parts.push(channels.map((id) => sources.get(`channel:${id}`) ?? `Channel #${id}`).join(", "));
	}
	return parts.length > 0 ? parts.join(" · ") : "Workspace administration";
}

function TokenAccess({
	token,
	compact = false,
	sources,
}: {
	token: ManagedToken;
	compact?: boolean;
	sources: Map<string, string>;
}) {
	const singleChannelId =
		Array.isArray(token.resourceScope.watchlists) && token.resourceScope.watchlists.length === 0
			? resolveSingleChannelId(token.resourceScope)
			: null;
	const summary = describeResourceScope(token, sources);
	return (
		<div className="min-w-0 space-y-basalt-space-sm">
			{singleChannelId !== null ? (
				<Link
					to={`/channels/${singleChannelId}/settings`}
					className="flex min-w-0 items-center gap-basalt-space-sm hover:underline"
					title={sources.get(`channel:${singleChannelId}`) ?? undefined}
				>
					<span className="truncate">
						{sources.get(`channel:${singleChannelId}`) ?? `Channel #${singleChannelId}`}
					</span>
					<ArrowUpRight
						className="size-basalt-icon shrink-0 text-basalt-tag-rose-foreground"
						aria-hidden="true"
						strokeWidth={1.5}
					/>
				</Link>
			) : (
				<p className="line-clamp-2 break-words text-basalt-foreground" title={summary}>
					{summary}
				</p>
			)}
			{!compact && (
				<p className="break-words font-mono text-basalt-sm text-basalt-muted-foreground">
					{token.scopes.join(" · ")}
				</p>
			)}
		</div>
	);
}

function TokenActivity({ token }: { token: ManagedToken }) {
	return (
		<div className="space-y-basalt-space-sm text-basalt-sm tabular-nums">
			<div className="flex items-center gap-basalt-space-sm">
				{token.lastUsedAtMs !== null ? (
					<>
						<Activity
							className="size-basalt-icon shrink-0 text-basalt-tag-teal-foreground"
							aria-hidden="true"
							strokeWidth={1.5}
						/>
						<RelativeTimestamp timestamp={token.lastUsedAtMs} />
					</>
				) : (
					<span className="inline-flex items-center gap-basalt-space-sm text-basalt-tag-amber-foreground">
						<Clock3 className="size-basalt-icon" aria-hidden="true" strokeWidth={1.5} /> Never used
					</span>
				)}
			</div>
			<p className="text-basalt-muted-foreground">
				Created <RelativeTimestamp timestamp={token.createdAtMs} />
			</p>
		</div>
	);
}

function colHeader(Icon: typeof KeyRound, toneClass: string, label: string) {
	return (
		<>
			<Icon className={`size-basalt-icon ${toneClass}`} aria-hidden="true" strokeWidth={1.5} />
			{label}
		</>
	);
}

const GROUP_STYLE: Record<
	TokenGroup,
	{ icon: typeof Eye; tone: string; tagColor: "teal" | "blue" | "rose" | "amber"; label: string }
> = {
	query: {
		icon: ScanSearch,
		tone: "bg-basalt-tag-teal text-basalt-tag-teal-foreground",
		tagColor: "teal",
		label: "Read only",
	},
	watchlist: {
		icon: Eye,
		tone: "bg-basalt-tag-blue text-basalt-tag-blue-foreground",
		tagColor: "blue",
		label: "Watchlist",
	},
	channel: {
		icon: Radio,
		tone: "bg-basalt-tag-rose text-basalt-tag-rose-foreground",
		tagColor: "rose",
		label: "Channel",
	},
	admin: {
		icon: ShieldCheck,
		tone: "bg-basalt-tag-amber text-basalt-tag-amber-foreground",
		tagColor: "amber",
		label: "Site Admin",
	},
};

export function TokensTable({
	tokens,
	group,
	sources,
	loading,
	busy,
	tagsVm,
	showAccess = true,
	empty,
	onTags,
	onRename,
	onRevoke,
}: {
	tokens: ManagedToken[];
	group: TokenGroup;
	sources: Map<string, string>;
	loading: boolean;
	busy: boolean;
	tagsVm: TagsVm;
	showAccess?: boolean;
	empty?: React.ReactNode;
	onTags: (id: number, tags: Tag[]) => void;
	onRename: (token: ManagedToken, event: MouseEvent<HTMLButtonElement>) => void;
	onRevoke: (token: ManagedToken, event: MouseEvent<HTMLButtonElement>) => void;
}) {
	const canTag = (token: ManagedToken) => hasChannelScope(token.scopes) || token.tags.length > 0;
	const showTagsColumn = group === "channel" || tokens.some(canTag);
	const assignment = (token: ManagedToken) =>
		canTag(token) ? (
			<TagAssignment
				vm={tagsVm}
				tags={token.tags}
				keyId={token.id}
				label={token.label}
				onChange={(tags) => onTags(token.id, tags)}
			/>
		) : (
			<span className="text-basalt-sm text-basalt-muted-foreground">Not applicable</span>
		);
	const columns: DataTableColumn<ManagedToken>[] = [
		{
			id: "token",
			header: "Token",
			sortable: false,
			wrap: true,
			headerContent: colHeader(KeyRound, "text-basalt-tag-amber-foreground", "Token"),
			cellClassName: "py-basalt-panel-y align-top @min-[36rem]/tokens:align-middle",
			accessor: (token) => {
				const style = GROUP_STYLE[token.group];
				const Icon = style.icon;
				const badgeLabel = hasAdminScope(token.scopes)
					? "Admin"
					: hasWriteScope(token.scopes)
						? "Write"
						: "Read only";
				return (
					<div className="min-w-0 space-y-basalt-content-gap">
						<div className="flex min-w-0 items-center gap-basalt-content-gap">
							<span
								className={`hidden size-8 shrink-0 items-center justify-center rounded-basalt-md @min-[36rem]/tokens:flex ${style.tone}`}
							>
								<Icon className="size-basalt-icon-lg" aria-hidden="true" strokeWidth={1.5} />
							</span>
							<div className="min-w-0 flex-1">
								<p className="truncate font-medium text-basalt-foreground" title={token.label}>
									{token.label}
								</p>
								<div className="mt-basalt-space-sm flex flex-wrap items-center gap-x-basalt-content-gap gap-y-basalt-space-sm">
									<TagBadge name={badgeLabel} color={style.tagColor} size="sm" />
									<code className="text-basalt-sm text-basalt-muted-foreground">
										{token.tokenPrefix}...
									</code>
								</div>
							</div>
						</div>
						{showAccess && (
							<div className="@min-[36rem]/tokens:hidden">
								<TokenAccess token={token} compact sources={sources} />
							</div>
						)}
						{canTag(token) && (
							<div className="hidden @min-[48rem]/tokens:block @min-[60rem]/tokens:hidden">
								{assignment(token)}
							</div>
						)}
						<Collapsible className="@min-[48rem]/tokens:hidden">
							<CollapsibleTrigger asChild>
								<Button
									variant="ghost"
									size="sm"
									className="group -ms-basalt-space-lg text-basalt-muted-foreground max-sm:min-h-basalt-touch"
									aria-label={`Details for ${token.label}`}
								>
									<ChevronDown
										className="transition-transform group-data-[state=open]:rotate-180"
										aria-hidden="true"
										strokeWidth={1.5}
									/>{" "}
									Details
								</Button>
							</CollapsibleTrigger>
							<CollapsibleContent unstyled>
								<div className="space-y-basalt-content-gap pt-basalt-space-sm">
									<p className="break-words font-mono text-basalt-sm text-basalt-muted-foreground @min-[36rem]/tokens:hidden">
										{token.scopes.join(" · ")}
									</p>
									{canTag(token) && assignment(token)}
									<TokenActivity token={token} />
								</div>
							</CollapsibleContent>
						</Collapsible>
					</div>
				);
			},
		},
		{
			id: "access",
			header: "Access",
			sortable: false,
			wrap: true,
			headerContent: colHeader(ShieldCheck, "text-basalt-tag-blue-foreground", "Access"),
			headerClassName: "hidden w-1/3 @min-[36rem]/tokens:table-cell @min-[60rem]/tokens:w-1/4",
			cellClassName: "hidden @min-[36rem]/tokens:table-cell",
			accessor: (token) => <TokenAccess token={token} sources={sources} />,
		},
		{
			id: "tags",
			header: "Tags",
			sortable: false,
			wrap: true,
			headerContent: colHeader(Tags, "text-basalt-tag-rose-foreground", "Tags"),
			headerClassName: "hidden w-1/5 @min-[60rem]/tokens:table-cell",
			cellClassName: "hidden @min-[60rem]/tokens:table-cell",
			accessor: assignment,
		},
		{
			id: "activity",
			header: "Last used",
			sortable: false,
			headerContent: colHeader(Activity, "text-basalt-tag-teal-foreground", "Last used"),
			headerClassName: "hidden w-44 @min-[48rem]/tokens:table-cell",
			cellClassName: "hidden @min-[48rem]/tokens:table-cell",
			accessor: (token) => <TokenActivity token={token} />,
		},
		{
			id: "actions",
			header: "Actions",
			sortable: false,
			textAlign: "end",
			headerClassName: "w-28 sm:w-24",
			cellClassName: "align-top @min-[36rem]/tokens:align-middle",
			accessor: (token) => (
				<div className="flex justify-end gap-basalt-space-sm">
					<InlineAction
						aria-label={`Edit ${token.label}`}
						title="Edit token permissions and scope"
						disabled={busy}
						onClick={(event) => onRename(token, event)}
					>
						<Pencil aria-hidden="true" />
					</InlineAction>
					<InlineAction
						destructive
						aria-label={`Revoke ${token.label}`}
						title="Revoke token"
						disabled={busy}
						onClick={(event) => onRevoke(token, event)}
					>
						<Trash2 aria-hidden="true" />
					</InlineAction>
				</div>
			),
		},
	];
	return (
		<div className="@container/tokens">
			<DataTable
				aria-label={`${GROUP_STYLE[group].label} tokens`}
				loading={loading}
				empty={empty}
				data={tokens}
				columns={columns.filter(
					(column) =>
						(column.id !== "tags" || showTagsColumn) && (column.id !== "access" || showAccess),
				)}
				edge="attached"
				getRowId={(token) => String(token.id)}
				className="table-fixed"
			/>
		</div>
	);
}
