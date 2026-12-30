/** Shared network host classification & bounded stream reading helpers. */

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
