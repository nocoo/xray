import {
	type ManagedToken,
	parseTokenInput,
	parseTokenLabel,
	type Tag,
	type TokenGroup,
	type TokenInput,
	tokenPermitsChannel,
} from "@xray/shared";

import type * as tokensApi from "@/api/tokens";

import { createSequencer, createStore, runMutation, runSequenced } from "./store";

export function filterTokens(
	tokens: ManagedToken[],
	query: string,
	group: TokenGroup | "all",
	channelIdFilter?: number | null,
	channelNames?: ReadonlyMap<number, string>,
) {
	const search = query.trim().toLocaleLowerCase();
	return tokens.filter((token) => {
		if (group !== "all" && token.group !== group) return false;
		if (channelIdFilter != null && !tokenPermitsChannel(token.resourceScope, channelIdFilter)) {
			return false;
		}
		if (!search) return true;
		const resolvedChannelNames =
			token.resourceScope.channels === "all"
				? ["all channels"]
				: token.resourceScope.channels.map((id) => channelNames?.get(id) ?? `#${id}`);
		return [
			token.label,
			token.tokenPrefix,
			token.group,
			...token.scopes,
			...resolvedChannelNames,
			...token.tags.map((tag) => tag.name),
		]
			.join(" ")
			.toLocaleLowerCase()
			.includes(search);
	});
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
		create(input: TokenInput) {
			return mutate(async () => {
				const parsed = parseTokenInput(input);
				if (!parsed.ok) throw new Error(parsed.error);
				const { token, ...created } = await api.createToken(parsed.value);
				store.setState((s) => ({ tokens: [created, ...s.tokens], secret: token }));
				return true;
			});
		},
		update(id: number, input: TokenInput) {
			return mutate(async () => {
				const parsed = parseTokenInput(input);
				if (!parsed.ok) throw new Error(parsed.error);
				await api.updateToken(id, parsed.value);
				store.setState((s) => ({
					tokens: s.tokens.map((item) =>
						item.id === id
							? {
									...item,
									label: parsed.value.label,
									group: parsed.value.group,
									scopes: parsed.value.scopes,
									resourceScope: parsed.value.resourceScope,
								}
							: item,
					),
				}));
				return true;
			});
		},
		revoke(token: ManagedToken) {
			return mutate(async () => {
				await api.revokeToken(token.id);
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
