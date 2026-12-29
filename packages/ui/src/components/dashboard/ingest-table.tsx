import { Badge } from "@nocoo/basalt";
import { Empty } from "@nocoo/basalt/components/empty";
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from "@nocoo/basalt/components/table";

import type { IngestLog } from "@/api/dashboard";
import { RelativeTimestamp } from "@/components/relative-timestamp";

function Metric({
	label,
	value,
	tone,
}: {
	label: string;
	value: number;
	tone: "ok" | "muted" | "bad";
}) {
	return (
		<Badge
			tone={tone === "ok" ? "info" : tone === "bad" ? "danger" : "neutral"}
			className="tabular-nums"
		>
			{label} {value}
		</Badge>
	);
}

export function IngestTable({ logs }: { logs: IngestLog[] }) {
	if (logs.length === 0) {
		return <Empty size="sm" title="No ingest activity yet." />;
	}

	return (
		<div className="overflow-x-auto">
			<Table className="min-w-160">
				<TableHeader>
					<TableRow>
						<TableHead>Watchlist</TableHead>
						<TableHead>Result</TableHead>
						<TableHead>Attempted</TableHead>
						<TableHead>When</TableHead>
					</TableRow>
				</TableHeader>
				<TableBody>
					{logs.map((log) => (
						<TableRow key={log.id}>
							<TableCell>
								<p className="font-medium">
									{log.watchlistName?.trim() ||
										(log.watchlistId === null
											? "Deleted watchlist"
											: `Watchlist #${log.watchlistId}`)}
								</p>
								{log.watchlistId !== null && (
									<p className="text-xs text-basalt-muted-foreground tabular-nums">
										#{log.watchlistId}
									</p>
								)}
							</TableCell>
							<TableCell>
								<div className="flex flex-wrap gap-2">
									<Metric label="+" value={log.accepted} tone="ok" />
									<Metric label="dup" value={log.deduped} tone="muted" />
									<Metric label="rej" value={log.rejected} tone="bad" />
								</div>
							</TableCell>
							<TableCell className="tabular-nums text-basalt-muted-foreground">
								{log.attempted}
							</TableCell>
							<TableCell className="text-basalt-muted-foreground">
								<RelativeTimestamp timestamp={log.createdAtMs} />
							</TableCell>
						</TableRow>
					))}
				</TableBody>
			</Table>
		</div>
	);
}
