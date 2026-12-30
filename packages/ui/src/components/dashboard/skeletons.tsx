import { LayerCard } from "@nocoo/basalt";
import { Skeleton } from "@nocoo/basalt/components/skeleton";

export function ChartSkeleton({ className }: { className?: string }) {
	return (
		<LayerCard className={className}>
			<LayerCard.Header>
				<Skeleton className="h-4" width="30%" />
			</LayerCard.Header>
			<LayerCard.Body>
				<Skeleton className="h-50 rounded-basalt-md" />
			</LayerCard.Body>
		</LayerCard>
	);
}
