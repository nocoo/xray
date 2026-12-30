import { describe, expect, test, vi } from "bun:test";

import {
	buildDbScope,
	createPendingStore,
	PENDING_STORE_MAX_RECORDS,
	PENDING_STORE_TTL_MS,
} from "./pending-store";
import type { PersistedMutationRecord, StorageLike } from "./types";

function makeMemoryStorage(): StorageLike & { map: Map<string, string> } {
	const map = new Map<string, string>();
	return {
		map,
		get length() {
			return map.size;
		},
		key(index: number) {
			return [...map.keys()][index] ?? null;
		},
		getItem(k: string) {
			return map.get(k) ?? null;
		},
		setItem(k: string, v: string) {
			map.set(k, v);
		},
		removeItem(k: string) {
			map.delete(k);
		},
	};
}

function makeRecord(
	mutationId: string,
	seq: number,
	overrides: Partial<PersistedMutationRecord> = {},
): PersistedMutationRecord {
	return {
		mutationId,
		parentMutationId: null,
		seq,
		createdAtMs: 1_000_000,
		record: {
			id: 10,
			mutationId,
			mode: "force",
			contentVersion: 1,
			baseTranslationVersion: 0,
			translatedText: `译文 ${mutationId}`,
			quotedTranslatedText: null,
			summaryText: null,
		},
		...overrides,
	};
}

describe("translator/pending-store", () => {
	test("buildDbScope isolates hosted, local-prod, demo:ownerId, and e2e:instanceId", () => {
		expect(buildDbScope({ kind: "hosted" })).toBe("hosted");
		expect(buildDbScope({ kind: "local-prod" })).toBe("local-prod");
		expect(buildDbScope({ kind: "demo", ownerId: "demo-a" })).toBe("demo:demo-a");
		expect(buildDbScope({ kind: "demo", ownerId: "demo-b" })).toBe("demo:demo-b");
		expect(buildDbScope({ kind: "e2e", instanceId: "e2e-1" })).toBe("e2e:e2e-1");
	});

	test("persists per-mutation keys, sorts by seq, isolates scopes/reset, and removes by exact mutationId", () => {
		const storage = makeMemoryStorage();
		let currentMs = 1_000_000;
		const storeA = createPendingStore({
			storage,
			dbScope: "demo:owner-1",
			userId: "u1",
			watchlistId: 5,
			now: () => currentMs,
		});
		const storeAfterReset = createPendingStore({
			storage,
			dbScope: "demo:owner-2",
			userId: "u1",
			watchlistId: 5,
			now: () => currentMs,
		});

		// Save child before parent to verify sort by seq (independent of storage enumeration order)
		const recB = makeRecord("mut-b", 2, { parentMutationId: "mut-a" });
		const recA = makeRecord("mut-a", 1, { parentMutationId: null });
		expect(storeA.save(recB)).toBe(true);
		expect(storeA.save(recA)).toBe(true);

		expect(storeA.loadAll().map((r) => [r.mutationId, r.parentMutationId, r.seq])).toEqual([
			["mut-a", null, 1],
			["mut-b", "mut-a", 2],
		]);
		// After Demo DB reset (ownerId changed), stale records from owner-1 are invisible
		expect(storeAfterReset.loadAll()).toEqual([]);

		// Removing mut-a preserves mut-b (exact mutationId deletion)
		storeA.remove("mut-a");
		expect(storeA.loadAll().map((r) => r.mutationId)).toEqual(["mut-b"]);

		// Corrupt & expired records are pruned cleanly
		storage.setItem(`${storeA.scopePrefix}corrupt`, "{bad");
		storage.setItem(`${storeA.scopePrefix}badshape`, JSON.stringify({ mutationId: 123 }));
		storage.setItem(
			`${storeA.scopePrefix}mismatch`,
			JSON.stringify({
				...makeRecord("mismatch", 3),
				record: { ...makeRecord("other", 3).record },
			}),
		);
		currentMs = 1_000_000 + PENDING_STORE_TTL_MS + 1;
		expect(storeA.loadAll()).toEqual([]);
		expect(storage.map.size).toBe(0);
	});

	test("caps stored records per scope and surfaces quota errors", () => {
		const storage = makeMemoryStorage();
		const store = createPendingStore({
			storage,
			dbScope: "hosted",
			userId: "u1",
			watchlistId: 1,
			now: () => 1_000_000,
		});
		for (let i = 1; i <= PENDING_STORE_MAX_RECORDS + 5; i++) {
			store.save(makeRecord(`m-${i}`, i));
		}
		const loaded = store.loadAll();
		expect(loaded).toHaveLength(PENDING_STORE_MAX_RECORDS);
		expect(loaded[0]?.seq).toBe(6);
		expect(loaded.at(-1)?.seq).toBe(PENDING_STORE_MAX_RECORDS + 5);

		store.clearScope();
		expect(store.loadAll()).toEqual([]);

		const onStorageError = vi.fn();
		const quotaStorage: StorageLike = {
			getItem: () => null,
			setItem: () => {
				throw new Error("QuotaExceededError");
			},
			removeItem: () => {},
		};
		const failingStore = createPendingStore({
			storage: quotaStorage,
			dbScope: "hosted",
			userId: "u1",
			watchlistId: 1,
			onStorageError,
		});
		expect(failingStore.save(makeRecord("m-q", 1))).toBe(false);
		expect(onStorageError).toHaveBeenCalledWith("QuotaExceededError");
	});
});
