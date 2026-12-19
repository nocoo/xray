import type { GroupDto, GroupMemberDto, SourceType } from "@xray/shared";

import { apiDelete, apiGet, apiPatch, apiPost } from "./client";

export type Group = GroupDto;
export type GroupMember = GroupMemberDto;

export const fetchGroups = () => apiGet<Group[]>("/api/groups");
export const createGroup = (input: { name: string; description?: string | null; icon?: string }) =>
	apiPost<Group>("/api/groups", input);
export const updateGroup = (
	id: number,
	input: Partial<{ name: string; description: string | null; icon: string }>,
) => apiPatch<Group>(`/api/groups/${id}`, input);
export const deleteGroup = (id: number) => apiDelete<{ deleted: boolean }>(`/api/groups/${id}`);
export const fetchGroupMembers = (groupId: number) =>
	apiGet<GroupMember[]>(`/api/groups/${groupId}/members`);
export const addGroupMember = (
	groupId: number,
	input: { sourceType: SourceType; handle: string; displayName?: string | null },
) => apiPost<GroupMember>(`/api/groups/${groupId}/members`, input);
export const deleteGroupMember = (groupId: number, memberId: number) =>
	apiDelete<{ deleted: boolean }>(`/api/groups/${groupId}/members/${memberId}`);
export const bulkImportGroupMembers = (groupId: number, text: string) =>
	apiPost<{ added: number; skipped: number; total: number }>(
		`/api/groups/${groupId}/members/import`,
		{ text },
	);
export const copyGroupToWatchlist = (
	groupId: number,
	input: { watchlistId: number; memberIds?: number[] },
) =>
	apiPost<{ added: number; skipped: number; total: number }>(
		`/api/groups/${groupId}/copy-to-watchlist`,
		input,
	);
