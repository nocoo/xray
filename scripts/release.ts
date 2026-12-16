#!/usr/bin/env bun
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve as pathResolve } from "node:path";

const PROJECT_ROOT = pathResolve(import.meta.dirname as string, "..");
const PACKAGE_JSON = pathResolve(PROJECT_ROOT, "package.json");
const CHANGELOG_MD = pathResolve(PROJECT_ROOT, "CHANGELOG.md");

const VERSION_TARGETS: Array<{ path: string; pattern: "json-version" | "const-version" }> = [
	{ path: "package.json", pattern: "json-version" },
	{ path: "bun.lock", pattern: "json-version" },
	{ path: "packages/shared/package.json", pattern: "json-version" },
	{ path: "packages/ui/package.json", pattern: "json-version" },
	{ path: "packages/worker/package.json", pattern: "json-version" },
	{ path: "packages/shared/src/version.ts", pattern: "const-version" },
];

const COMMIT_TYPE_MAP: Record<string, keyof ChangelogSections> = {
	feat: "added",
	fix: "fixed",
	refactor: "changed",
	chore: "changed",
	docs: "changed",
	test: "changed",
	perf: "changed",
	style: "changed",
	ci: "changed",
	build: "changed",
};

interface ChangelogSections {
	added: string[];
	changed: string[];
	fixed: string[];
	removed: string[];
}

const REMOVED_KEYWORDS = /\b(remove|delete|drop)\b/i;
const SEMVER_RE = /^\d+\.\d+\.\d+$/;
const CONVENTIONAL_RE = /^(\w+)(?:\(.+?\))?!?:\s*(.+)$/;

export interface RunResult {
	code: number;
	stdout: string;
	stderr: string;
}

export const SPAWN_FAILURE_EXIT_CODE = 127;
export const SIGNAL_FAILURE_EXIT_CODE = 128;

export async function run(
	cmd: string,
	args: string[],
	opts?: { cwd?: string; inherit?: boolean; timeoutMs?: number },
): Promise<RunResult> {
	let proc: ReturnType<typeof Bun.spawn>;
	try {
		proc = Bun.spawn([cmd, ...args], {
			cwd: opts?.cwd ?? PROJECT_ROOT,
			stdin: "ignore",
			stdout: opts?.inherit ? "inherit" : "pipe",
			stderr: opts?.inherit ? "inherit" : "pipe",
		});
	} catch (err) {
		return {
			code: SPAWN_FAILURE_EXIT_CODE,
			stdout: "",
			stderr: `${cmd}: ${err instanceof Error ? err.message : String(err)}`,
		};
	}

	let timedOut = false;
	const timer =
		opts?.timeoutMs && opts.timeoutMs > 0
			? setTimeout(() => {
					timedOut = true;
					try {
						proc.kill("SIGTERM");
					} catch {
						/* ignore */
					}
				}, opts.timeoutMs)
			: undefined;

	const [stdout, stderr, exitedCode] = await Promise.all([
		opts?.inherit || !proc.stdout ? Promise.resolve("") : new Response(proc.stdout).text(),
		opts?.inherit || !proc.stderr ? Promise.resolve("") : new Response(proc.stderr).text(),
		proc.exited,
	]);
	if (timer) clearTimeout(timer);

	const sig = proc.signalCode ?? (timedOut ? "SIGTERM" : null);
	if (sig) {
		return {
			code: SIGNAL_FAILURE_EXIT_CODE,
			stdout,
			stderr: `${stderr}${cmd}: terminated by signal ${sig}`,
		};
	}
	return { code: exitedCode, stdout, stderr };
}

async function runOrDie(cmd: string, args: string[], errorMsg: string): Promise<string> {
	const result = await run(cmd, args);
	if (result.code !== 0) {
		console.error(`❌ ${errorMsg}`);
		if (result.stderr.trim()) console.error(result.stderr.trim());
		process.exit(1);
	}
	return result.stdout.trim();
}

function bumpVersion(current: string, bumpArg: string): string {
	if (SEMVER_RE.test(bumpArg)) {
		if (Bun.semver.order(bumpArg, current) <= 0) {
			console.error(`❌ Explicit version ${bumpArg} must be greater than current ${current}`);
			process.exit(1);
		}
		return bumpArg;
	}
	const [major, minor, patch] = current.split(".").map(Number) as [number, number, number];
	if (bumpArg === "major") return `${major + 1}.0.0`;
	if (bumpArg === "minor") return `${major}.${minor + 1}.0`;
	if (bumpArg === "patch") return `${major}.${minor}.${patch + 1}`;
	console.error(`❌ Invalid bump type: "${bumpArg}"\n   Use: patch | minor | major | x.y.z`);
	process.exit(1);
}

