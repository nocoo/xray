export type ArticleLink = { url: string; label: string };
export type LinkPreview = {
	url: string;
	title: string | null;
	description: string | null;
	imageUrl: string | null;
	siteName: string | null;
};
export type ItemPreviewKind = "x_article" | "link" | "x_post";
export type ReferencedPostRelation = "quoted" | "replied_to" | "retweeted";
export type ReferencedPostPreview = {
	id: string;
	url: string;
	text: string;
	authorName: string;
	authorHandle: string;
	authorAvatarUrl?: string | null;
	authorVerified?: boolean;
	createdAt?: string | null;
	imageUrl?: string | null;
	relation: ReferencedPostRelation;
};
export type ItemPreview = LinkPreview & {
	kind: ItemPreviewKind;
	post?: ReferencedPostPreview | null;
};

function linkUrl(raw: string): string | null {
	try {
		const url = new URL(raw);
		if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return null;
		url.hash = "";
		return url.href;
	} catch {
		return null;
	}
}

const normRefId = (raw: string) => raw.trim().replace(/\s+/g, " ").toLowerCase();
const isSpace = (c: string | undefined) => c === " " || c === "\t" || c === "\n";

function skipBacktickSpan(s: string, i: number): number {
	let len = 0;
	while (s[i + len] === "`") len++;
	const close = s.indexOf("`".repeat(len), i + len);
	return close === -1 ? i + len : close + len;
}

function findMatchingBracket(s: string, openIdx: number): number {
	let depth = 1;
	for (let i = openIdx + 1; i < s.length;) {
		const ch = s[i];
		if (ch === "\\" && i + 1 < s.length) i += 2;
		else if (ch === "`") i = skipBacktickSpan(s, i);
		else if (ch === "[") {
			depth++;
			i++;
		} else if (ch === "]") {
			if (--depth === 0) return i;
			i++;
		} else i++;
	}
	return -1;
}

function parseInlineDest(s: string, openParen: number): { dest: string; end: number } | null {
	let i = openParen + 1;
	while (isSpace(s[i])) i++;
	let dest: string;
	if (s[i] === "<") {
		const endAngle = s.indexOf(">", i + 1);
		if (endAngle === -1) return null;
		dest = s.slice(i + 1, endAngle).trim();
		i = endAngle + 1;
	} else {
		const start = i;
		for (let depth = 0; i < s.length && !isSpace(s[i]);) {
			if (s[i] === "(") {
				depth++;
				i++;
			} else if (s[i] === ")") {
				if (depth-- === 0) break;
				i++;
			} else i++;
		}
		dest = s.slice(start, i);
	}
	while (isSpace(s[i])) i++;
	if (s[i] === '"' || s[i] === "'" || s[i] === "(") {
		const closeQuote = s[i] === "(" ? ")" : s[i];
		for (i++; i < s.length && s[i] !== closeQuote;) i++;
		if (i++ >= s.length) return null;
		while (isSpace(s[i])) i++;
	}
	return s[i] === ")" ? { dest, end: i + 1 } : null;
}

function skipImage(s: string, i: number): number | null {
	const close = findMatchingBracket(s, i);
	if (close === -1) return null;
	if (s[close + 1] === "(") return parseInlineDest(s, close + 1)?.end ?? null;
	if (s[close + 1] === "[") {
		const refClose = findMatchingBracket(s, close + 1);
		return refClose === -1 ? null : refClose + 1;
	}
	return null;
}

function extractLabelText(raw: string): string {
	let out = "";
	for (let i = 0; i < raw.length;) {
		if (raw[i] === "!" && raw[i + 1] === "[") {
			const end = skipImage(raw, i + 1);
			if (end !== null) {
				i = end;
				continue;
			}
		}
		if (raw[i] === "\\" && i + 1 < raw.length) {
			out += raw[i + 1];
			i += 2;
		} else if (raw[i] === "`" || raw[i] === "*" || raw[i] === "_") {
			i++;
		} else if (raw[i] === "~" && raw[i + 1] === "~") {
			i += 2;
		} else {
			out += raw[i++];
		}
	}
	return out.replace(/\s+/g, " ").trim();
}

