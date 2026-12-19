import { afterEach, describe, expect, test, vi } from "bun:test";

import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import type { MeState } from "@/hooks/use-me";

import { SessionGate } from "./session-gate";

const useMeMock = vi.fn<() => MeState & { refresh: () => void }>();

vi.mock("@/hooks/use-me", () => ({
	useMe: () => useMeMock(),
}));

vi.mock("./layout/environment-switch", () => ({
	EnvironmentSwitch: () => null,
}));

afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

describe("SessionGate", () => {
	test("renders LoadingScreen while loading", () => {
		useMeMock.mockReturnValue({ status: "loading", refresh: vi.fn() });
		render(
			<SessionGate>
				<div>App content</div>
			</SessionGate>,
		);
		expect(screen.getByRole("status", { name: "Loading session" })).toBeTruthy();
		expect(screen.queryByText("App content")).toBeNull();
	});

	test("renders Basalt LoginBadge for unauthenticated state and triggers retry", () => {
		const refresh = vi.fn();
		useMeMock.mockReturnValue({
			status: "unauthenticated",
			error: "Missing Access JWT",
			refresh,
		});
		const { container } = render(
			<SessionGate>
				<div>App content</div>
			</SessionGate>,
		);
		expect(container.querySelector('[data-slot="login-screen"]')).toBeTruthy();
		expect(container.querySelector('[data-slot="login-badge"]')).toBeTruthy();
		expect(screen.getByText("X-Ray")).toBeTruthy();
		expect(screen.getByText("Access")).toBeTruthy();
		expect(screen.getByText("Sign in required")).toBeTruthy();
		expect(screen.getByText("Sign in with Cloudflare Access")).toBeTruthy();
		expect(screen.getByRole("alert").textContent).toContain("Missing Access JWT");
		expect(screen.getByText("Cloudflare Access")).toBeTruthy();

		fireEvent.click(screen.getByRole("button", { name: "Retry" }));
		expect(refresh).toHaveBeenCalledTimes(1);
	});

	test("renders danger alert for error state", () => {
		const refresh = vi.fn();
		useMeMock.mockReturnValue({
			status: "error",
			error: "Network timeout",
			refresh,
		});
		render(
			<SessionGate>
				<div>App content</div>
			</SessionGate>,
		);
		expect(screen.getByText("Session error")).toBeTruthy();
		expect(screen.getByText("Unable to verify your session")).toBeTruthy();
		expect(screen.getByRole("alert").textContent).toContain("Network timeout");

		fireEvent.click(screen.getByRole("button", { name: "Retry" }));
		expect(refresh).toHaveBeenCalledTimes(1);
	});

	test("renders children when authenticated", () => {
		useMeMock.mockReturnValue({
			status: "authenticated",
			user: { id: "u1", email: "user@example.com", name: "User", image: null },
			refresh: vi.fn(),
		});
		render(
			<SessionGate>
				<div>App content</div>
			</SessionGate>,
		);
		expect(screen.getByText("App content")).toBeTruthy();
	});
});
