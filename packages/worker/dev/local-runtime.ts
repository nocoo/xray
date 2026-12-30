import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { existsSync } from "node:fs";
import {
	lstat,
	mkdir,
	mkdtemp,
	readdir,
	readFile,
	realpath,
	rm,
	writeFile,
} from "node:fs/promises";
import { createServer } from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { build } from "esbuild";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";

import { e2eCatalog } from "../../../fixtures/e2e";
import {
	DEMO_IDENTITY,
	FIXTURE_ANCHOR_ISO,
	FIXTURE_VERSION,
	fixtureIdentity as identityForRun,
	OTHER_IDENTITY,
} from "../../../fixtures/primitives";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
export const STATE_ROOT = join(ROOT, "packages/worker/.cloudflare/environments");
export const PRESENTATION_TIME = FIXTURE_ANCHOR_ISO;
export type LocalMode = "demo" | "e2e";
export type Mode = LocalMode | "prod";

export function isMode(value: unknown): value is Mode {
	return value === "demo" || value === "e2e" || value === "prod";
}

export function isolatedEnv(source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
	return {
		PATH: source.PATH,
		HOME: source.HOME,
		TMPDIR: source.TMPDIR,
		LANG: source.LANG,
		CI: "true",
		CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV: "false",
		CLOUDFLARE_INCLUDE_PROCESS_ENV: "false",
	};
}

export function assertTestCredentials(source: NodeJS.ProcessEnv = process.env) {
	const names = Object.keys(source).filter(
		(name) =>
			source[name] &&
			/^(CLOUDFLARE_(API_TOKEN|ACCOUNT_ID|API_KEY)|CF_(API_TOKEN|API_KEY)|XRAY_(PUSH_TOKEN|INGEST_TOKEN)|CF_ACCESS_CLIENT_(ID|SECRET))$/.test(
				name,
			),
	);
	if (names.length) throw new Error(`E2E refuses production credentials: ${names.join(", ")}`);
}

export async function availablePort(): Promise<number> {
	const server = createServer();
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	const address = server.address();
	if (!address || typeof address === "string") throw new Error("No local port allocated");
	await new Promise<void>((resolveClose, reject) =>
		server.close((error) => (error ? reject(error) : resolveClose())),
	);
	return address.port;
}

type Owner = {
	version: 1;
	mode: LocalMode;
	id: string;
	fixtureVersion: number;
	initialized: boolean;
};
export type OwnedState = { path: string; owner: Owner };

export async function validateOwned(state: OwnedState) {
	const root = await realpath(STATE_ROOT);
	const target = await realpath(state.path);
	if (
		target !== state.path ||
		dirname(target) !== root ||
		(await lstat(state.path)).isSymbolicLink()
	) {
		throw new Error("Refusing foreign environment path");
	}
	const actual = JSON.parse(await readFile(join(target, "owner.json"), "utf8")) as Owner;
	if (
		actual.version !== 1 ||
		actual.mode !== state.owner.mode ||
		actual.id !== state.owner.id ||
		actual.initialized !== state.owner.initialized ||
		actual.fixtureVersion !== state.owner.fixtureVersion
	) {
		throw new Error("Environment ownership mismatch");
	}
}

export async function createOwned(mode: LocalMode): Promise<OwnedState> {
	await mkdir(STATE_ROOT, { recursive: true, mode: 0o700 });
	if ((await realpath(STATE_ROOT)) !== STATE_ROOT)
		throw new Error("Environment root must not be a symlink");
	const path = mode === "demo" ? join(STATE_ROOT, "demo") : await mkdtemp(join(STATE_ROOT, "e2e-"));
	if (mode === "demo" && existsSync(path)) {
		const owner = JSON.parse(await readFile(join(path, "owner.json"), "utf8")) as Owner;
		if (owner.mode !== "demo") throw new Error("Demo ownership mismatch");
		const state = { path, owner };
		await validateOwned(state);
		return state;
	}
	await mkdir(path, { recursive: true, mode: 0o700 });
	const owner: Owner = {
		version: 1,
		mode,
		id: randomUUID(),
		fixtureVersion: 0,
		initialized: false,
	};
	await writeFile(join(path, "owner.json"), JSON.stringify(owner), { mode: 0o600, flag: "wx" });
	return { path, owner };
}

type D1Like = Awaited<ReturnType<Miniflare["getD1Database"]>>;

async function withLocalD1<T>(
	persistPath: string,
	databaseId: string,
	fn: (db: D1Like) => Promise<T>,
): Promise<T> {
	const mf = new Miniflare(
		convertV4MiniflareOptions({
			modules: true,
			script: "export default { fetch() { return new Response(); } };",
			compatibilityDate: "2026-08-08",
			d1Databases: { DB: databaseId },
			resourcePersistencePath: persistPath,
		}),
	);
	try {
		await mf.ready;
		const db = await mf.getD1Database("DB");
		return await fn(db);
	} finally {
		await mf.dispose();
	}
}

