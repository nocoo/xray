import type { Tag } from "@xray/shared";

import type * as tagsApi from "@/api/tags";

import { createSequencer, createStore, runMutation, runSequenced } from "./store";

export function createTagsVm(api: typeof tagsApi) {
	const store = createStore({
		tags: [] as Tag[],
		loading: true,
		busy: false,
		error: null as string | null,
	});
	const seq = createSequencer();
	const mutate = <T>(operation: () => Promise<T>) =>
		runMutation(store, operation, () => {
			seq.invalidate();
			return { loading: false };
		});
	function nameValue(name: string) {
		const value = name.trim();
		if (!value || value.length > 64) throw new Error("Use a tag name between 1 and 64 characters.");
		return value;
	}
	async function create(name: string) {
		const tag = await api.createTag(nameValue(name));
		store.setState((s) => ({ tags: [...s.tags, tag] }));
		return tag;
	}
	async function assign(
		channelId: number | undefined,
		keyId: number | undefined,
		tagIds: number[],
	) {
		const ids = [...new Set(tagIds)];
		if (ids.length > 20) throw new Error("Choose up to 20 tags.");
		if (keyId !== undefined) return api.assignTokenTags(keyId, ids);
		if (channelId === undefined) throw new Error("Target required.");
		return api.assignChannelTags(channelId, ids);
	}
	return {
		...store,
		async load() {
			store.setState({ loading: true, error: null });
			await runSequenced(
				seq,
				api.fetchTags,
				(tags) => store.setState({ tags }),
				(error) => store.setState({ error }),
				() => store.setState({ loading: false }),
			);
		},
		create: (name: string) => mutate(() => create(name)),
		rename: (id: number, name: string) =>
			mutate(async () => {
				const tag = await api.renameTag(id, nameValue(name));
				store.setState((s) => ({ tags: s.tags.map((item) => (item.id === id ? tag : item)) }));
				return tag;
			}),
		remove: (id: number) =>
			mutate(async () => {
				await api.deleteTag(id);
				store.setState((s) => ({ tags: s.tags.filter((tag) => tag.id !== id) }));
				return true;
			}),
		assign: (channelId: number | undefined, keyId: number | undefined, ids: number[]) =>
			mutate(() => assign(channelId, keyId, ids)),
		createAndAssign: (
			channelId: number | undefined,
			keyId: number | undefined,
			ids: number[],
			name: string,
		) =>
			mutate(async () => {
				if (new Set(ids).size >= 20) throw new Error("Choose up to 20 tags.");
				const tag = await create(name);
				return assign(channelId, keyId, [...ids, tag.id]);
			}),
	};
}
export type TagsVm = ReturnType<typeof createTagsVm>;
