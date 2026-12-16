/** Shared OpenAI-compatible base URL validation & SSRF / bounded-stream helpers. */

export type EndpointOk = { ok: true; base: string; chatCompletionsUrl: string };
export type EndpointErr = { ok: false; error: string };

const decoder = new TextDecoder();

export function isLocalHostName(host: string): boolean {
	return (
		host === "localhost" ||
		host.endsWith(".localhost") ||
		host.endsWith(".local") ||
		host.endsWith(".internal")
	);
}

export function isPrivateIpv4(host: string): boolean {
	if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return false;
	const parts = host.split(".").map(Number);
	if (parts.some((n) => n > 255)) return true;
	const [a, b] = parts as [number, number];
	return (
		a === 10 ||
		a === 127 ||
		a === 0 ||
		(a === 169 && b === 254) ||
		(a === 192 && b === 168) ||
		(a === 172 && b >= 16 && b <= 31)
	);
}

function isBlockedIpv6(host: string): boolean {
	if (!host.includes(":")) return false;
	const h = host.toLowerCase();
	if (h === "::" || h === "::1") return true;
	const mappedDot = h.match(/:ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i);
	if (mappedDot?.[1] && isPrivateIpv4(mappedDot[1])) return true;
	const mappedHex = h.match(/:ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i);
	if (mappedHex) {
		const hi = Number.parseInt(mappedHex[1] ?? "0", 16);
		const lo = Number.parseInt(mappedHex[2] ?? "0", 16);
		if (isPrivateIpv4(`${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`)) {
			return true;
		}
	}
	const first = h.split(":")[0] ?? "";
	return /^f[cd][0-9a-f]{0,2}$/i.test(first) || /^fe[89ab][0-9a-f]?$/i.test(first);
}

/** Require https and reject loopback / link-local / RFC1918 / ULA / local domains. */
export function resolveAiBaseUrl(raw: string | null | undefined): EndpointOk | EndpointErr {
	const trimmed = (raw?.trim() || "https://api.openai.com/v1").replace(/\/$/, "");
	let u: URL;
	try {
		u = new URL(trimmed.includes("://") ? trimmed : `https://${trimmed}`);
	} catch {
		return { ok: false, error: "invalid baseUrl" };
	}
	if (u.protocol !== "https:") return { ok: false, error: "baseUrl must be https" };

	const host = u.hostname
		.toLowerCase()
		.replace(/^\[|\]$/g, "")
		.replace(/\.+$/, "");
	if (
		host === "0.0.0.0" ||
		isLocalHostName(host) ||
		isPrivateIpv4(host) ||
		(host.includes(":") && isBlockedIpv6(host))
	) {
		return { ok: false, error: "baseUrl host not allowed" };
	}

	const base = `${u.origin}${u.pathname}`.replace(/\/$/, "");
	return { ok: true, base, chatCompletionsUrl: `${base}/chat/completions` };
}

/** Read a ReadableStream up to maxBytes. Either truncates on cap or flags overflow. */
export async function readStreamBounded(
	stream: ReadableStream<Uint8Array> | null | undefined,
	maxBytes: number,
	overflow: "truncate" | "error",
): Promise<{ ok: true; text: string } | { ok: false }> {
	if (!stream) return overflow === "error" ? { ok: false } : { ok: true, text: "" };
	const reader = stream.getReader();
	const chunks: Uint8Array[] = [];
	let total = 0;
	try {
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			if (!value?.byteLength) continue;
			const room = maxBytes - total;
			if (overflow === "error") {
				if (value.byteLength > room) {
					await reader.cancel().catch(() => {});
					return { ok: false };
				}
				chunks.push(value);
				total += value.byteLength;
			} else if (value.byteLength <= room) {
				chunks.push(value);
				total += value.byteLength;
			} else {
				chunks.push(value.slice(0, room));
				total += room;
				await reader.cancel().catch(() => {});
				break;
			}
		}
	} finally {
		try {
			reader.releaseLock();
		} catch {
			/* ignore */
		}
	}
	const out = new Uint8Array(total);
	let off = 0;
	for (const c of chunks) {
		out.set(c, off);
		off += c.byteLength;
	}
	return { ok: true, text: decoder.decode(out) };
}

export async function readResponseBounded(res: Response, maxBytes: number): Promise<string> {
	const r = await readStreamBounded(res.body, maxBytes, "truncate");
	return r.ok ? r.text : "";
}