function updateVersionInFile(
	target: { path: string; pattern: "json-version" | "const-version" },
	oldVersion: string,
	newVersion: string,
): boolean {
	const abs = pathResolve(PROJECT_ROOT, target.path);
	const content = readFileSync(abs, "utf-8");
	const needle =
		target.pattern === "json-version" ? `"version": "${oldVersion}"` : `"${oldVersion}"`;
	const replacement =
		target.pattern === "json-version" ? `"version": "${newVersion}"` : `"${newVersion}"`;
	if (!content.includes(needle)) {
		console.error(`  ✗ ${target.path} — pattern not found: ${needle}`);
		return false;
	}
	writeFileSync(abs, content.replaceAll(needle, replacement), "utf-8");
	console.info(`  ✓ ${target.path}`);
	return true;
}

function formatChangelogSection(version: string, commits: Array<{ subject: string }>): string {
	const sections: ChangelogSections = { added: [], changed: [], fixed: [], removed: [] };
	for (const { subject } of commits) {
		if (subject.startsWith("Merge ")) continue;
		const match = CONVENTIONAL_RE.exec(subject);
		const rawDesc = match ? (match[2] as string).trim() : subject.trim();
		const description = rawDesc ? rawDesc.charAt(0).toUpperCase() + rawDesc.slice(1) : rawDesc;
		let section: keyof ChangelogSections = match
			? (COMMIT_TYPE_MAP[(match[1] as string).toLowerCase()] ?? "changed")
			: "changed";
		if (REMOVED_KEYWORDS.test(subject) && section === "changed") section = "removed";
		if (!sections[section].includes(description)) sections[section].push(description);
	}

	const lines: string[] = [`## v${version}`];
	for (const [key, heading] of [
		["added", "Added"],
		["changed", "Changed"],
		["fixed", "Fixed"],
		["removed", "Removed"],
	] as const) {
		if (sections[key].length > 0) {
			lines.push("", `### ${heading}`, "", ...sections[key].map((item) => `- ${item}`));
		}
	}
	return lines.join("\n");
}

function updateChangelog(newSection: string): void {
	if (!existsSync(CHANGELOG_MD)) {
		writeFileSync(
			CHANGELOG_MD,
			"# Changelog\n\nAll notable changes to X-Ray are documented in this file.\n\n",
			"utf-8",
		);
	}
	const content = readFileSync(CHANGELOG_MD, "utf-8");
	const idx = content.indexOf("## v");
	const updated =
		idx === -1
			? `${content.trimEnd()}\n\n${newSection}\n`
			: `${content.slice(0, idx) + newSection}\n\n${content.slice(idx)}`;
	writeFileSync(CHANGELOG_MD, updated);
}

export type StaleVersionScan =
	| { outcome: "clean" }
	| { outcome: "stale"; matches: string }
	| { outcome: "failed"; reason: string };

export function classifyStaleVersionScan(result: RunResult): StaleVersionScan {
	if (result.code === 0) {
		const matches = result.stdout.trim();
		return matches ? { outcome: "stale", matches } : { outcome: "clean" };
	}
	if (result.code === 1) return { outcome: "clean" };
	if (result.code === SPAWN_FAILURE_EXIT_CODE) {
		return { outcome: "failed", reason: "`rg` could not be started" };
	}
	return { outcome: "failed", reason: `\`rg\` exited with code ${result.code}` };
}

export const CI_WORKFLOW = ".github/workflows/pipeline.yml";
export const CI_WORKFLOW_NAME = "Pipeline";
export const CI_BRANCH = "main";
export const CI_RUN_FIELDS = "databaseId,headSha,headBranch,event,workflowName,status,conclusion";
export const CI_REGISTRATION_TIMEOUT_MS = 5 * 60_000;
export const CI_WATCH_TIMEOUT_MS = 25 * 60_000;
export const CI_POLL_MS = 10_000;
export const CI_VIEW_TIMEOUT_MS = 30_000;

