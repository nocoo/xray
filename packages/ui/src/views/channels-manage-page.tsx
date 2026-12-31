import { Button, Field, Input, LayerCard } from "@nocoo/basalt";
import { Banner } from "@nocoo/basalt/components/banner";
import { DataTable, type DataTableColumn } from "@nocoo/basalt/components/data-table";
import {
	Dialog,
	DialogContent,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "@nocoo/basalt/components/dialog";
import { Empty } from "@nocoo/basalt/components/empty";
import { PageHeader } from "@nocoo/basalt/components/page-header";
import { Textarea } from "@nocoo/basalt/components/textarea";
import {
	ArrowDown,
	ArrowUp,
	BookOpen,
	FileText,
	KeyRound,
	ListOrdered,
	Plus,
	Radio,
	RefreshCw,
	Settings,
} from "@nocoo/basalt/icons";
import type { Channel } from "@xray/shared";
import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";

import { ActionTooltip } from "@/components/action-tooltip";
import { useChannels } from "@/components/channels-context";
import { InlineAction } from "@/components/inline-action";
import { usePageBreadcrumbs } from "@/components/layout/breadcrumbs-context";
import { SectionLabel } from "@/components/section-label";
import { StatsRow } from "@/components/stats-row";
import { TagLabels } from "@/components/tag-labels";
import { useUnsavedDraft } from "@/hooks/use-unsaved-draft";
import { cn } from "@/lib/utils";
import { useVm } from "@/viewmodels/use-vm";

export function ChannelsManagePage() {
	usePageBreadcrumbs([{ label: "Channels" }]);
	const vm = useChannels();
	const state = useVm(vm);
	const [search, setSearch] = useSearchParams();
	const navigate = useNavigate();
	const [query, setQuery] = useState("");
	const [name, setName] = useState("");
	const [description, setDescription] = useState("");
	const creating = search.get("new") === "1";
	useUnsavedDraft(creating && (state.busy || name !== "" || description !== ""));
	const channels = state.channels.filter((channel) =>
		`${channel.name} ${channel.description ?? ""}`
			.toLocaleLowerCase()
			.includes(query.trim().toLocaleLowerCase()),
	);
	useEffect(() => {
		void vm.loadChannels();
	}, [vm]);

	function setCreating(open: boolean) {
		if (state.busy) return;
		if (open) vm.setState({ error: null });
		setSearch((previous) => {
			const next = new URLSearchParams(previous);
			if (open) next.set("new", "1");
			else next.delete("new");
			return next;
		});
	}

	const columns: DataTableColumn<Channel>[] = [
		{
			id: "channel",
			header: "Channel",
			sortable: false,
			wrap: true,
			cellClassName: "w-full max-w-0",
			accessor: (channel) => (
				<>
					<Link
						to={`/channels/${channel.id}`}
						className="block truncate font-medium hover:underline"
						title={channel.name}
					>
						{channel.name}
					</Link>
					<TagLabels tags={channel.tags} />
					{channel.description && (
						<p
							className="mt-1 truncate text-xs text-basalt-muted-foreground"
							title={channel.description}
						>
							{channel.description}
						</p>
					)}
					<p className="mt-1 text-xs text-basalt-muted-foreground md:hidden">
						{channel.articleCount} reports · {channel.activeKeyCount} tokens
					</p>
				</>
			),
		},
		{
			id: "reports",
			header: "Reports",
			sortable: false,
			textAlign: "end",
			headerClassName: "hidden md:table-cell",
			cellClassName: "hidden tabular-nums md:table-cell",
			accessor: (channel) => channel.articleCount,
		},
		{
			id: "tokens",
			header: "Tokens",
			sortable: false,
			textAlign: "end",
			headerClassName: "hidden lg:table-cell",
			cellClassName: "hidden tabular-nums lg:table-cell",
			accessor: (channel) => channel.activeKeyCount,
		},
		{
			id: "latest",
			header: "Latest report",
			sortable: false,
			headerClassName: "hidden xl:table-cell",
			cellClassName: "hidden whitespace-nowrap text-basalt-muted-foreground xl:table-cell",
			accessor: (channel) => channel.latestReportDate ?? "No reports",
		},
		{
			id: "actions",
			header: "Actions",
			sortable: false,
			textAlign: "end",
			headerClassName: "w-px whitespace-nowrap",
			accessor: (channel) => {
				const index = state.channels.findIndex((item) => item.id === channel.id);
				return (
					<div className="grid grid-cols-2 justify-end gap-1 sm:flex sm:items-center">
						<InlineAction
							aria-label={`Move ${channel.name} up`}
							title="Move up in sidebar"
							disabled={state.busy || state.catalogLoading || index === 0}
							onClick={() => void vm.move(channel.id, -1)}
						>
							<ArrowUp aria-hidden="true" />
						</InlineAction>
						<InlineAction
							aria-label={`Move ${channel.name} down`}
							title="Move down in sidebar"
							disabled={state.busy || state.catalogLoading || index === state.channels.length - 1}
							onClick={() => void vm.move(channel.id, 1)}
						>
							<ArrowDown aria-hidden="true" />
						</InlineAction>
						<InlineAction asChild aria-label={`Read ${channel.name}`} title="Read reports">
							<Link to={`/channels/${channel.id}`}>
								<BookOpen aria-hidden="true" />
							</Link>
						</InlineAction>
						<InlineAction asChild aria-label={`Manage ${channel.name}`} title="Channel settings">
							<Link to={`/channels/${channel.id}/settings`}>
								<Settings aria-hidden="true" />
							</Link>
						</InlineAction>
					</div>
				);
			},
		},
	];

	return (
		<Dialog open={creating} onOpenChange={setCreating}>
			<div className="space-y-basalt-layout-lg">
				<PageHeader
					title={
						<SectionLabel icon={Radio} tone="rose">
							Channels
						</SectionLabel>
					}
					description="Report channels and sidebar order."
					actions={
						<>
							<ActionTooltip label="Refresh">
								<Button
									variant="ghost"
									size="icon"
									disabled={state.busy || state.catalogLoading}
									onClick={() => void vm.loadChannels()}
									aria-label="Refresh"
								>
									<RefreshCw
										className={cn(
											"h-4 w-4",
											state.catalogLoading && "animate-spin motion-reduce:animate-none",
										)}
										aria-hidden="true"
									/>
								</Button>
							</ActionTooltip>
							<DialogTrigger asChild>
								<Button disabled={state.busy}>
									<Plus className="h-4 w-4" aria-hidden="true" /> New channel
								</Button>
							</DialogTrigger>
						</>
					}
				/>
				{!creating && state.error && <Banner tone="danger" size="sm" description={state.error} />}
				<StatsRow
					columns={3}
					gridClassName="grid-cols-3"
					loading={state.catalogLoading && !state.channels.length}
					items={[
						{ label: "Channels", value: state.channels.length, icon: Radio },
						{
							label: "Reports",
							value: state.channels.reduce((total, channel) => total + channel.articleCount, 0),
							icon: FileText,
						},
						{
							label: "Publishing grants",
							value: state.channels.reduce((total, channel) => total + channel.activeKeyCount, 0),
							icon: KeyRound,
						},
					]}
				/>
				<DialogContent size="lg" disablePointerDismissal aria-describedby={undefined}>
					<DialogHeader>
						<DialogTitle>New channel</DialogTitle>
					</DialogHeader>
					<form
						className="space-y-4"
						onSubmit={async (event) => {
							event.preventDefault();
							const channel = await vm.create(name, description);
							if (channel) void navigate(`/channels/${channel.id}/settings`);
						}}
					>
						<div className="grid min-w-0 gap-4">
							<Field label="Channel name" htmlFor="new-channel-name" required>
								<Input
									id="new-channel-name"
									value={name}
									onChange={(event) => setName(event.target.value)}
									required
									maxLength={120}
									placeholder="Research reports"
								/>
							</Field>
							<Field label="Description" htmlFor="new-channel-description" required={false}>
								<Textarea
									id="new-channel-description"
									value={description}
									onChange={(event) => setDescription(event.target.value)}
									maxLength={2000}
									rows={2}
									placeholder="What belongs in this channel?"
								/>
							</Field>
						</div>
						{state.error && (
							<Banner role="alert" tone="danger" size="sm" description={state.error} />
						)}
						<DialogFooter>
							<Button
								variant="outline"
								type="button"
								size="sm"
								disabled={state.busy}
								onClick={() => setCreating(false)}
							>
								Cancel
							</Button>
							<Button
								type="submit"
								size="sm"
								disabled={state.busy || !name.trim()}
								loading={state.busy}
							>
								Create channel
							</Button>
						</DialogFooter>
					</form>
				</DialogContent>
				<LayerCard>
					<LayerCard.Header divided className="flex-wrap">
						<LayerCard.Title asChild>
							<h2>
								<SectionLabel icon={ListOrdered} tone="rose">
									Your channels
								</SectionLabel>
							</h2>
						</LayerCard.Title>
						<Input
							aria-label="Search channels"
							placeholder="Search channels…"
							className="w-full sm:w-64"
							value={query}
							onChange={(event) => setQuery(event.target.value)}
						/>
					</LayerCard.Header>
					<DataTable
						aria-label="Channels"
						loading={state.catalogLoading && !state.channels.length}
						data={channels}
						columns={columns}
						edge="attached"
						getRowId={(channel) => String(channel.id)}
						empty={
							<Empty
								size="sm"
								icon={<Radio aria-hidden="true" strokeWidth={1.5} />}
								title={query ? "No matching channels" : "No channels yet"}
							/>
						}
					/>
				</LayerCard>
			</div>
		</Dialog>
	);
}