function preprocessBlocks(markdown: string) {
	const kept: string[] = [];
	const definitions = new Map<string, string>();
	let fenceChar = "";
	let fenceLen = 0;
	let prevBlank = true;
	let inIndented = false;

	for (const line of markdown.replace(/\r\n?/g, "\n").split("\n")) {
		if (fenceChar) {
			const m = line.match(/^ {0,3}(`{3,}|~{3,})[ \t]*$/);
			if (m?.[1]?.[0] === fenceChar && m[1].length >= fenceLen) {
				fenceChar = "";
				fenceLen = 0;
			}
			prevBlank = false;
			continue;
		}
		const fm = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
		if (fm?.[1] && !(fm[1][0] === "`" && (fm[2] ?? "").includes("`"))) {
			fenceChar = fm[1][0] ?? "`";
			fenceLen = fm[1].length;
			inIndented = false;
			prevBlank = false;
			continue;
		}
		if (/^[ \t]*$/.test(line)) {
			prevBlank = true;
			if (!inIndented) kept.push("");
			continue;
		}
		if ((prevBlank || inIndented) && /^(?: {4}|\t)/.test(line)) {
			inIndented = true;
			prevBlank = false;
			continue;
		}
		inIndented = false;
		prevBlank = false;

		const def = line.match(/^ {0,3}\[([^\]]+)\]:[ \t]+(?:<([^>\s]+)>|([^\s]+))/);
		if (def?.[1]) {
			const id = normRefId(def[1]);
			if (id && !definitions.has(id)) definitions.set(id, def[2] ?? def[3] ?? "");
			continue;
		}
		kept.push(line);
	}

	const body = kept
		.join("\n")
		.replace(/<!--[\s\S]*?-->/g, " ")
		.replace(/<\/?[A-Za-z][A-Za-z0-9-]*(?:\s[^>]*)?>/g, " ");
	return { body, definitions };
}

function stripTrailingAutolinkPunct(s: string): string {
	const pairs: Record<string, string> = { ")": "(", "]": "[", "}": "{" };
	while (s.length > 0) {
		const last = s[s.length - 1] ?? "";
		if (".,;:!?'".includes(last) || last === '"') s = s.slice(0, -1);
		else if (last in pairs) {
			const open = pairs[last] ?? "";
			if (s.split(last).length > s.split(open).length) s = s.slice(0, -1);
			else break;
		} else break;
	}
	return s;
}

export function extractArticleLinks(markdown: string): ArticleLink[] {
	const { body, definitions } = preprocessBlocks(markdown);
	const links = new Map<string, ArticleLink>();

	const record = (rawUrl: string | undefined, rawText: string) => {
		const url = rawUrl ? linkUrl(rawUrl) : null;
		if (!url) return;
		const text = extractLabelText(rawText);
		const label = text && linkUrl(text) !== url ? text : url;
		const prior = links.get(url);
		if (!prior || prior.label === url) links.set(url, { url, label });
	};

	for (let i = 0; i < body.length;) {
		const ch = body[i];
		if (ch === "\\" && i + 1 < body.length) {
			i += 2;
			continue;
		}
		if (ch === "`") {
			i = skipBacktickSpan(body, i);
			continue;
		}
		if (ch === "!" && body[i + 1] === "[") {
			const end = skipImage(body, i + 1);
			if (end !== null) {
				i = end;
				continue;
			}
		}
		if (ch === "[") {
			const close = findMatchingBracket(body, i);
			if (close !== -1) {
				const rawText = body.slice(i + 1, close);
				if (body[close + 1] === "(") {
					const parsed = parseInlineDest(body, close + 1);
					if (parsed) {
						record(parsed.dest, rawText);
						i = parsed.end;
						continue;
					}
				} else if (body[close + 1] === "[") {
					const refClose = findMatchingBracket(body, close + 1);
					if (refClose !== -1) {
						const id = normRefId(body.slice(close + 2, refClose) || rawText);
						record(definitions.get(id), rawText);
						i = refClose + 1;
						continue;
					}
				} else if (definitions.has(normRefId(rawText))) {
					record(definitions.get(normRefId(rawText)), rawText);
					i = close + 1;
					continue;
				}
			}
		}
		if (ch === "<") {
			const closeAngle = body.indexOf(">", i + 1);
			if (closeAngle !== -1) {
				const inner = body.slice(i + 1, closeAngle);
				if (!/[\s<]/.test(inner) && /^https?:\/\//i.test(inner)) {
					record(inner, inner);
					i = closeAngle + 1;
					continue;
				}
			}
		}
		if (
			(body.startsWith("https://", i) ||
				body.startsWith("http://", i) ||
				body.startsWith("www.", i)) &&
			(i === 0 || /[\s(["'*>:]/.test(body[i - 1] ?? ""))
		) {
			const match = body
				.slice(i)
				.match(/^(?:https?:\/\/|www\.[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)[^\s<]*/);
			if (match) {
				const raw = stripTrailingAutolinkPunct(match[0]);
				record(raw.startsWith("www.") ? `http://${raw}` : raw, raw);
				i += raw.length;
				continue;
			}
		}
		i++;
	}

	return [...links.values()];
}
