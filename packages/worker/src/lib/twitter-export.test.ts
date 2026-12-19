import { describe, expect, test } from "bun:test";

import {
	accountIdString,
	handleFromUserLink,
	isValidXHandle,
	MEMBER_IMPORT_MAX_CHARS,
	parseMemberImportText,
} from "./twitter-export.js";

describe("parseMemberImportText", () => {
	test("skips accountId-only archive rows without screen_name", () => {
		const content = `window.YTD.following.part0 = [ { "following" : { "accountId" : "123", "userLink" : "https://twitter.com/intent/user?user_id=123" } }, { "following" : { "accountId" : "456" } } ];`;
		expect(parseMemberImportText(content)).toBeNull();
	});

	test("parses screen_name, path handle, follower entries, and JS normalization", () => {
		const r1 = parseMemberImportText(
			`window.YTD.following.part0 = [{"following":{"accountId":"1","userLink":"https://twitter.com/intent/user?user_id=1&screen_name=Jack"}}];`,
		);
		expect(r1?.[0]?.handle.toLowerCase()).toBe("jack");
		expect(r1?.[0]?.externalAuthorId).toBe("1");

		const r2 = parseMemberImportText(
			`window.YTD.following.part0 = [{following:{accountId:"99",userLink:"https://x.com/elonmusk"}},];`,
		);
		expect(r2?.[0]?.handle).toBe("elonmusk");
		expect(r2?.[0]?.externalAuthorId).toBe("99");

		const r3 = parseMemberImportText(
			`window.YTD.follower.part0 = [{"follower":{"accountId":"9","userLink":"https://x.com/z"}}]`,
		);
		expect(r3?.[0]?.handle).toBe("z");
		expect(parseMemberImportText(`window.YTD.following.part0 = [{{{];`)).toBeNull();
		expect(
			parseMemberImportText(`window.YTD.following.part0 = [{"following":{"accountId":"1"}}]`),
		).toBeNull();
	});

	test("parses newline handles, x.com URLs, JSON arrays and rejects invalid", () => {
		expect(
			parseMemberImportText("https://x.com/one\nhttps://twitter.com/one\n@two")?.map(
				(x) => x.handle,
			),
		).toEqual(["one", "two"]);
		expect(parseMemberImportText("[1234567890123456789]")).toBeNull();
		expect(parseMemberImportText('["1234567890123456789"]')).toBeNull();
		expect(parseMemberImportText("[not-json")).toBeNull();
		expect(
			parseMemberImportText(
				JSON.stringify([
					{ handle: "aaa", accountId: "1" },
					{ screen_name: "bbb" },
					{ username: "ccc", id: 3 },
					{ handle: "!!!" },
				]),
			)?.map((x) => x.handle),
		).toEqual(["aaa", "bbb", "ccc"]);
		expect(parseMemberImportText("")).toBeNull();
		expect(parseMemberImportText("   ")).toBeNull();
		expect(parseMemberImportText("not-valid-handle!!\ntoolonghandle12345")).toBeNull();
		expect(() => parseMemberImportText("a".repeat(MEMBER_IMPORT_MAX_CHARS + 1))).toThrow(
			RangeError,
		);
		const handles = Array.from({ length: 501 }, (_, i) => `u${String(i).padStart(4, "0")}`).join(
			"\n",
		);
		expect(() => parseMemberImportText(handles)).toThrow(/max is 500/);
	});
});

describe("accountIdString, isValidXHandle, handleFromUserLink", () => {
	test("validates snowflake IDs, handles and URLs", () => {
		expect(accountIdString("1234567890123456789")).toBe("1234567890123456789");
		expect(accountIdString(42)).toBe("42");
		expect(accountIdString(Number.MAX_SAFE_INTEGER + 2)).toBeNull();
		expect(accountIdString("12ab")).toBeNull();
		expect(accountIdString(null)).toBeNull();

		expect(isValidXHandle("a".repeat(15))).toBe(true);
		expect(isValidXHandle("a".repeat(16))).toBe(false);

		expect(handleFromUserLink("https://x.com/elonmusk")).toBe("elonmusk");
		expect(handleFromUserLink("https://x.com/i/user?screen_name=jack")).toBe("jack");
		expect(handleFromUserLink("https://x.com/intent/user")).toBeNull();
		expect(handleFromUserLink(null)).toBeNull();
		expect(handleFromUserLink("not-a-url")).toBeNull();
		expect(handleFromUserLink("https://x.com/home")).toBeNull();
	});
});
