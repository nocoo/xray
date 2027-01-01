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
	Label,
	SegmentControl,
} from "@nocoo/basalt";
import { Banner } from "@nocoo/basalt/components/banner";
import { InputGroup } from "@nocoo/basalt/components/input-group";
import { Textarea } from "@nocoo/basalt/components/textarea";
import { Pencil, UserPlus } from "@nocoo/basalt/icons";
import type { SourceType } from "@xray/shared";
import { useEffect, useId, useState } from "react";

import { addGroupMember } from "@/api/groups";
import { addMember, type Member, patchMember } from "@/api/watchlists";
import { TagChecklist, useTags } from "@/components/tags-context";
import { useUnsavedDraft } from "@/hooks/use-unsaved-draft";
import { useVm } from "@/viewmodels/use-vm";

export type AddMemberTarget =
	{ kind: "watchlist"; id: number; name?: string } | { kind: "group"; id: number; name?: string };

type MemberDialogProps =
	| {
			mode: "add";
			open: boolean;
			onOpenChange: (open: boolean) => void;
			target: AddMemberTarget | null;
			onSaved?: () => void;
	  }
	| {
			mode: "edit";
			open: boolean;
			onOpenChange: (open: boolean) => void;
			watchlistId: number;
			member: Member | null;
			onSaved?: () => void;
	  };

