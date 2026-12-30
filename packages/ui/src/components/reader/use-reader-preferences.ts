import { useCallback, useState } from "react";

import { readerStorageKey, readPreferences, writeReaderValue } from "@/lib/channel-reader";

export type ReaderPreferences = ReturnType<typeof readPreferences>;

export function useReaderPreferences(userId: string) {
	const scope = readerStorageKey(userId);
	const storageKey = `${scope}:preferences`;
	const [preferences, setPreferences] = useState<ReaderPreferences>(() =>
		readPreferences(sessionStorage, storageKey),
	);

	const updatePreferences = useCallback(
		(next: ReaderPreferences) => {
			setPreferences(next);
			writeReaderValue(sessionStorage, storageKey, JSON.stringify(next));
		},
		[storageKey],
	);

	return { scope, preferences, updatePreferences };
}
