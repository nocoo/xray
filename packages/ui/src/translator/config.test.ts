import { describe, expect, test } from "bun:test";

import {
	DEFAULT_MAGPIE_GROUP,
	DEFAULT_MAGPIE_ORIGIN,
	isMagpieConfigured,
	loadMagpieConfig,
	MAGPIE_CONFIG_STORAGE_KEY,
	normalizeMagpieOrigin,
	saveMagpieConfig,
} from "./config";
import type { StorageLike } from "./types";

function makeMemoryStorage(): StorageLike & { map: Map<string, string> } {
	const map = new Map<string, string>();
	return {
		map,
		get length() {
			return map.size;
		},
		key(index: number) {
			return [...map.keys()][index] ?? null;
		},
		getItem(k: string) {
			return map.get(k) ?? null;
		},
		setItem(k: string, v: string) {
			map.set(k, v);
		},
		removeItem(k: string) {
			map.delete(k);
		},
	};
}

describe("translator/config", () => {
	test("normalizeMagpieOrigin enforces local-only URL policy and strips trailing /v1", () => {
		expect(normalizeMagpieOrigin("")).toEqual({ ok: true, origin: DEFAULT_MAGPIE_ORIGIN });
		expect(normalizeMagpieOrigin("http://127.0.0.1:3425/")).toEqual({
			ok: true,
			origin: "http://127.0.0.1:3425",
		});
		expect(normalizeMagpieOrigin("http://127.0.0.1:3425/v1/")).toEqual({
			ok: true,
			origin: "http://127.0.0.1:3425",
		});
		expect(normalizeMagpieOrigin("http://localhost:3425/v1")).toEqual({
			ok: true,
			origin: "http://localhost:3425",
		});
		expect(normalizeMagpieOrigin("http://[::1]:3425")).toEqual({
			ok: true,
			origin: "http://[::1]:3425",
		});
		expect(normalizeMagpieOrigin("https://magpie.dev.hexly.ai/v1")).toEqual({
			ok: true,
			origin: "https://magpie.dev.hexly.ai",
		});

		// Reject non-loopback HTTP, unknown HTTPS, credentials, query, fragment, extra paths, invalid schemes
		for (const bad of [
			"not-a-url",
			"http://192.168.1.10:3425",
			"http://magpie.local:3425",
			"https://api.openai.com/v1",
			"http://user:pass@127.0.0.1:3425",
			"http://127.0.0.1:3425?foo=1",
			"http://127.0.0.1:3425#frag",
			"http://127.0.0.1:3425/v1/models",
			"ftp://127.0.0.1:3425",
		]) {
			expect(normalizeMagpieOrigin(bad).ok, bad).toBe(false);
		}
	});

	test("loadMagpieConfig and saveMagpieConfig handle storage, corruption, and throwing storage", () => {
		const storage = makeMemoryStorage();
		expect(loadMagpieConfig(storage)).toEqual({
			baseUrl: DEFAULT_MAGPIE_ORIGIN,
			apiKey: "",
			group: DEFAULT_MAGPIE_GROUP,
		});
		expect(isMagpieConfigured(loadMagpieConfig(storage))).toBe(false);

		const saved = saveMagpieConfig(storage, {
			baseUrl: "http://localhost:3425/v1",
			apiKey: "  mg_secret_key  ",
			group: " group/coding ",
		});
		expect(saved).toEqual({
			ok: true,
			config: {
				baseUrl: "http://localhost:3425",
				apiKey: "mg_secret_key",
				group: "group/coding",
			},
		});
		const loaded = loadMagpieConfig(storage);
		expect(loaded).toEqual({
			baseUrl: "http://localhost:3425",
			apiKey: "mg_secret_key",
			group: "group/coding",
		});
		expect(isMagpieConfigured(loaded)).toBe(true);

		// Corrupt JSON falls back cleanly
		storage.setItem(MAGPIE_CONFIG_STORAGE_KEY, "{broken");
		expect(loadMagpieConfig(storage).baseUrl).toBe(DEFAULT_MAGPIE_ORIGIN);
		storage.setItem(MAGPIE_CONFIG_STORAGE_KEY, "[]");
		expect(loadMagpieConfig(storage).group).toBe(DEFAULT_MAGPIE_GROUP);

		// Invalid URL stored manually falls back to default origin
		storage.setItem(
			MAGPIE_CONFIG_STORAGE_KEY,
			JSON.stringify({ baseUrl: "http://evil.example", apiKey: "   ", group: "" }),
		);
		expect(loadMagpieConfig(storage)).toEqual({
			baseUrl: DEFAULT_MAGPIE_ORIGIN,
			apiKey: "",
			group: DEFAULT_MAGPIE_GROUP,
		});

		// Reject saving invalid URL
		expect(
			saveMagpieConfig(storage, {
				baseUrl: "http://evil.example",
				apiKey: "k",
				group: "group/fast",
			}).ok,
		).toBe(false);

		// Throwing storage degrades safely
		const broken: StorageLike = {
			getItem() {
				throw new Error("denied");
			},
			setItem() {
				throw new Error("quota");
			},
			removeItem() {},
		};
		expect(loadMagpieConfig(broken).baseUrl).toBe(DEFAULT_MAGPIE_ORIGIN);
		expect(loadMagpieConfig(null).baseUrl).toBe(DEFAULT_MAGPIE_ORIGIN);
		expect(
			saveMagpieConfig(broken, {
				baseUrl: DEFAULT_MAGPIE_ORIGIN,
				apiKey: "k",
				group: DEFAULT_MAGPIE_GROUP,
			}),
		).toEqual({ ok: false, error: "quota" });
	});
});
