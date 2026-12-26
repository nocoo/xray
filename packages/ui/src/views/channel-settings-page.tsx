import { Button, ConfirmDialog, Field, Input, LayerCard } from "@nocoo/basalt";
import { Banner } from "@nocoo/basalt/components/banner";
import { CodeBlock } from "@nocoo/basalt/components/code";
import { PageHeader } from "@nocoo/basalt/components/page-header";
import { SectionRule } from "@nocoo/basalt/components/section-rule";
import { Textarea } from "@nocoo/basalt/components/textarea";
import {
	ArrowLeft,
	BookOpen,
	CalendarDays,
	Clock3,
	FileText,
	KeyRound,
	Plus,
	Radio,
	Send,
	Settings,
	Trash2,
} from "@nocoo/basalt/icons";
import type { Channel, ManagedToken } from "@xray/shared";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";

import * as tokensApi from "@/api/tokens";
import { ActionTooltip } from "@/components/action-tooltip";
import { useChannels } from "@/components/channels-context";
import { CopyTextButton } from "@/components/copy-text-button";
import { NameDialog } from "@/components/dialogs/name-dialog";
import { usePageBreadcrumbs } from "@/components/layout/breadcrumbs-context";
import { FormSkeleton } from "@/components/loading-skeletons";
import { SectionLabel } from "@/components/section-label";
import { StatsRow } from "@/components/stats-row";
import { TagAssignment } from "@/components/tag-assignment";
import { useTags } from "@/components/tags-context";
import { TokenEditorDialog } from "@/components/token-editor-dialog";
import { TokensTable } from "@/components/tokens-table";
import { useUnsavedDraft } from "@/hooks/use-unsaved-draft";
import { channelRequest, reportExample } from "@/lib/channel-reader";
import { createTokensVm } from "@/viewmodels/tokens-vm";
import { useVm } from "@/viewmodels/use-vm";

export function ChannelSettingsPage() {
	const id = Number(useParams().channelId);
	const vm = useChannels();
	const state = useVm(vm);
	const channel = state.channels.find((item) => item.id === id);
	usePageBreadcrumbs([
		{ label: "Channels", href: "/channels" },
		{ label: channel?.name ?? "Channel settings" },
	]);
	useEffect(() => {
		void vm.loadChannels();
	}, [vm]);
	if (!channel)
		return (
			<div className="space-y-basalt-layout-lg">
				<PageHeader
					title="Channel settings"
					description="Profile and push tokens."
					actions={
						<ActionTooltip label="All channels">
							<Button variant="ghost" size="icon" asChild>
								<Link to="/channels" aria-label="All channels">
									<ArrowLeft className="h-4 w-4" aria-hidden="true" />
								</Link>
							</Button>
						</ActionTooltip>
					}
				/>
				{state.error && <Banner role="alert" tone="danger" size="sm" description={state.error} />}
				<LayerCard>
					{state.catalogLoading ? (
						<FormSkeleton label="Loading channel settings" paragraphs={1} />
					) : (
						<LayerCard.Empty title="Channel not found" />
					)}
				</LayerCard>
			</div>
		);
	return <ChannelSettings key={id} channel={channel} />;
}

