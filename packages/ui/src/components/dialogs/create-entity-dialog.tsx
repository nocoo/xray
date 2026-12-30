import {
	Button,
	Dialog,
	DialogContent,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	Field,
	Input,
} from "@nocoo/basalt";
import { Banner } from "@nocoo/basalt/components/banner";
import { Textarea } from "@nocoo/basalt/components/textarea";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router";

import { createGroup } from "@/api/groups";
import { createWatchlist } from "@/api/watchlists";
import { WatchlistIconPicker } from "@/components/watchlist-icon-picker";
import { useUnsavedDraft } from "@/hooks/use-unsaved-draft";
import { cn, getAvatarColor } from "@/lib/utils";
import { resolveIcon } from "@/lib/watchlist-icons";

const ENTITY_CONFIG = {
	watchlist: {
		title: "New watchlist",
		defaultIcon: "eye",
		namePlaceholder: "e.g. AI founders",
		descPlaceholder: "Optional note about this list",
		submitLabel: "Create watchlist",
		create: (input: { name: string; description: string | null; icon: string }) =>
			createWatchlist(input).then((wl) => `/watchlist/${wl.id}`),
	},
	group: {
		title: "New group",
		defaultIcon: "users",
		namePlaceholder: "e.g. Following archive",
		descPlaceholder: "Optional",
		submitLabel: "Create group",
		create: (input: { name: string; description: string | null; icon: string }) =>
			createGroup(input).then((g) => `/groups?id=${g.id}`),
	},
} as const;

export type EntityEditValues = {
	name: string;
	description: string | null;
	icon: string;
};

