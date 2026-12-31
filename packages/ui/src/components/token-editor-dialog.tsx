import { Button, Field, Input } from "@nocoo/basalt";
import { Banner } from "@nocoo/basalt/components/banner";
import { Checkbox } from "@nocoo/basalt/components/checkbox";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@nocoo/basalt/components/dialog";
import { Label } from "@nocoo/basalt/components/label";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@nocoo/basalt/components/select";
import {
	ADMIN_TOKEN_SCOPES,
	ALL_TOKEN_SCOPES,
	CHANNEL_TOKEN_SCOPES,
	defaultResourceScopeForGroup,
	defaultScopesForGroup,
	hasChannelScope,
	hasQueryScope,
	hasWatchlistScope,
	type ManagedToken,
	parseTokenInput,
	QUERY_TOKEN_SCOPES,
	type ResourceTarget,
	type TokenGroup,
	type TokenResourceScope,
	type TokenScope,
	WATCHLIST_TOKEN_SCOPES,
} from "@xray/shared";
import { useEffect, useRef, useState } from "react";

import { useUnsavedDraft } from "@/hooks/use-unsaved-draft";
import type { createTokensVm } from "@/viewmodels/tokens-vm";
import { useVm } from "@/viewmodels/use-vm";

import { CopyTextButton } from "./copy-text-button";

const SCOPE_META: Record<TokenScope, { label: string; description: string }> = {
	"query:read": { label: "query:read", description: "Read authorized watchlists and channels" },
	"ingest:read": { label: "ingest:read", description: "Read watchlists and collection graph" },
	"ingest:push": { label: "ingest:push", description: "Push new posts into watchlists" },
	"posts:read": { label: "posts:read", description: "Read and list stored watchlist posts" },
	"posts:write": { label: "posts:write", description: "Edit and delete watchlist posts" },
	"members:read": { label: "members:read", description: "Read watchlist members" },
	"members:write": { label: "members:write", description: "Add, edit, and remove members" },
	"articles:read": { label: "articles:read", description: "Read and list channel reports" },
	"articles:write": { label: "articles:write", description: "Publish new channel reports" },
	"articles:update": { label: "articles:update", description: "Edit existing channel reports" },
	"articles:delete": { label: "articles:delete", description: "Delete channel reports" },
	"watchlists:manage": {
		label: "watchlists:manage",
		description: "Create, update, and delete watchlists",
	},
	"channels:manage": {
		label: "channels:manage",
		description: "Create, update, reorder, tag, and delete channels",
	},
	"groups:manage": {
		label: "groups:manage",
		description: "Manage source groups and group members",
	},
	"tags:manage": { label: "tags:manage", description: "Create, rename, and delete tags" },
	"settings:manage": {
		label: "settings:manage",
		description: "Read and update workspace settings and prompts",
	},
};

const SCOPE_GROUPS: { key: TokenGroup; title: string; scopes: readonly TokenScope[] }[] = [
	{ key: "query", title: "Read-only query", scopes: QUERY_TOKEN_SCOPES },
	{ key: "watchlist", title: "Watchlist ingestion", scopes: WATCHLIST_TOKEN_SCOPES },
	{ key: "channel", title: "Channel publishing", scopes: CHANNEL_TOKEN_SCOPES },
	{ key: "admin", title: "Site Admin", scopes: ADMIN_TOKEN_SCOPES },
];