export function MemberDialog(props: MemberDialogProps) {
	const { open, onOpenChange, onSaved } = props;
	const isEdit = props.mode === "edit";
	const member = isEdit ? props.member : null;
	const target = !isEdit ? props.target : null;

	const handleId = useId();
	const displayNameId = useId();
	const noteId = useId();
	const tagsVm = useTags();
	const { tags, error: tagsError } = useVm(tagsVm);
	const [handle, setHandle] = useState("");
	const [displayName, setDisplayName] = useState("");
	const [note, setNote] = useState("");
	const [sourceType, setSourceType] = useState<SourceType>("x.com");
	const [selectedTagIds, setSelectedTagIds] = useState<number[]>([]);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const isDirty = isEdit
		? open &&
			Boolean(member) &&
			(saving ||
				displayName !== (member?.displayName ?? "") ||
				note !== (member?.note ?? "") ||
				selectedTagIds.length !== (member?.tags.length ?? 0) ||
				selectedTagIds.some((id) => !member?.tags.some((tag) => tag.id === id)))
		: open &&
			(saving ||
				handle !== "" ||
				displayName !== "" ||
				note !== "" ||
				sourceType !== "x.com" ||
				selectedTagIds.length > 0);
	useUnsavedDraft(isDirty);

	useEffect(() => {
		if (!open) return;
		setError(null);
		setSaving(false);
		if (isEdit) {
			if (!member) return;
			setDisplayName(member.displayName ?? "");
			setNote(member.note ?? "");
			setSelectedTagIds(member.tags.map((t) => t.id));
		} else {
			setHandle("");
			setDisplayName("");
			setNote("");
			setSourceType("x.com");
			setSelectedTagIds([]);
		}
	}, [open, isEdit, member]);

	const submit = async (e: React.FormEvent) => {
		e.preventDefault();
		if (isEdit) {
			if (!member) return;
			setSaving(true);
			setError(null);
			try {
				await patchMember(props.watchlistId, member.id, {
					displayName: displayName.trim() || null,
					note: note.trim() || null,
					tagIds: selectedTagIds,
				});
				onOpenChange(false);
				onSaved?.();
			} catch (err) {
				setError(err instanceof Error ? err.message : String(err));
			} finally {
				setSaving(false);
			}
			return;
		}
		if (!target) return;
		const h = handle.trim().replace(/^@/, "");
		if (!h) {
			setError("Handle is required");
			return;
		}
		setSaving(true);
		setError(null);
		try {
			if (target.kind === "watchlist") {
				await addMember(target.id, {
					sourceType,
					handle: h,
					displayName: displayName.trim() || null,
					note: note.trim() || null,
					tagIds: selectedTagIds.length ? selectedTagIds : undefined,
				});
			} else {
				await addGroupMember(target.id, {
					sourceType,
					handle: h,
					displayName: displayName.trim() || null,
				});
			}
			onOpenChange(false);
			onSaved?.();
		} catch (err) {
			setError(err instanceof Error ? err.message : String(err));
		} finally {
			setSaving(false);
		}
	};

	const title = isEdit
		? "Edit member"
		: target?.kind === "group"
			? `Add to ${target.name ?? "group"}`
			: `Add to ${target?.name ?? "watchlist"}`;
	const handleLabel = member
		? member.sourceType === "x.com"
			? `@${member.handle}`
			: member.handle
		: "";
	const showWatchlistFields = isEdit || target?.kind === "watchlist";
	const HeaderIcon = isEdit ? Pencil : UserPlus;

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent {...(!(isEdit && handleLabel) && { "aria-describedby": undefined })}>
				<form onSubmit={(e) => void submit(e)} className="grid min-w-0 grid-cols-1 gap-5">
					<DialogHeader>
						<div className="mb-1 flex items-center gap-3">
							<div className="flex h-10 w-10 items-center justify-center rounded-basalt-md bg-basalt-primary/15 text-basalt-primary">
								<HeaderIcon className="h-5 w-5" strokeWidth={2} />
							</div>
							<div>
								<DialogTitle>{title}</DialogTitle>
								{isEdit && handleLabel && <DialogDescription>{handleLabel}</DialogDescription>}
							</div>
						</div>
					</DialogHeader>

					<div className="grid min-w-0 grid-cols-1 gap-4">
						{!isEdit && (
							<>
								<SegmentControl
									legend="Source"
									appearance="surface"
									fullWidth
									value={sourceType}
									onValueChange={(v) => setSourceType(v as SourceType)}
									options={[
										{ value: "x.com", label: "x.com" },
										{ value: "custom", label: "Custom" },
									]}
								/>
								<div className="grid min-w-0 grid-cols-1 gap-2">
									<Label htmlFor={handleId}>{sourceType === "x.com" ? "Username" : "Handle"}</Label>
									<InputGroup>
										{sourceType === "x.com" && <InputGroup.Addon>@</InputGroup.Addon>}
										<InputGroup.Input
											id={handleId}
											autoFocus
											placeholder={sourceType === "x.com" ? "karpathy" : "newsletter-id"}
											value={handle}
											onChange={(e) => setHandle(e.target.value)}
											maxLength={80}
										/>
									</InputGroup>
								</div>
							</>
						)}
						<Field label="Display name" htmlFor={displayNameId}>
							<Input
								id={displayNameId}
								placeholder="Optional display name"
								value={displayName}
								onChange={(e) => setDisplayName(e.target.value)}
								maxLength={80}
								disabled={saving}
							/>
						</Field>
						{showWatchlistFields && (
							<>
								<TagChecklist
									tags={tags}
									selectedIds={selectedTagIds}
									onChange={setSelectedTagIds}
									error={tagsError}
								/>
								<Field label="Note">
									<Textarea
										id={noteId}
										placeholder="Optional private note"
										value={note}
										onChange={(e) => setNote(e.target.value)}
										rows={2}
										maxLength={200}
									/>
								</Field>
							</>
						)}
						{error && <Banner tone="danger" size="sm" description={error} />}
					</div>

					<DialogFooter>
						<Button
							type="button"
							variant="ghost"
							onClick={() => onOpenChange(false)}
							disabled={saving}
						>
							Cancel
						</Button>
						<Button type="submit" disabled={saving || (isEdit ? !member : !handle.trim())}>
							{!isEdit && <UserPlus className="h-4 w-4" />}
							{isEdit ? (saving ? "Saving…" : "Save") : saving ? "Adding…" : "Add member"}
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}
