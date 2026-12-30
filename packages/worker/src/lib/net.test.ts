import { describe, expect, test, vi } from "bun:test";

import { isLocalHostName, isPrivateIpv4, readResponseBounded, readStreamBounded } from "./net.js";

describe("host classification helpers", () => {
	test.each([
		["localhost", true],
		["sub.localhost", true],
		["service.local", true],
		["api.internal", true],
		["example.com", false],
	] as const)("isLocalHostName(%s) = %s", (host, expected) => {
		expect(isLocalHostName(host)).toBe(expected);
	});

	test.each([
		["127.0.0.1", true],
		["0.0.0.0", true],
		["10.0.0.1", true],
		["192.168.1.1", true],
		["172.15.255.255", false],
		["172.16.0.1", true],
		["172.31.255.255", true],
		["172.32.0.1", false],
		["169.253.1.1", false],
		["169.254.1.1", true],
		["192.169.1.1", false],
		["8.8.8.8", false],
		["999.0.0.1", true],
		["example.com", false],
	] as const)("isPrivateIpv4(%s) = %s", (host, expected) => {
		expect(isPrivateIpv4(host)).toBe(expected);
	});
});

describe("readStreamBounded / readResponseBounded", () => {
	test("caps bytes, ignores empty chunks, handles bodyless responses", async () => {
		expect(await readResponseBounded(new Response(null, { status: 204 }), 10)).toBe("");
		expect(await readStreamBounded(null, 10, "error")).toEqual({ ok: false });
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

		const exact = new ReadableStream<Uint8Array>({
			start(controller) {
				controller.enqueue(new TextEncoder().encode("abc"));
				controller.enqueue(new TextEncoder().encode("de"));
				controller.close();
			},
		});
		expect(await readStreamBounded(exact, 5, "error")).toEqual({ ok: true, text: "abcde" });

		const overflow = new ReadableStream<Uint8Array>({
			start(controller) {
				controller.enqueue(new TextEncoder().encode("abcdef"));
				controller.close();
			},
		});
		expect(await readStreamBounded(overflow, 5, "error")).toEqual({ ok: false });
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
