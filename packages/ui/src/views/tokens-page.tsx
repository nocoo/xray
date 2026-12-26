import { Badge, Button, ConfirmDialog, LayerCard } from "@nocoo/basalt";
import { Banner } from "@nocoo/basalt/components/banner";
import {
	Collapsible,
	CollapsibleContent,
	CollapsibleTrigger,
} from "@nocoo/basalt/components/collapsible";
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
import type { ManagedToken, TokenKind } from "@xray/shared";
import { useEffect, useMemo, useRef, useState } from "react";

import * as tokensApi from "@/api/tokens";
import { ActionTooltip } from "@/components/action-tooltip";
import { useChannels } from "@/components/channels-context";
import { CopyTextButton } from "@/components/copy-text-button";
import { NameDialog } from "@/components/dialogs/name-dialog";
import { usePageBreadcrumbs } from "@/components/layout/breadcrumbs-context";
import { SectionLabel } from "@/components/section-label";
import { StatsRow } from "@/components/stats-row";
import { useTags } from "@/components/tags-context";
import { TokenEditorDialog } from "@/components/token-editor-dialog";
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
		icon: ScanSearch,
		tone: "text-basalt-tag-teal-foreground",
	},
	{
		kind: "watchlist",
		label: "Watchlist",
		title: "Watchlist ingestion",
		icon: Eye,
		tone: "text-basalt-tag-blue-foreground",
	},
	{
		kind: "channel",
		label: "Channel",
		title: "Channel publishing",
		icon: Radio,
		tone: "text-basalt-tag-rose-foreground",
	},
] satisfies {
	kind: TokenKind;
	label: string;
	title: string;
	icon: typeof Eye;
	tone: string;
}[];

export function TokensPage() {
	usePageBreadcrumbs([{ label: "Tokens" }]);
	const vm = useMemo(() => createTokensVm(tokensApi), []);
	const tagsVm = useTags();
	const channelsVm = useChannels();
	const state = useVm(vm);
	const [query, setQuery] = useState("");
	const [creating, setCreating] = useState(false);
	const [editing, setEditing] = useState<ManagedToken | null>(null);
	const [revoking, setRevoking] = useState<ManagedToken | null>(null);
	const createButton = useRef<HTMLButtonElement>(null);
	const actionButton = useRef<HTMLButtonElement | null>(null);
	useEffect(() => {
		void vm.load();
		return () => {
			vm.clearSecret();
		};
	}, [vm]);
	const sources = new Map([
		...state.watchlists.map((source) => [`watchlist:${source.id}`, source.name] as const),
		...state.channels.map((source) => [`channel:${source.id}`, source.name] as const),
	]);
	function restoreFocus() {
		(actionButton.current?.isConnected ? actionButton.current : createButton.current)?.focus();
	}
	function closeEditor() {
		setCreating(false);
		setEditing(null);
		vm.clearSecret();
		vm.setState({ error: null });
		void channelsVm.loadChannels();
	}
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
							ref={createButton}
							disabled={state.busy || state.loading}
							onClick={() => {
								actionButton.current = null;
								vm.setState({ error: null });
								setCreating(true);
							}}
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
			{state.error && !creating && !editing && !revoking && (
				<Banner role="alert" tone="danger" size="sm" description={state.error} />
			)}
			{sections.map((section) => {
				const filtered = filterTokens(state.tokens, query, section.kind);
				const guide = tokenAgentGuide(section.kind, ingestBase());
				return (
					<section key={section.kind} aria-label={`${section.label} token management`}>
						<Collapsible>
							<LayerCard padding="none">
								<LayerCard.Header className="flex flex-wrap items-center justify-between gap-basalt-layout">
									<div className="flex min-w-0 items-center gap-basalt-content-gap">
										<section.icon
											className={`size-basalt-icon-lg shrink-0 ${section.tone}`}
											aria-hidden="true"
											strokeWidth={1.5}
										/>
										<h2 className="text-sm font-medium">{section.title}</h2>
										<Badge className="tabular-nums">{filtered.length}</Badge>
									</div>
									<div className="flex flex-wrap items-center gap-basalt-content-gap">
										<CollapsibleTrigger asChild>
											<Button
												variant="ghost"
												size="sm"
												aria-label={`View ${section.kind} agent guide`}
												className="max-sm:min-h-basalt-touch"
											>
												<BookOpen
													className="size-basalt-icon"
													aria-hidden="true"
													strokeWidth={1.5}
												/>
												Guide
											</Button>
										</CollapsibleTrigger>
										<CopyTextButton
											text={guide}
											label={`Copy ${section.kind} agent guide`}
											className="max-sm:min-h-basalt-touch"
										/>
									</div>
								</LayerCard.Header>
								<CollapsibleContent unstyled>
									<LayerCard.Body>
										<LayerCard.Well>
											<pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words font-mono text-basalt-sm text-basalt-muted-foreground">
												{guide}
											</pre>
										</LayerCard.Well>
									</LayerCard.Body>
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
										onRename={(token, event) => {
											actionButton.current = event.currentTarget;
											vm.setState({ error: null });
											setEditing(token);
										}}
										onRevoke={(token, event) => {
											event.currentTarget.focus();
											actionButton.current = event.currentTarget;
											vm.setState({ error: null });
											setRevoking(token);
										}}
									/>
								) : (
									<LayerCard.Empty
										icon={<section.icon aria-hidden="true" strokeWidth={1.5} />}
										title={
											state.error
												? "Tokens unavailable"
												: query.trim()
													? "No matching tokens"
													: `No ${section.kind} tokens`
										}
									/>
								)}
							</LayerCard>
						</Collapsible>
					</section>
				);
			})}
			{(creating || editing?.kind === "query") && (
				<TokenEditorDialog
					vm={vm}
					editing={editing}
					onClose={closeEditor}
					onRestoreFocus={restoreFocus}
				/>
			)}
			{editing && editing.kind !== "query" && (
				<NameDialog
					key={editing.id}
					title="Rename token"
					description="Existing reports keep their source label."
					fieldLabel="Token name"
					submitLabel="Save name"
					maxLength={64}
					initialName={editing.label}
					busy={state.busy}
					error={state.error}
					onSubmit={(name) => vm.rename(editing, name)}
					onOpenChange={(open) => {
						if (!open) closeEditor();
					}}
					onRestoreFocus={restoreFocus}
				/>
			)}
			<ConfirmDialog
				open={!!revoking}
				onCloseAutoFocus={(event) => {
					event.preventDefault();
					restoreFocus();
				}}
				onOpenChange={(open) => {
					if (!open) setRevoking(null);
				}}
				title="Revoke token?"
				description={
					<>
						<span className="[overflow-wrap:anywhere]">
							Revoke "{revoking?.label}"? Its agent will lose access immediately. Existing content
							will remain.
						</span>
						{state.error && (
							<span role="alert" className="mt-2 block text-basalt-danger">
								{state.error}
							</span>
						)}
					</>
				}
				confirmLabel="Revoke"
				variant="destructive"
				loading={state.busy}
				onConfirm={async () => {
					if (revoking && (await vm.revoke(revoking))) {
						setRevoking(null);
						void channelsVm.loadChannels();
					}
				}}
			/>
		</div>
	);
}
