import { expect, test } from "@playwright/test";

import { installExternalMedia } from "../fixtures/e2e";
import { BROWSER, browserApiHeaders, requireWorker, WORKER } from "./helpers";

test.beforeEach(async ({ page }) => {
	await installExternalMedia(page);
});

test.describe("L3 tokens + settings + zheto shells", () => {
	test("settings excludes global tokens while producer API remains available", async ({
		page,
		request,
	}) => {
		await requireWorker(request);

		await page.goto(`${BROWSER}/settings`);
		await expect(
			page.locator("[data-basalt-surface-root]").getByRole("heading", { name: /^Settings$/i }),
		).toBeVisible({
			timeout: 15_000,
		});
		await expect(page.getByText(/Ingest window hours/i)).toBeVisible();
		await expect(page.getByLabel("Translation prompt")).toBeVisible();
		await expect(page.getByText("Local Magpie", { exact: true })).toBeVisible();

		const tok = await request.post(`${WORKER}/api/tokens`, {
			headers: browserApiHeaders,
			data: {
				label: `pw-tok-${Date.now()}`,
				group: "watchlist",
				scopes: ["ingest:read", "ingest:push"],
				resourceScope: { watchlists: "all", channels: [] },
			},
		});
		expect(tok.ok()).toBeTruthy();

		await expect(
			page.locator("[data-basalt-surface-root]").getByRole("heading", { name: /Push tokens/i }),
		).toHaveCount(0);
	});

	test("settings and zheto pages load", async ({ page, request }) => {
		await requireWorker(request);

		await page.goto(`${BROWSER}/settings`);
		await expect(
			page.locator("[data-basalt-surface-root]").getByRole("heading", { name: /^Settings$/i }),
		).toBeVisible({
			timeout: 15_000,
		});
		await expect(page.getByText(/Ingest window hours/i).first()).toBeVisible();

		await page.goto(`${BROWSER}/integrations/zheto`);
		await expect(
			page.locator("[data-basalt-surface-root]").getByRole("heading", { name: /zhe/i }),
		).toBeVisible({
			timeout: 15_000,
		});
		await expect(page.getByText(/Webhook URL/i).first()).toBeVisible();
	});

	test("dashboard aggregates shell", async ({ page, request }) => {
		await requireWorker(request);

		await page.goto(`${BROWSER}/`);
		await expect(
			page.locator("[data-basalt-surface-root]").getByRole("heading", { name: /Dashboard/i }),
		).toBeVisible({
			timeout: 15_000,
		});
		await expect(page.getByText(/Watchlists/i).first()).toBeVisible();
	});
});
