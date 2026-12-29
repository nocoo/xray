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
	CHANNEL_TOKEN_SCOPES,
	type ManagedToken,
	type QueryTokenAccess,
	type TokenKind,
	WATCHLIST_TOKEN_SCOPES,
} from "@xray/shared";
import { useEffect, useRef, useState } from "react";

import { useUnsavedDraft } from "@/hooks/use-unsaved-draft";
import type { createTokensVm } from "@/viewmodels/tokens-vm";
import { useVm } from "@/viewmodels/use-vm";

import { CopyTextButton } from "./copy-text-button";
import { QueryTokenAccessFields } from "./query-token-access";

const SCOPE_META: Record<string, { label: string; description: string }> = {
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
};

function defaultScopesFor(kind: TokenKind): string[] {
	if (kind === "channel") return [...CHANNEL_TOKEN_SCOPES];
	if (kind === "watchlist") return [...WATCHLIST_TOKEN_SCOPES];
	return [];
}

function ScopeCheckboxes({
	kind,
	scopes,
	onChange,
	disabled,
}: {
	kind: "watchlist" | "channel";
	scopes: string[];
	onChange: (next: string[]) => void;
	disabled: boolean;
}) {
	const catalog = kind === "channel" ? CHANNEL_TOKEN_SCOPES : WATCHLIST_TOKEN_SCOPES;
	const selected = new Set(scopes);
	const toggle = (scope: string, checked: boolean) => {
		const next = new Set(selected);
		if (checked) next.add(scope);
		else next.delete(scope);
		onChange(catalog.filter((s) => next.has(s)));
	};
	return (
		<fieldset className="space-y-2">
			<legend className="text-sm font-medium text-basalt-foreground">Permissions</legend>
			<div className="grid gap-2 sm:grid-cols-2">
				{catalog.map((scope) => {
					const meta = SCOPE_META[scope] ?? { label: scope, description: "" };
					const id = `scope-${scope.replace(":", "-")}`;
					return (
						<div key={scope} className="flex items-start gap-2">
							<Checkbox
								id={id}
								checked={selected.has(scope)}
								disabled={disabled}
								onCheckedChange={(checked) => toggle(scope, checked === true)}
							/>
							<Label htmlFor={id} className="flex flex-col items-start gap-1 font-normal">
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
			{scopes.length === 0 && (
				<p role="alert" className="text-xs text-basalt-danger">
					Select at least one permission scope.
				</p>
			)}
		</fieldset>
	);
}

export function TokenEditorDialog({
	vm,
	editing,
	fixedChannel,
	onClose,
	onRestoreFocus,
}: {
	vm: ReturnType<typeof createTokensVm>;
	editing: ManagedToken | null;
	fixedChannel?: { id: number; name: string };
	onClose: () => void;
	onRestoreFocus: () => void;
}) {
	const state = useVm(vm);
	const initialKind: TokenKind = fixedChannel ? "channel" : (editing?.kind ?? "watchlist");
	const [kind, setKind] = useState<TokenKind>(initialKind);
	const [label, setLabel] = useState(editing?.label ?? "");
	const [channelId, setChannelId] = useState(fixedChannel ? String(fixedChannel.id) : "");
	const initialScopes = editing ? [...editing.scopes] : defaultScopesFor(initialKind);
	const [scopes, setScopes] = useState<string[]>(initialScopes);
	const initialAccess: QueryTokenAccess = editing?.queryAccess ?? {
		mode: "all",
		watchlistIds: [],
		channelIds: [],
	};
	const [access, setAccess] = useState(initialAccess);
	const secretInput = useRef<HTMLInputElement>(null);
	const selectedChannel =
		fixedChannel ?? state.channels.find((channel) => channel.id === Number(channelId));
	const count = access.watchlistIds.length + access.channelIds.length;
	const invalidAccess =
		kind === "query" && access.mode === "selected" && (count === 0 || count > 100);
	const invalidScopes = (kind === "watchlist" || kind === "channel") && scopes.length === 0;
	useUnsavedDraft(
		state.busy ||
			(!state.secret &&
				(label !== (editing?.label ?? "") ||
					JSON.stringify(access) !== JSON.stringify(initialAccess) ||
					JSON.stringify(scopes) !== JSON.stringify(initialScopes) ||
					(!editing && !fixedChannel && channelId !== "") ||
					(!editing && !fixedChannel && kind !== "watchlist"))),
	);
	useEffect(() => {
		if (state.secret) secretInput.current?.focus();
	}, [state.secret]);
	function close() {
		if (!state.busy) onClose();
	}
	const editTitle =
		editing?.kind === "query"
			? "Edit query token"
			: editing?.kind === "channel"
				? "Edit channel token"
				: "Edit watchlist token";
	const editDescription =
		editing?.kind === "query"
			? "Access changes invalidate existing query cursors."
			: "Permission changes take effect immediately for this key.";
	return (
		<Dialog
			open
			onOpenChange={(open) => {
				if (!open) close();
			}}
		>
			<DialogContent
				size="lg"
				disablePointerDismissal
				{...(!state.secret && !editing && { "aria-describedby": undefined })}
				onEscapeKeyDown={(event) => {
					if (state.busy) event.preventDefault();
				}}
				onCloseAutoFocus={(event) => {
					event.preventDefault();
					onRestoreFocus();
				}}
			>
				<DialogHeader>
					<DialogTitle>
						{state.secret
							? "Token created"
							: editing
								? editTitle
								: fixedChannel
									? "Create push token"
									: "Create token"}
					</DialogTitle>
					{(state.secret || editing) && (
						<DialogDescription>
							{state.secret ? "This key is shown only once." : editDescription}
						</DialogDescription>
					)}
				</DialogHeader>
				{state.secret ? (
					<div className="space-y-basalt-layout">
						<Field label="API key" htmlFor="new-token-secret">
							<Input
								id="new-token-secret"
								ref={secretInput}
								readOnly
								value={state.secret}
								className="font-mono text-xs"
								onFocus={(event) => event.target.select()}
							/>
						</Field>
						<CopyTextButton text={state.secret} label="Copy key" className="w-full" />
						<DialogFooter>
							<Button onClick={close}>Done</Button>
						</DialogFooter>
					</div>
				) : (
					<form
						className="space-y-basalt-layout"
						onSubmit={async (event) => {
							event.preventDefault();
							if (
								invalidAccess ||
								invalidScopes ||
								(!editing && kind === "channel" && !selectedChannel)
							)
								return;
							if (editing) {
								if (editing.kind === "query") {
									if (await vm.updateQuery(editing, label, access)) onClose();
								} else if (await vm.rename(editing, label, scopes)) {
									onClose();
								}
							} else if (kind === "query") {
								await vm.createQuery(label, access);
							} else {
								await vm.create(
									label,
									kind === "channel" ? (selectedChannel ?? null) : null,
									scopes,
								);
							}
						}}
					>
						<Field label="Token name" htmlFor="token-name" required>
							<Input
								id="token-name"
								value={label}
								onChange={(event) => setLabel(event.target.value)}
								maxLength={64}
								required
								disabled={state.busy}
								placeholder="Daily research agent"
							/>
						</Field>
						{!editing && !fixedChannel && (
							<Field
								label="Token type"
								htmlFor="token-type"
								hint={kind === "watchlist" ? "Applies to all watchlists." : undefined}
							>
								<Select
									value={kind}
									onValueChange={(value) => {
										const nextKind = value as TokenKind;
										setKind(nextKind);
										setScopes(defaultScopesFor(nextKind));
									}}
									disabled={state.busy}
								>
									<SelectTrigger id="token-type">
										<SelectValue />
									</SelectTrigger>
									<SelectContent>
										<SelectItem value="watchlist">Watchlist ingestion</SelectItem>
										<SelectItem value="channel">Channel publishing</SelectItem>
										<SelectItem value="query">Read-only query</SelectItem>
									</SelectContent>
								</Select>
							</Field>
						)}
						{!editing && kind === "channel" && !fixedChannel && (
							<Field
								label="Channel"
								htmlFor="token-channel"
								hint={
									state.channels.length ? "Cannot be changed later." : "Create a channel first."
								}
								required
							>
								<Select
									value={channelId}
									onValueChange={setChannelId}
									disabled={state.busy || state.loading}
								>
									<SelectTrigger id="token-channel">
										<SelectValue placeholder="Choose a channel" />
									</SelectTrigger>
									<SelectContent>
										{state.channels.map((channel) => (
											<SelectItem key={channel.id} value={String(channel.id)}>
												{channel.name}
											</SelectItem>
										))}
									</SelectContent>
								</Select>
							</Field>
						)}
						{(kind === "watchlist" || kind === "channel") && (
							<ScopeCheckboxes
								kind={kind}
								scopes={scopes}
								onChange={setScopes}
								disabled={state.busy}
							/>
						)}
						{kind === "query" && (
							<QueryTokenAccessFields
								access={access}
								onChange={setAccess}
								watchlists={state.watchlists}
								channels={state.channels}
								disabled={state.busy || state.loading}
							/>
						)}
						{state.error && (
							<Banner role="alert" tone="danger" size="sm" description={state.error} />
						)}
						<DialogFooter>
							<Button type="button" variant="outline" disabled={state.busy} onClick={close}>
								Cancel
							</Button>
							<Button
								type="submit"
								loading={state.busy}
								disabled={
									!label.trim() ||
									invalidAccess ||
									invalidScopes ||
									(!editing && kind === "channel" && !selectedChannel)
								}
							>
								{editing ? "Save changes" : "Create token"}
							</Button>
						</DialogFooter>
					</form>
				)}
			</DialogContent>
		</Dialog>
	);
}
