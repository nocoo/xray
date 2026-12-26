import {
	Button,
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	Field,
	Input,
} from "@nocoo/basalt";
import { Banner } from "@nocoo/basalt/components/banner";
import { Pencil } from "@nocoo/basalt/icons";
import { useEffect, useId, useState } from "react";

import { useUnsavedDraft } from "@/hooks/use-unsaved-draft";

export function NameDialog({
	open = true,
	onOpenChange,
	title = "Rename",
	description,
	fieldLabel = "Name",
	submitLabel = "Save",
	initialName,
	maxLength = 80,
	busy: externalBusy,
	error: externalError,
	onSubmit,
	onRestoreFocus,
}: {
	open?: boolean;
	onOpenChange: (open: boolean) => void;
	title?: string;
	description?: string;
	fieldLabel?: string;
	submitLabel?: string;
	initialName: string;
	maxLength?: number;
	busy?: boolean;
	error?: string | null;
	onSubmit: (name: string) => Promise<unknown>;
	onRestoreFocus?: () => void;
}) {
	const nameId = useId();
	const [name, setName] = useState(initialName);
	const [saving, setSaving] = useState(false);
	const [localError, setLocalError] = useState<string | null>(null);
	const busy = externalBusy ?? saving;
	const error = externalError ?? localError;
	useUnsavedDraft(open && (busy || name.trim() !== initialName.trim()));

	useEffect(() => {
		if (!open) return;
		setName(initialName);
		setLocalError(null);
		setSaving(false);
	}, [open, initialName]);

	const submit = async (e: React.FormEvent) => {
		e.preventDefault();
		const trimmed = name.trim();
		if (!trimmed) {
			setLocalError(`${fieldLabel} is required`);
			return;
		}
		if (trimmed === initialName.trim()) {
			onOpenChange(false);
			return;
		}
		setSaving(true);
		setLocalError(null);
		try {
			const res = await onSubmit(trimmed);
			if (res !== false && res !== undefined) onOpenChange(false);
		} catch (err) {
			setLocalError(err instanceof Error ? err.message : String(err));
		} finally {
			setSaving(false);
		}
	};

	return (
		<Dialog
			open={open}
			onOpenChange={(next) => {
				if (!next && !busy) onOpenChange(false);
			}}
		>
			<DialogContent
				disablePointerDismissal
				{...(!description && { "aria-describedby": undefined })}
				onCloseAutoFocus={
					onRestoreFocus
						? (event) => {
								event.preventDefault();
								onRestoreFocus();
							}
						: undefined
				}
				onEscapeKeyDown={(event) => {
					if (busy) event.preventDefault();
				}}
			>
				<DialogHeader>
					<div className="mb-1 flex items-center gap-3">
						<div className="flex h-10 w-10 items-center justify-center rounded-basalt-md bg-basalt-primary/15 text-basalt-primary">
							<Pencil className="h-5 w-5" strokeWidth={2} />
						</div>
						<div>
							<DialogTitle>{title}</DialogTitle>
							{description && <DialogDescription>{description}</DialogDescription>}
						</div>
					</div>
				</DialogHeader>

				<form onSubmit={(e) => void submit(e)} className="grid gap-4">
					<Field label={fieldLabel} htmlFor={nameId} required>
						<Input
							id={nameId}
							autoFocus
							value={name}
							onChange={(e) => setName(e.target.value)}
							maxLength={maxLength}
							disabled={busy}
						/>
					</Field>
					{error && <Banner role="alert" tone="danger" size="sm" description={error} />}
					<DialogFooter>
						<Button
							type="button"
							variant="outline"
							onClick={() => onOpenChange(false)}
							disabled={busy}
						>
							Cancel
						</Button>
						<Button
							type="submit"
							loading={busy}
							disabled={busy || !name.trim() || name.trim() === initialName.trim()}
						>
							{submitLabel}
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}
