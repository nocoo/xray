import { Badge, Button, LayerCard } from "@nocoo/basalt";
import { Banner } from "@nocoo/basalt/components/banner";
import {
	Collapsible,
	CollapsibleContent,
	CollapsibleTrigger,
} from "@nocoo/basalt/components/collapsible";
import { Empty } from "@nocoo/basalt/components/empty";
import { InputGroup } from "@nocoo/basalt/components/input-group";
import { PageHeader } from "@nocoo/basalt/components/page-header";
import {
	BookOpen,
	Eye,
	KeyRound,
	Plus,
	Radio,
	RefreshCw,
	ScanSearch,
	Search,
	ShieldCheck,
	X,
} from "@nocoo/basalt/icons";
import type { TokenGroup } from "@xray/shared";
import { useCallback, useMemo, useState } from "react";
import { useSearchParams } from "react-router";

import * as tokensApi from "@/api/tokens";
import { ActionTooltip } from "@/components/action-tooltip";
import { useChannels } from "@/components/channels-context";
import { CopyTextButton } from "@/components/copy-text-button";
import { usePageBreadcrumbs } from "@/components/layout/breadcrumbs-context";
import { SectionLabel } from "@/components/section-label";
import { StatsRow } from "@/components/stats-row";
import { useTags } from "@/components/tags-context";
import { TokenManagementDialogs, useTokenManagement } from "@/components/token-management-dialogs";
import { TokensTable } from "@/components/tokens-table";
import { ingestBase } from "@/lib/environment";
import { tokenAgentGuide } from "@/lib/token-agent-guide";
import { cn } from "@/lib/utils";
import { createTokensVm, filterTokens } from "@/viewmodels/tokens-vm";
import { useVm } from "@/viewmodels/use-vm";

const sections = [
	{
		group: "query",
		label: "Query",
		title: "Query",
		emptyDescription: "Create a query token to read authorized watchlists and channels.",
		icon: ScanSearch,
		tone: "text-basalt-tag-teal-foreground",
		labelTone: "green" as const,
	},
	{
		group: "watchlist",
		label: "Watchlist",
		title: "Watchlist ingestion",
		emptyDescription: "Create a watchlist token to ingest posts and manage members.",
		icon: Eye,
		tone: "text-basalt-tag-blue-foreground",
		labelTone: "blue" as const,
	},
	{
		group: "channel",
		label: "Channel",
		title: "Channel publishing",
		emptyDescription: "Create a channel token to publish and manage reports.",
		icon: Radio,
		tone: "text-basalt-tag-rose-foreground",
		labelTone: "rose" as const,
	},
	{
		group: "admin",
		label: "Site Admin",
		title: "Site Admin",
		emptyDescription:
			"Create a site admin token to manage watchlists, channels, groups, tags, and settings.",
		icon: ShieldCheck,
		tone: "text-basalt-tag-amber-foreground",
		labelTone: "amber" as const,
	},
] satisfies {
	group: TokenGroup;
	label: string;
	title: string;
	emptyDescription: string;
	icon: typeof Eye;
	tone: string;
	labelTone: "blue" | "green" | "rose" | "amber";
}[];