function splitSqlStatements(sql: string): string[] {
	const statements: string[] = [];
	let current = "";
	let inSingle = false;
	let inDouble = false;
	let inLineComment = false;
	let inBlockComment = false;
	for (let i = 0; i < sql.length; i++) {
		const ch = sql[i] ?? "";
		const next = sql[i + 1] ?? "";
		if (inLineComment) {
			if (ch === "\n") {
				inLineComment = false;
				current += ch;
			}
			continue;
		}
		if (inBlockComment) {
			if (ch === "*" && next === "/") {
				inBlockComment = false;
				i++;
			}
			continue;
		}
		if (!inSingle && !inDouble) {
			if (ch === "-" && next === "-") {
				inLineComment = true;
				i++;
				continue;
			}
			if (ch === "/" && next === "*") {
				inBlockComment = true;
				i++;
				continue;
			}
		}
		if (ch === "'" && !inDouble) {
			if (inSingle && next === "'") {
				current += "''";
				i++;
				continue;
			}
			inSingle = !inSingle;
			current += ch;
			continue;
		}
		if (ch === '"' && !inSingle) {
			inDouble = !inDouble;
			current += ch;
			continue;
		}
		if (ch === ";" && !inSingle && !inDouble) {
			const trimmed = current.trim();
			if (trimmed) statements.push(trimmed);
			current = "";
			continue;
		}
		current += ch;
	}
	const tail = current.trim();
	if (tail) statements.push(tail);
	return statements;
}

async function execSqlScript(db: D1Like, script: string): Promise<void> {
	for (const stmt of splitSqlStatements(script)) {
		await db.prepare(stmt).run();
	}
}

export async function applyMigrations(db: D1Like, migrationsDir: string): Promise<void> {
	await db
		.prepare(
			"CREATE TABLE IF NOT EXISTS d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL)",
		)
		.run();
	const appliedRows = await db.prepare("SELECT name FROM d1_migrations").all<{ name: string }>();
	const applied = new Set((appliedRows.results ?? []).map((row) => row.name));
	const files = (await readdir(migrationsDir)).filter((f) => f.endsWith(".sql")).sort();
	for (const file of files) {
		if (applied.has(file)) continue;
		const content = await readFile(join(migrationsDir, file), "utf8");
		const stmts = splitSqlStatements(content).map((stmt) => db.prepare(stmt));
		stmts.push(db.prepare("INSERT INTO d1_migrations (name) VALUES (?)").bind(file));
		await db.batch(stmts);
	}
}

async function querySql(
	db: D1Like,
	query: string,
): Promise<Array<{ results: Array<Record<string, unknown>> }>> {
	const stmts = splitSqlStatements(query);
	const out: Array<{ results: Array<Record<string, unknown>> }> = [];
	for (const stmt of stmts) {
		const res = await db.prepare(stmt).all<Record<string, unknown>>();
		out.push({ results: res.results ?? [] });
	}
	return out;
}

let cachedBundles:
	| Promise<{
			mainScript: string;
			fixtureScript: string;
	  }>
	| undefined;

function buildLocalBundles() {
	if (!cachedBundles) {
		cachedBundles = (async () => {
			const [mainResult, fixtureResult] = await Promise.all([
				build({
					entryPoints: [join(ROOT, "packages/worker/src/index.ts")],
					bundle: true,
					format: "esm",
					platform: "browser",
					conditions: ["workerd", "worker", "browser"],
					write: false,
				}),
				build({
					entryPoints: [join(ROOT, "fixtures/providers.ts")],
					bundle: true,
					format: "esm",
					platform: "browser",
					conditions: ["workerd", "worker", "browser"],
					write: false,
				}),
			]);
			const mainScript = mainResult.outputFiles[0]?.text;
			const fixtureScript = fixtureResult.outputFiles[0]?.text;
			if (!mainScript || !fixtureScript) {
				throw new Error("Failed to bundle local worker or fixture scripts");
			}
			return { mainScript, fixtureScript };
		})();
	}
	return cachedBundles;
}

const STALE_EMPTY_LOCK_MS = 5_000;

function isPidAlive(pid: number): boolean {
	if (!Number.isInteger(pid) || pid <= 0) return false;
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === "EPERM";
	}
}

