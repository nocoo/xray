import type { Context } from "hono";

import type { AppEnv, AuthUser } from "../types.js";
import { readStreamBounded } from "./ai-endpoint.js";

export function requireUser(c: Context<AppEnv>): AuthUser | Response {
	const user = c.get("authUser");
	if (!user) return c.json({ error: "Unauthorized" }, 401);
	return user;
}

export function jsonOk<T>(c: Context<AppEnv>, data: T, status: 200 | 201 = 200) {
	return c.json({ success: true, data }, status);
}

export function jsonErr(
	c: Context<AppEnv>,
	error: string,
	status: 400 | 403 | 404 | 409 | 413 | 500,
) {
	return c.json({ success: false, error }, status);
}

export function parseIdParam(raw: string | undefined): number | null {
	if (!raw) return null;
	const n = Number(raw);
	return Number.isInteger(n) && n > 0 ? n : null;
}

export async function readJsonObject(c: Context<AppEnv>): Promise<Record<string, unknown> | null> {
	return asObject(await c.req.json().catch(() => null));
}

export function isUniqueError(e: unknown): boolean {
	const msg = e instanceof Error ? e.message : String(e);
	return /UNIQUE|unique|constraint/i.test(msg);
}

export function mapKekError(c: Context<AppEnv>, e: unknown): Response | null {
	if (!(e instanceof Error) || !/KEK/i.test(e.message)) return null;
	if (/missing/i.test(e.message)) return jsonErr(c, "secrets KEK not configured", 500);
	if (/32 bytes|exactly/i.test(e.message)) {
		return jsonErr(c, "secrets KEK invalid (need 32-byte raw or base64)", 500);
	}
	return jsonErr(c, `secrets KEK error: ${e.message}`, 500);
}

const MAX_NAME = 120;
const MAX_DESC = 2000;
const MAX_ICON = 64;
const MAX_HANDLE = 64;
const MAX_NOTE = 2000;
const MAX_TAGS = 50;

export type ParseFail = { ok: false; error: string };
export type ParseOk<T> = { ok: true; value: T };

function asObject(raw: unknown): Record<string, unknown> | null {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
	return raw as Record<string, unknown>;
}

function optString(
	v: unknown,
	field: string,
	max: number,
	opts?: { allowNull?: boolean; allowEmpty?: boolean },
): ParseFail | { ok: true; value: string | null | undefined } {
	if (v === undefined) return { ok: true, value: undefined };
	if (v === null) {
		return opts?.allowNull ? { ok: true, value: null } : { ok: false, error: `${field} invalid` };
	}
	if (typeof v !== "string") return { ok: false, error: `${field} must be string` };
	if (v.length > max) return { ok: false, error: `${field} too long` };
	const t = v.trim();
	if (!t && !opts?.allowEmpty) {
		return opts?.allowNull ? { ok: true, value: null } : { ok: false, error: `${field} required` };
	}
	return { ok: true, value: t || null };
}

function optBool(v: unknown, field: string): ParseFail | { ok: true; value: boolean | undefined } {
	if (v === undefined) return { ok: true, value: undefined };
	return typeof v === "boolean"
		? { ok: true, value: v }
		: { ok: false, error: `${field} must be boolean` };
}

function optTagIds(v: unknown): ParseFail | { ok: true; value: number[] | undefined } {
	if (v === undefined) return { ok: true, value: undefined };
	if (!Array.isArray(v) || v.length > MAX_TAGS) return { ok: false, error: "tagIds invalid" };
	for (const x of v) {
		if (typeof x !== "number" || !Number.isInteger(x) || x <= 0) {
			return { ok: false, error: "tagIds invalid" };
		}
	}
	return { ok: true, value: v as number[] };
}

function parseNamedBody(
	raw: unknown,
	mode: "create" | "patch",
	opts: { allowIcon?: boolean; allowTranslate?: boolean },
):
	| ParseOk<{
			name?: string;
			description?: string | null;
			icon?: string;
			translateEnabled?: boolean;
	  }>
	| ParseFail {
	const o = asObject(raw);
	if (!o) return { ok: false, error: "invalid body" };
	const name = optString(o.name, "name", MAX_NAME, { allowEmpty: false });
	if (!name.ok) return name;
	const description = optString(o.description, "description", MAX_DESC, {
		allowNull: true,
		allowEmpty: true,
	});
	if (!description.ok) return description;
	const icon = opts.allowIcon
		? optString(o.icon, "icon", MAX_ICON)
		: { ok: true as const, value: undefined };
	if (!icon.ok) return icon;
	const translateEnabled = opts.allowTranslate
		? optBool(o.translateEnabled, "translateEnabled")
		: { ok: true as const, value: undefined };
	if (!translateEnabled.ok) return translateEnabled;

	if (mode === "create") {
		if (!name.value) return { ok: false, error: "name required" };
		return {
			ok: true,
			value: {
				name: name.value,
				description: description.value ?? null,
				...(opts.allowIcon && { icon: icon.value ?? undefined }),
				...(opts.allowTranslate && { translateEnabled: translateEnabled.value }),
			},
		};
	}
	if (
		name.value === undefined &&
		description.value === undefined &&
		icon.value === undefined &&
		translateEnabled.value === undefined
	) {
		return { ok: false, error: "empty update" };
	}
	return {
		ok: true,
		value: {
			name: name.value ?? undefined,
			description: description.value,
			...(opts.allowIcon && { icon: icon.value ?? undefined }),
			...(opts.allowTranslate && { translateEnabled: translateEnabled.value }),
		},
	};
}

