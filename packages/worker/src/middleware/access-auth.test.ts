import { afterEach, describe, expect, test } from "bun:test";

import { Hono } from "hono";
import { exportJWK, generateKeyPair, SignJWT } from "jose";

import { assertBootEnv } from "../lib/env.js";
import { identityHeaders, localIdentityBindings } from "../test/signed-identity.js";
import { createSqliteD1 } from "../test/sqlite-d1.js";
import type { AppEnv } from "../types.js";
import { accessAuth, setJwtVerifierForTests } from "./access-auth.js";

function makeApp(env: Partial<AppEnv["Bindings"]>) {
	const app = new Hono<AppEnv>();
	const full = {
		ENVIRONMENT: "development",
		ALLOWED_EMAILS: "ok@xray.local,dev@xray.local",
		CF_ACCESS_TEAM_DOMAIN: "hexly.cloudflareaccess.com",
		CF_ACCESS_AUD: "aud-1",
		DB: createSqliteD1(),
		...env,
	} as AppEnv["Bindings"];
	app.use("*", async (c, next) => {
		// @ts-expect-error test env
		c.env = full;
		return next();
	});
	app.use("*", async (c, next) => {
		try {
			assertBootEnv(c.env);
		} catch {
			return c.json({ error: "Invalid environment" }, 500);
		}
		return next();
	});
	app.use("/api/*", accessAuth);
	app.get("/api/live", (c) => c.json({ status: "ok" }));
	app.get("/api/me", (c) =>
		c.json({ authenticated: !!c.get("authUser"), user: c.get("authUser") ?? null }),
	);
	return app;
}

afterEach(() => {
	setJwtVerifierForTests(null);
});

describe("accessAuth host matrix", () => {
	test("live public on browser and ingest", async () => {
		const app = makeApp({
			...localIdentityBindings,
			ALLOWED_EMAILS: "dev@xray.local,dev-b@xray.local",
		});
		for (const host of ["xray.hexly.ai", "xray-ingest.worker.hexly.ai", "localhost"]) {
			expect((await app.request("/api/live", { headers: { host } })).status, host).toBe(200);
		}
	});

	test("ingest rejects /api/me and unknown host rejects all", async () => {
		const app = makeApp({
			...localIdentityBindings,
			ALLOWED_EMAILS: "dev@xray.local,dev-b@xray.local",
		});
		expect(
			(await app.request("/api/me", { headers: { host: "xray-ingest.worker.hexly.ai" } })).status,
		).toBe(404);
		expect(
			(await app.request("/api/live", { headers: { host: "xray.evil.example" } })).status,
		).toBe(404);
	});

	test("signed local identity authenticates on browser host and production rejects local JWKS", async () => {
		const app = makeApp({
			...localIdentityBindings,
			ALLOWED_EMAILS: "dev@xray.local,dev-b@xray.local",
		});
		const res = await app.request("/api/me", {
			headers: { host: "xray.dev.hexly.ai", ...identityHeaders() },
		});
		expect(res.status).toBe(200);
		expect(((await res.json()) as { user: { email: string } }).user.email).toBe("dev@xray.local");

		const prodApp = makeApp({
			...localIdentityBindings,
			ALLOWED_EMAILS: "dev@xray.local,dev-b@xray.local",
			ENVIRONMENT: "production",
		});
		expect((await prodApp.request("/api/me", { headers: { host: "xray.hexly.ai" } })).status).toBe(
			500,
		);
	});
});

