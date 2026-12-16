import { bytesToB64Url, bytesToHex } from "./encoding.js";

/** Push token format: xray_pt_<8-char-prefix>_<32-byte-base64url-secret> */

const PREFIX = "xray_pt_";

export async function sha256Hex(input: string): Promise<string> {
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
	return bytesToHex(digest);
}

export async function mintPushToken(): Promise<{
	plaintext: string;
	tokenPrefix: string;
	tokenHash: string;
}> {
	const tokenPrefix = bytesToB64Url(crypto.getRandomValues(new Uint8Array(6))).slice(0, 8);
	const secret = bytesToB64Url(crypto.getRandomValues(new Uint8Array(32)));
	const plaintext = `${PREFIX}${tokenPrefix}_${secret}`;
	return { plaintext, tokenPrefix, tokenHash: await sha256Hex(plaintext) };
}

export function parseBearerToken(header: string | undefined): string | null {
	if (!header) return null;
	const m = header.match(/^Bearer\s+(.+)$/i);
	return m?.[1]?.trim() || null;
}

/** Constant-time string compare for equal-length hex hashes. */
export function timingSafeEqual(a: string, b: string): boolean {
	if (a.length !== b.length) return false;
	let out = 0;
	for (let i = 0; i < a.length; i++) out |= a.charCodeAt(i) ^ b.charCodeAt(i);
	return out === 0;
}
