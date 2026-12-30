export type ValidationResult<T> = { ok: true; value: T } | { ok: false; error: string };

export function isRecord(v: unknown): v is Record<string, unknown> {
	return Boolean(v) && typeof v === "object" && !Array.isArray(v);
}

export function findUnknownKey(
	o: Record<string, unknown>,
	allowed: ReadonlySet<string> | readonly string[],
): string | null {
	const has = Array.isArray(allowed)
		? (k: string) => allowed.includes(k)
		: (k: string) => (allowed as ReadonlySet<string>).has(k);
	for (const k of Object.keys(o)) {
		if (!has(k)) return k;
	}
	return null;
}

export function isSafePositiveInt(v: unknown): v is number {
	return typeof v === "number" && Number.isSafeInteger(v) && v > 0;
}

export function isSafeNonNegativeInt(v: unknown): v is number {
	return typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
}

export function isHttpsUrl(v: string): boolean {
	try {
		return new URL(v).protocol === "https:";
	} catch {
		return false;
	}
}

export function parseOptionalBoundedText(
	v: unknown,
	field: string,
	maxLen: number,
): ValidationResult<string | null> {
	if (v === undefined || v === null) return { ok: true, value: null };
	if (typeof v !== "string") return { ok: false, error: `${field} must be string or null` };
	const trimmed = v.trim();
	if (!trimmed) return { ok: true, value: null };
	if (trimmed.length > maxLen) return { ok: false, error: `${field} exceeds ${maxLen} chars` };
	return { ok: true, value: trimmed };
}
