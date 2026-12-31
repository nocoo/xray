import { type APIRequestContext, expect, type Page, test } from "@playwright/test";

import { installExternalMedia } from "../fixtures/e2e";
import { startLocalServer } from "../packages/ui/dev/local-server";
import { BROWSER, browserApiHeaders, requireWorker, WORKER } from "./helpers";

const MAGPIE_ORIGIN = "http://127.0.0.1:3425";
const MAGPIE_STORAGE_KEY = "xray.magpie.config.v1";

type ListedPost = {
	lease_id: string;
	id: number;
	text?: string;
	quoted_text?: string;
	mode: "initial" | "force" | "quote_only";
};

type MagpieMockController = {
	requests: Array<{ url: string; method: string; model?: string; step?: number }>;
	setPrefix: (prefix: string) => void;
	setSummary: (summary: string | null) => void;
	setFailStatus: (status: number | null) => void;
	setDelayMs: (ms: number) => void;
};

async function installMagpieMock(
	page: Page,
	opts?: {
		prefix?: string;
		summary?: string | null;
		batchLimit?: number;
		failStatus?: number | null;
		delayMs?: number;
		onWriteStep?: (posts: ListedPost[]) => Promise<void> | void;
	},
): Promise<MagpieMockController> {
	let prefix = opts?.prefix ?? "ZH:";
	let summary = opts?.summary ?? null;
	let failStatus = opts?.failStatus ?? null;
	let delayMs = opts?.delayMs ?? 0;
	const batchLimit = opts?.batchLimit ?? 8;
	const requests: MagpieMockController["requests"] = [];
	let callSeq = 0;

	const corsHeaders = {
		"access-control-allow-origin": "*",
		"access-control-allow-headers": "*",
		"access-control-allow-methods": "GET,POST,OPTIONS",
		"content-type": "application/json",
	};

	await page.route(`${MAGPIE_ORIGIN}/**`, async (route) => {
		const req = route.request();
		if (req.method() === "OPTIONS") {
			await route.fulfill({ status: 204, headers: corsHeaders });
			return;
		}
		const url = req.url();
		requests.push({ url, method: req.method() });

		if (delayMs > 0) {
			await new Promise((r) => setTimeout(r, delayMs));
		}

		if (failStatus != null) {
			await route.fulfill({
				status: failStatus,
				headers: corsHeaders,
				body: JSON.stringify({ error: `Mock Magpie error ${failStatus}` }),
			});
			return;
		}

		if (url.endsWith("/v1/models")) {
			await route.fulfill({
				status: 200,
				headers: corsHeaders,
				body: JSON.stringify({
					object: "list",
					data: [{ id: "group/fast" }, { id: "group/smart" }],
				}),
			});
			return;
		}

		if (url.endsWith("/v1/chat/completions")) {
			const body = req.postDataJSON() as {
				model?: string;
				messages?: Array<{ role: string; content?: string }>;
				tools?: unknown[];
			};
			const model = body.model ?? "group/fast";
			const messages = body.messages ?? [];

			// Connection probe has no tools.
			if (!body.tools || body.tools.length === 0) {
				await route.fulfill({
					status: 200,
					headers: corsHeaders,
					body: JSON.stringify({
						id: `probe-${++callSeq}`,
						object: "chat.completion",
						created: 1,
						model,
						choices: [
							{
								index: 0,
								message: { role: "assistant", content: "ok" },
								finish_reason: "stop",
							},
						],
						usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 },
					}),
				});
				return;
			}

			const last = messages[messages.length - 1];
			if (last?.role === "tool") {
				let parsed: Record<string, unknown>;
				try {
					parsed = JSON.parse(last.content ?? "{}") as Record<string, unknown>;
				} catch {
					parsed = {};
				}

				if (Array.isArray(parsed.posts)) {
					const posts = parsed.posts as ListedPost[];
					if (posts.length > 0) {
						await opts?.onWriteStep?.(posts);
						const writeItems = posts.map((p) => ({
							lease_id: p.lease_id,
							id: p.id,
							...(p.mode === "quote_only"
								? { quoted_translated_text: `${prefix}Q:${p.quoted_text ?? ""}` }
								: {
										translated_text: `${prefix}${p.text ?? ""}`,
										...(p.quoted_text
											? { quoted_translated_text: `${prefix}Q:${p.quoted_text}` }
											: {}),
										...(summary !== null ? { summary_text: summary } : {}),
									}),
						}));
						await route.fulfill({
							status: 200,
							headers: corsHeaders,
							body: JSON.stringify({
								id: `chat-${++callSeq}`,
								object: "chat.completion",
								created: 1,
								model,
								choices: [
									{
										index: 0,
										message: {
											role: "assistant",
											content: null,
											tool_calls: [
												{
													id: `call-write-${callSeq}`,
													type: "function",
													function: {
														name: "write_translations",
														arguments: JSON.stringify({ items: writeItems }),
													},
												},
											],
										},
										finish_reason: "tool_calls",
									},
								],
								usage: { prompt_tokens: 20, completion_tokens: 20, total_tokens: 40 },
							}),
						});
						return;
					}
					await route.fulfill({
						status: 200,
						headers: corsHeaders,
						body: JSON.stringify({
							id: `chat-${++callSeq}`,
							object: "chat.completion",
							created: 1,
							model,
							choices: [
								{
									index: 0,
									message: { role: "assistant", content: "done" },
									finish_reason: "stop",
								},
							],
							usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
						}),
					});
					return;
				}

				// Result of write_translations: continue if remaining_count > 0.
				const remaining = typeof parsed.remaining_count === "number" ? parsed.remaining_count : 0;
				if (remaining > 0) {
					await route.fulfill({
						status: 200,
						headers: corsHeaders,
						body: JSON.stringify({
							id: `chat-${++callSeq}`,
							object: "chat.completion",
							created: 1,
							model,
							choices: [
								{
									index: 0,
									message: {
										role: "assistant",
										content: null,
										tool_calls: [
											{
												id: `call-list-${callSeq}`,
												type: "function",
												function: {
													name: "list_pending_posts",
													arguments: JSON.stringify({ limit: batchLimit }),
												},
											},
										],
									},
									finish_reason: "tool_calls",
								},
							],
							usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
						}),
					});
					return;
				}

				await route.fulfill({
					status: 200,
					headers: corsHeaders,
					body: JSON.stringify({
						id: `chat-${++callSeq}`,
						object: "chat.completion",
						created: 1,
						model,
						choices: [
							{
								index: 0,
								message: { role: "assistant", content: "all translated" },
								finish_reason: "stop",
							},
						],
						usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
					}),
				});
				return;
			}

			// First step: ask workspace for pending posts.
			await route.fulfill({
				status: 200,
				headers: corsHeaders,
				body: JSON.stringify({
					id: `chat-${++callSeq}`,
					object: "chat.completion",
					created: 1,
					model,
					choices: [
						{
							index: 0,
							message: {
								role: "assistant",
								content: null,
								tool_calls: [
									{
										id: `call-list-${callSeq}`,
										type: "function",
										function: {
											name: "list_pending_posts",
											arguments: JSON.stringify({ limit: batchLimit }),
										},
									},
								],
							},
							finish_reason: "tool_calls",
						},
					],
					usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
				}),
			});
			return;
		}

		await route.fulfill({
			status: 404,
			headers: corsHeaders,
			body: JSON.stringify({ error: "404" }),
		});
	});

	return {
		requests,
		setPrefix(next) {
			prefix = next;
		},
		setSummary(next) {
			summary = next;
		},
		setFailStatus(next) {
			failStatus = next;
		},
		setDelayMs(next) {
			delayMs = next;
		},
	};
}

