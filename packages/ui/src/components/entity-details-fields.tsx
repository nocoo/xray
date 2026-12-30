import { Field, Input } from "@nocoo/basalt";
import { Textarea } from "@nocoo/basalt/components/textarea";

import { WatchlistIconPicker } from "@/components/watchlist-icon-picker";

export function EntityDetailsFields({
	name,
	onNameChange,
	description,
	onDescriptionChange,
	icon,
	onIconChange,
	namePlaceholder,
	descPlaceholder,
	disabled = false,
	autoFocusName = false,
	nameRequired = false,
}: {
	name: string;
	onNameChange: (value: string) => void;
	description: string;
	onDescriptionChange: (value: string) => void;
	icon: string;
	onIconChange: (value: string) => void;
	namePlaceholder: string;
	descPlaceholder: string;
	disabled?: boolean;
	autoFocusName?: boolean;
	nameRequired?: boolean;
}) {
	return (
		<>
			<Field label="Name" required={nameRequired || undefined}>
				<Input
					autoFocus={autoFocusName}
					placeholder={namePlaceholder}
					value={name}
					onChange={(e) => onNameChange(e.target.value)}
					maxLength={80}
					disabled={disabled}
				/>
			</Field>
			<Field label="Description">
				<Textarea
					placeholder={descPlaceholder}
					value={description}
					onChange={(e) => onDescriptionChange(e.target.value)}
					rows={2}
					maxLength={280}
					disabled={disabled}
				/>
			</Field>
			<Field label="Icon">
				<WatchlistIconPicker value={icon} onValueChange={onIconChange} disabled={disabled} />
			</Field>
		</>
	);
}
