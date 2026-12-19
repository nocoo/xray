import { SegmentControl } from "@nocoo/basalt";

import type { TimeRangeValue } from "@/viewmodels/watchlist-detail-vm";

const TIME_RANGE_OPTIONS: ReadonlyArray<{ value: Exclude<TimeRangeValue, "all">; label: string }> =
	[
		{ value: "1d", label: "1d" },
		{ value: "7d", label: "7d" },
		{ value: "30d", label: "30d" },
	];

/** Timeline post age filter: All / 1d / 7d / 30d. */
export function TimeRangeFilter({
	value,
	onChange,
}: {
	value: TimeRangeValue;
	onChange: (v: TimeRangeValue) => void;
}) {
	return (
		<SegmentControl
			legend="Time range"
			className="[&>legend]:sr-only"
			value={value}
			onValueChange={(next) => onChange(next as TimeRangeValue)}
			allOption={{ value: "all", label: "All" }}
			options={[...TIME_RANGE_OPTIONS]}
		/>
	);
}