async function seedMagpieLocalStorage(page: Page, apiKey = "mgp_e2e_key") {
	await page.addInitScript(
		({ key, value }) => {
			window.localStorage.setItem(key, value);
		},
		{
			key: MAGPIE_STORAGE_KEY,
			value: JSON.stringify({
				baseUrl: MAGPIE_ORIGIN,
				apiKey,
				group: "group/fast",
			}),
		},
	);
}

type SeedItemSpec =
	| {
			kind: "x";
			externalId: string;
			text: string;
			createdAt: string;
			referencedQuoteId?: string;
	  }
	| {
			kind: "custom";
			externalId: string;
			title: string;
			text: string;
			createdAt: string;
	  };

async function createSeededWatchlist(
	request: APIRequestContext,
	opts: { name: string; translateEnabled: boolean; items: SeedItemSpec[] },
) {
	const wlRes = await request.post(`${WORKER}/api/watchlists`, {
		headers: browserApiHeaders,
		data: { name: opts.name, translateEnabled: opts.translateEnabled },
	});
	expect(wlRes.status()).toBe(201);
	const wl = (await wlRes.json()).data as { id: number };

	const tokRes = await request.post(`${WORKER}/api/tokens`, {
		headers: browserApiHeaders,
		data: {
			label: `e2e-tr-${Date.now()}`,
			group: "watchlist",
			scopes: ["ingest:read", "ingest:push", "posts:read", "posts:write"],
			resourceScope: { watchlists: "all", channels: [] },
		},
	});
	expect(tokRes.status()).toBe(201);
	const tok = (await tokRes.json()).data as { token: string };

	// Push in chunks of 40 (ingest push cap is 50).
	for (let i = 0; i < opts.items.length; i += 40) {
		const chunk = opts.items.slice(i, i + 40).map((spec) => {
			if (spec.kind === "custom") {
				return {
					source_type: "custom",
					external_id: spec.externalId,
					created_at: spec.createdAt,
					author: { username: "curator", display_name: "Curator" },
					body: { kind: "custom", title: spec.title, text: spec.text },
				};
			}
			return {
				source_type: "x.com",
				external_id: spec.externalId,
				created_at: spec.createdAt,
				author: { id: "u1", username: "alice", display_name: "Alice" },
				body: {
					kind: "x.post",
					tweet: {
						id: spec.externalId,
						text: spec.text,
						author_id: "u1",
						created_at: spec.createdAt,
						...(spec.referencedQuoteId
							? { referenced_tweets: [{ type: "quoted", id: spec.referencedQuoteId }] }
							: {}),
					},
					includes: {
						users: [{ id: "u1", username: "alice", name: "Alice" }],
					},
				},
			};
		});

		const pushRes = await request.post(`${WORKER}/api/v1/ingest/push`, {
			headers: {
				host: "xray-ingest.worker.hexly.ai",
				authorization: `Bearer ${tok.token}`,
				"content-type": "application/json",
			},
			data: { watchlist_id: wl.id, items: chunk },
		});
		expect(pushRes.status()).toBe(200);
		const pushBody = (await pushRes.json()) as { accepted: number; rejected: number };
		expect(pushBody.accepted).toBe(chunk.length);
	}

	const listRes = await request.get(`${WORKER}/api/watchlists/${wl.id}/items?limit=100`, {
		headers: browserApiHeaders,
	});
	expect(listRes.status()).toBe(200);
	const items = (
		(await listRes.json()).data as { items: Array<{ id: number; externalId: string }> }
	).items;

	return { watchlistId: wl.id, pushToken: tok.token, items };
}

