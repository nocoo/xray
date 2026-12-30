import type { ArticleInput, Channel, ChannelArticle, ChannelArticleSummary } from "@xray/shared";

import type * as channelsApi from "@/api/channels";

import { createStore, errMsg, runMutation } from "./store";

export function createChannelsVm(api: typeof channelsApi) {
	const store = createStore({
		channels: [] as Channel[],
		catalogLoading: true,
		items: [] as ChannelArticleSummary[],
		article: null as ChannelArticle | null,
		nextCursor: null as number | null,
		channelId: 0,
		filterQuery: "",
		loading: false,
		articleLoading: false,
		error: null as string | null,
		busy: false,
		pageCount: 0,
	});
	let listRequest = 0;
	let catalogRequest = 0;
	let articleRequest = 0;
	let articleChannelId = 0;
	const readArticles = new Set<number>();
	const mutate = <T>(operation: () => Promise<T>) => runMutation(store, operation);
	const vm = {
		...store,
		async loadChannels() {
			const request = ++catalogRequest;
			store.setState({ catalogLoading: true, error: null });
			try {
				const channels = await api.fetchChannels();
				if (request === catalogRequest) store.setState({ channels });
			} catch (e) {
				if (request === catalogRequest) store.setState({ error: errMsg(e) });
			} finally {
				if (request === catalogRequest) store.setState({ catalogLoading: false });
			}
		},
		async loadArticles(channelId: number, filterQuery: string, more = false, pages = 1) {
			const previous = store.getState();
			const same = channelId === previous.channelId && filterQuery === previous.filterQuery;
			if (more && (!same || previous.loading || previous.nextCursor === null)) return;
			const request = ++listRequest;
			store.setState({
				channelId,
				filterQuery,
				loading: true,
				error: null,
				...(same ? {} : { items: [], nextCursor: null, pageCount: 0 }),
			});
			if (!channelId) {
				store.setState({ items: [], nextCursor: null, pageCount: 0, loading: false });
				return;
			}
			try {
				let page = await api.fetchArticles(
					channelId,
					filterQuery,
					more ? previous.nextCursor : null,
				);
				if (request !== listRequest) return;
				let pageCount = more ? previous.pageCount + 1 : 1;
				while (!more && page.nextCursor !== null && pageCount < Math.min(50, pages)) {
					const next = await api.fetchArticles(channelId, filterQuery, page.nextCursor);
					if (request !== listRequest) return;
					page = { items: [...page.items, ...next.items], nextCursor: next.nextCursor };
					pageCount++;
				}
				let items: ChannelArticleSummary[];
				if (more) {
					const seen = new Set(previous.items.map((old) => old.id));
					const appended = page.items.filter((item) => !seen.has(item.id));
					items = [...previous.items, ...appended];
				} else {
					items = page.items;
				}
				store.setState({
					items: items.map((item) =>
						readArticles.has(item.id) && !item.isRead ? { ...item, isRead: true } : item,
					),
					nextCursor: page.nextCursor,
					pageCount,
					loading: false,
				});
			} catch (e) {
				if (request === listRequest) store.setState({ loading: false, error: errMsg(e) });
			}
		},
		async selectArticle(channelId: number, articleId: number) {
			const request = ++articleRequest;
			articleChannelId = channelId;
			if (!articleId) {
				store.setState({ article: null, articleLoading: false });
				return;
			}
			store.setState({ articleLoading: true, error: null });
			try {
				const article = await api.fetchArticle(channelId, articleId);
				if (request !== articleRequest) return;
				store.setState({
					article: readArticles.has(articleId) ? { ...article, isRead: true } : article,
					articleLoading: false,
				});
				if (!article.isRead && !readArticles.has(articleId)) {
					await api.markArticleRead(channelId, articleId);
					readArticles.add(articleId);
					store.setState((current) => ({
						...(request === articleRequest && current.article
							? { article: { ...current.article, isRead: true } }
							: {}),
						items:
							current.channelId === channelId
								? current.items.map((item) =>
										item.id === articleId ? { ...item, isRead: true } : item,
									)
								: current.items,
					}));
					await vm.loadChannels();
				}
			} catch (e) {
				if (request === articleRequest) store.setState({ articleLoading: false, error: errMsg(e) });
			}
		},
		editArticle(channelId: number, articleId: number, input: Omit<ArticleInput, "external_id">) {
			const request = articleRequest;
			return mutate(async () => {
				let article: ChannelArticle;
				try {
					article = await api.updateArticle(channelId, articleId, input);
				} catch (error) {
					if (request === articleRequest) throw error;
					return false;
				}
				if (request === articleRequest) store.setState({ article, articleLoading: false });
				await vm.refreshReports(channelId);
				return request === articleRequest;
			});
		},
		removeArticle(channelId: number, articleId: number) {
			const request = articleRequest;
			return mutate(async () => {
				try {
					await api.deleteArticle(channelId, articleId);
				} catch (error) {
					if (request === articleRequest) throw error;
					return false;
				}
				if (request === articleRequest) store.setState({ article: null, articleLoading: false });
				await vm.refreshReports(channelId);
				return request === articleRequest;
			});
		},
		markAllRead(channelId: number) {
			return mutate(async () => {
				await api.markChannelRead(channelId);
				const article = store.getState().article;
				if (article?.channelId === channelId)
					store.setState({ article: { ...article, isRead: true } });
				await vm.refreshReports(channelId);
				return true;
			});
		},
		async refreshReports(channelId: number) {
			const current = store.getState();
			await Promise.all([
				vm.loadChannels(),
				...(current.channelId === channelId
					? [vm.loadArticles(channelId, current.filterQuery, false, current.pageCount)]
					: []),
			]);
		},
		create(name: string, description: string) {
			return mutate(async () => {
				const channel = await api.createChannel(name.trim(), description.trim());
				++catalogRequest;
				store.setState((s) => ({
					channels: [...s.channels.filter((c) => c.id !== channel.id), channel],
					catalogLoading: false,
					error: null,
				}));
				return channel;
			});
		},
		update(id: number, name: string, description: string) {
			return mutate(async () => {
				const channel = await api.updateChannel(id, name.trim(), description.trim());
				++catalogRequest;
				store.setState((s) => ({
					channels: s.channels.map((c) => (c.id === id ? channel : c)),
					catalogLoading: false,
					error: null,
				}));
				return channel;
			});
		},
		remove(id: number) {
			return mutate(async () => {
				await api.deleteChannel(id);
				++catalogRequest;
				const current = store.getState();
				const resetList = current.channelId === id;
				if (resetList) ++listRequest;
				const resetArticle = articleChannelId === id;
				if (resetArticle) {
					++articleRequest;
					articleChannelId = 0;
				}
				store.setState((s) => ({
					channels: s.channels.filter((c) => c.id !== id),
					catalogLoading: false,
					error: null,
					...(resetList
						? {
								channelId: 0,
								filterQuery: "",
								items: [],
								nextCursor: null,
								pageCount: 0,
								loading: false,
							}
						: {}),
					...(resetArticle
						? { article: null, articleLoading: false }
						: s.article?.channelId === id
							? { article: null }
							: {}),
				}));
				return true;
			});
		},
		move(id: number, direction: -1 | 1) {
			const channels = store.getState().channels;
			const index = channels.findIndex((c) => c.id === id);
			const neighbor = channels[index + direction];
			if (index < 0 || !neighbor) return;
			const ids = channels.map((c) => c.id);
			ids[index] = neighbor.id;
			ids[index + direction] = id;
			return mutate(async () => {
				const ordered = await api.reorderChannels(ids);
				++catalogRequest;
				store.setState({ channels: ordered, catalogLoading: false, error: null });
			});
		},
	};
	return vm;
}
export type ChannelsVm = ReturnType<typeof createChannelsVm>;
