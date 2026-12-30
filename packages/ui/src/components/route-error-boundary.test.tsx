import { afterEach, describe, expect, test, vi } from "bun:test";

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { lazy, Suspense } from "react";

import { RouteErrorBoundary, RouteLoadingFallback } from "./route-error-boundary";

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

describe("RouteErrorBoundary", () => {
	test("catches rejected lazy route chunk without unmounting shell, reloads on click, and resets on route change", async () => {
		const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
		const BrokenLazy = lazy(() =>
			Promise.reject(new Error("Failed to fetch dynamically imported module")),
		);
		const onReload = vi.fn();

		const { rerender } = render(
			<div data-testid="shell">
				<RouteErrorBoundary resetKey="/broken" onReload={onReload}>
					<Suspense fallback={<RouteLoadingFallback />}>
						<BrokenLazy />
					</Suspense>
				</RouteErrorBoundary>
			</div>,
		);

		expect(screen.getByRole("status")).toBeTruthy();
		const alert = await screen.findByRole("alert");
		expect(alert.textContent).toContain("Page failed to load");
		expect(screen.getByTestId("shell")).toBeTruthy();

		fireEvent.click(screen.getByRole("button", { name: /reload page/i }));
		expect(onReload).toHaveBeenCalledOnce();

		// Navigating to a healthy route resets the boundary cleanly.
		rerender(
			<div data-testid="shell">
				<RouteErrorBoundary resetKey="/healthy" onReload={onReload}>
					<div data-testid="healthy-page">Healthy</div>
				</RouteErrorBoundary>
			</div>,
		);
		expect(screen.getByTestId("healthy-page").textContent).toBe("Healthy");
		expect(consoleError).toHaveBeenCalled();
	});
});
