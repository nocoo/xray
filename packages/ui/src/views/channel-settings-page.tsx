import { Button, ConfirmDialog, Field, Input, LayerCard, toast } from "@nocoo/basalt";
import { Banner } from "@nocoo/basalt/components/banner";
import { CodeBlock } from "@nocoo/basalt/components/code";
import { PageHeader } from "@nocoo/basalt/components/page-header";
import { SectionRule } from "@nocoo/basalt/components/section-rule";
import { Textarea } from "@nocoo/basalt/components/textarea";
import {
	ArrowLeft,
	ArrowUpRight,
	BookOpen,
	CalendarDays,
	Clock3,
	FileText,
	KeyRound,
	Radio,
	Send,
	Settings,
	Trash2,
} from "@nocoo/basalt/icons";
import type { Channel } from "@xray/shared";
import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";

import { ActionTooltip } from "@/components/action-tooltip";
import { useChannels } from "@/components/channels-context";
import { CopyTextButton } from "@/components/copy-text-button";
import { usePageBreadcrumbs } from "@/components/layout/breadcrumbs-context";
import { FormSkeleton } from "@/components/loading-skeletons";
import { SectionLabel } from "@/components/section-label";
import { StatsRow } from "@/components/stats-row";
import { TagAssignment } from "@/components/tag-assignment";
import { useTags } from "@/components/tags-context";
import { useUnsavedDraft } from "@/hooks/use-unsaved-draft";
import { channelRequest, reportExample } from "@/lib/channel-reader";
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
	const navigate = useNavigate();
	const [name, setName] = useState(channel.name);
	const [description, setDescription] = useState(channel.description ?? "");
	const [deleting, setDeleting] = useState(false);
	const request = channelRequest(channel.id);
	const changed =
		name.trim() !== channel.name || description.trim() !== (channel.description ?? "");
	useUnsavedDraft(changed);

	const busy = state.busy;
	const topError = state.error;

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
			{!deleting && topError && (
				<Banner role="alert" tone="danger" size="sm" description={topError} />
			)}
			<StatsRow
				columns={4}
				gridClassName="grid-cols-2"
				defaultIconColor="hidden text-basalt-tag-rose-foreground sm:block"
				items={[
					{ label: "Reports", value: channel.articleCount, icon: FileText },
					{ label: "Publishing tokens", value: channel.activeKeyCount, icon: KeyRound },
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
					<LayerCard.Body className="grid min-w-0 grid-cols-1 gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
						<form
							className="min-w-0 space-y-4"
							onSubmit={async (event) => {
								event.preventDefault();
								if (await vm.update(channel.id, name, description)) {
									toast.success("Channel updated");
								}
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
										}}
									/>
								</Field>
							</div>
							<div className="flex flex-wrap items-center justify-end gap-3 border-t border-basalt-border pt-4">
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
						Publishing tokens
					</SectionLabel>
				}
				actions={
					<Button size="sm" className="shrink-0 whitespace-nowrap" asChild>
						<Link to={`/tokens?channelId=${channel.id}`}>
							Manage channel tokens
							<ArrowUpRight className="h-4 w-4" aria-hidden="true" />
						</Link>
					</Button>
				}
			>
				<LayerCard>
					<p className="text-sm text-basalt-muted-foreground">
						{channel.activeKeyCount > 0
							? `${channel.activeKeyCount} active token${channel.activeKeyCount === 1 ? "" : "s"} can publish to this channel. Manage or create scoped tokens on the Tokens page.`
							: "No active tokens can publish to this channel yet. Open the Tokens page with this channel pre-filtered to create one."}
					</p>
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
					<div className="grid min-w-0 grid-cols-1 gap-3 xl:grid-cols-2">
						<CodeBlock title="1. Save as report.json" className="text-xs">
							{reportExample}
						</CodeBlock>
						<CodeBlock title="2. Submit with your token" className="text-xs">
							{request}
						</CodeBlock>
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
			<ConfirmDialog
				open={deleting}
				onOpenChange={setDeleting}
				title="Delete channel?"
				description={
					<>
						<span className="[overflow-wrap:anywhere]">
							Delete “{channel.name}” and its {channel.articleCount} reports? Tokens scoped
							exclusively to this channel will no longer accept reports. This cannot be undone.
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