export const parseWatchlistBody = (raw: unknown, mode: "create" | "patch") =>
	parseNamedBody(raw, mode, { allowIcon: true, allowTranslate: true });

export const parseGroupBody = (
	raw: unknown,
	mode: "create" | "patch",
): ParseOk<{ name?: string; description?: string | null; icon?: string }> | ParseFail =>
	parseNamedBody(raw, mode, { allowIcon: true });

export const parseChannelBody = (
	raw: unknown,
	mode: "create" | "patch",
): ParseOk<{ name?: string; description?: string | null }> | ParseFail =>
	parseNamedBody(raw, mode, {});

export function parseMemberCreateBody(raw: unknown):
	| ParseOk<{
			sourceType: string;
			handle: string;
			displayName?: string | null;
			note?: string | null;
			externalAuthorId?: string | null;
			tagIds?: number[];
	  }>
	| ParseFail {
	const o = asObject(raw);
	if (!o) return { ok: false, error: "invalid body" };
	if (typeof o.sourceType !== "string") return { ok: false, error: "sourceType required" };
	const handle = optString(o.handle, "handle", MAX_HANDLE);
	if (!handle.ok) return handle;
	if (!handle.value) return { ok: false, error: "handle required" };
	const displayName = optString(o.displayName, "displayName", MAX_NAME, {
		allowNull: true,
		allowEmpty: true,
	});
	if (!displayName.ok) return displayName;
	const note = optString(o.note, "note", MAX_NOTE, { allowNull: true, allowEmpty: true });
	if (!note.ok) return note;
	const externalAuthorId = optString(o.externalAuthorId, "externalAuthorId", 128, {
		allowNull: true,
		allowEmpty: true,
	});
	if (!externalAuthorId.ok) return externalAuthorId;
	const tagIds = optTagIds(o.tagIds);
	if (!tagIds.ok) return tagIds;
	return {
		ok: true,
		value: {
			sourceType: o.sourceType,
			handle: handle.value,
			displayName: displayName.value,
			note: note.value,
			externalAuthorId: externalAuthorId.value,
			tagIds: tagIds.value,
		},
	};
}

export function parseMemberPatchBody(raw: unknown):
	| ParseOk<{
			displayName?: string | null;
			note?: string | null;
			tagIds?: number[];
	  }>
	| ParseFail {
	const o = asObject(raw);
	if (!o) return { ok: false, error: "invalid body" };
	const displayName = optString(o.displayName, "displayName", MAX_NAME, {
		allowNull: true,
		allowEmpty: true,
	});
	if (!displayName.ok) return displayName;
	const note = optString(o.note, "note", MAX_NOTE, { allowNull: true, allowEmpty: true });
	if (!note.ok) return note;
	const tagIds = optTagIds(o.tagIds);
	if (!tagIds.ok) return tagIds;
	if (displayName.value === undefined && note.value === undefined && tagIds.value === undefined) {
		return { ok: false, error: "empty update" };
	}
	return {
		ok: true,
		value: { displayName: displayName.value, note: note.value, tagIds: tagIds.value },
	};
}

export function parseTagBody(raw: unknown): ParseOk<{ name: string; color: string }> | ParseFail {
	const o = asObject(raw);
	if (!o) return { ok: false, error: "invalid body" };
	const name = optString(o.name, "name", 64);
	if (!name.ok) return name;
	if (!name.value) return { ok: false, error: "name required" };
	const color = optString(o.color, "color", 64, { allowEmpty: true });
	if (!color.ok) return color;
	return { ok: true, value: { name: name.value, color: color.value || "hsl(210, 70%, 45%)" } };
}

export async function readBoundedBody(
	c: Context<AppEnv>,
	maxBytes: number,
): Promise<{ ok: true; text: string } | { ok: false; status: 400 | 413; error: string }> {
	if (!c.req.raw.body) return { ok: false, status: 400, error: "empty body" };
	const r = await readStreamBounded(c.req.raw.body, maxBytes, "error");
	return r.ok ? r : { ok: false, status: 413, error: "payload too large" };
}
