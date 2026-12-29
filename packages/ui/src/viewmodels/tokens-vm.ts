import {
	CHANNEL_TOKEN_SCOPES,
	type ManagedToken,
	parseTokenLabel,
	type QueryTokenAccess,
	type Tag,
	type TokenKind,
	WATCHLIST_TOKEN_SCOPES,
} from "@xray/shared";

import type * as tokensApi from "@/api/tokens";

import { createSequencer, createStore, runMutation, runSequenced } from "./store";

export function filterTokens(tokens: ManagedToken[], query: string, kind: TokenKind | "all") {
	const search = query.trim().toLocaleLowerCase();
	return tokens.filter(
		(token) =>
			(kind === "all" || kind === token.kind) &&
			[
				token.label,
				token.tokenPrefix,
				token.channelName ?? "",
				...token.tags.map((tag) => tag.name),
			]
				.join(" ")
				.toLocaleLowerCase()
				.includes(search),
	);
}

export function tokenLabel(label: string) {
	const parsed = parseTokenLabel({ label });
	if (!parsed.ok) throw new Error("Use a token name between 1 and 64 characters.");
	return parsed.label;
}

export function createTokensVm(api: typeof tokensApi) {
	const store = createStore({
		tokens: [] as ManagedToken[],
		watchlists: [] as { id: number; name: string }[],
		channels: [] as { id: number; name: string }[],
		loading: true,
		busy: false,
		error: null as string | null,
		secret: null as string | null,
	});
	const seq = createSequencer();
	const mutate = <T>(operation: () => Promise<T>) =>
		runMutation(store, operation, () => {
			seq.invalidate();
			return { loading: false };
		});
	return {
		...store,
		async load() {
			if (store.getState().busy) return;
			store.setState({ loading: true, error: null });
			await runSequenced(
				seq,
				() => Promise.all([api.fetchTokens(), api.fetchWatchlists(), api.fetchChannels()]),
				([tokens, watchlists, channels]) => store.setState({ tokens, watchlists, channels }),
				(error) => store.setState({ error }),
				() => store.setState({ loading: false }),
			);
		},
		clearSecret() {
			store.setState({ secret: null });
		},
		create(label: string, channel: { id: number; name: string } | null, scopes?: string[]) {
			return mutate(async () => {
				const name = tokenLabel(label);
				const result = channel
					? await api.createChannelKey(channel.id, name, scopes)
					: await api.createWatchlistToken(name, scopes);
				const { token, ...metadata } = result;
				const created: ManagedToken = {
					kind: channel ? "channel" : "watchlist",
					queryAccess: null,
					id: metadata.id,
					label: metadata.label,
					tokenPrefix: metadata.tokenPrefix,
					createdAtMs: metadata.createdAtMs,
					lastUsedAtMs: metadata.lastUsedAtMs,
					channelId: channel?.id ?? null,
					channelName: channel?.name ?? null,
					scopes:
						metadata.scopes ??
						scopes ??
						(channel ? [...CHANNEL_TOKEN_SCOPES] : [...WATCHLIST_TOKEN_SCOPES]),
					tags: [],
				};
				store.setState((s) => ({ tokens: [created, ...s.tokens], secret: token }));
				return true;
			});
		},
		createQuery(label: string, access: QueryTokenAccess) {
			return mutate(async () => {
				const { token, ...created } = await api.createQueryToken({
					label: tokenLabel(label),
					access,
				});
				store.setState((s) => ({ tokens: [created, ...s.tokens], secret: token }));
				return true;
			});
		},
		updateQuery(token: ManagedToken, label: string, access: QueryTokenAccess) {
			return mutate(async () => {
				const name = tokenLabel(label);
				await api.updateQueryToken(token.id, { label: name, access });
				store.setState((s) => ({
					tokens: s.tokens.map((item) =>
						item.id === token.id ? { ...item, label: name, queryAccess: access } : item,
					),
				}));
				return true;
			});
		},
		rename(token: ManagedToken, label: string, scopes?: string[]) {
			return mutate(async () => {
				const name = tokenLabel(label);
				if (token.kind === "query")
					throw new Error("Use query token settings to edit its name and access.");
				if (scopes && scopes.length === 0) throw new Error("Select at least one permission scope.");
				if (token.channelId === null) await api.renameWatchlistToken(token.id, name, scopes);
				else await api.renameChannelKey(token.channelId, token.id, name, scopes);
				store.setState((s) => ({
					tokens: s.tokens.map((item) =>
						item.id === token.id ? { ...item, label: name, ...(scopes ? { scopes } : {}) } : item,
					),
				}));
				return true;
			});
		},
		revoke(token: ManagedToken) {
			return mutate(async () => {
				if (token.kind === "query") await api.revokeQueryToken(token.id);
				else if (token.channelId === null) await api.revokeWatchlistToken(token.id);
				else await api.revokeChannelKey(token.channelId, token.id);
				store.setState((s) => ({ tokens: s.tokens.filter((item) => item.id !== token.id) }));
				return true;
			});
		},
		setTags(id: number, tags: Tag[]) {
			seq.invalidate();
			store.setState((s) => ({
				loading: false,
				tokens: s.tokens.map((item) => (item.id === id ? { ...item, tags } : item)),
			}));
		},
	};
}
