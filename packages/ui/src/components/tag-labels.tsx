import { TagBadge } from "@nocoo/basalt/components/tag-badge";
import type { Tag } from "@xray/shared";

export function TagLabels({ tags }: { tags: ReadonlyArray<Tag | string> }) {
	if (!tags.length) return null;
	return (
		<span className="flex min-w-0 flex-wrap gap-1 whitespace-normal">
			{tags.map((tag) => {
				const key = typeof tag === "string" ? tag : tag.id;
				const name = typeof tag === "string" ? tag : tag.name;
				return <TagBadge key={key} name={name} size="sm" className="[overflow-wrap:anywhere]" />;
			})}
		</span>
	);
}