function ResourceTargetPicker({
	label,
	items,
	value,
	disabled,
	onChange,
}: {
	label: string;
	items: { id: number; name: string }[];
	value: ResourceTarget;
	disabled: boolean;
	onChange: (next: ResourceTarget) => void;
}) {
	const mode = value === "all" ? "all" : value.length === 0 ? "none" : "selected";
	const selectedIds = Array.isArray(value) ? value : [];
	const selectedSet = new Set(selectedIds);
	const itemIdSet = new Set(items.map((i) => i.id));
	const staleIds = selectedIds.filter((id) => !itemIdSet.has(id));
	return (
		<div className="space-y-2 rounded-basalt-md border border-basalt-border p-3">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<span className="text-xs font-medium text-basalt-foreground">{label}</span>
				<div className="flex items-center gap-1">
					{(["all", "selected", "none"] as const).map((m) => (
						<Button
							key={m}
							type="button"
							size="sm"
							variant={mode === m ? "secondary" : "ghost"}
							className="h-7 shrink-0 whitespace-nowrap px-2 text-xs"
							disabled={disabled}
							onClick={() => {
								if (m === mode) return;
								if (m === "all") onChange("all");
								else if (m === "none") onChange([]);
								else onChange(items[0] ? [items[0].id] : []);
							}}
						>
							{m === "all" ? "All" : m === "selected" ? "Selected" : "None"}
						</Button>
					))}
				</div>
			</div>
			{mode === "selected" && (
				<div className="max-h-36 space-y-1.5 overflow-y-auto pt-1">
					{staleIds.map((staleId) => {
						const id = `rs-${label.toLowerCase()}-stale-${staleId}`;
						return (
							<div key={staleId} className="flex items-center gap-2">
								<Checkbox
									id={id}
									size="sm"
									checked
									disabled={disabled}
									onCheckedChange={() =>
										onChange(selectedIds.filter((existing) => existing !== staleId))
									}
								/>
								<Label htmlFor={id} className="truncate text-xs font-normal text-basalt-danger">
									Deleted {label.toLowerCase().replace(/s$/, "")} #{staleId} (uncheck to remove)
								</Label>
							</div>
						);
					})}
					{items.length === 0 && staleIds.length === 0 ? (
						<p className="text-xs text-basalt-muted-foreground">None available.</p>
					) : (
						items.map((item) => {
							const checked = selectedSet.has(item.id);
							const id = `rs-${label.toLowerCase()}-${item.id}`;
							return (
								<div key={item.id} className="flex items-center gap-2">
									<Checkbox
										id={id}
										size="sm"
										checked={checked}
										disabled={disabled}
										onCheckedChange={(v) => {
											const next = new Set(selectedIds);
											if (v === true) next.add(item.id);
											else next.delete(item.id);
											onChange([...next].sort((a, b) => a - b));
										}}
									/>
									<Label htmlFor={id} className="truncate text-xs font-normal">
										{item.name}
									</Label>
								</div>
							);
						})
					)}
				</div>
			)}
		</div>
	);
}