describe("accessAuth JWT path", () => {
	test("valid JWT + allowlist succeeds, empty ALLOWED_EMAILS trusts JWT, picture/image claims work", async () => {
		setJwtVerifierForTests(async () => ({
			email: "ok@xray.local",
			sub: "sub-ok",
			iss: "https://hexly.cloudflareaccess.com",
			name: "Ok",
			picture: "https://img/x.png",
		}));
		const app = makeApp({ ENVIRONMENT: "production" });
		const res = await app.request("/api/me", {
			headers: { host: "xray.hexly.ai", "Cf-Access-Jwt-Assertion": "header.payload.sig" },
		});
		expect(res.status).toBe(200);
		const body = (await res.json()) as { user: { email: string; image: string } };
		expect(body.user.email).toBe("ok@xray.local");
		expect(body.user.image).toBe("https://img/x.png");

		setJwtVerifierForTests(async () => ({
			email: "ok@xray.local",
			sub: "sub-img",
			image: "https://img/from-image.png",
		}));
		const openApp = makeApp({ ENVIRONMENT: "production", ALLOWED_EMAILS: "" });
		const res2 = await openApp.request("/api/me", {
			headers: { host: "xray.hexly.ai", "Cf-Access-Jwt-Assertion": "h.p.s" },
		});
		expect(res2.status).toBe(200);
		const body2 = (await res2.json()) as {
			user: { name: string; image: string; accessIss: string };
		};
		expect(body2.user.name).toBe("ok");
		expect(body2.user.image).toBe("https://img/from-image.png");
		expect(body2.user.accessIss).toBe("https://hexly.cloudflareaccess.com");
	});

	test("missing/invalid/unallowed/incomplete JWT and missing Access config fail closed", async () => {
		const app = makeApp({ ENVIRONMENT: "production" });
		expect((await app.request("/api/me", { headers: { host: "xray.hexly.ai" } })).status).toBe(401);

		setJwtVerifierForTests(async () => {
			throw new Error("bad");
		});
		expect(
			(
				await app.request("/api/me", {
					headers: { host: "xray.hexly.ai", "Cf-Access-Jwt-Assertion": "bad.token.value" },
				})
			).status,
		).toBe(403);

		setJwtVerifierForTests(async () => ({
			email: "nope@xray.local",
			sub: "sub-x",
			iss: "https://hexly.cloudflareaccess.com",
		}));
		expect(
			(
				await app.request("/api/me", {
					headers: { host: "xray.hexly.ai", "Cf-Access-Jwt-Assertion": "h.p.s" },
				})
			).status,
		).toBe(403);

		setJwtVerifierForTests(async () => ({ sub: "only-sub" }));
		expect(
			(
				await app.request("/api/me", {
					headers: { host: "xray.hexly.ai", "Cf-Access-Jwt-Assertion": "h.p.s" },
				})
			).status,
		).toBe(403);

		const misconfigured = makeApp({
			ENVIRONMENT: "production",
			CF_ACCESS_TEAM_DOMAIN: "",
			CF_ACCESS_AUD: "",
		});
		expect(
			(
				await misconfigured.request("/api/me", {
					headers: { host: "xray.hexly.ai", "Cf-Access-Jwt-Assertion": "h.p.s" },
				})
			).status,
		).toBe(500);
	});

	test("user bind conflict → 403", async () => {
		const db = createSqliteD1();
		await db
			.prepare(
				"INSERT INTO users (id, access_iss, access_sub, email, name, created_at_ms) VALUES ('id-a', 'iss', 'sub-a', 'ok@xray.local', 'A', 1)",
			)
			.run();
		setJwtVerifierForTests(async () => ({
			email: "ok@xray.local",
			sub: "sub-other",
			iss: "https://hexly.cloudflareaccess.com",
		}));
		const app = makeApp({ ENVIRONMENT: "production", DB: db });
		expect(
			(
				await app.request("/api/me", {
					headers: { host: "xray.hexly.ai", "Cf-Access-Jwt-Assertion": "h.p.s" },
				})
			).status,
		).toBe(403);
	});

	test("db failure on JWT path and signed local path → 500", async () => {
		const brokenDb = {
			prepare() {
				return {
					bind() {
						return this;
					},
					async first() {
						throw new Error("d1 down");
					},
					async run() {
						throw new Error("d1 down");
					},
				};
			},
		} as unknown as D1Database;

		setJwtVerifierForTests(async () => ({
			email: "ok@xray.local",
			sub: "sub-fail",
			iss: "https://hexly.cloudflareaccess.com",
		}));
		const jwtApp = makeApp({ ENVIRONMENT: "production", DB: brokenDb });
		expect(
			(
				await jwtApp.request("/api/me", {
					headers: { host: "xray.hexly.ai", "Cf-Access-Jwt-Assertion": "h.p.s" },
				})
			).status,
		).toBe(500);

		setJwtVerifierForTests(null);
		const localApp = makeApp({
			...localIdentityBindings,
			ALLOWED_EMAILS: "dev@xray.local,dev-b@xray.local",
			DB: brokenDb,
		});
		expect(
			(await localApp.request("/api/me", { headers: { host: "localhost", ...identityHeaders() } }))
				.status,
		).toBe(500);
	});

	test("ingest agent paths proceed on ingest/local hosts and 404 on browser host", async () => {
		const app = makeApp({
			...localIdentityBindings,
			ALLOWED_EMAILS: "dev@xray.local,dev-b@xray.local",
		});
		app.post("/api/v1/ingest/push", (c) => c.json({ ok: true }));
		app.post("/api/v1/ingest/articles", (c) => c.json({ ok: true }));
		app.get("/api/channels", (c) => c.json({ ok: true }));

		expect(
			(
				await app.request("/api/v1/ingest/push", {
					method: "POST",
					headers: { host: "xray-ingest.worker.hexly.ai" },
				})
			).status,
		).toBe(200);

		for (const host of [
			"xray-ingest.worker.hexly.ai",
			"xray-ingest-staging.worker.hexly.ai",
			"localhost",
		]) {
			expect(
				(await app.request("/api/v1/ingest/articles", { method: "POST", headers: { host } }))
					.status,
				host,
			).toBe(200);
		}
		expect(
			(
				await app.request("/api/v1/ingest/articles", {
					method: "POST",
					headers: { host: "xray.hexly.ai" },
				})
			).status,
		).toBe(404);
		expect(
			(await app.request("/api/channels", { headers: { host: "xray-ingest.worker.hexly.ai" } }))
				.status,
		).toBe(404);
	});
});

