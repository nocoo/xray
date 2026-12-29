import { XRAY_VERSION } from "@xray/shared";
import type { Context } from "hono";

import type { AppEnv } from "../types.js";

const LIVE_TIMEOUT_MS = 2_000;
const LIVE_HEADERS = {
	"Content-Type": "application/json; charset=utf-8",
	"Cache-Control": "no-store",
	"X-Content-Type-Options": "nosniff",
	"X-Robots-Tag": "noindex",
};

export type LiveCheckStatus = "ok" | "error";

export type LiveResponse = {
	status: "ok" | "down";
	version: string;
	component: "worker";
	checks: {
		env: LiveCheckStatus;
		db: LiveCheckStatus;
	};
};

// Limits handler wait time against a shared deadline; does not cancel in-flight D1 queries.
async function withDeadline<T>(promise: Promise<T>, deadline: number): Promise<T> {
	const remaining = deadline - Date.now();
	if (remaining <= 0) {
		throw new Error("live_timeout");
	}
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		return await Promise.race([
			promise,
			new Promise<never>((_, reject) => {
				timer = setTimeout(() => reject(new Error("live_timeout")), remaining);
			}),
		]);
	} finally {
		if (timer !== undefined) {
			clearTimeout(timer);
		}
	}
}

function checkEnv(env: AppEnv["Bindings"]): string[] {
	const missing: string[] = [];
	if (!env.DB) missing.push("DB");
	if ((env.ENVIRONMENT ?? "").toLowerCase() === "production") {
		if (!env.CF_ACCESS_TEAM_DOMAIN) missing.push("CF_ACCESS_TEAM_DOMAIN");
		if (!env.CF_ACCESS_AUD) missing.push("CF_ACCESS_AUD");
	}
	return missing;
}

export function createLiveRoute(timeoutMs = LIVE_TIMEOUT_MS) {
	return async function handleLive(c: Context<AppEnv>) {
		const deadline = Date.now() + timeoutMs;
		const missingEnv = checkEnv(c.env);
		const envOk = missingEnv.length === 0;
		if (!envOk) {
			console.error("live_check_missing_env", missingEnv.join(","));
		}

		let dbOk = false;
		if (!c.env.DB) {
			console.error("live_check_missing_binding", "DB");
		} else {
			try {
				const row = await withDeadline(
					c.env.DB.prepare("SELECT 1 AS ok").first<{ ok: number }>(),
					deadline,
				);
				if (row?.ok !== 1) {
					throw new Error("unexpected_result");
				}
				dbOk = true;
			} catch (err) {
				console.error("live_check_db_failed", err instanceof Error ? err.message : String(err));
			}
		}

		const healthy = envOk && dbOk;
		const body: LiveResponse = {
			status: healthy ? "ok" : "down",
			version: XRAY_VERSION,
			component: "worker",
			checks: {
				env: envOk ? "ok" : "error",
				db: dbOk ? "ok" : "error",
			},
		};
		return c.body(JSON.stringify(body), healthy ? 200 : 503, LIVE_HEADERS);
	};
}

export const liveRoute = createLiveRoute();
