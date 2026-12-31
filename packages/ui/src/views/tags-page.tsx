import { Button, Field, Input, LayerCard } from "@nocoo/basalt";
import { Banner } from "@nocoo/basalt/components/banner";
import { ConfirmDialog } from "@nocoo/basalt/components/confirm-dialog";
import {
	Dialog,
	DialogContent,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@nocoo/basalt/components/dialog";
import { Empty } from "@nocoo/basalt/components/empty";
import { InputGroup } from "@nocoo/basalt/components/input-group";
import { PageHeader } from "@nocoo/basalt/components/page-header";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@nocoo/basalt/components/select";
import { Skeleton } from "@nocoo/basalt/components/skeleton";
import { TAG_COLORS, TagBadge, tagColorFor } from "@nocoo/basalt/components/tag-badge";
import {
	ArrowDownAZ,
	Pencil,
	Plus,
	RefreshCw,
	Search,
	Tag as TagIcon,
	Trash2,
	X,
} from "@nocoo/basalt/icons";
import type { Tag } from "@xray/shared";
import { useRef, useState } from "react";

import { ActionTooltip } from "@/components/action-tooltip";
import { useChannels } from "@/components/channels-context";
import { InlineAction } from "@/components/inline-action";
import { usePageBreadcrumbs } from "@/components/layout/breadcrumbs-context";
import { LoadingSkeleton } from "@/components/loading-skeletons";
import { SectionLabel } from "@/components/section-label";
import { useTags } from "@/components/tags-context";
import { useUnsavedDraft } from "@/hooks/use-unsaved-draft";
import { cn } from "@/lib/utils";
import { useVm } from "@/viewmodels/use-vm";

const palette = ["slate", "blue", "violet", "teal", "amber", "rose"] as const;

export function TagsPage() {
	usePageBreadcrumbs([{ label: "Tags" }]);
	const vm = useTags();
	const state = useVm(vm);
	const channels = useChannels();
	const [query, setQuery] = useState("");
	const [sort, setSort] = useState("asc");
	const [color, setColor] = useState("all");
	const [editor, setEditor] = useState<Tag | "new" | null>(null);
	const [deleting, setDeleting] = useState<Tag | null>(null);
	const [name, setName] = useState("");
	useUnsavedDraft(
		editor !== null && (state.busy || name !== (editor === "new" ? "" : editor.name)),
	);
	const opener = useRef<HTMLButtonElement | null>(null);
	const search = useRef<HTMLInputElement>(null);
	const initialLoading = state.loading && !state.tags.length;
	const filtering = !!query.trim() || color !== "all";
	const filtered = state.tags
		.filter(
			(tag) =>
				tag.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()) &&
				(color === "all" || tagColorFor(tag.name.trim()) === color),
		)
		.sort(
			(a, b) =>
				(sort === "asc" ? 1 : -1) *
				a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }),
		);
	function clearFilters() {
		setQuery("");
		setColor("all");
		search.current?.focus();
	}
	function edit(tag: Tag | "new", trigger: HTMLButtonElement) {
		vm.setState({ error: null });
		opener.current = trigger;
		setName(tag === "new" ? "" : tag.name);
		setEditor(tag);
	}
	function refresh() {
		void channels.loadChannels();
	}
	return (
		<div className="min-w-0 space-y-basalt-layout-lg">
			<PageHeader
				title={
					<SectionLabel icon={TagIcon} tone="amber">
						Tags
					</SectionLabel>
				}
				description="Shared labels for channels, tokens, and members."
				actions={
					<>
						<ActionTooltip label="Refresh">
							<Button
								variant="ghost"
								size="icon"
								disabled={state.loading || state.busy}
								onClick={() => void vm.load()}
								aria-label="Refresh"
							>
								<RefreshCw
									className={cn(
										"h-4 w-4",
										state.loading && "animate-spin motion-reduce:animate-none",
									)}
									aria-hidden="true"
								/>
							</Button>
						</ActionTooltip>
						<Button disabled={state.loading} onClick={(event) => edit("new", event.currentTarget)}>
							<Plus className="h-4 w-4" aria-hidden="true" />
							New tag
						</Button>
					</>
				}
			/>
			{!editor && !deleting && state.error && (
				<Banner
					role="alert"
					tone="danger"
					description={state.error}
					action={
						<Button size="sm" variant="outline" onClick={() => void vm.load()}>
							Retry
						</Button>
					}
				/>
			)}
			<LayerCard>
				<LayerCard.Header divided className="flex-col items-start gap-3">
					<div className="grid w-full min-w-0 grid-cols-1 items-center gap-3 sm:grid-cols-[minmax(0,1fr)_10rem]">
						<InputGroup className="min-w-0">
							<InputGroup.Addon>
								<Search aria-hidden="true" strokeWidth={1.5} />
							</InputGroup.Addon>
							<InputGroup.Input
								ref={search}
								type="search"
								aria-label="Search tags"
								placeholder="Find a tag by name…"
								value={query}
								onChange={(event) => setQuery(event.target.value)}
							/>
						</InputGroup>
						<Select value={sort} onValueChange={setSort}>
							<SelectTrigger aria-label="Sort tags" className="min-w-0 gap-2">
								<ArrowDownAZ className="hidden h-4 w-4 shrink-0 sm:block" aria-hidden="true" />
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value="asc">Name A–Z</SelectItem>
								<SelectItem value="desc">Name Z–A</SelectItem>
							</SelectContent>
						</Select>
					</div>
					<fieldset
						aria-label="Filter tags by color"
						className="grid w-full min-w-0 grid-cols-3 gap-2 lg:grid-cols-6"
					>
						{palette.map((item) => {
							const count = state.tags.filter(
								(tag) => tagColorFor(tag.name.trim()) === item,
							).length;
							return (
								<Button
									key={item}
									variant={color === item ? "secondary" : "ghost"}
									aria-label={`Filter ${item} tags`}
									aria-pressed={color === item}
									disabled={state.loading}
									onClick={() => setColor(color === item ? "all" : item)}
									className="h-auto min-w-0 flex-col gap-1 px-2 py-2 sm:flex-row sm:gap-2"
								>
									<TagBadge name={TAG_COLORS[item].label} color={item} size="sm" />
									<div className="text-sm font-semibold tabular-nums text-basalt-foreground">
										{initialLoading ? (
											<Skeleton className="h-4" style={{ width: "calc(var(--spacing) * 4)" }} />
										) : (
											count
										)}
										<span className="sr-only"> tags</span>
									</div>
								</Button>
							);
						})}
					</fieldset>
					<div className="flex w-full min-w-0 flex-wrap items-center justify-between gap-2">
						<div role="status" className="text-sm text-basalt-muted-foreground">
							{initialLoading ? (
								<Skeleton className="h-4" style={{ width: "calc(var(--spacing) * 24)" }} />
							) : (
								<>
									<span className="font-medium text-basalt-foreground">
										{filtering ? `${filtered.length} of ${state.tags.length}` : state.tags.length}
									</span>{" "}
									{state.tags.length === 1 ? "tag" : "tags"}
								</>
							)}
						</div>
						{filtering && (
							<Button
								size="sm"
								variant="ghost"
								className="shrink-0 whitespace-nowrap"
								onClick={clearFilters}
							>
								<X className="h-3.5 w-3.5" aria-hidden="true" />
								Clear filters
							</Button>
						)}
					</div>
				</LayerCard.Header>
				{initialLoading ? (
					<LayerCard.Body>
						<LoadingSkeleton label="Loading tags" className="grid grid-cols-1 gap-3 lg:grid-cols-2">
							{[1, 2, 3, 4, 5, 6, 7, 8].map((id) => (
								<LayerCard
									key={id}
									padding="sm"
									className="flex items-center justify-between gap-3"
								>
									<Skeleton className="h-6 rounded-basalt-full" width="35%" />
									<div className="flex shrink-0 gap-1">
										<Skeleton
											className="h-basalt-control-sm rounded-basalt-md max-sm:min-h-basalt-touch max-sm:min-w-basalt-touch"
											style={{ width: "var(--basalt-size-control-sm)" }}
										/>
										<Skeleton
											className="h-basalt-control-sm rounded-basalt-md max-sm:min-h-basalt-touch max-sm:min-w-basalt-touch"
											style={{ width: "var(--basalt-size-control-sm)" }}
										/>
									</div>
								</LayerCard>
							))}
						</LoadingSkeleton>
					</LayerCard.Body>
				) : state.error && state.tags.length === 0 ? (
					<Empty
						size="sm"
						icon={<TagIcon aria-hidden="true" strokeWidth={1.5} />}
						title="Tags could not be loaded"
					/>
				) : filtered.length ? (
					<LayerCard.Body>
						<ul aria-label="Tags" className="grid grid-cols-1 gap-3 lg:grid-cols-2">
							{filtered.map((tag) => (
								<li key={tag.id} className="min-w-0">
									<LayerCard
										padding="sm"
										className="grid h-full grid-cols-[minmax(0,1fr)_auto] items-center gap-3"
									>
										<div className="min-w-0 flex-1">
											<TagBadge
												name={tag.name.trim()}
												title={tag.name}
												className="inline-block truncate align-middle"
											/>
										</div>
										<div className="flex shrink-0 items-center justify-end gap-1">
											<InlineAction
												aria-label={`Rename ${tag.name}`}
												title="Rename tag"
												onClick={(event) => edit(tag, event.currentTarget)}
											>
												<Pencil aria-hidden="true" />
											</InlineAction>
											<InlineAction
												destructive
												aria-label={`Delete ${tag.name}`}
												title="Delete tag"
												onClick={(event) => {
													opener.current = event.currentTarget;
													vm.setState({ error: null });
													setDeleting(tag);
												}}
											>
												<Trash2 aria-hidden="true" />
											</InlineAction>
										</div>
									</LayerCard>
								</li>
							))}
						</ul>
					</LayerCard.Body>
				) : (
					<Empty
						size="sm"
						icon={<TagIcon aria-hidden="true" strokeWidth={1.5} />}
						title={filtering ? "No matching tags" : "No tags yet"}
						action={
							filtering ? (
								<Button size="sm" variant="outline" onClick={clearFilters}>
									Reset search and color
								</Button>
							) : (
								<Button
									size="sm"
									variant="outline"
									onClick={(event) => edit("new", event.currentTarget)}
								>
									Create your first tag
								</Button>
							)
						}
					/>
				)}
			</LayerCard>
			<Dialog
				open={editor !== null}
				onOpenChange={(open) => {
					if (!open && !state.busy) setEditor(null);
				}}
			>
				<DialogContent
					disablePointerDismissal
					aria-describedby={undefined}
					onCloseAutoFocus={(event) => {
						event.preventDefault();
						if (opener.current?.isConnected) opener.current.focus();
						else search.current?.focus();
					}}
				>
					<DialogHeader>
						<DialogTitle>{editor === "new" ? "New tag" : "Rename tag"}</DialogTitle>
					</DialogHeader>
					<form
						className="space-y-4"
						onSubmit={async (event) => {
							event.preventDefault();
							if (!editor || state.busy) return;
							const result =
								editor === "new" ? await vm.create(name) : await vm.rename(editor.id, name);
							if (result) {
								setEditor(null);
								refresh();
							}
						}}
					>
						<Field label="Tag name">
							<Input
								aria-label={editor === "new" ? "New tag name" : `Rename ${editor?.name ?? "tag"}`}
								value={name}
								onChange={(event) => setName(event.target.value)}
								maxLength={64}
								required
								disabled={state.busy}
								autoComplete="off"
							/>
						</Field>
						{name.trim() && (
							<div className="min-w-0 space-y-2">
								<p className="text-xs text-basalt-muted-foreground">Preview</p>
								<TagBadge
									name={name.trim()}
									title={name.trim()}
									className="inline-block truncate align-middle"
								/>
							</div>
						)}
						{state.error && (
							<Banner role="alert" tone="danger" size="sm" description={state.error} />
						)}
						<DialogFooter>
							<Button
								type="button"
								variant="outline"
								disabled={state.busy}
								onClick={() => setEditor(null)}
							>
								Cancel
							</Button>
							<Button type="submit" loading={state.busy} disabled={!name.trim()}>
								{editor === "new" ? "Create tag" : "Save"}
							</Button>
						</DialogFooter>
					</form>
				</DialogContent>
			</Dialog>
			<ConfirmDialog
				open={deleting !== null}
				onOpenChange={(open) => {
					if (!open && !state.busy) setDeleting(null);
				}}
				onCloseAutoFocus={(event) => {
					event.preventDefault();
					if (opener.current?.isConnected) opener.current.focus();
					else search.current?.focus();
				}}
				title="Delete tag?"
				description={
					deleting ? (
						<>
							<span className="block [overflow-wrap:anywhere]">
								Delete “{deleting.name}” and remove its associations with all channels, push tokens,
								and watchlist members? The resources and their content will be kept.
							</span>
							{state.error && (
								<span role="alert" className="mt-3 block text-basalt-danger">
									{state.error}
								</span>
							)}
						</>
					) : undefined
				}
				confirmLabel="Delete tag"
				variant="destructive"
				loading={state.busy}
				onConfirm={async () => {
					if (deleting && (await vm.remove(deleting.id))) {
						setDeleting(null);
						refresh();
						search.current?.focus();
					}
				}}
			/>
		</div>
	);
}
