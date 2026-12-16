import app from "../index.js";
import type { AppEnv } from "../types.js";
import { identityHeaders, localIdentityBindings } from "./signed-identity.js";
import { createSqliteD1 } from "./sqlite-d1.js";

export const TEST_KEK = "0123456789abcdef0123456789abcdef";
export const INGEST_HOST = "xray-ingest.worker.hexly.ai";

export function makeTestEnv(
	db: D1Database = createSqliteD1(),
	overrides: Partial<AppEnv["Bindings"]> = {},
): AppEnv["Bindings"] {
	return {
		ENVIRONMENT: "test",
		...localIdentityBindings,
		ALLOWED_EMAILS: "dev@xray.local,dev-b@xray.local",
		DB: db,
		XRAY_SECRETS_KEK: TEST_KEK,
		XRAY_SECRETS_KEY_VERSION: "1",
		...overrides,
	} as AppEnv["Bindings"];
}

export function browserHdr(actor: "a" | "b" = "a", extra: Record<string, string> = {}) {
	return {
		host: "127.0.0.1",
		origin: "http://localhost:7007",
		"content-type": "application/json",
		...identityHeaders(actor),
		...extra,
	};
}

export function ingestHdr(token: string, extra: Record<string, string> = {}) {
	return {
		host: INGEST_HOST,
		authorization: `Bearer ${token}`,
		"content-type": "application/json",
		...extra,
	};
}

export async function callWorker(
	path: string,
	init: RequestInit & { headers?: Record<string, string> },
	env: AppEnv["Bindings"],
) {
	const res = await app.request(path, init, env);
	const text = await res.text();
	let body: unknown = null;
	if (text) {
		try {
			body = JSON.parse(text);
		} catch {
			body = text;
		}
	}
	return { status: res.status, body, text, headers: res.headers };
}

export function dataOf<T>(body: unknown): T {
	return (body as { data?: T } | null)?.data as T;
}

export function createWorkerHarness(overrides: Partial<AppEnv["Bindings"]> = {}) {
	const db = createSqliteD1();
	const env = makeTestEnv(db, overrides);
	return {
		db,
		env,
		browserHdr,
		ingestHdr,
		dataOf,
		call: (path: string, init: RequestInit & { headers?: Record<string, string> } = {}) =>
			callWorker(path, init, env),
	};
}