export function TokenEditorDialog({
	vm,
	editing,
	initialChannelId,
	onClose,
	onRestoreFocus,
}: {
	vm: ReturnType<typeof createTokensVm>;
	editing: ManagedToken | null;
	initialChannelId?: number | null;
	onClose: () => void;
	onRestoreFocus: () => void;
}) {
	const state = useVm(vm);
	const initialGroup: TokenGroup = editing
		? editing.group
		: initialChannelId != null
			? "channel"
			: "watchlist";
	const initialScopes: TokenScope[] = editing
		? [...editing.scopes]
		: defaultScopesForGroup(initialGroup);
	const initialResourceScope: TokenResourceScope = editing
		? editing.resourceScope
		: defaultResourceScopeForGroup(initialGroup, initialChannelId ?? undefined);

	const [group, setGroup] = useState<TokenGroup>(initialGroup);
	const [label, setLabel] = useState(editing?.label ?? "");
	const [scopes, setScopes] = useState<TokenScope[]>(initialScopes);
	const [resourceScope, setResourceScope] = useState<TokenResourceScope>(initialResourceScope);
	const secretInput = useRef<HTMLInputElement>(null);

	const watchlistIdsPresent = new Set(state.watchlists.map((w) => w.id));
	const channelIdsPresent = new Set(state.channels.map((c) => c.id));
	const hasStaleWatchlists =
		Array.isArray(resourceScope.watchlists) &&
		resourceScope.watchlists.some((id) => !watchlistIdsPresent.has(id));
	const hasStaleChannels =
		Array.isArray(resourceScope.channels) &&
		resourceScope.channels.some((id) => !channelIdsPresent.has(id));

	const showWatchlistScope =
		hasWatchlistScope(scopes) || hasQueryScope(scopes) || hasStaleWatchlists;
	const showChannelScope = hasChannelScope(scopes) || hasQueryScope(scopes) || hasStaleChannels;
	const normalizedResourceScope: TokenResourceScope = {
		watchlists: hasWatchlistScope(scopes) || hasQueryScope(scopes) ? resourceScope.watchlists : [],
		channels: hasChannelScope(scopes) || hasQueryScope(scopes) ? resourceScope.channels : [],
	};
	const validation = parseTokenInput({
		label: label || "x",
		group,
		scopes,
		resourceScope: normalizedResourceScope,
	});

	useUnsavedDraft(
		state.busy ||
			(!state.secret &&
				(label !== (editing?.label ?? "") ||
					group !== initialGroup ||
					JSON.stringify(scopes) !== JSON.stringify(initialScopes) ||
					JSON.stringify(resourceScope) !== JSON.stringify(initialResourceScope))),
	);

	useEffect(() => {
		if (!state.secret) return;
		const frame = requestAnimationFrame(() => secretInput.current?.select());
		return () => cancelAnimationFrame(frame);
	}, [state.secret]);

	const selectedScopes = new Set<TokenScope>(scopes);
	const toggleScope = (scope: TokenScope, checked: boolean) => {
		const next = new Set(selectedScopes);
		if (checked) next.add(scope);
		else next.delete(scope);
		const ordered = ALL_TOKEN_SCOPES.filter((s) => next.has(s));
		setScopes(ordered);
		if (
			checked &&
			hasWatchlistScope([scope]) &&
			Array.isArray(resourceScope.watchlists) &&
			resourceScope.watchlists.length === 0
		) {
			setResourceScope((rs) => ({ ...rs, watchlists: "all" }));
		}
		if (
			checked &&
			hasChannelScope([scope]) &&
			Array.isArray(resourceScope.channels) &&
			resourceScope.channels.length === 0
		) {
			setResourceScope((rs) => ({
				...rs,
				channels: initialChannelId != null ? [initialChannelId] : "all",
			}));
		}
	};

	const applyPreset = (nextGroup: TokenGroup) => {
		setGroup(nextGroup);
		if (!editing) {
			setScopes(defaultScopesForGroup(nextGroup));
			setResourceScope(defaultResourceScopeForGroup(nextGroup, initialChannelId ?? undefined));
		}
	};

	const toggleScopeGroup = (groupScopes: readonly TokenScope[]) => {
		const allSelected = groupScopes.every((s) => selectedScopes.has(s));
		const next = new Set(selectedScopes);
		for (const s of groupScopes) {
			if (allSelected) next.delete(s);
			else next.add(s);
		}
		setScopes(ALL_TOKEN_SCOPES.filter((s) => next.has(s)));
	};

	const submit = async () => {
		const input = { label, group, scopes, resourceScope: normalizedResourceScope };
		if (editing) {
			if (await vm.update(editing.id, input)) onClose();
			return;
		}
		await vm.create(input);
	};

	return (
		<Dialog
			open
			onOpenChange={(open) => {
				if (!open && !state.busy) onClose();
			}}
		>
			<DialogContent
				size="lg"
				className="max-h-[90vh] overflow-y-auto"
				onCloseAutoFocus={(event) => {
					event.preventDefault();
					onRestoreFocus();
				}}
			>
				<DialogHeader>
					<DialogTitle>
						{state.secret ? "Save this token now" : editing ? "Edit token" : "Create token"}
					</DialogTitle>
					<DialogDescription>
						{state.secret
							? "This is the only time the full secret is shown. Store it securely before closing."
							: "Choose a permission group preset, customize scopes orthogonally, and set resource boundaries."}
					</DialogDescription>
				</DialogHeader>
				{state.secret ? (
					<div className="space-y-4">
						<Field label="Token secret" htmlFor="created-token-secret">
							<div className="flex items-center gap-2">
								<Input
									ref={secretInput}
									id="created-token-secret"
									readOnly
									value={state.secret}
									className="min-w-0 flex-1 font-mono text-xs"
								/>
								<CopyTextButton text={state.secret} label="Copy" size="md" />
							</div>
						</Field>
						<DialogFooter>
							<Button onClick={onClose}>Done</Button>
						</DialogFooter>
					</div>
				) : (
					<form
						className="space-y-4"
						onSubmit={(event) => {
							event.preventDefault();
							void submit();
						}}
					>
						<div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
							<Field label="Token name" htmlFor="token-label" required>
								<Input
									id="token-label"
									value={label}
									onChange={(event) => setLabel(event.target.value)}
									placeholder="e.g. Daily agent, CI publisher"
									maxLength={64}
									disabled={state.busy}
									autoFocus
								/>
							</Field>
							<Field label="Group" htmlFor="token-group">
								<Select
									value={group}
									onValueChange={(value) => applyPreset(value as TokenGroup)}
									disabled={state.busy}
								>
									<SelectTrigger id="token-group">
										<SelectValue />
									</SelectTrigger>
									<SelectContent>
										<SelectItem value="query">Query</SelectItem>
										<SelectItem value="watchlist">Watchlist ingestion</SelectItem>
										<SelectItem value="channel">Channel publishing</SelectItem>
										<SelectItem value="admin">Site Admin</SelectItem>
									</SelectContent>
								</Select>
							</Field>
						</div>

						<fieldset className="space-y-3">
							<legend className="text-sm font-medium text-basalt-foreground">Permissions</legend>
							<div className="space-y-3">
								{SCOPE_GROUPS.map((sg) => {
									const allChecked = sg.scopes.every((s) => selectedScopes.has(s));
									return (
										<div
											key={sg.key}
											className="space-y-2 rounded-basalt-md border border-basalt-border p-3"
										>
											<div className="flex items-center justify-between gap-2">
												<span className="text-xs font-semibold text-basalt-foreground">
													{sg.title}
												</span>
												<Button
													type="button"
													variant="ghost"
													size="sm"
													className="h-6 shrink-0 whitespace-nowrap px-2 text-xs"
													disabled={state.busy}
													onClick={() => toggleScopeGroup(sg.scopes)}
												>
													{allChecked ? "Clear" : "Select all"}
												</Button>
											</div>
											{sg.key === "admin" && (
												<p className="text-basalt-xs text-basalt-muted-foreground">
													Account-wide structural management; not restricted by Resource scope.
													Token administration and zhe.to secrets remain browser-only.
												</p>
											)}
											<div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
												{sg.scopes.map((scope) => {
													const meta = SCOPE_META[scope];
													const id = `scope-${scope.replace(":", "-")}`;
													return (
														<div key={scope} className="flex items-start gap-2">
															<Checkbox
																id={id}
																checked={selectedScopes.has(scope)}
																disabled={state.busy}
																onCheckedChange={(checked) => toggleScope(scope, checked === true)}
															/>
															<Label
																htmlFor={id}
																className="flex flex-col items-start gap-0.5 font-normal"
															>
																<span className="font-mono text-xs font-medium text-basalt-foreground">
																	{meta.label}
																</span>
																<span className="text-basalt-xs text-basalt-muted-foreground">
																	{meta.description}
																</span>
															</Label>
														</div>
													);
												})}
											</div>
										</div>
									);
								})}
							</div>
						</fieldset>

						{(showWatchlistScope || showChannelScope) && (
							<fieldset className="space-y-2">
								<legend className="text-sm font-medium text-basalt-foreground">
									Resource scope
								</legend>
								<div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
									{showWatchlistScope && (
										<ResourceTargetPicker
											label="Watchlists"
											items={state.watchlists}
											value={resourceScope.watchlists}
											disabled={state.busy}
											onChange={(watchlists) => setResourceScope((rs) => ({ ...rs, watchlists }))}
										/>
									)}
									{showChannelScope && (
										<ResourceTargetPicker
											label="Channels"
											items={state.channels}
											value={resourceScope.channels}
											disabled={state.busy}
											onChange={(channels) => setResourceScope((rs) => ({ ...rs, channels }))}
										/>
									)}
								</div>
							</fieldset>
						)}

						{!validation.ok && (
							<p role="alert" className="text-xs text-basalt-danger">
								{validation.error}
							</p>
						)}
						{state.error && (
							<Banner role="alert" tone="danger" size="sm" description={state.error} />
						)}
						<DialogFooter>
							<Button type="button" variant="outline" disabled={state.busy} onClick={onClose}>
								Cancel
							</Button>
							<Button type="submit" disabled={state.busy || !label.trim() || !validation.ok}>
								{editing ? "Save changes" : "Create token"}
							</Button>
						</DialogFooter>
					</form>
				)}
			</DialogContent>
		</Dialog>
	);
}