export interface CiRunMetadata {
	databaseId: number;
	headSha: string;
	headBranch: string;
	event: string;
	workflowName: string;
	status: string;
	conclusion: string;
}

export interface CiWaitDeps {
	run: (args: string[], timeoutMs?: number) => Promise<RunResult>;
	sleep: (ms: number) => Promise<void>;
	now: () => number;
}

export function parseCiRun(raw: string, source: string): CiRunMetadata {
	try {
		return JSON.parse(raw) as CiRunMetadata;
	} catch {
		throw new Error(`could not parse \`${source}\` output`);
	}
}

export function parseCiRuns(raw: string): CiRunMetadata[] {
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		throw new Error("could not parse `gh run list` output");
	}
	if (!Array.isArray(parsed)) throw new Error("unexpected `gh run list` output");
	return parsed as CiRunMetadata[];
}

export function assertCiRunIdentity(r: CiRunMetadata, sha: string): void {
	if (
		r.headSha !== sha ||
		r.headBranch !== CI_BRANCH ||
		r.event !== "push" ||
		r.workflowName !== CI_WORKFLOW_NAME
	) {
		throw new Error(
			`CI run ${r.databaseId} does not match the pushed commit (sha=${r.headSha}, branch=${r.headBranch}, event=${r.event}, workflow=${r.workflowName})`,
		);
	}
}

export async function waitForCiSuccess(
	sha: string,
	deps: CiWaitDeps,
	timeouts: { registrationMs?: number; watchMs?: number; pollMs?: number } = {},
): Promise<CiRunMetadata> {
	const registrationMs = timeouts.registrationMs ?? CI_REGISTRATION_TIMEOUT_MS;
	const watchMs = timeouts.watchMs ?? CI_WATCH_TIMEOUT_MS;
	const pollMs = timeouts.pollMs ?? CI_POLL_MS;
	const deadline = deps.now() + registrationMs;

	let registered: CiRunMetadata | undefined;
	while (registered === undefined) {
		const listed = await deps.run(
			[
				"run",
				"list",
				"--workflow",
				CI_WORKFLOW,
				"--commit",
				sha,
				"--event",
				"push",
				"--branch",
				CI_BRANCH,
				"--limit",
				"10",
				"--json",
				CI_RUN_FIELDS,
			],
			Math.max(1, deadline - deps.now()),
		);
		if (listed.code !== 0) {
			if (deps.now() >= deadline) {
				throw new Error(`no CI run registered for commit ${sha} within ${registrationMs}ms`);
			}
			throw new Error(`\`gh run list\` failed (exit ${listed.code})`);
		}
		if (deps.now() >= deadline) {
			throw new Error(`no CI run registered for commit ${sha} within ${registrationMs}ms`);
		}
		const [found] = parseCiRuns(listed.stdout);
		if (found !== undefined) {
			assertCiRunIdentity(found, sha);
			registered = found;
			break;
		}
		await deps.sleep(pollMs);
	}

	const id = String(registered.databaseId);
	const watchDeadline = deps.now() + watchMs;
	let final: CiRunMetadata;
	while (true) {
		if (deps.now() >= watchDeadline) {
			throw new Error(`CI run ${id} did not complete within ${watchMs}ms`);
		}
		const viewed = await deps.run(
			["run", "view", id, "--json", CI_RUN_FIELDS],
			Math.min(CI_VIEW_TIMEOUT_MS, Math.max(1, watchDeadline - deps.now())),
		);
		if (viewed.code !== 0) {
			if (deps.now() >= watchDeadline) {
				throw new Error(`CI run ${id} did not complete within ${watchMs}ms`);
			}
			throw new Error(`could not verify CI run ${id} (exit ${viewed.code})`);
		}
		final = parseCiRun(viewed.stdout, "gh run view");
		assertCiRunIdentity(final, sha);
		if (final.status === "completed") {
			if (deps.now() >= watchDeadline) {
				throw new Error(`CI run ${id} did not complete within ${watchMs}ms`);
			}
			break;
		}
		if (deps.now() >= watchDeadline) {
			throw new Error(`CI run ${id} did not complete within ${watchMs}ms`);
		}
		await deps.sleep(pollMs);
	}
	if (final.conclusion !== "success") {
		throw new Error(
			`CI run ${id} completed with conclusion \`${final.conclusion}\`, expected success`,
		);
	}
	return final;
}