export function EditEntityDialog({
	kind,
	entity,
	open,
	onOpenChange,
	onSubmit,
}: {
	kind: "watchlist" | "group";
	entity: { id: number; name: string; description: string | null; icon: string } | null;
	open: boolean;
	onOpenChange: (open: boolean) => void;
	onSubmit: (values: EntityEditValues) => Promise<boolean>;
}) {
	const cfg = ENTITY_CONFIG[kind];
	const [name, setName] = useState("");
	const [description, setDescription] = useState("");
	const [icon, setIcon] = useState<string>(cfg.defaultIcon);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const initialName = entity?.name ?? "";
	const initialDescription = entity?.description ?? "";
	const initialIcon = entity?.icon || cfg.defaultIcon;
	useUnsavedDraft(
		open &&
			Boolean(entity) &&
			(saving ||
				name !== initialName ||
				description !== initialDescription ||
				icon !== initialIcon),
	);

	useEffect(() => {
		if (!open || !entity) return;
		setName(entity.name);
		setDescription(entity.description ?? "");
		setIcon(entity.icon || cfg.defaultIcon);
		setError(null);
		setSaving(false);
	}, [open, entity, cfg.defaultIcon]);

	const submit = async (e: React.FormEvent) => {
		e.preventDefault();
		const trimmed = name.trim();
		if (!trimmed) {
			setError("Name is required");
			return;
		}
		setSaving(true);
		setError(null);
		try {
			const ok = await onSubmit({
				name: trimmed,
				description: description.trim() || null,
				icon,
			});
			if (ok) onOpenChange(false);
		} catch (err) {
			setError(err instanceof Error ? err.message : String(err));
		} finally {
			setSaving(false);
		}
	};

	const PreviewIcon = resolveIcon(icon);

	return (
		<Dialog
			open={open}
			onOpenChange={(next) => {
				if (!saving) onOpenChange(next);
			}}
		>
			<DialogContent aria-describedby={undefined}>
				<form onSubmit={(e) => void submit(e)} className="grid gap-5">
					<DialogHeader>
						<div className="mb-1 flex items-center gap-3">
							<div
								className={cn(
									"flex h-10 w-10 items-center justify-center rounded-basalt-md",
									getAvatarColor(name || kind),
								)}
							>
								<PreviewIcon className="h-5 w-5" strokeWidth={2} />
							</div>
							<DialogTitle>{kind === "watchlist" ? "Edit watchlist" : "Edit group"}</DialogTitle>
						</div>
					</DialogHeader>

					<div className="grid gap-4">
						<Field label="Name" required>
							<Input
								autoFocus
								placeholder={cfg.namePlaceholder}
								value={name}
								onChange={(e) => setName(e.target.value)}
								maxLength={80}
								disabled={saving}
							/>
						</Field>
						<Field label="Description">
							<Textarea
								placeholder={cfg.descPlaceholder}
								value={description}
								onChange={(e) => setDescription(e.target.value)}
								rows={2}
								maxLength={280}
								disabled={saving}
							/>
						</Field>
						<Field label="Icon">
							<WatchlistIconPicker value={icon} onValueChange={setIcon} />
						</Field>
						{error && <Banner role="alert" tone="danger" size="sm" description={error} />}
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
						<Button type="submit" loading={saving} disabled={saving || !name.trim()}>
							Save changes
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}

export function CreateEntityDialog({
	kind,
	open,
	onOpenChange,
	onCreated,
}: {
	kind: "watchlist" | "group";
	open: boolean;
	onOpenChange: (open: boolean) => void;
	onCreated?: () => void;
}) {
	const cfg = ENTITY_CONFIG[kind];
	const navigate = useNavigate();
	const [name, setName] = useState("");
	const [description, setDescription] = useState("");
	const [icon, setIcon] = useState<string>(cfg.defaultIcon);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);
	useUnsavedDraft(
		open && (saving || name !== "" || description !== "" || icon !== cfg.defaultIcon),
	);

	useEffect(() => {
		if (!open) return;
		setName("");
		setDescription("");
		setIcon(cfg.defaultIcon);
		setError(null);
		setSaving(false);
	}, [open, cfg.defaultIcon]);

	const submit = async (e: React.FormEvent) => {
		e.preventDefault();
		const trimmed = name.trim();
		if (!trimmed) {
			setError("Name is required");
			return;
		}
		setSaving(true);
		setError(null);
		try {
			const dest = await cfg.create({
				name: trimmed,
				description: description.trim() || null,
				icon,
			});
			onOpenChange(false);
			onCreated?.();
			navigate(dest);
		} catch (err) {
			setError(err instanceof Error ? err.message : String(err));
		} finally {
			setSaving(false);
		}
	};

	const PreviewIcon = resolveIcon(icon);
	const DefaultIcon = resolveIcon(cfg.defaultIcon);

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent aria-describedby={undefined}>
				<form onSubmit={(e) => void submit(e)} className="grid gap-5">
					<DialogHeader>
						<div className="mb-1 flex items-center gap-3">
							<div
								className={cn(
									"flex h-10 w-10 items-center justify-center rounded-basalt-md",
									getAvatarColor(name || kind),
								)}
							>
								<PreviewIcon className="h-5 w-5" strokeWidth={2} />
							</div>
							<DialogTitle>{cfg.title}</DialogTitle>
						</div>
					</DialogHeader>

					<div className="grid gap-4">
						<Field label="Name">
							<Input
								autoFocus
								placeholder={cfg.namePlaceholder}
								value={name}
								onChange={(e) => setName(e.target.value)}
								maxLength={80}
							/>
						</Field>
						<Field label="Description">
							<Textarea
								placeholder={cfg.descPlaceholder}
								value={description}
								onChange={(e) => setDescription(e.target.value)}
								rows={2}
								maxLength={280}
							/>
						</Field>
						<Field label="Icon">
							<WatchlistIconPicker value={icon} onValueChange={setIcon} />
						</Field>
						{error && <Banner role="alert" tone="danger" size="sm" description={error} />}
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
						<Button type="submit" disabled={saving || !name.trim()}>
							<DefaultIcon className="h-4 w-4" />
							{saving ? "Creating…" : cfg.submitLabel}
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}
