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
} from "@nocoo/basalt/icons";
import type { TokenKind } from "@xray/shared";
import { useCallback, useMemo, useState } from "react";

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
		kind: "query",
		label: "Query",
		title: "Read-only query",
		emptyDescription: "Create a query token to read authorized watchlists and channels.",
		icon: ScanSearch,
		tone: "text-basalt-tag-teal-foreground",
		labelTone: "green" as const,
	},
	{
		kind: "watchlist",
		label: "Watchlist",
		title: "Watchlist ingestion",
		emptyDescription: "Create a watchlist token to ingest posts and manage members.",
		icon: Eye,
		tone: "text-basalt-tag-blue-foreground",
		labelTone: "blue" as const,
	},
	{
		kind: "channel",
		label: "Channel",
		title: "Channel publishing",
		emptyDescription: "Create a channel token to publish and manage reports.",
		icon: Radio,
		tone: "text-basalt-tag-rose-foreground",
		labelTone: "rose" as const,
	},
] satisfies {
	kind: TokenKind;
	label: string;
	title: string;
	emptyDescription: string;
	icon: typeof Eye;
	tone: string;
	labelTone: "blue" | "green" | "rose";
}[];

export function TokensPage() {
	usePageBreadcrumbs([{ label: "Tokens" }]);
	const vm = useMemo(() => createTokensVm(tokensApi), []);
	const tagsVm = useTags();
	const channelsVm = useChannels();
	const state = useVm(vm);
	const [query, setQuery] = useState("");
	const refreshChannels = useCallback(() => {
		void channelsVm.loadChannels();
	}, [channelsVm]);
	const mgmt = useTokenManagement(vm, refreshChannels);
	const sources = new Map([
		...state.watchlists.map((source) => [`watchlist:${source.id}`, source.name] as const),
		...state.channels.map((source) => [`channel:${source.id}`, source.name] as const),
	]);
	return (
		<div className="min-w-0 space-y-basalt-layout-lg">
			<PageHeader
				title={
					<SectionLabel icon={KeyRound} tone="amber">
						Tokens
					</SectionLabel>
				}
				description="Credentials for queries, ingestion, and publishing."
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
							disabled={state.busy || state.loading}
							onClick={mgmt.openCreate}
						>
							<Plus className="size-basalt-icon" aria-hidden="true" strokeWidth={1.5} />
							Create token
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
								placeholder="Search name, prefix, channel, or tag"
								value={query}
								onChange={(event) => setQuery(event.target.value)}
							/>
						</InputGroup>
						<Badge className="tabular-nums">{state.tokens.length} active tokens</Badge>
					</div>
				}
			/>
			<StatsRow
				columns={3}
				gridClassName="grid-cols-3"
				loading={state.loading && !state.tokens.length}
				items={sections.map((section) => ({
					label: section.label,
					value: state.tokens.filter((token) => token.kind === section.kind).length,
					icon: section.icon,
					iconColor: `hidden xl:block ${section.tone}`,
				}))}
			/>
			{state.error && !mgmt.hasActiveDialog && (
				<Banner role="alert" tone="danger" size="sm" description={state.error} />
			)}
			{sections.map((section) => {
				const filtered = filterTokens(state.tokens, query, section.kind);
				const guide = tokenAgentGuide(section.kind, ingestBase());
				return (
					<section key={section.kind} aria-label={`${section.label} token management`}>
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
										<Badge className="tabular-nums">{filtered.length}</Badge>
									</div>
									<div className="flex flex-wrap items-center gap-2">
										<CollapsibleTrigger asChild>
											<Button
												variant="ghost"
												size="sm"
												aria-label={`View ${section.kind} agent guide`}
												className="max-sm:min-h-basalt-touch"
											>
												<BookOpen strokeWidth={1.5} aria-hidden="true" />
												Guide
											</Button>
										</CollapsibleTrigger>
										<CopyTextButton
											text={guide}
											label="Copy"
											ariaLabel={`Copy ${section.kind} agent guide`}
											className="max-sm:min-h-basalt-touch"
										/>
									</div>
								</LayerCard.Header>
								<CollapsibleContent unstyled>
									<LayerCard.Well className="border-b border-basalt-border">
										<pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words font-mono text-basalt-sm text-basalt-muted-foreground">
											{guide}
										</pre>
									</LayerCard.Well>
								</CollapsibleContent>
								{filtered.length || (state.loading && !state.tokens.length) ? (
									<TokensTable
										kind={section.kind}
										sources={sources}
										tokens={filtered}
										loading={state.loading && !state.tokens.length}
										busy={state.busy}
										tagsVm={tagsVm}
										onTags={(id, tags) => vm.setTags(id, tags)}
										onRename={mgmt.openEdit}
										onRevoke={mgmt.openRevoke}
									/>
								) : (
									<Empty
										size="sm"
										icon={<section.icon aria-hidden="true" strokeWidth={1.5} />}
										title={
											state.error
												? "Tokens unavailable"
												: query.trim()
													? "No matching tokens"
													: `No ${section.kind} tokens`
										}
										description={
											state.error
												? "Refresh to try again."
												: query.trim()
													? "Try a different search query."
													: section.emptyDescription
										}
									/>
								)}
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
				revokeTitle="Revoke token?"
				revokeDescription={(label) =>
					`Revoke "${label}"? Its agent will lose access immediately. Existing content will remain.`
				}
				onRevoked={refreshChannels}
			/>
		</div>
	);
}