async function resolvePushRemote(branch: string): Promise<string> {
	for (const key of [
		`branch.${branch}.pushRemote`,
		"remote.pushDefault",
		`branch.${branch}.remote`,
	]) {
		const res = await run("git", ["config", "--get", key]);
		if (res.code === 0 && res.stdout.trim()) return res.stdout.trim();
	}
	return "origin";
}

function printTagRecovery(
	version: string,
	sha: string,
	remote: string,
	branch: string,
	pushBranch: boolean,
): void {
	const steps: string[] = [];
	if (pushBranch) {
		steps.push(`1. Push commit: git push --no-follow-tags ${remote} ${branch}`);
	}
	const n = pushBranch ? 2 : 1;
	steps.push(
		`${n}. Verify CI: gh run watch $(gh run list --workflow ${CI_WORKFLOW} --commit ${sha} --event push --branch ${CI_BRANCH} --limit 1 --json databaseId -q '.[0].databaseId') --exit-status`,
		`${n + 1}. Tag & push: git tag -a v${version} ${sha} -m "v${version}" && git push --no-follow-tags ${remote} refs/tags/v${version}`,
		`${n + 2}. Release: gh release create v${version} --title "v${version}" --notes "..."`,
	);
	console.error(`   Recovery for v${version} (commit ${sha}):`);
	for (const step of steps) console.error(`     ${step}`);
}

