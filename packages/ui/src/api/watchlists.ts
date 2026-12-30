import type {
	IngestLogDto,
	ItemDto,
	ItemTranslationWriteInput,
	ItemTranslationWriteResult,
	MemberDto,
	SourceType,
	WatchlistDto,
} from "@xray/shared";

import { apiDelete, apiGet, apiPatch, apiPost, apiPut } from "./client";

export type Watchlist = WatchlistDto;
export type Member = MemberDto;
export type TimelineItem = ItemDto;
export type IngestLog = IngestLogDto;

export const fetchWatchlists = () => apiGet<Watchlist[]>("/api/watchlists");
export const createWatchlist = (input: {
	name: string;
	description?: string | null;
	icon?: string;
	translateEnabled?: boolean;
}) => apiPost<Watchlist>("/api/watchlists", input);
export const fetchWatchlist = (id: number) => apiGet<Watchlist>(`/api/watchlists/${id}`);
export const updateWatchlist = (
	id: number,
	input: Partial<{
		name: string;
		description: string | null;
		icon: string;
		translateEnabled: boolean;
	}>,
) => apiPatch<Watchlist>(`/api/watchlists/${id}`, input);
export const deleteWatchlist = (id: number) =>
	apiDelete<{ deleted: boolean }>(`/api/watchlists/${id}`);
export const fetchMembers = (watchlistId: number) =>
	apiGet<Member[]>(`/api/watchlists/${watchlistId}/members`);
export const addMember = (
	watchlistId: number,
	input: {
		sourceType: SourceType;
		handle: string;
		displayName?: string | null;
		note?: string | null;
		tagIds?: number[];
	},
) => apiPost<Member>(`/api/watchlists/${watchlistId}/members`, input);
export const patchMember = (
	watchlistId: number,
	memberId: number,
	input: { displayName?: string | null; note?: string | null; tagIds?: number[] },
) => apiPatch<Member>(`/api/watchlists/${watchlistId}/members/${memberId}`, input);
export const deleteMember = (watchlistId: number, memberId: number) =>
	apiDelete<{ deleted: boolean }>(`/api/watchlists/${watchlistId}/members/${memberId}`);
export const deleteItem = (itemId: number) =>
	apiDelete<{ deleted: boolean }>(`/api/items/${itemId}`);

export function fetchItems(
	watchlistId: number,
	opts?: { source_type?: SourceType; limit?: number; cursor?: string; days?: number },
) {
	const q = new URLSearchParams();
	if (opts?.source_type) q.set("source_type", opts.source_type);
	if (opts?.limit) q.set("limit", String(opts.limit));
	if (opts?.cursor) q.set("cursor", opts.cursor);
	if (opts?.days) q.set("days", String(opts.days));
	const qs = q.toString();
	return apiGet<{ items: TimelineItem[]; next_cursor: string | null }>(
		`/api/watchlists/${watchlistId}/items${qs ? `?${qs}` : ""}`,
	);
}

export const fetchWatchlistIngestLogs = (watchlistId: number, limit = 20) =>
	apiGet<IngestLog[]>(`/api/watchlists/${watchlistId}/ingest-logs?limit=${limit}`);

export function putWatchlistTranslations(
	watchlistId: number,
	items: ItemTranslationWriteInput[],
	opts?: { keepalive?: boolean; signal?: AbortSignal },
): Promise<ItemTranslationWriteResult> {
	return apiPut<ItemTranslationWriteResult>(
		`/api/watchlists/${watchlistId}/translations`,
		{ items },
		opts,
	);
}
