import { normalizeHandle } from "@xray/shared";

export type ImportMemberSeed = {
	handle: string;
	externalAuthorId?: string | null;
	displayName?: string | null;
};

export const MEMBER_IMPORT_MAX_CHARS = 512_000;
export const MEMBER_IMPORT_MAX_SEEDS = 500;

interface FollowingEntry {
	following: { accountId?: unknown; userLink?: string };
}
interface FollowerEntry {
	follower: { accountId?: unknown; userLink?: string };
}

const HANDLE_RE = /^[A-Za-z0-9_]{1,15}$/;

function normalizeJsToJson(js: string): string {
	return js.replace(/(?<=[{,]\s*)([a-zA-Z_]\w*)\s*:/g, '"$1":').replace(/,\s*([}\]])/g, "$1");
}

export function isValidXHandle(h: string): boolean {
	return HANDLE_RE.test(h);
}

export function handleFromUserLink(link: string | undefined | null): string | null {
	if (!link || typeof link !== "string") return null;
	try {
		const u = new URL(link.trim());
		const sn = u.searchParams.get("screen_name") || u.searchParams.get("screenName");
		if (sn?.trim()) {
			const h = sn.trim().replace(/^@+/, "");
			return isValidXHandle(h) ? h : null;
		}
		const parts = u.pathname.split("/").filter(Boolean);
		const first = parts[0];
		if (parts.length === 1 && first && !/^(intent|i|home|search)$/i.test(first)) {
			const h = first.replace(/^@+/, "");
			return isValidXHandle(h) ? h : null;
		}
	} catch {
		/* not a URL */
	}
	return null;
}

export function accountIdString(raw: unknown): string | null {
	if (typeof raw === "string") {
		const s = raw.trim();
		return /^\d{1,20}$/.test(s) ? s : null;
	}
	if (typeof raw === "number" && Number.isSafeInteger(raw) && raw > 0) {
		return String(raw);
	}
	return null;
}

function seedFromArchive(accountIdRaw: unknown, userLink?: string): ImportMemberSeed | null {
	const id = accountIdString(accountIdRaw);
	const fromLink = handleFromUserLink(userLink);
	return fromLink ? { handle: fromLink, externalAuthorId: id } : null;
}

export function parseMemberImportText(content: string): ImportMemberSeed[] | null {
	const text = content?.trim() ?? "";
	if (!text) return null;
	if (text.length > MEMBER_IMPORT_MAX_CHARS) {
		throw new RangeError(`import text exceeds ${MEMBER_IMPORT_MAX_CHARS} characters`);
	}

	const jsonStart = text.indexOf("[");
	if (jsonStart !== -1 && /window\.YTD\.|following|follower/i.test(text.slice(0, jsonStart + 20))) {
		const raw = text.slice(jsonStart).replace(/;\s*$/, "");
		let data: (FollowingEntry | FollowerEntry)[];
		try {
			data = JSON.parse(raw) as typeof data;
		} catch {
			try {
				data = JSON.parse(normalizeJsToJson(raw)) as typeof data;
			} catch {
				data = [];
			}
		}
		if (Array.isArray(data) && data.length > 0) {
			const first = data[0];
			const out: ImportMemberSeed[] = [];
			if (first && "following" in first) {
				for (const entry of data as FollowingEntry[]) {
					const seed = seedFromArchive(entry.following?.accountId, entry.following?.userLink);
					if (seed) out.push(seed);
				}
			} else if (first && "follower" in first) {
				for (const entry of data as FollowerEntry[]) {
					const seed = seedFromArchive(entry.follower?.accountId, entry.follower?.userLink);
					if (seed) out.push(seed);
				}
			}
			return out.length ? capSeeds(dedupeSeeds(out)) : null;
		}
	}

	if (text.startsWith("[")) {
		try {
			const arr = JSON.parse(text) as unknown;
			if (
				Array.isArray(arr) &&
				arr.length > 0 &&
				arr.every((x) => x && typeof x === "object" && !Array.isArray(x))
			) {
				const out: ImportMemberSeed[] = [];
				for (const row of arr as Array<Record<string, unknown>>) {
					const hRaw =
						typeof row.handle === "string"
							? row.handle
							: typeof row.screen_name === "string"
								? row.screen_name
								: typeof row.username === "string"
									? row.username
									: null;
					const h = hRaw?.trim().replace(/^@+/, "") ?? "";
					if (!isValidXHandle(h)) continue;
					out.push({
						handle: h,
						externalAuthorId: accountIdString(row.accountId ?? row.id ?? row.user_id),
					});
				}
				if (out.length) return capSeeds(dedupeSeeds(out));
			}
		} catch {
			/* fall through */
		}
	}

	const out: ImportMemberSeed[] = [];
	for (const tok of text
		.split(/[\n,]+/)
		.map((l) => l.trim())
		.filter(Boolean)) {
		let h = tok.replace(/^@+/, "");
		const m = h.match(/(?:x\.com|twitter\.com)\/([A-Za-z0-9_]{1,15})(?:\/|$|\?)/i);
		if (m?.[1]) h = m[1];
		if (isValidXHandle(h)) out.push({ handle: h });
	}
	return out.length ? capSeeds(dedupeSeeds(out)) : null;
}

function capSeeds(seeds: ImportMemberSeed[]): ImportMemberSeed[] {
	if (seeds.length > MEMBER_IMPORT_MAX_SEEDS) {
		throw new RangeError(
			`import yields ${seeds.length} members; max is ${MEMBER_IMPORT_MAX_SEEDS}`,
		);
	}
	return seeds;
}

function dedupeSeeds(seeds: ImportMemberSeed[]): ImportMemberSeed[] {
	const seen = new Set<string>();
	const out: ImportMemberSeed[] = [];
	for (const s of seeds) {
		const key = normalizeHandle(s.handle);
		if (!key || seen.has(key)) continue;
		seen.add(key);
		out.push(s);
	}
	return out;
}