async function main(): Promise<void> {
	const pkg = JSON.parse(readFileSync(PACKAGE_JSON, "utf-8")) as {
		packageManager: string;
		version: string;
	};
	if (`bun@${process.versions.bun}` !== pkg.packageManager) {
		throw new Error(`Release requires ${pkg.packageManager}; use the declared runtime.`);
	}
	const rawArgs = process.argv.slice(2).filter((a) => a !== "--");
	const isDryRun = rawArgs.includes("--dry-run");
	const bumpArg = rawArgs.find((a) => a !== "--dry-run") ?? "patch";
	if (isDryRun) console.info("🏃 Dry-run mode — no changes will be written.\n");

	const status = await runOrDie("git", ["status", "--porcelain"], "Failed to check git status");
	if (status) {
		console.error(`❌ Working tree is not clean. Commit or stash changes first.\n${status}`);
		process.exit(1);
	}

	const branch = await runOrDie(
		"git",
		["symbolic-ref", "--short", "HEAD"],
		"Detached HEAD — checkout a branch first",
	);
	if (!isDryRun && branch !== CI_BRANCH) {
		console.error(`❌ Release must run on \`${CI_BRANCH}\`, current branch is \`${branch}\`.`);
		process.exit(1);
	}

	const ghResult = await run("gh", ["auth", "status"]);
	if (ghResult.code !== 0) {
		console.error(
			ghResult.code === SPAWN_FAILURE_EXIT_CODE
				? "❌ gh CLI is not installed — cannot verify CI or create the release."
				: "❌ gh CLI is not authenticated — cannot verify CI or create the release.",
		);
		process.exit(1);
	}

	const currentVersion = pkg.version;
	const newVersion = bumpVersion(currentVersion, bumpArg);
	const tagRes = await run("git", ["describe", "--tags", "--abbrev=0"]);
	const lastTag = tagRes.code === 0 ? tagRes.stdout.trim() : undefined;

	console.info(
		`📦 xray release: ${currentVersion} -> ${newVersion} (${bumpArg}, branch=${branch}, lastTag=${lastTag ?? "(none)"})`,
	);

	if (isDryRun) {
		for (const t of VERSION_TARGETS) console.info(`  [dry-run] would update ${t.path}`);
	} else {
		let failures = 0;
		for (const target of VERSION_TARGETS) {
			if (!updateVersionInFile(target, currentVersion, newVersion)) failures++;
		}
		if (failures > 0) {
			console.error(`\n❌ Failed to update ${failures}/${VERSION_TARGETS.length} files.`);
			process.exit(1);
		}
		if ((await run("bun", ["install", "--frozen-lockfile"], { inherit: true })).code !== 0) {
			console.error("❌ bun install failed");
			process.exit(1);
		}
		if (/", "https?:\/\//.test(readFileSync(pathResolve(PROJECT_ROOT, "bun.lock"), "utf-8"))) {
			throw new Error("Registry URLs entered bun.lock. Normalize the lockfile before publishing.");
		}
	}

	const logOut = await runOrDie(
		"git",
		["log", lastTag ? `${lastTag}..HEAD` : "HEAD", "--format=%s"],
		"Failed to read git log",
	);
	const commits = logOut
		? logOut
				.split("\n")
				.filter((s) => s && !s.startsWith("release: v"))
				.map((subject) => ({ subject }))
		: [];
	if (commits.length === 0) console.warn("⚠️  No commits found since last tag.");
	const changelogSection = formatChangelogSection(newVersion, commits);
	console.info(`\n--- CHANGELOG ---\n\n${changelogSection}\n\n--- end ---\n`);
	if (!isDryRun) updateChangelog(changelogSection);

	const escaped = currentVersion.replace(/\./g, "\\.");
	const rgResult = await run("rg", [
		"-P",
		`(?<![.\\d])(?:["']${escaped}["']|v${escaped})(?![.\\d])`,
		"--glob",
		"*.ts",
		"--glob",
		"*.tsx",
		"--glob",
		"!node_modules/**",
		"--glob",
		"!scripts/release.ts",
		"--glob",
		"!**/dist/**",
		"--glob",
		"!**/*.test.ts",
	]);
	const scan = classifyStaleVersionScan(rgResult);
	if (scan.outcome !== "clean") {
		console.error(
			scan.outcome === "failed"
				? `❌ Stale version scan failed: ${scan.reason}.`
				: `❌ Found stale version "${currentVersion}":\n${scan.matches}`,
		);
		if (!isDryRun) process.exit(1);
	}

	if (isDryRun) {
		console.info("[dry-run] Would commit, push, tag, release.");
		process.exit(0);
	}

	await runOrDie(
		"git",
		["add", ...VERSION_TARGETS.map((t) => t.path), "CHANGELOG.md"],
		"Failed to stage files",
	);
	const commitResult = await run("git", ["commit", "-m", `release: v${newVersion}`]);
	if (commitResult.code !== 0) {
		console.error(`❌ Commit failed\n${commitResult.stderr.trim()}`);
		process.exit(1);
	}

	const headSha = await runOrDie("git", ["rev-parse", "HEAD"], "Failed to resolve release commit");
	const pushRemote = await resolvePushRemote(branch);
	if ((await run("git", ["push", "--no-follow-tags"], { inherit: true })).code !== 0) {
		console.error("❌ git push failed");
		printTagRecovery(newVersion, headSha, pushRemote, branch, true);
		process.exit(1);
	}

	console.info(`⏳ Waiting for CI (${CI_WORKFLOW}) on ${headSha} ...`);
	try {
		await waitForCiSuccess(headSha, {
			run: (args, timeoutMs) => run("gh", args, { timeoutMs }),
			sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
			now: () => Date.now(),
		});
	} catch (err) {
		console.error(`❌ CI gate failed: ${err instanceof Error ? err.message : String(err)}`);
		printTagRecovery(newVersion, headSha, pushRemote, branch, false);
		process.exit(1);
	}

	if (
		(await run("git", ["tag", "-a", `v${newVersion}`, headSha, "-m", `v${newVersion}`])).code !== 0
	) {
		console.error(`❌ Failed to create tag v${newVersion}`);
		process.exit(1);
	}
	if (
		(
			await run("git", ["push", "--no-follow-tags", pushRemote, `refs/tags/v${newVersion}`], {
				inherit: true,
			})
		).code !== 0
	) {
		printTagRecovery(newVersion, headSha, pushRemote, branch, false);
		process.exit(1);
	}

	const releaseResult = await run("gh", [
		"release",
		"create",
		`v${newVersion}`,
		"--title",
		`v${newVersion}`,
		"--notes",
		changelogSection,
	]);
	if (releaseResult.code !== 0) {
		console.error("⚠️  GitHub release creation failed (tag is pushed)");
	} else if (releaseResult.stdout.trim()) {
		console.info(`🔗 Release: ${releaseResult.stdout.trim()}`);
	}

	console.info(`\n✅ Released v${newVersion}`);
	console.info("   Next: wait for GitHub Actions «Pipeline» (tag + CI-gated main deploy).");
}

if (import.meta.main) {
	main().catch((err: unknown) => {
		console.error("❌ Unexpected error:", err);
		process.exit(1);
	});
}
