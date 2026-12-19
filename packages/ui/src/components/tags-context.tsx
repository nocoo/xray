import { Field } from "@nocoo/basalt";
import { Banner } from "@nocoo/basalt/components/banner";
import { TagBadge } from "@nocoo/basalt/components/tag-badge";
import { ToggleGroup, ToggleGroupItem } from "@nocoo/basalt/components/toggle-group";
import type { Tag } from "@xray/shared";
import { createContext, type ReactNode, useContext, useEffect, useMemo } from "react";

import * as tagsApi from "@/api/tags";
import { createTagsVm, type TagsVm } from "@/viewmodels/tags-vm";

const TagsContext = createContext<TagsVm | null>(null);

export function TagsProvider({ children }: { children: ReactNode }) {
	const vm = useMemo(() => createTagsVm(tagsApi), []);
	useEffect(() => {
		void vm.load();
	}, [vm]);
	return <TagsContext.Provider value={vm}>{children}</TagsContext.Provider>;
}

export function useTags(): TagsVm {
	const vm = useContext(TagsContext);
	if (!vm) throw new Error("TagsProvider is required");
	return vm;
}

export function TagChecklist({
	tags,
	selectedIds,
	onChange,
	error,
}: {
	tags: Tag[];
	selectedIds: number[];
	onChange: (ids: number[]) => void;
	error?: string | null;
}) {
	return (
		<>
			{error && <Banner tone="danger" size="sm" description={`Failed to load tags: ${error}`} />}
			{tags.length > 0 && (
				<Field label="Tags">
					<ToggleGroup
						type="multiple"
						value={selectedIds.map(String)}
						onValueChange={(vals) => onChange(vals.map(Number))}
						className="flex flex-wrap gap-2"
					>
						{tags.map((tag) => (
							<ToggleGroupItem key={tag.id} value={String(tag.id)}>
								<TagBadge name={tag.name} size="sm" className="[overflow-wrap:anywhere]" />
							</ToggleGroupItem>
						))}
					</ToggleGroup>
				</Field>
			)}
		</>
	);
}
