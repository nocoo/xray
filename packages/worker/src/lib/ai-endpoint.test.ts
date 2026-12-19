import { describe, expect, test, vi } from "bun:test";

import { readResponseBounded, resolveAiBaseUrl } from "./ai-endpoint.js";

describe("resolveAiBaseUrl", () => {
	test("defaults to openai https and accepts public domains/IPv6", () => {
		const def = resolveAiBaseUrl(null);
		expect(def.ok).toBe(true);
		if (def.ok) expect(def.chatCompletionsUrl).toContain("api.openai.com");
		expect(resolveAiBaseUrl("https://api.example.com/v1/")).toMatchObject({
			ok: true,
			chatCompletionsUrl: "https://api.example.com/v1/chat/completions",
		});
		expect(resolveAiBaseUrl("https://api.openai.com./v1").ok).toBe(true);
		expect(resolveAiBaseUrl("api.openai.com/v1").ok).toBe(true);
		expect(resolveAiBaseUrl("https://fc-api.example.com/v1").ok).toBe(true);
		expect(resolveAiBaseUrl("https://fd.example.com/v1").ok).toBe(true);
	});

	test.each([
		["http://api.openai.com/v1", false],
		["not a url!!!", false],
		["https://127.0.0.1/v1", false],
		["https://0.0.0.0/v1", false],
		["https://10.0.0.1/v1", false],
		["https://192.168.1.1/v1", false],
		["https://172.15.255.255/v1", true],
		["https://172.16.0.1/v1", false],
		["https://172.31.255.255/v1", false],
		["https://172.32.0.1/v1", true],
		["https://169.253.1.1/v1", true],
		["https://169.254.1.1/v1", false],
		["https://192.169.1.1/v1", true],
		["https://[::]/v1", false],
		["https://[::1]/v1", false],
		["https://[fc00::1]/v1", false],
		["https://[fd12::1]/v1", false],
		["https://[fe80::1]/v1", false],
		["https://[::ffff:127.0.0.1]/v1", false],
		["https://[::ffff:7f00:1]/v1", false],
		["https://[::ffff:8.8.8.8]/v1", true],
		["https://[2001:4860:4860::8888]/v1", true],
		["https://meta.local/v1", false],
		["https://foo.local./v1", false],
		["https://foo.localhost/v1", false],
		["https://localhost./v1", false],
		["https://service.internal/v1", false],
	] as const)("classifies %s as allowed=%s", (url, allowed) => {
		expect(resolveAiBaseUrl(url).ok).toBe(allowed);
	});
});

describe("readResponseBounded", () => {
	test("caps bytes, ignores empty chunks, handles bodyless responses", async () => {
		expect(await readResponseBounded(new Response(null, { status: 204 }), 10)).toBe("");
		expect((await readResponseBounded(new Response("x".repeat(100)), 10)).length).toBe(10);

		const multi = new ReadableStream<Uint8Array>({
			start(controller) {
				controller.enqueue(new Uint8Array());
				controller.enqueue(new TextEncoder().encode("hello "));
				controller.enqueue(new TextEncoder().encode("world!!!!"));
				controller.close();
			},
		});
		expect(await readResponseBounded(new Response(multi), 8)).toBe("hello wo");
		expect(multi.locked).toBe(false);
	});

	test("cancels remainder cleanly and propagates errors", async () => {
		const cancel = vi.fn(async () => {
			throw new Error("cancel error");
		});
		const stream = new ReadableStream<Uint8Array>({
			start(controller) {
				controller.enqueue(new TextEncoder().encode("abcd"));
			},
			cancel,
		});
		expect(await readResponseBounded(new Response(stream), 2)).toBe("ab");
		expect(cancel).toHaveBeenCalledOnce();
		expect(stream.locked).toBe(false);

		const err = new Error("upstream read failed");
		const broken = new ReadableStream<Uint8Array>({
			start(controller) {
				controller.error(err);
			},
		});
		await expect(readResponseBounded(new Response(broken), 10)).rejects.toBe(err);
		expect(broken.locked).toBe(false);
	});
});