export async function acquireLock(lock: string, pid: number = process.pid): Promise<void> {
	const create = () => writeFile(lock, String(pid), { flag: "wx", mode: 0o600 });
	try {
		await create();
		return;
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
		let raw: string;
		try {
			raw = await readFile(lock, "utf8");
		} catch (readError) {
			if ((readError as NodeJS.ErrnoException).code === "ENOENT") {
				await create();
				return;
			}
			throw error;
		}
		const trimmed = raw.trim();
		const holder = Number(trimmed);
		const validPid = /^\d+$/.test(trimmed) && Number.isSafeInteger(holder) && holder > 0;
		if (validPid) {
			if (isPidAlive(holder)) throw error;
		} else {
			const stat = await lstat(lock).catch(() => null);
			if (!stat || Date.now() - stat.mtimeMs < STALE_EMPTY_LOCK_MS) throw error;
		}
		await rm(lock, { force: true });
		await create();
	}
}

export async function removeOwned(state: OwnedState) {
	await validateOwned(state);
	const lock = join(state.path, "active.lock");
	await acquireLock(lock);
	try {
		if (state.owner.initialized) {
			const parsed = await withLocalD1(join(state.path, "d1"), state.owner.id, (db) =>
				querySql(db, "SELECT key, value FROM _test_marker"),
			);
			const marker = Object.fromEntries(
				(parsed[0]?.results ?? []).map((row) => [String(row.key), String(row.value)]),
			);
			if (marker.owner !== state.owner.id || marker.env !== state.owner.mode)
				throw new Error("Refusing cleanup: D1 ownership marker mismatch");
		}
		await validateOwned(state);
		await rm(state.path, { recursive: true });
	} catch (error) {
		await rm(lock);
		throw error;
	}
}

export async function fixtureIdentity(runId?: string) {
	const { privateKey, publicKey } = await generateKeyPair("RS256");
	const kid = randomUUID();
	const jwks = { keys: [{ ...(await exportJWK(publicKey)), kid, alg: "RS256", use: "sig" }] };
	const token = async (actor: "a" | "b" = "a") => {
		const who = runId
			? identityForRun(runId, actor === "a" ? "owner" : "other")
			: actor === "a"
				? DEMO_IDENTITY
				: OTHER_IDENTITY;
		return new SignJWT({ email: who.email, name: who.name })
			.setProtectedHeader({ alg: "RS256", kid })
			.setIssuer("https://identity.xray.test")
			.setAudience("xray-local")
			.setSubject(who.sub)
			.setIssuedAt()
			.setExpirationTime("3h")
			.sign(privateKey);
	};
	return { jwks, token };
}

