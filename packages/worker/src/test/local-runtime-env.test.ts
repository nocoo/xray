import { expect, test } from "bun:test";

import { isolatedEnv } from "../../dev/local-runtime";

test("isolated local commands cannot inherit production credentials", () => {
	const environment = isolatedEnv({
		PATH: "/tools",
		HOME: "/home/test",
		TMPDIR: "/tmp/test",
		LANG: "en_US.UTF-8",
		CLOUDFLARE_API_TOKEN: "must-not-inherit",
		CLOUDFLARE_INCLUDE_PROCESS_ENV: "true",
	});
	expect(environment).toEqual({
		PATH: "/tools",
		HOME: "/home/test",
		TMPDIR: "/tmp/test",
		LANG: "en_US.UTF-8",
		CI: "true",
		CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV: "false",
		CLOUDFLARE_INCLUDE_PROCESS_ENV: "false",
	});
});
