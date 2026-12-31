import { ConfirmDialog } from "@nocoo/basalt";
import type { ManagedToken } from "@xray/shared";
import { type MouseEvent, useCallback, useEffect, useRef, useState } from "react";

import { TokenEditorDialog } from "@/components/token-editor-dialog";
import type { createTokensVm } from "@/viewmodels/tokens-vm";

type TokensVm = ReturnType<typeof createTokensVm>;

export function useTokenManagement(vm: TokensVm, onMutated?: () => void) {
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

	const restoreFocus = useCallback(() => {
		(actionButton.current?.isConnected ? actionButton.current : createButton.current)?.focus();
	}, []);

	const closeEditor = useCallback(() => {
		setCreating(false);
		setEditing(null);
		vm.clearSecret();
		vm.setState({ error: null });
		onMutated?.();
	}, [vm, onMutated]);

	const openCreate = useCallback(() => {
		actionButton.current = null;
		vm.setState({ error: null });
		setCreating(true);
	}, [vm]);

	const openEdit = useCallback(
		(token: ManagedToken, event: MouseEvent<HTMLButtonElement>) => {
			actionButton.current = event.currentTarget;
			vm.setState({ error: null });
			setEditing(token);
		},
		[vm],
	);

	const openRevoke = useCallback(
		(token: ManagedToken, event: MouseEvent<HTMLButtonElement>) => {
			event.currentTarget.focus();
			actionButton.current = event.currentTarget;
			vm.setState({ error: null });
			setRevoking(token);
		},
		[vm],
	);

	return {
		creating,
		editing,
		revoking,
		setRevoking,
		hasActiveDialog: creating || editing !== null || revoking !== null,
		createButton,
		restoreFocus,
		closeEditor,
		openCreate,
		openEdit,
		openRevoke,
	};
}

export function TokenManagementDialogs({
	vm,
	mgmt,
	error,
	busy,
	initialChannelId,
	revokeTitle,
	revokeDescription,
	onRevoked,
}: {
	vm: TokensVm;
	mgmt: ReturnType<typeof useTokenManagement>;
	error: string | null;
	busy: boolean;
	initialChannelId?: number | null;
	revokeTitle: string;
	revokeDescription: (label: string | undefined) => string;
	onRevoked?: () => void;
}) {
	return (
		<>
			{(mgmt.creating || mgmt.editing !== null) && (
				<TokenEditorDialog
					key={mgmt.editing ? `edit-${mgmt.editing.id}` : `create-${initialChannelId ?? "all"}`}
					vm={vm}
					editing={mgmt.editing}
					initialChannelId={initialChannelId}
					onClose={mgmt.closeEditor}
					onRestoreFocus={mgmt.restoreFocus}
				/>
			)}
			<ConfirmDialog
				open={!!mgmt.revoking}
				onCloseAutoFocus={(event) => {
					event.preventDefault();
					mgmt.restoreFocus();
				}}
				onOpenChange={(open) => {
					if (!open) mgmt.setRevoking(null);
				}}
				title={revokeTitle}
				description={
					<>
						<span className="[overflow-wrap:anywhere]">
							{revokeDescription(mgmt.revoking?.label)}
						</span>
						{error && (
							<span role="alert" className="mt-2 block text-basalt-danger">
								{error}
							</span>
						)}
					</>
				}
				confirmLabel="Revoke"
				variant="destructive"
				loading={busy}
				onConfirm={async () => {
					if (mgmt.revoking && (await vm.revoke(mgmt.revoking))) {
						mgmt.setRevoking(null);
						onRevoked?.();
					}
				}}
			/>
		</>
	);
}