export async function startLocalRuntime(
	mode: LocalMode,
	options: { port?: number; catalog?: "demo" | "empty"; scenario?: string } = {},
) {
	if (mode === "e2e") assertTestCredentials();
	const state = await createOwned(mode);
	await validateOwned(state);
	if (state.owner.initialized && !state.owner.fixtureVersion)
		throw new Error("Initial fixtures are incomplete. Reset this owned Demo explicitly.");
	const lock = join(state.path, "active.lock");
	await acquireLock(lock);
	const instanceId = randomUUID();
	let mf: Miniflare | undefined;
	let markerCreated = state.owner.initialized;
	let stopping: Promise<void> | undefined;
	const persist = join(state.path, "d1");
	const runD1 = async <T>(fn: (db: D1Like) => Promise<T>): Promise<T> => {
		await validateOwned(state);
		if (mf) {
			const db = await mf.getD1Database("DB");
			return fn(db);
		}
		return withLocalD1(persist, state.owner.id, fn);
	};
	const sql = async (query: string) => runD1((db) => querySql(db, query));
	const verifyMarker = async () => {
		const result = await sql("SELECT key, value FROM _test_marker");
		const values = Object.fromEntries(
			(result[0]?.results ?? []).map((row) => [String(row.key), String(row.value)]),
		);
		if (values.owner !== state.owner.id || values.env !== mode)
			throw new Error("D1 ownership marker mismatch");
	};
	const stop = () =>
		(stopping ??= (async () => {
			await validateOwned(state);
			if (markerCreated) await verifyMarker();
			if (mf) {
				const active = mf;
				mf = undefined;
				await active.dispose();
			}
			await rm(lock, { force: true });
			if (mode === "e2e") await removeOwned(state);
		})().catch((error: unknown) => {
			stopping = undefined;
			throw error;
		}));
	try {
		const [identity, bundles] = await Promise.all([
			fixtureIdentity(mode === "e2e" ? instanceId : undefined),
			buildLocalBundles(),
		]);
		const secretPath = join(state.path, "fixture-secret");
		if (!existsSync(secretPath))
			await writeFile(secretPath, Buffer.from(randomBytes(32)).toString("base64"), {
				mode: 0o600,
				flag: "wx",
			});
		const kek = await readFile(secretPath, "utf8");
		const fixtureName = `xray-fixtures-${instanceId}`;
		const vars = {
			ENVIRONMENT: mode === "demo" ? "development" : "test",
			CF_ACCESS_TEAM_DOMAIN: "identity.xray.test",
			CF_ACCESS_AUD: "xray-local",
			XRAY_LOCAL_JWKS: JSON.stringify(identity.jwks),
			XRAY_PRESENTATION_TIME: PRESENTATION_TIME,
			XRAY_SECRETS_KEK: kek,
			XRAY_SECRETS_KEY_VERSION: "1",
		};
		const port = options.port ?? (await availablePort());
		const staticDir = join(ROOT, "packages/worker/static");
		await mkdir(staticDir, { recursive: true });
		mf = new Miniflare(
			convertV4MiniflareOptions({
				host: "127.0.0.1",
				port,
				resourcePersistencePath: persist,
				workers: [
					{
						name: `xray-local-${instanceId}`,
						modules: true,
						script: bundles.mainScript,
						compatibilityDate: "2026-08-08",
						bindings: vars,
						d1Databases: { DB: state.owner.id },
						serviceBindings: { XRAY_EXTERNAL: fixtureName },
						ratelimits: {
							XRAY_INGEST_RL: { namespace_id: "1001", simple: { limit: 60, period: 60 } },
						},
						assets: {
							directory: staticDir,
							binding: "ASSETS",
							run_worker_first: true,
							routerConfig: {
								has_user_worker: true,
							},
							assetConfig: { not_found_handling: "single-page-application" },
						},
					},
					{
						name: fixtureName,
						modules: true,
						script: bundles.fixtureScript,
						compatibilityDate: "2026-08-08",
						bindings: { XRAY_FIXTURE_SCENARIO: options.scenario ?? "success" },
					},
				],
			}),
		);
		await mf.ready;
		if (state.owner.fixtureVersion) await verifyMarker();
		await runD1((db) => applyMigrations(db, join(ROOT, "packages/worker/migrations")));
		if (!state.owner.fixtureVersion) {
			await sql(
				`CREATE TABLE _test_marker (key TEXT PRIMARY KEY, value TEXT NOT NULL); INSERT INTO _test_marker VALUES ('owner','${state.owner.id}'),('env','${mode}');`,
			);
			markerCreated = true;
			state.owner.initialized = true;
			await writeFile(join(state.path, "owner.json"), JSON.stringify(state.owner), { mode: 0o600 });
			await verifyMarker();
			if (mode === "demo" || options.catalog === "demo") {
				let seed = await readFile(join(ROOT, "fixtures/demo.sql"), "utf8");
				if (mode === "e2e") {
					for (const [original, role] of [
						[DEMO_IDENTITY, "owner"],
						[OTHER_IDENTITY, "other"],
					] as const) {
						const who = identityForRun(instanceId, role);
						for (const key of ["id", "sub", "email"] as const)
							seed = seed.replaceAll(original[key], who[key]);
					}
				}
				await runD1((db) => execSqlScript(db, seed));
			}
		}
		const url = `http://127.0.0.1:${port}`;
		const jwtA = await identity.token("a");
		const jwtB = await identity.token("b");
		const response = await fetch(`${url}/api/me`, {
			headers: { "Cf-Access-Jwt-Assertion": jwtA },
			signal: AbortSignal.timeout(10_000),
		});
		const bodyText = await response.text();
		let parsedBody: { authenticated?: boolean } | undefined;
		try {
			parsedBody = JSON.parse(bodyText) as { authenticated?: boolean };
		} catch {
			// Non-JSON readiness response body
		}
		if (!response.ok || parsedBody?.authenticated !== true) {
			throw new Error(
				`Local Worker failed authenticated readiness (${response.status}): ${bodyText.slice(0, 400)}`,
			);
		}
		if (!state.owner.fixtureVersion) {
			if (mode === "demo" || options.catalog === "demo") {
				const catalog = e2eCatalog(instanceId);
				for (const [path, body] of [["/api/integrations/zheto", catalog.zheto]] as const) {
					const settingResponse = await fetch(`${url}${path}`, {
						method: "PUT",
						headers: {
							"Cf-Access-Jwt-Assertion": jwtA,
							origin: url,
							"content-type": "application/json",
						},
						body: JSON.stringify(body),
						signal: AbortSignal.timeout(10_000),
					});
					if (!settingResponse.ok)
						throw new Error(`Fixture settings failed: ${path} (${settingResponse.status})`);
					await settingResponse.body?.cancel();
				}
			}
			state.owner.fixtureVersion = FIXTURE_VERSION;
			await writeFile(join(state.path, "owner.json"), JSON.stringify(state.owner), { mode: 0o600 });
		}
		return {
			mode,
			instanceId,
			url,
			state,
			jwtA,
			jwtB,
			token: identity.token,
			sql,
			verifyMarker,
			stop,
		};
	} catch (error) {
		await stop();
		throw error;
	}
}

export type LocalRuntime = Awaited<ReturnType<typeof startLocalRuntime>>;
