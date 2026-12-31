import { expect, test } from "@playwright/test";
import type { QueryPage } from "@xray/shared";

import { installExternalMedia } from "../fixtures/e2e";
import { canonicalArticle } from "../fixtures/primitives";
import { BROWSER, browserApiHeaders, INGEST, WORKER } from "./helpers";

test("unified tokens authorize multiple sources, query each separately read-only and copy credential-free guides", async ({
	page,
	request,
}) => {
	await installExternalMedia(page);
	await page.addInitScript(() => {
		Object.defineProperty(navigator, "clipboard", {
			configurable: true,
			value: {
				writeText: async (text: string) => {
					(window as typeof window & { copiedGuide: string }).copiedGuide = text;
				},
			},
		});
	});
	const suffix = crypto.randomUUID();
	const label = `Reader ${suffix}`;
	const watchlists: { id: number; name: string }[] = [];
	const channels: { id: number; name: string }[] = [];
	let queryId: number | undefined;
	const producer = (
		await (
			await request.post(`${WORKER}/api/tokens`, {
				headers: browserApiHeaders,
				data: {
					label: `Collector ${suffix}`,
					group: "watchlist",
					scopes: ["ingest:read", "ingest:push"],
					resourceScope: { watchlists: "all", channels: [] },
				},
			})
		).json()
	).data;
	const agentHeaders = (token: string) => ({
		host: "xray-ingest.worker.hexly.ai",
		authorization: `Bearer ${token}`,
	});
	try {
		for (const index of [0, 1]) {
			const watchlist = (
				await (
					await request.post(`${WORKER}/api/watchlists`, {
						headers: browserApiHeaders,
						data: { name: `Query watch ${index} ${suffix}` },
					})
				).json()
			).data;
			watchlists.push(watchlist);
			const item = canonicalArticle(`query-${index}-${suffix}`, `Query post ${index}`);
			item.created_at = new Date().toISOString();
			const pushed = await request.post(`${INGEST}/api/v1/ingest/push`, {
				headers: agentHeaders(producer.token),
				data: {
					watchlist_id: watchlist.id,
					items: [item, { ...item, external_id: `${item.external_id}-second` }],
				},
			});
			expect((await pushed.json()).accepted).toBe(2);
			const channel = (
				await (
					await request.post(`${WORKER}/api/channels`, {
						headers: browserApiHeaders,
						data: { name: `Query channel ${index} ${suffix}` },
					})
				).json()
			).data;
			channels.push(channel);
			const key = (
				await (
					await request.post(`${WORKER}/api/tokens`, {
						headers: browserApiHeaders,
						data: {
							label: `Query publisher ${index}`,
							group: "channel",
							scopes: ["articles:write"],
							resourceScope: { watchlists: [], channels: [channel.id] },
						},
					})
				).json()
			).data;
			expect(
				(
					await request.post(`${INGEST}/api/v1/ingest/articles`, {
						headers: agentHeaders(key.token),
						data: {
							external_id: `query-${suffix}`,
							title: `Query article ${index}`,
							report_date: new Date().toISOString().slice(0, 10),
							markdown: `Full report ${index}`,
						},
					})
				).status(),
			).toBe(201);
		}
		await page.goto(`${BROWSER}/tokens`);
		for (const group of ["Query", "Watchlist", "Channel", "Site Admin"])
			await expect(page.getByRole("region", { name: `${group} token management` })).toBeVisible();
		await page.getByRole("button", { name: "Create token", exact: true }).click();
		const dialog = page.getByRole("dialog");
		await dialog.getByLabel("Token name").fill(label);
		await dialog.getByLabel("Group", { exact: true }).click();
		await page.getByRole("option", { name: "Query", exact: true }).click();
		await dialog.getByRole("button", { name: "Create token", exact: true }).click();
		await expect(dialog.getByRole("heading", { name: "Save this token now" })).toBeVisible();
		const token = await dialog.getByLabel("Token secret").inputValue();
		await dialog.getByRole("button", { name: "Done", exact: true }).click();
		const catalog = (
			await (await request.get(`${WORKER}/api/tokens`, { headers: browserApiHeaders })).json()
		).data;
		queryId = catalog.find((entry: { label: string }) => entry.label === label).id;
		expect(JSON.stringify(catalog)).not.toContain(token);
		const read = async (params = "") => {
			const response = await request.get(`${INGEST}/api/v1/query${params}`, {
				headers: agentHeaders(token),
			});
			expect(response.status()).toBe(200);
			return (await response.json()).data as QueryPage;
		};
		const discovery = await request.get(`${INGEST}/api/v1/query/sources`, {
			headers: agentHeaders(token),
		});
		expect(discovery.status()).toBe(200);
		expect(discovery.headers()["cache-control"]).toBe("no-store");
		const sources = (await discovery.json()).data;
		expect(sources.watchlists.map((source: { id: number }) => source.id)).toContain(
			watchlists[1].id,
		);
		expect(sources.channels.map((source: { id: number }) => source.id)).toContain(channels[1].id);
		const allPosts = await read(`?watchlistId=${watchlists[1].id}`);
		expect(allPosts.items).toHaveLength(2);
		const allArticles = await read(`?channelId=${channels[1].id}`);
		expect(allArticles.items).toHaveLength(1);
		expect(
			(await request.get(`${INGEST}/api/v1/query`, { headers: agentHeaders(token) })).status(),
		).toBe(400);

		for (const [group, regionName] of [
			["query", "Query"],
			["watchlist", "Watchlist"],
			["channel", "Channel"],
			["admin", "Site Admin"],
		] as const) {
			await page.getByRole("button", { name: `Copy ${group} agent guide`, exact: true }).click();
			const copied = await page.evaluate(
				() => (window as typeof window & { copiedGuide: string }).copiedGuide,
			);
			expect(copied).toContain("Authorization: Bearer <environment value>");
			expect(copied).not.toContain(token);
			expect(copied).not.toContain(producer.token);
			await page.getByRole("button", { name: `View ${group} agent guide`, exact: true }).click();
			await expect(
				page.getByRole("region", { name: `${regionName} token management` }).locator("pre"),
			).toHaveText(copied);
			await page.getByRole("button", { name: `View ${group} agent guide`, exact: true }).click();
		}

		// Edit token to restrict to watchlists[0] and channels[0] via API + verify UI row
		const patchRes = await request.patch(`${WORKER}/api/tokens/${queryId}`, {
			headers: browserApiHeaders,
			data: {
				label,
				group: "query",
				scopes: ["query:read"],
				resourceScope: { watchlists: [watchlists[0].id], channels: [channels[0].id] },
			},
		});
		expect(patchRes.status()).toBe(200);

		const selected = await read(`?watchlistId=${watchlists[0].id}`);
		expect(selected.items).toHaveLength(2);
		expect((await read(`?channelId=${channels[0].id}`)).items).toHaveLength(1);
		for (const selector of [`watchlistId=${watchlists[1].id}`, `channelId=${channels[1].id}`])
			expect(
				(
					await request.get(`${INGEST}/api/v1/query?${selector}`, { headers: agentHeaders(token) })
				).status(),
			).toBe(403);

		const first = await read(`?watchlistId=${watchlists[0].id}&limit=1&order=asc`);
		expect(first.items[0].kind).toBe("post");
		expect(first.nextCursor).toBeTruthy();
		const nextCursor = first.nextCursor ?? "";
		const second = await read(
			`?watchlistId=${watchlists[0].id}&limit=1&order=asc&cursor=${encodeURIComponent(nextCursor)}`,
		);
		expect(second.items[0].kind).toBe("post");
		expect(second.items[0]).not.toEqual(first.items[0]);
		expect(second.nextCursor).toBeNull();
		expect(
			(
				await request.get(
					`${INGEST}/api/v1/query?channelId=${channels[0].id}&order=asc&cursor=${encodeURIComponent(nextCursor)}`,
					{ headers: agentHeaders(token) },
				)
			).status(),
		).toBe(400);

		await page.reload();
		const row = page
			.getByRole("table", { name: "Query tokens", exact: true })
			.getByRole("row")
			.filter({ hasText: label });
		await expect(row).toContainText(watchlists[0].name);
		await expect(row).toContainText(channels[0].name);

		await page.getByRole("button", { name: `Revoke ${label}`, exact: true }).click();
		await page
			.getByRole("alertdialog")
			.getByRole("button", { name: "Revoke", exact: true })
			.click();
		await expect(page.getByRole("button", { name: `Revoke ${label}`, exact: true })).toHaveCount(0);
		expect(
			(await request.get(`${INGEST}/api/v1/query`, { headers: agentHeaders(token) })).status(),
		).toBe(401);
	} finally {
		if (queryId)
			await request.delete(`${WORKER}/api/tokens/${queryId}`, { headers: browserApiHeaders });
		await request.delete(`${WORKER}/api/tokens/${producer.id}`, {
			headers: browserApiHeaders,
		});
		for (const source of watchlists)
			await request.delete(`${WORKER}/api/watchlists/${source.id}`, { headers: browserApiHeaders });
		for (const source of channels)
			await request.delete(`${WORKER}/api/channels/${source.id}`, { headers: browserApiHeaders });
	}
});
