const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function bytesToB64Url(bytes: Uint8Array): string {
	let bin = "";
	for (const b of bytes) bin += String.fromCharCode(b);
	return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function b64UrlToBytes(input: string): Uint8Array {
	const b64 = input.replace(/-/g, "+").replace(/_/g, "/");
	const pad = b64.length % 4 === 0 ? "" : "=".repeat(4 - (b64.length % 4));
	const bin = atob(b64 + pad);
	return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

export const strToB64Url = (s: string): string => bytesToB64Url(encoder.encode(s));

export const b64UrlToStr = (input: string): string => decoder.decode(b64UrlToBytes(input));

export const bytesToHex = (bytes: ArrayBuffer | Uint8Array): string => {
	const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
	return Array.from(arr, (b) => b.toString(16).padStart(2, "0")).join("");
};
