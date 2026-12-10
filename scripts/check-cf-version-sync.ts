/**
 * Ensures the deployment workflow requests the exact Cloudflare CLI (cf) version
 * installed across root and Worker manifests and the frozen Bun lockfile.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const RELEASE_WORKFLOW = resolve(ROOT, ".github/workflows/pipeline.yml");
const ROOT_PACKAGE = resolve(ROOT, "package.json");
const WORKER_PACKAGE = resolve(ROOT, "packages/worker/package.json");
const LOCKFILE = resolve(ROOT, "bun.lock");

function requiredMatch(source: string, pattern: RegExp, description: string): string {
	const match = source.match(pattern);
	if (!match?.[1]) throw new Error(`Could not find ${description}.`);
	return match[1];
}

function main(): void {
	const release = readFileSync(RELEASE_WORKFLOW, "utf-8");
	const rootPackage = JSON.parse(readFileSync(ROOT_PACKAGE, "utf-8")) as {
		devDependencies?: Record<string, string>;
	};
	const workerPackage = JSON.parse(readFileSync(WORKER_PACKAGE, "utf-8")) as {
		devDependencies?: Record<string, string>;
	};
	const lockfile = readFileSync(LOCKFILE, "utf-8");

	const releaseVersions = [...release.matchAll(/^\s+cf-version:\s*["']([^"']+)["']\s*$/gm)].map(
		(match) => match[1],
	);
	if (releaseVersions.length !== 1 || !releaseVersions[0]) {
		throw new Error("Pipeline workflow must declare exactly one cf-version.");
	}
	const releaseVersion = releaseVersions[0];

	const rootVersion = rootPackage.devDependencies?.cf;
	if (!rootVersion) throw new Error("Root package must declare a cf devDependency.");

	const workerVersion = workerPackage.devDependencies?.cf;
	if (!workerVersion) throw new Error("Worker package must declare a cf devDependency.");

	const workerWorkspace = requiredMatch(
		lockfile,
		/^ {4}"packages\/worker": \{([\s\S]*?)^ {4}\},$/m,
		"Worker workspace in bun.lock",
	);
	const lockedWorkspaceVersion = requiredMatch(
		workerWorkspace,
		/^ {8}"cf": "([^"]+)",$/m,
		"Worker cf dependency in bun.lock",
	);
	const resolvedVersion = requiredMatch(
		lockfile,
		/^ {4}"cf": \["cf@([^"]+)",/m,
		"resolved cf package in bun.lock",
	);

	const versions = [
		releaseVersion,
		rootVersion,
		workerVersion,
		lockedWorkspaceVersion,
		resolvedVersion,
	];
	if (!versions.every((version) => version === workerVersion)) {
		throw new Error(
			`cf version mismatch: pipeline=${releaseVersion}, root=${rootVersion}, worker=${workerVersion}, ` +
				`workspace-lock=${lockedWorkspaceVersion}, resolved-lock=${resolvedVersion}.`,
		);
	}

	console.info(`cf CLI versions are synchronized at ${workerVersion}.`);
}

main();
