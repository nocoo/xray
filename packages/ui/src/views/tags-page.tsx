import { usePageBreadcrumbs } from "@/components/layout/breadcrumbs-context";
import { TagsSettings } from "@/components/tags-settings";

export function TagsPage() {
	usePageBreadcrumbs([{ label: "Tags" }]);
	return <TagsSettings />;
}
