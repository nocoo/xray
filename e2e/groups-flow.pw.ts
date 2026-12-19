import { expect, test } from "@playwright/test";

import { installExternalMedia } from "../fixtures/e2e";
import { BROWSER, browserApiHeaders, requireWorker, WORKER } from "./helpers";

test.beforeEach(async ({ page }) => {
	await installExternalMedia(page);
});

test.describe("L3 groups flow", () => {
	test("groups page shows created group", async ({ page, request }) => {
		await requireWorker(request);

		const name = `pw-g-${Date.now()}`;
		const create = await request.post(`${WORKER}/api/groups`, {
			headers: browserApiHeaders,
			data: { name },
		});
		expect(create.ok()).toBeTruthy();

		await page.goto(`${BROWSER}/groups`);
		await expect(
			page.locator("[data-basalt-surface-root]").getByRole("heading", { name: /Groups/i }),
		).toBeVisible({
			timeout: 15_000,
		});
		await expect(
			page
				.locator("[data-basalt-surface-root]")
				.getByRole("button", { name: new RegExp(`^${name}`) }),
		).toBeVisible({
			timeout: 15_000,
		});
		for (const label of ["Rename", "Delete"]) {
			const action = page.getByRole("button", { name: `${label} ${name}`, exact: true });
			await expect(action).toHaveText("");
			await expect(action).toHaveCSS("width", "28px");
		}
	});
});