function ChannelSettings({ channel }: { channel: Channel }) {
	const tagsVm = useTags();
	const vm = useChannels();
	const state = useVm(vm);
	const tokensVm = useMemo(() => createTokensVm(tokensApi), []);
	const tokensState = useVm(tokensVm);
	const navigate = useNavigate();
	const [name, setName] = useState(channel.name);
	const [description, setDescription] = useState(channel.description ?? "");
	const [creatingToken, setCreatingToken] = useState(false);
	const createTokenButton = useRef<HTMLButtonElement>(null);
	const actionButton = useRef<HTMLButtonElement | null>(null);
	const [saved, setSaved] = useState(false);
	const [revoking, setRevoking] = useState<ManagedToken | null>(null);
	const [editingKey, setEditingKey] = useState<ManagedToken | null>(null);
	const [deleting, setDeleting] = useState(false);

	useEffect(() => {
		void tokensVm.load();
		return () => {
			tokensVm.clearSecret();
		};
	}, [tokensVm]);

	const channelTokens = tokensState.tokens.filter(
		(t) => t.kind === "channel" && t.channelId === channel.id,
	);
	const sources = useMemo(
		() => new Map([[`channel:${channel.id}`, channel.name]]),
		[channel.id, channel.name],
	);
	const request = channelRequest();
	const changed =
		name.trim() !== channel.name || description.trim() !== (channel.description ?? "");
	useUnsavedDraft(changed);

	function restoreFocus() {
		(actionButton.current?.isConnected ? actionButton.current : createTokenButton.current)?.focus();
	}

	const busy = state.busy || tokensState.busy;
	const topError = state.error ?? tokensState.error;

	return (
		<div className="min-w-0 space-y-basalt-layout-lg">
			<PageHeader
				title={
					<SectionLabel icon={Settings} tone="rose">
						{channel.name}
					</SectionLabel>
				}
				description="Profile and push tokens."
				actions={
					<>
						<ActionTooltip label="All channels">
							<Button variant="ghost" size="icon" asChild>
								<Link to="/channels" aria-label="All channels">
									<ArrowLeft className="h-4 w-4" aria-hidden="true" />
								</Link>
							</Button>
						</ActionTooltip>
						<ActionTooltip label="Read reports">
							<Button variant="ghost" size="icon" asChild>
								<Link to={`/channels/${channel.id}`} aria-label="Read reports">
									<BookOpen className="h-4 w-4" aria-hidden="true" />
								</Link>
							</Button>
						</ActionTooltip>
					</>
				}
			/>
			{!creatingToken && !editingKey && !revoking && !deleting && topError && (
				<Banner role="alert" tone="danger" size="sm" description={topError} />
			)}
			<StatsRow
				columns={4}
				gridClassName="grid-cols-2"
				defaultIconColor="hidden text-basalt-tag-rose-foreground sm:block"
				items={[
					{ label: "Reports", value: channel.articleCount, icon: FileText },
					{ label: "Active tokens", value: channel.activeKeyCount, icon: KeyRound },
					{ label: "Latest report", value: channel.latestReportDate ?? "—", icon: CalendarDays },
					{
						label: "Last received",
						value: channel.lastReceivedAtMs
							? new Date(channel.lastReceivedAtMs).toLocaleString()
							: "—",
						icon: Clock3,
					},
				]}
			/>
			<SectionRule
				title={
					<SectionLabel icon={Radio} tone="rose">
						Profile
					</SectionLabel>
				}
			>
				<LayerCard padding="none">
					<LayerCard.Body className="grid min-w-0 gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
						<form
							className="min-w-0 space-y-4"
							onSubmit={async (event) => {
								event.preventDefault();
								if (await vm.update(channel.id, name, description)) setSaved(true);
							}}
						>
							<div className="grid min-w-0 gap-4">
								<Field label="Channel name" htmlFor="channel-name" required>
									<Input
										id="channel-name"
										value={name}
										required
										maxLength={120}
										onChange={(event) => {
											setName(event.target.value);
											setSaved(false);
										}}
									/>
								</Field>
								<Field label="Description" htmlFor="channel-description" required={false}>
									<Textarea
										id="channel-description"
										value={description}
										rows={2}
										maxLength={2000}
										onChange={(event) => {
											setDescription(event.target.value);
											setSaved(false);
										}}
									/>
								</Field>
							</div>
							<div className="flex flex-wrap items-center justify-end gap-3 border-t border-basalt-border pt-4">
								{saved && (
									<p role="status" className="text-sm text-basalt-muted-foreground">
										Saved
									</p>
								)}
								<Button size="sm" type="submit" disabled={busy || !name.trim() || !changed}>
									Save changes
								</Button>
							</div>
						</form>
						<div className="min-w-0 space-y-3 border-t border-basalt-border pt-4 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-6">
							<h3 className="text-sm font-medium">Tags</h3>
							<TagAssignment
								vm={tagsVm}
								tags={channel.tags}
								channelId={channel.id}
								label="channel"
								onChange={(tags) => {
									vm.setState((s) => ({
										channels: s.channels.map((item) =>
											item.id === channel.id ? { ...item, tags } : item,
										),
									}));
									void vm.loadChannels();
								}}
							/>
						</div>
					</LayerCard.Body>
				</LayerCard>
			</SectionRule>
			<SectionRule
				title={
					<SectionLabel icon={KeyRound} tone="amber">
						Push tokens
					</SectionLabel>
				}
				actions={
					<Button
						ref={createTokenButton}
						size="sm"
						disabled={busy || tokensState.loading}
						onClick={() => {
							actionButton.current = null;
							tokensVm.setState({ error: null });
							setCreatingToken(true);
						}}
					>
						<Plus className="h-4 w-4" aria-hidden="true" />
						Create token
					</Button>
				}
			>
				<LayerCard padding="none">
					<TokensTable
						kind="channel"
						showAccess={false}
						sources={sources}
						tokens={channelTokens}
						loading={tokensState.loading && !channelTokens.length}
						busy={tokensState.busy}
						tagsVm={tagsVm}
						empty={
							<LayerCard.Empty
								icon={<KeyRound aria-hidden="true" strokeWidth={1.5} />}
								title="No push tokens"
							/>
						}
						onTags={(id, tags) => {
							tokensVm.setTags(id, tags);
							void vm.loadChannels();
						}}
						onRename={(token, event) => {
							actionButton.current = event.currentTarget;
							tokensVm.setState({ error: null });
							setEditingKey(token);
						}}
						onRevoke={(token, event) => {
							event.currentTarget.focus();
							actionButton.current = event.currentTarget;
							tokensVm.setState({ error: null });
							setRevoking(token);
						}}
					/>
				</LayerCard>
			</SectionRule>
			<SectionRule
				title={
					<SectionLabel icon={Send} tone="blue">
						Submit a report
					</SectionLabel>
				}
				actions={
					<CopyTextButton
						key={request}
						label="Copy example"
						text={`cat > report.json <<'JSON'\n${reportExample}\nJSON\n\n${request}`}
					/>
				}
			>
				<LayerCard>
					<div className="grid min-w-0 gap-3 xl:grid-cols-2">
						<div className="flex min-w-0 flex-col gap-2">
							<h3 className="text-sm font-medium">1. Save as report.json</h3>
							<CodeBlock className="flex-1 text-xs">{reportExample}</CodeBlock>
						</div>
						<div className="flex min-w-0 flex-col gap-2">
							<h3 className="text-sm font-medium">2. Submit with your token</h3>
							<CodeBlock className="flex-1 text-xs">{request}</CodeBlock>
						</div>
					</div>
				</LayerCard>
			</SectionRule>
			<SectionRule
				title={
					<SectionLabel icon={Trash2} tone="neutral">
						Danger zone
					</SectionLabel>
				}
				actions={
					<Button
						variant="outline"
						className="text-basalt-danger"
						disabled={busy}
						onClick={(event) => {
							event.currentTarget.focus();
							vm.setState({ error: null });
							setDeleting(true);
						}}
					>
						Delete channel
					</Button>
				}
			/>
			{creatingToken && (
				<TokenEditorDialog
					vm={tokensVm}
					editing={null}
					fixedChannel={{ id: channel.id, name: channel.name }}
					onClose={() => {
						setCreatingToken(false);
						tokensVm.clearSecret();
						tokensVm.setState({ error: null });
						void vm.loadChannels();
					}}
					onRestoreFocus={restoreFocus}
				/>
			)}
			{editingKey && (
				<NameDialog
					key={editingKey.id}
					title="Rename token"
					description="Existing reports keep their source label."
					fieldLabel="Token name"
					submitLabel="Save name"
					maxLength={64}
					initialName={editingKey.label}
					busy={tokensState.busy}
					error={tokensState.error}
					onSubmit={(nextLabel) => tokensVm.rename(editingKey, nextLabel)}
					onOpenChange={(open) => {
						if (!open) setEditingKey(null);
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
				title="Revoke push token?"
				description={
					<>
						<span className="[overflow-wrap:anywhere]">
							Revoke “{revoking?.label}”? This token will immediately stop accepting reports.
							Existing reports will remain.
						</span>
						{tokensState.error && (
							<span role="alert" className="mt-2 block text-basalt-danger">
								{tokensState.error}
							</span>
						)}
					</>
				}
				confirmLabel="Revoke"
				variant="destructive"
				loading={tokensState.busy}
				onConfirm={async () => {
					if (revoking && (await tokensVm.revoke(revoking))) {
						setRevoking(null);
						void vm.loadChannels();
					}
				}}
			/>
			<ConfirmDialog
				open={deleting}
				onOpenChange={setDeleting}
				title="Delete channel?"
				description={
					<>
						<span className="[overflow-wrap:anywhere]">
							Delete “{channel.name}” and its {channel.articleCount} reports? All push tokens will
							stop working. This cannot be undone.
						</span>
						{state.error && (
							<span role="alert" className="mt-2 block text-basalt-danger">
								{state.error}
							</span>
						)}
					</>
				}
				confirmLabel="Delete channel"
				variant="destructive"
				loading={state.busy}
				onConfirm={async () => {
					if (await vm.remove(channel.id)) void navigate("/channels", { replace: true });
				}}
			/>
		</div>
	);
}
