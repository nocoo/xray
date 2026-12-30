import { normalizeTranslationWriteItem } from "@xray/shared";

import type { PersistedMutationRecord, StorageLike } from "./types";

export const PENDING_STORE_PREFIX = "xray.pt.v1:";
export const PENDING_STORE_TTL_MS = 24 * 60 * 60 * 1000;
export const PENDING_STORE_MAX_RECORDS = 50;

export type DbScopeInput =
	| { kind: "hosted" }
	| { kind: "local-prod" }
	| { kind: "demo"; ownerId: string }
	| { kind: "e2e"; instanceId: string };

export function buildDbScope(input: DbScopeInput): string {
	switch (input.kind) {
		case "hosted":
			return "hosted";
		case "local-prod":
			return "local-prod";
		case "demo":
			return `demo:${input.ownerId}`;
		case "e2e":
			return `e2e:${input.instanceId}`;
	}
}

function listMatchingKeys(storage: StorageLike, scopePrefix: string): string[] {
	const keys: string[] = [];
	if (typeof storage.length === "number" && typeof storage.key === "function") {
		for (let i = 0; i < storage.length; i++) {
			const k = storage.key(i);
			if (k?.startsWith(scopePrefix)) keys.push(k);
		}
		return keys;
	}
	return [];
}

export type PendingStore = {
	readonly scopePrefix: string;
	save: (entry: PersistedMutationRecord) => boolean;
	remove: (mutationId: string) => void;
	loadAll: () => PersistedMutationRecord[];
	clearScope: () => void;
};

export function createPendingStore(opts: {
	storage: StorageLike | null | undefined;
	dbScope: string;
	userId: string;
	watchlistId: number;
	now?: () => number;
	onStorageError?: (error: string) => void;
}): PendingStore {
	const { storage, dbScope, userId, watchlistId, onStorageError } = opts;
	const now = opts.now ?? (() => Date.now());
	const scopePrefix = `${PENDING_STORE_PREFIX}${encodeURIComponent(dbScope)}:${encodeURIComponent(userId)}:${watchlistId}:`;
	const keyFor = (mutationId: string) => `${scopePrefix}${encodeURIComponent(mutationId)}`;

	function removeKeySafe(key: string) {
		if (!storage) return;
		try {
			storage.removeItem(key);
		} catch (e) {
			onStorageError?.(e instanceof Error ? e.message : "Failed to remove pending translation");
		}
	}

	function loadAll(): PersistedMutationRecord[] {
		if (!storage) return [];
		const currentMs = now();
		const keys = listMatchingKeys(storage, scopePrefix);
		const valid: PersistedMutationRecord[] = [];
		for (const key of keys) {
			let raw: string | null;
			try {
				raw = storage.getItem(key);
			} catch (e) {
				onStorageError?.(e instanceof Error ? e.message : "Failed to read pending translations");
				continue;
			}
			if (!raw) continue;
			try {
				const parsed = JSON.parse(raw) as Partial<PersistedMutationRecord> | null;
				if (
					!parsed ||
					typeof parsed !== "object" ||
					typeof parsed.mutationId !== "string" ||
					!parsed.mutationId ||
					(parsed.parentMutationId !== null && typeof parsed.parentMutationId !== "string") ||
					typeof parsed.seq !== "number" ||
					!Number.isSafeInteger(parsed.seq) ||
					typeof parsed.createdAtMs !== "number" ||
					!Number.isFinite(parsed.createdAtMs)
				) {
					removeKeySafe(key);
					continue;
				}
				if (currentMs - parsed.createdAtMs > PENDING_STORE_TTL_MS) {
					removeKeySafe(key);
					continue;
				}
				const norm = normalizeTranslationWriteItem(parsed.record);
				if (!norm.ok || norm.value.mutationId !== parsed.mutationId) {
					removeKeySafe(key);
					continue;
				}
				valid.push({
					mutationId: parsed.mutationId,
					parentMutationId: parsed.parentMutationId ?? null,
					seq: parsed.seq,
					createdAtMs: parsed.createdAtMs,
					record: norm.value,
				});
			} catch {
				removeKeySafe(key);
			}
		}

		valid.sort((a, b) => a.seq - b.seq || a.createdAtMs - b.createdAtMs);
		if (valid.length > PENDING_STORE_MAX_RECORDS) {
			const excess = valid.splice(0, valid.length - PENDING_STORE_MAX_RECORDS);
			for (const old of excess) removeKeySafe(keyFor(old.mutationId));
		}
		return valid;
	}

	function save(entry: PersistedMutationRecord): boolean {
		if (!storage) return false;
		const keys = listMatchingKeys(storage, scopePrefix);
		const targetKey = keyFor(entry.mutationId);
		if (!keys.includes(targetKey) && keys.length >= PENDING_STORE_MAX_RECORDS) {
			const existing = loadAll();
			while (existing.length >= PENDING_STORE_MAX_RECORDS) {
				const oldest = existing.shift();
				if (oldest) removeKeySafe(keyFor(oldest.mutationId));
			}
		}
		try {
			storage.setItem(targetKey, JSON.stringify(entry));
			return true;
		} catch (e) {
			onStorageError?.(
				e instanceof Error ? e.message : "Failed to persist pending translation (storage quota?)",
			);
			return false;
		}
	}

	function remove(mutationId: string): void {
		removeKeySafe(keyFor(mutationId));
	}

	function clearScope(): void {
		if (!storage) return;
		for (const key of listMatchingKeys(storage, scopePrefix)) {
			removeKeySafe(key);
		}
	}

	return { scopePrefix, save, remove, loadAll, clearScope };
}