test.beforeEach(async ({ page }) => {
	await installExternalMedia(page);
});

test.describe("L3 local Magpie translation flow", () => {
	test.describe.configure({ mode: "serial" });
	test("no-key silently skips auto-translate while manual Translate guides to Settings", async ({
		page,
		request,
	}) => {
		await requireWorker(request);
		const magpie = await installMagpieMock(page);
		const seeded = await createSeededWatchlist(request, {
			name: `e2e-nokey-${Date.now()}`,
			translateEnabled: true,
			items: [
				{
					kind: "x",
					externalId: `nk-${Date.now()}-1`,
					text: "Hello without Magpie key",
					createdAt: new Date(Date.now() - 60_000).toISOString(),
				},
			],
		});

		await page.goto(`${BROWSER}/watchlist/${seeded.watchlistId}`);
		await expect(page.getByText("Hello without Magpie key")).toBeVisible({ timeout: 15_000 });
		await expect(page.getByTestId("translate-error-banner")).toHaveCount(0);
		expect(magpie.requests).toHaveLength(0);

		await page.getByTestId("translate-all-btn").click();
		await expect(page.getByTestId("translate-error-banner")).toContainText(/Settings/i);
		expect(magpie.requests).toHaveLength(0);
	});

	test("auto-translates initial page and infinite-scroll loadMore, toggles language, and persists to D1", async ({
		page,
		request,
	}) => {
		await requireWorker(request);
		await request.patch(`${WORKER}/api/settings`, {
			headers: browserApiHeaders,
			data: { ai: { translationPrompt: null, summaryPrompt: null } },
		});
		const magpie = await installMagpieMock(page, { prefix: "ZH:", batchLimit: 12 });
		await seedMagpieLocalStorage(page);

		const baseMs = Date.now() - 60_000;
		const specs: SeedItemSpec[] = Array.from({ length: 52 }, (_, i) => ({
			kind: "x",
			externalId: `pg-${Date.now()}-${i + 1}`,
			text: `Post number ${i + 1}`,
			createdAt: new Date(baseMs - i * 1_000).toISOString(),
		}));

		const seeded = await createSeededWatchlist(request, {
			name: `e2e-scroll-${Date.now()}`,
			translateEnabled: true,
			items: specs,
		});

		await page.goto(`${BROWSER}/watchlist/${seeded.watchlistId}`);
		await expect(page.getByText("ZH:Post number 1", { exact: true })).toBeVisible({
			timeout: 20_000,
		});

		// Scroll posts feed to bottom to trigger loadMore for posts 51 and 52.
		await page.getByTestId("posts-scroll").evaluate((el) => {
			el.scrollTop = el.scrollHeight;
		});
		await expect(page.getByText("ZH:Post number 52", { exact: true })).toBeVisible({
			timeout: 20_000,
		});

		// Toggle translated -> original -> translated on first card.
		const firstCard = page.getByTestId("posts-masonry-card").first();
		await firstCard.getByRole("button", { name: "Show original" }).click();
		await expect(firstCard.getByText("Post number 1", { exact: true })).toBeVisible();
		await firstCard.getByRole("button", { name: "Show translation" }).click();
		await expect(firstCard.getByText("ZH:Post number 1", { exact: true })).toBeVisible();

		// Wait for D1 persistence to settle before reload.
		await expect
			.poll(async () => {
				const res = await request.get(
					`${WORKER}/api/watchlists/${seeded.watchlistId}/items?limit=5`,
					{
						headers: browserApiHeaders,
					},
				);
				const rows = (await res.json()).data.items as Array<{ translationVersion: number }>;
				return rows.every((r) => r.translationVersion >= 1);
			})
			.toBe(true);

		// Fail Magpie on reload to prove translations come straight from D1.
		magpie.setFailStatus(500);
		await page.reload();
		await expect(page.getByText("ZH:Post number 1", { exact: true })).toBeVisible({
			timeout: 15_000,
		});
	});

	test("re-translates TweetCard (⋯) & CustomItemCard (Detail Dialog), clears stale summary, and keeps translation on failure", async ({
		page,
		request,
	}) => {
		await requireWorker(request);
		await request.patch(`${WORKER}/api/settings`, {
			headers: browserApiHeaders,
			data: { ai: { translationPrompt: null, summaryPrompt: "One-line insight" } },
		});
		const magpie = await installMagpieMock(page, { prefix: "V1:", summary: "Initial insight" });
		await seedMagpieLocalStorage(page);

		const seeded = await createSeededWatchlist(request, {
			name: `e2e-retrans-${Date.now()}`,
			translateEnabled: false,
			items: [
				{
					kind: "x",
					externalId: `rt-x-${Date.now()}`,
					text: "Tweet body alpha",
					createdAt: new Date(Date.now() - 60_000).toISOString(),
				},
				{
					kind: "custom",
					externalId: `rt-c-${Date.now()}`,
					title: "Custom report",
					text: "Custom body beta",
					createdAt: new Date(Date.now() - 120_000).toISOString(),
				},
			],
		});

		await page.goto(`${BROWSER}/watchlist/${seeded.watchlistId}`);
		await expect(page.getByText("Tweet body alpha")).toBeVisible({ timeout: 15_000 });
		await page.getByTestId("translate-all-btn").click();
		await expect(page.getByText("V1:Tweet body alpha")).toBeVisible({ timeout: 15_000 });
		await expect(page.getByText("V1:Custom body beta")).toBeVisible({ timeout: 15_000 });
		await expect(page.getByTestId("ai-insight")).toHaveCount(2);

		// Wait until v1 is persisted to D1.
		await expect
			.poll(async () => {
				const res = await request.get(
					`${WORKER}/api/watchlists/${seeded.watchlistId}/items?limit=10`,
					{
						headers: browserApiHeaders,
					},
				);
				const rows = (await res.json()).data.items as Array<{ translationVersion: number }>;
				return rows.every((r) => r.translationVersion === 1);
			})
			.toBe(true);

		// Clear summaryPrompt in cloud settings and reload so VM loads updated prompts.
		await request.patch(`${WORKER}/api/settings`, {
			headers: browserApiHeaders,
			data: { ai: { summaryPrompt: null } },
		});
		magpie.setPrefix("V2:");
		magpie.setSummary("Should be dropped");
		await page.reload();
		await expect(page.getByText("V1:Tweet body alpha")).toBeVisible({ timeout: 15_000 });

		// 1) Re-translate TweetCard via ⋯ dropdown menu.
		const tweetCard = page.locator('[data-testid="posts-masonry-card"][data-source-type="x.com"]');
		await tweetCard.getByRole("button", { name: "More post details" }).click();
		await page.getByRole("menuitem", { name: "Re-translate" }).click();
		await expect(tweetCard.getByText("V2:Tweet body alpha")).toBeVisible({ timeout: 15_000 });
		await expect(tweetCard.getByTestId("ai-insight")).toHaveCount(0);

		// 2) Re-translate CustomItemCard via Fullscreen Reader header.
		const customCard = page.locator(
			'[data-testid="posts-masonry-card"][data-source-type="custom"]',
		);
		await customCard.getByRole("button", { name: "Read full post" }).click();
		const reader = page.getByTestId("watchlist-post-reader");
		await expect(reader.getByText("V1:Custom body beta")).toBeVisible();
		await reader.getByRole("button", { name: "Re-translate" }).click();
		await expect(reader.getByText("V2:Custom body beta")).toBeVisible({ timeout: 15_000 });
		await expect(reader.getByTestId("ai-insight")).toHaveCount(0);

		// 3) Failed Re-translate keeps V2 translation visible AND shows error in BOTH reader and card.
		magpie.setFailStatus(401);
		await reader.getByRole("button", { name: "Re-translate" }).click();
		await expect(reader.getByTestId("detail-translate-error")).toContainText(/401/i, {
			timeout: 15_000,
		});
		await expect(reader.getByText("V2:Custom body beta")).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(customCard.getByTestId("card-translate-error")).toContainText(/401/i);
		await expect(customCard.getByText("V2:Custom body beta")).toBeVisible();
	});

	test("late fxtwitter preview triggers quote_only supplement and renders translated quote", async ({
		page,
		request,
	}) => {
		await requireWorker(request);
		await request.patch(`${WORKER}/api/settings`, {
			headers: browserApiHeaders,
			data: { ai: { translationPrompt: null, summaryPrompt: null } },
		});
		await installMagpieMock(page, { prefix: "ZH:" });
		await seedMagpieLocalStorage(page);

		const seeded = await createSeededWatchlist(request, {
			name: `e2e-quote-${Date.now()}`,
			translateEnabled: true,
			items: [
				{
					kind: "x",
					externalId: `qt-${Date.now()}`,
					text: "Totally agree with this",
					referencedQuoteId: "99887766",
					createdAt: new Date(Date.now() - 60_000).toISOString(),
				},
			],
		});
		const itemId = seeded.items[0]?.id;
		expect(itemId).toBeTruthy();

		// Pre-translate only main text in D1 (leaving quotedTranslatedText null) to test late preview -> quote_only.
		const putRes = await request.put(
			`${WORKER}/api/watchlists/${seeded.watchlistId}/translations`,
			{
				headers: browserApiHeaders,
				data: {
					items: [
						{
							id: itemId,
							mutationId: `seed-q-${Date.now()}`,
							mode: "initial",
							contentVersion: 1,
							baseTranslationVersion: 0,
							translatedText: "ZH:Totally agree with this",
						},
					],
				},
			},
		);
		expect(putRes.status()).toBe(200);

		// Intercept preview endpoint to return an fxtwitter x_post payload.
		await page.route(
			`**/api/watchlists/${seeded.watchlistId}/items/${itemId}/preview`,
			async (route) => {
				await route.fulfill({
					status: 200,
					contentType: "application/json",
					body: JSON.stringify({
						success: true,
						data: {
							kind: "x_post",
							url: "https://x.com/bob/status/99887766",
							title: null,
							description: null,
							imageUrl: null,
							siteName: "X",
							post: {
								id: "99887766",
								url: "https://x.com/bob/status/99887766",
								text: "Original quoted thesis",
								authorName: "Bob",
								authorHandle: "bob",
								relation: "quoted",
							},
						},
					}),
				});
			},
		);

		await page.goto(`${BROWSER}/watchlist/${seeded.watchlistId}`);
		await expect(page.getByText("ZH:Totally agree with this")).toBeVisible({ timeout: 15_000 });
		await expect(page.getByTestId("quoted-embed")).toContainText("ZH:Q:Original quoted thesis", {
			timeout: 15_000,
		});
	});

	test("Stop button halts mid-run, PUT 500 retries automatically, and A -> B -> A retains ACK", async ({
		page,
		request,
	}) => {
		await requireWorker(request);
		await request.patch(`${WORKER}/api/settings`, {
			headers: browserApiHeaders,
			data: { ai: { translationPrompt: null, summaryPrompt: null } },
		});

		let writeSteps = 0;
		let releaseSecondStep!: () => void;
		const secondStepGate = new Promise<void>((r) => {
			releaseSecondStep = r;
		});

		await installMagpieMock(page, {
			prefix: "ZH:",
			batchLimit: 2,
			onWriteStep: async () => {
				writeSteps += 1;
				if (writeSteps === 2) {
					await secondStepGate;
				}
			},
		});
		await seedMagpieLocalStorage(page);

		const baseMs = Date.now() - 60_000;
		const seeded = await createSeededWatchlist(request, {
			name: `e2e-stop-${Date.now()}`,
			translateEnabled: false,
			items: Array.from({ length: 6 }, (_, i) => ({
				kind: "x",
				externalId: `st-${Date.now()}-${i + 1}`,
				text: `Stop test item ${i + 1}`,
				createdAt: new Date(baseMs - i * 1_000).toISOString(),
			})),
		});

		// Inject a single transient 500 on PUT /translations to verify retry recovery.
		let putAttempts = 0;
		await page.route(`**/api/watchlists/${seeded.watchlistId}/translations`, async (route) => {
			putAttempts += 1;
			if (putAttempts === 1) {
				await route.fulfill({
					status: 500,
					contentType: "application/json",
					body: JSON.stringify({ success: false, error: "transient 500" }),
				});
				return;
			}
			await route.continue();
		});

		await page.goto(`${BROWSER}/watchlist/${seeded.watchlistId}`);
		await expect(page.getByText("Stop test item 1")).toBeVisible({ timeout: 15_000 });
		await page.getByTestId("translate-all-btn").click();

		// Stop button must be visible AND clickable mid-run.
		await expect(page.getByTestId("stop-translate-btn")).toBeVisible({ timeout: 15_000 });
		await expect(page.getByText("ZH:Stop test item 1")).toBeVisible({ timeout: 15_000 });
		await page.getByTestId("stop-translate-btn").click();
		releaseSecondStep();
		await expect(page.getByTestId("translate-all-btn")).toBeVisible({ timeout: 15_000 });
		await expect(page.getByTestId("translate-error-banner")).toHaveCount(0);

		// Navigate A -> B -> A and verify step-1 translations persisted after retry.
		await page.goto(`${BROWSER}/settings`);
		await expect(page.getByText("Local Magpie", { exact: true })).toBeVisible({ timeout: 15_000 });
		await page.goto(`${BROWSER}/watchlist/${seeded.watchlistId}`);
		await expect(page.getByText("ZH:Stop test item 1")).toBeVisible({ timeout: 15_000 });
		expect(putAttempts).toBeGreaterThanOrEqual(2);
	});

	test("pending-store reload recovery, edited contentVersion conflict, and two-tab re-translate convergence", async ({
		browser,
		page,
		request,
	}) => {
		await requireWorker(request);
		await request.patch(`${WORKER}/api/settings`, {
			headers: browserApiHeaders,
			data: { ai: { translationPrompt: null, summaryPrompt: null } },
		});
		const magpie = await installMagpieMock(page, { prefix: "OFFLINE:" });
		await seedMagpieLocalStorage(page);

		const seeded = await createSeededWatchlist(request, {
			name: `e2e-recover-${Date.now()}`,
			translateEnabled: false,
			items: [
				{
					kind: "x",
					externalId: `rec-${Date.now()}-1`,
					text: "Recover me across reload",
					createdAt: new Date(Date.now() - 60_000).toISOString(),
				},
				{
					kind: "x",
					externalId: `rec-${Date.now()}-2`,
					text: "Will be edited before replay",
					createdAt: new Date(Date.now() - 120_000).toISOString(),
				},
			],
		});
		const item1 = seeded.items.find((i) => i.externalId.endsWith("-1"));
		const item2 = seeded.items.find((i) => i.externalId.endsWith("-2"));
		if (!item1 || !item2) throw new Error("Missing seeded items");

		// 1) Block PUT so translation stays in pending-store on pagehide/reload, then unblock on reload.
		let blockPut = true;
		await page.route(`**/api/watchlists/${seeded.watchlistId}/translations`, async (route) => {
			if (blockPut) {
				await route.abort("failed");
				return;
			}
			await route.continue();
		});

		await page.goto(`${BROWSER}/watchlist/${seeded.watchlistId}`);
		await expect(page.getByText("Recover me across reload")).toBeVisible({ timeout: 15_000 });
		await page.getByTestId("translate-all-btn").click();
		await expect(page.getByText("OFFLINE:Recover me across reload")).toBeVisible({
			timeout: 15_000,
		});

		// Trigger pagehide so flusher persists pending-store entries synchronously.
		await page.evaluate(() => {
			window.dispatchEvent(new Event("pagehide"));
		});
		await expect
			.poll(() =>
				page.evaluate(
					() => Object.keys(window.localStorage).filter((k) => k.startsWith("xray.pt.v1:")).length,
				),
			)
			.toBeGreaterThanOrEqual(2);

		// 2) Edit item2 via ingest PATCH (bumping content_version 1 -> 2) while item2's stale v1 pending record sits in localStorage!
		const patchRes = await request.patch(
			`${WORKER}/api/v1/ingest/watchlists/${seeded.watchlistId}/items/${item2.id}`,
			{
				headers: {
					host: "xray-ingest.worker.hexly.ai",
					authorization: `Bearer ${seeded.pushToken}`,
					"content-type": "application/json",
				},
				data: { text: "Freshly edited content v2" },
			},
		);
		expect(patchRes.status()).toBe(200);

		// Unblock PUT and reload: item1 replays & commits to D1; item2's stale v1 record is rejected cleanly and UI shows v2 text.
		blockPut = false;
		await page.reload();
		await expect(page.getByText("OFFLINE:Recover me across reload")).toBeVisible({
			timeout: 15_000,
		});
		await expect(page.getByText("Freshly edited content v2")).toBeVisible({ timeout: 15_000 });
		await expect(page.getByText("OFFLINE:Will be edited before replay")).toHaveCount(0);

		// 3) Two-tab concurrent re-translate conflict convergence on item1.
		const context2 = await browser.newContext();
		const page2 = await context2.newPage();
		try {
			await installExternalMedia(page2);
			await installMagpieMock(page2, { prefix: "TAB2:" });
			await seedMagpieLocalStorage(page2);

			await page2.goto(`${BROWSER}/watchlist/${seeded.watchlistId}`);
			await expect(page2.getByText("OFFLINE:Recover me across reload")).toBeVisible({
				timeout: 15_000,
			});

			// Tab 1 re-translates item1 first and commits v2.
			magpie.setPrefix("TAB1:");
			const tab1Card = page.locator(`[data-item-id="${item1.id}"]`);
			await tab1Card.getByRole("button", { name: "More post details" }).click();
			await page.getByRole("menuitem", { name: "Re-translate" }).click();
			await expect(tab1Card.getByText("TAB1:Recover me across reload")).toBeVisible({
				timeout: 15_000,
			});
			await expect
				.poll(async () => {
					const res = await request.get(
						`${WORKER}/api/watchlists/${seeded.watchlistId}/items?limit=10`,
						{ headers: browserApiHeaders },
					);
					const rows = (await res.json()).data.items as Array<{
						id: number;
						translationVersion: number;
					}>;
					return rows.find((r) => r.id === item1.id)?.translationVersion;
				})
				.toBe(2);

			// Tab 2 (still holding baseTranslationVersion = 1) re-translates -> 409 conflict -> silently reloads & converges to TAB1!
			const tab2Card = page2.locator(`[data-item-id="${item1.id}"]`);
			await tab2Card.getByRole("button", { name: "More post details" }).click();
			await page2.getByRole("menuitem", { name: "Re-translate" }).click();
			await expect(tab2Card.getByText("TAB1:Recover me across reload")).toBeVisible({
				timeout: 15_000,
			});
		} finally {
			await context2.close();
		}
	});

	test("Settings saves/clears prompts, preserves legacy >4000 prompt, and tests/saves Local Magpie", async ({
		page,
	}) => {
		const app = await startLocalServer({ mode: "e2e", automated: true, port: 0, built: true });
		try {
			const runtime = app.runtime;
			if (!runtime) throw new Error("Missing owned runtime");
			const legacyPrompt = "L".repeat(4_500);
			const userRows = await runtime.sql("SELECT id FROM users LIMIT 1");
			const userId = String(userRows[0]?.results[0]?.id ?? "");
			expect(userId).toBeTruthy();
			await runtime.sql(
				`INSERT OR REPLACE INTO settings (user_id, key, value, updated_at_ms) VALUES ('${userId}', 'ai.translationPrompt', '${legacyPrompt}', 1700000000000)`,
			);

			await installMagpieMock(page);
			await page.goto(`${app.url}/settings`);
			await expect(page.getByLabel("Translation prompt")).toHaveValue(legacyPrompt, {
				timeout: 15_000,
			});

			// Saving ONLY windowHours keeps legacy >4000-char prompt untouched via dirty-only PATCH.
			await page.getByLabel(/Ingest window hours/i).fill("48");
			await page.getByRole("button", { name: /Save account & prompts/i }).click();
			await expect(page.getByText("Account & prompt settings saved").first()).toBeVisible();

			await page.reload();
			await expect(page.getByLabel(/Ingest window hours/i)).toHaveValue("48", { timeout: 15_000 });
			await expect(page.getByLabel("Translation prompt")).toHaveValue(legacyPrompt);

			// Now update & clear cloud prompts.
			await page.getByLabel("Translation prompt").fill("Keep code identifiers verbatim");
			await page.getByLabel("Summary prompt (optional)").fill("Summarize in one sentence");
			await page.getByRole("button", { name: /Save account & prompts/i }).click();
			await expect(page.getByText("Account & prompt settings saved").first()).toBeVisible();

			await page.reload();
			await expect(page.getByLabel("Translation prompt")).toHaveValue(
				"Keep code identifiers verbatim",
				{ timeout: 15_000 },
			);
			await expect(page.getByLabel("Summary prompt (optional)")).toHaveValue(
				"Summarize in one sentence",
			);

			// Local Magpie refresh groups, test connection, and save.
			await page.getByRole("textbox", { name: "Gateway key" }).fill("mgp_settings_secret");
			await page.getByRole("button", { name: "Refresh groups" }).click();
			await expect(page.getByText(/Loaded \d+ model group/).first()).toBeVisible();
			await page.getByRole("button", { name: "Test connection" }).click();
			await expect(page.getByText(/Connected \(/).first()).toBeVisible();
			await page.getByRole("button", { name: "Save local Magpie" }).click();
			await expect(page.getByText("Local Magpie settings saved").first()).toBeVisible();

			await page.reload();
			await expect(page.getByRole("textbox", { name: "Gateway key" })).toHaveValue(
				"mgp_settings_secret",
				{
					timeout: 15_000,
				},
			);
		} finally {
			await app.close();
		}
	});
});