export function TokensPage() {
	usePageBreadcrumbs([{ label: "Tokens" }]);
	const vm = useMemo(() => createTokensVm(tokensApi), []);
	const tagsVm = useTags();
	const channelsVm = useChannels();
	const state = useVm(vm);
	const [query, setQuery] = useState("");
	const [searchParams, setSearchParams] = useSearchParams();
	const rawChannelId = searchParams.get("channelId");
	const channelIdFilter =
		rawChannelId && /^[1-9]\d*$/.test(rawChannelId) ? Number(rawChannelId) : null;

	const refreshChannels = useCallback(() => {
		void channelsVm.loadChannels();
	}, [channelsVm]);
	const mgmt = useTokenManagement(vm, refreshChannels);

	const channelNames = useMemo(
		() => new Map(state.channels.map((source) => [source.id, source.name] as const)),
		[state.channels],
	);
	const sources = useMemo(
		() =>
			new Map([
				...state.watchlists.map((source) => [`watchlist:${source.id}`, source.name] as const),
				...state.channels.map((source) => [`channel:${source.id}`, source.name] as const),
			]),
		[state.watchlists, state.channels],
	);
	const filteredChannelName =
		channelIdFilter !== null
			? (channelNames.get(channelIdFilter) ?? `Channel #${channelIdFilter}`)
			: null;
	const clearChannelFilter = () => {
		const next = new URLSearchParams(searchParams);
		next.delete("channelId");
		setSearchParams(next, { replace: true });
	};

	const visibleTokens = filterTokens(state.tokens, query, "all", channelIdFilter, channelNames);

	return (
		<div className="min-w-0 space-y-basalt-layout-lg">
			<PageHeader
				title={
					<SectionLabel icon={KeyRound} tone="amber">
						Tokens
					</SectionLabel>
				}
				description="Unified API tokens for queries, ingestion, publishing, and site administration."
				actions={
					<>
						<ActionTooltip label="Refresh">
							<Button
								variant="ghost"
								size="icon"
								disabled={state.loading || state.busy}
								onClick={() => {
									void vm.load();
									void tagsVm.load();
								}}
								aria-label="Refresh"
							>
								<RefreshCw
									className={cn(
										"size-basalt-icon",
										state.loading && "animate-spin motion-reduce:animate-none",
									)}
									aria-hidden="true"
									strokeWidth={1.5}
								/>
							</Button>
						</ActionTooltip>
						<Button
							ref={mgmt.createButton}
							className="shrink-0 whitespace-nowrap"
							disabled={state.busy || state.loading}
							onClick={mgmt.openCreate}
						>
							<Plus className="size-basalt-icon" aria-hidden="true" strokeWidth={1.5} />
							{filteredChannelName ? `Create token for ${filteredChannelName}` : "Create token"}
						</Button>
					</>
				}
				filters={
					<div className="flex w-full flex-wrap items-center gap-basalt-layout">
						<InputGroup className="w-full sm:max-w-md">
							<InputGroup.Addon>
								<Search aria-hidden="true" strokeWidth={1.5} />
							</InputGroup.Addon>
							<InputGroup.Input
								aria-label="Search tokens"
								placeholder="Search name, prefix, scope, channel, or tag"
								value={query}
								onChange={(event) => setQuery(event.target.value)}
							/>
						</InputGroup>
						<Badge className="tabular-nums">{visibleTokens.length} active tokens</Badge>
						{filteredChannelName && (
							<div
								data-testid="channel-token-filter"
								className="inline-flex items-center gap-1.5 rounded-basalt-md border border-basalt-border bg-basalt-muted/60 px-2.5 py-1 text-xs font-medium text-basalt-foreground"
							>
								<Radio className="size-3.5 text-basalt-tag-rose-foreground" aria-hidden="true" />
								<span>Channel: {filteredChannelName}</span>
								<button
									type="button"
									onClick={clearChannelFilter}
									aria-label="Clear channel filter"
									className="rounded-basalt-xs p-0.5 text-basalt-muted-foreground hover:bg-basalt-hover hover:text-basalt-foreground"
								>
									<X className="size-3.5" aria-hidden="true" />
								</button>
							</div>
						)}
					</div>
				}
			/>
			<StatsRow
				columns={4}
				gridClassName="grid-cols-2 sm:grid-cols-4"
				loading={state.loading && !state.tokens.length}
				items={sections.map((section) => ({
					label: section.label,
					value: filterTokens(state.tokens, "", section.group, channelIdFilter, channelNames)
						.length,
					icon: section.icon,
					iconColor: `hidden xl:block ${section.tone}`,
				}))}
			/>
			{state.error && !mgmt.hasActiveDialog && (
				<Banner role="alert" tone="danger" size="sm" description={state.error} />
			)}
			{sections.map((section) => {
				const filtered = filterTokens(
					state.tokens,
					query,
					section.group,
					channelIdFilter,
					channelNames,
				);
				const guide = tokenAgentGuide(section.group, ingestBase());
				return (
					<section key={section.group} aria-label={`${section.label} token management`}>
						<Collapsible>
							<LayerCard padding="none">
								<LayerCard.Header divided className="flex-wrap">
									<div className="flex min-w-0 items-center gap-2">
										<LayerCard.Title asChild>
											<h2>
												<SectionLabel icon={section.icon} tone={section.labelTone}>
													{section.title}
												</SectionLabel>
											</h2>
										</LayerCard.Title>
										<Badge className="shrink-0 tabular-nums">{filtered.length}</Badge>
									</div>
									<div className="flex flex-wrap items-center gap-2">
										<CollapsibleTrigger asChild>
											<Button
												variant="ghost"
												size="sm"
												aria-label={`View ${section.group} agent guide`}
												className="shrink-0 whitespace-nowrap max-sm:min-h-basalt-touch"
											>
												<BookOpen strokeWidth={1.5} aria-hidden="true" />
												Guide
											</Button>
										</CollapsibleTrigger>
										<CopyTextButton
											text={guide}
											label="Copy"
											ariaLabel={`Copy ${section.group} agent guide`}
											className="max-sm:min-h-basalt-touch"
										/>
									</div>
								</LayerCard.Header>
								<CollapsibleContent unstyled>
									<div className="border-b border-basalt-border bg-basalt-muted/40 px-basalt-panel-x py-basalt-panel-y">
										<pre className="overflow-x-auto whitespace-pre-wrap font-mono text-xs leading-relaxed text-basalt-muted-foreground">
											{guide}
										</pre>
									</div>
								</CollapsibleContent>
								<TokensTable
									group={section.group}
									sources={sources}
									tokens={filtered}
									loading={state.loading && !state.tokens.length}
									busy={state.busy}
									tagsVm={tagsVm}
									empty={
										<Empty
											size="sm"
											icon={<section.icon aria-hidden="true" strokeWidth={1.5} />}
											title={`No ${section.label.toLowerCase()} tokens`}
											description={
												query || filteredChannelName ? undefined : section.emptyDescription
											}
										/>
									}
									onTags={(id, tags) => {
										vm.setTags(id, tags);
										refreshChannels();
									}}
									onRename={mgmt.openEdit}
									onRevoke={mgmt.openRevoke}
								/>
							</LayerCard>
						</Collapsible>
					</section>
				);
			})}
			<TokenManagementDialogs
				vm={vm}
				mgmt={mgmt}
				error={state.error}
				busy={state.busy}
				initialChannelId={channelIdFilter}
				revokeTitle="Revoke token?"
				revokeDescription={(label) =>
					`Revoke “${label}”? Any client or agent using this token will immediately lose access.`
				}
				onRevoked={refreshChannels}
			/>
		</div>
	);
}