describe("accessAuth real jose/JWKS path (S23R3-01)", () => {
	const team = "hexly.cloudflareaccess.com";
	const aud = "aud-1";
	const iss = `https://${team}`;
	let fetchOrig: typeof globalThis.fetch | undefined;

	async function mint(
		privateKey: CryptoKey,
		opts: { email?: string; sub: string; issuer: string; audience: string },
	) {
		return new SignJWT({ email: opts.email ?? "ok@xray.local", name: "Ok" })
			.setProtectedHeader({ alg: "RS256", kid: "test-kid" })
			.setSubject(opts.sub)
			.setIssuer(opts.issuer)
			.setAudience(opts.audience)
			.setIssuedAt()
			.setExpirationTime("2h")
			.sign(privateKey);
	}

	afterEach(() => {
		if (fetchOrig) globalThis.fetch = fetchOrig;
		fetchOrig = undefined;
		setJwtVerifierForTests(null);
	});

	test("valid signed JWT via JWKS succeeds; bad sig/iss/aud fail", async () => {
		const pair = await generateKeyPair("RS256");
		const other = await generateKeyPair("RS256");
		const pub = await exportJWK(pair.publicKey);
		pub.kid = "test-kid";
		pub.alg = "RS256";
		pub.use = "sig";

		fetchOrig = globalThis.fetch;
		globalThis.fetch = (async (input: RequestInfo | URL) => {
			const url = String(input);
			if (url.includes(`${team}/cdn-cgi/access/certs`)) {
				return new Response(JSON.stringify({ keys: [pub] }), {
					headers: { "content-type": "application/json" },
				});
			}
			throw new Error(`unexpected fetch ${url}`);
		}) as typeof fetch;

		setJwtVerifierForTests(null);
		const app = makeApp({ ENVIRONMENT: "production" });
		const good = await mint(pair.privateKey, { sub: "sub-real", issuer: iss, audience: aud });
		const ok = await app.request("/api/me", {
			headers: { host: "xray.hexly.ai", "Cf-Access-Jwt-Assertion": good },
		});
		expect(ok.status).toBe(200);
		expect(
			((await ok.json()) as { user: { email: string; accessSub: string } }).user,
		).toMatchObject({
			email: "ok@xray.local",
			accessSub: "sub-real",
		});

		for (const [key, opts] of [
			[other.privateKey, { sub: "sub-bad", issuer: iss, audience: aud }],
			[pair.privateKey, { sub: "sub-iss", issuer: "https://evil.example", audience: aud }],
			[pair.privateKey, { sub: "sub-aud", issuer: iss, audience: "wrong-aud" }],
		] as const) {
			const jwt = await mint(key, opts);
			expect(
				(
					await app.request("/api/me", {
						headers: { host: "xray.hexly.ai", "Cf-Access-Jwt-Assertion": jwt },
					})
				).status,
			).toBe(403);
		}
	});
});

test("signed second tenant is a distinct user", async () => {
	const app = makeApp({
		...localIdentityBindings,
		ALLOWED_EMAILS: "dev@xray.local,dev-b@xray.local",
		ENVIRONMENT: "test",
	});
	const a = await app.request("/api/me", {
		headers: { host: "localhost", ...identityHeaders("a") },
	});
	const b = await app.request("/api/me", {
		headers: { host: "localhost", ...identityHeaders("b") },
	});
	expect(a.status).toBe(200);
	expect(b.status).toBe(200);
	const ja = (await a.json()) as { user: { id: string; email: string } };
	const jb = (await b.json()) as { user: { id: string; email: string } };
	expect(ja.user.email).toContain("dev@");
	expect(jb.user.email).toContain("dev-b@");
	expect(ja.user.id).not.toBe(jb.user.id);
});
