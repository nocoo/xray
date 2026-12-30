import type {
	ArticleInput,
	ArticlePage,
	Channel,
	ChannelArticle,
	ChannelKey,
	LinkPreview,
} from "@xray/shared";

import { apiDelete, apiGet, apiPatch, apiPost, apiPut } from "./client";

export const fetchChannels = () => apiGet<Channel[]>("/api/channels");
export const createChannel = (name: string, description: string) =>
	apiPost<Channel>("/api/channels", { name, description });
export const updateChannel = (id: number, name: string, description: string) =>
	apiPatch<Channel>(`/api/channels/${id}`, { name, description });
export const deleteChannel = (id: number) => apiDelete<{ deleted: true }>(`/api/channels/${id}`);
export const reorderChannels = (ids: number[]) => apiPut<Channel[]>("/api/channels/order", { ids });
export function fetchArticles(id: number, filterQuery = "", before: number | null = null) {
	const query = new URLSearchParams(filterQuery);
	query.delete("before");
	query.delete("limit");
	if (before !== null) query.set("before", String(before));
	return apiGet<ArticlePage>(`/api/channels/${id}/articles?${query}`);
}
export const fetchArticle = (id: number, articleId: number) =>
	apiGet<ChannelArticle>(`/api/channels/${id}/articles/${articleId}`);
export const updateArticle = (
	id: number,
	articleId: number,
	input: Omit<ArticleInput, "external_id">,
) => apiPatch<ChannelArticle>(`/api/channels/${id}/articles/${articleId}`, input);
export const deleteArticle = (id: number, articleId: number) =>
	apiDelete<{ deleted: true }>(`/api/channels/${id}/articles/${articleId}`);
export function fetchArticleLinkPreview(
	channelId: number,
	articleId: number,
	url: string,
	signal: AbortSignal,
): Promise<LinkPreview> {
	const query = new URLSearchParams({ url });
	return apiGet<LinkPreview>(
		`/api/channels/${channelId}/articles/${articleId}/link-preview?${query}`,
		signal,
	);
}
export const createChannelKey = (id: number, label: string, scopes?: string[]) =>
	apiPost<ChannelKey & { token: string }>(`/api/channels/${id}/keys`, {
		label,
		...(scopes ? { scopes } : {}),
	});
export const revokeChannelKey = (id: number, keyId: number) =>
	apiDelete<{ revoked: true }>(`/api/channels/${id}/keys/${keyId}`);
export const renameChannelKey = (id: number, keyId: number, label: string, scopes?: string[]) =>
	apiPatch<{ updated: true }>(`/api/channels/${id}/keys/${keyId}`, {
		label,
		...(scopes ? { scopes } : {}),
	});

export const markArticleRead = (id: number, articleId: number) =>
	apiPut<{ read: true }>(`/api/channels/${id}/articles/${articleId}/read`, {});
export const markChannelRead = (id: number) =>
	apiPut<{ read: true }>(`/api/channels/${id}/articles/read`, {});
