import type { ManagedToken, TokenInput } from "@xray/shared";

import { apiDelete, apiGet, apiPatch, apiPost } from "./client";

export { fetchChannels } from "./channels";
export { fetchWatchlists } from "./watchlists";

export const fetchTokens = () => apiGet<ManagedToken[]>("/api/tokens");
export const createToken = (input: TokenInput) =>
	apiPost<ManagedToken & { token: string }>("/api/tokens", input);
export const updateToken = (id: number, input: TokenInput) =>
	apiPatch<{ updated: true }>(`/api/tokens/${id}`, input);
export const revokeToken = (id: number) => apiDelete<{ revoked: true }>(`/api/tokens/${id}`);
