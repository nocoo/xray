import { describe, expect, test } from "bun:test";

import { createSqliteD1 } from "../test/sqlite-d1.js";
import { upsertUserByAccess, UserBindConflictError } from "./users.js";

describe("upsertUserByAccess", () => {
	test("inserts new user on first login and updates existing identity", async () => {
		const db = createSqliteD1();
		const first = await upsertUserByAccess(db, {
			email: "A@X.com",
			name: "A",
			accessIss: "iss",
			accessSub: "sub-1",
		});
		expect(first.email).toBe("a@x.com");
		expect(first.accessSub).toBe("sub-1");

		const second = await upsertUserByAccess(db, {
			email: "a@x.com",
			name: "A2",
			accessIss: "iss",
			accessSub: "sub-1",
		});
		expect(second.id).toBe(first.id);
		expect(second.name).toBe("A2");
	});

	test("binds unbound email row", async () => {
		const db = createSqliteD1();
		await db
			.prepare(
				"INSERT INTO users (id, email, name, created_at_ms) VALUES ('u1', 'm@x.com', 'M', 1)",
			)
			.run();
		const user = await upsertUserByAccess(db, {
			email: "m@x.com",
			accessIss: "iss",
			accessSub: "sub-m",
		});
		expect(user.id).toBe("u1");
		expect(user.accessSub).toBe("sub-m");
	});

	test("conflicts when email already bound to other sub or email change collides", async () => {
		const db = createSqliteD1();
		await upsertUserByAccess(db, { email: "c@x.com", accessIss: "iss", accessSub: "sub-a" });
		await expect(
			upsertUserByAccess(db, { email: "c@x.com", accessIss: "iss", accessSub: "sub-b" }),
		).rejects.toBeInstanceOf(UserBindConflictError);

		await upsertUserByAccess(db, { email: "b@x.com", accessIss: "iss", accessSub: "sub-b" });
		await expect(
			upsertUserByAccess(db, { email: "b@x.com", accessIss: "iss", accessSub: "sub-a" }),
		).rejects.toBeInstanceOf(UserBindConflictError);
	});

	test("identity email change allowed when target free", async () => {
		const db = createSqliteD1();
		const u = await upsertUserByAccess(db, {
			email: "old@x.com",
			accessIss: "iss",
			accessSub: "sub-1",
		});
		const next = await upsertUserByAccess(db, {
			email: "new@x.com",
			name: "N",
			accessIss: "iss",
			accessSub: "sub-1",
		});
		expect(next.id).toBe(u.id);
		expect(next.email).toBe("new@x.com");
	});

	test("unbound race (0 changes) re-resolves identity", async () => {
		const db = createSqliteD1();
		await db
			.prepare(
				"INSERT INTO users (id, email, name, created_at_ms) VALUES ('u-race', 'r@x.com', 'R', 1)",
			)
			.run();
		const origPrepare = db.prepare.bind(db);
		let updateSeen = false;
		(db as unknown as { prepare: typeof db.prepare }).prepare = (sql: string) => {
			const stmt = origPrepare(sql);
			if (sql.includes("SET access_iss") && sql.includes("access_sub IS NULL")) {
				const origRun = stmt.run.bind(stmt);
				stmt.run = async () => {
					updateSeen = true;
					await origPrepare(
						"UPDATE users SET access_iss = 'iss', access_sub = 'sub-r' WHERE id = 'u-race'",
					).run();
					return origRun();
				};
			}
			return stmt;
		};
		const user = await upsertUserByAccess(db, {
			email: "r@x.com",
			accessIss: "iss",
			accessSub: "sub-r",
		});
		expect(updateSeen).toBe(true);
		expect(user.accessSub).toBe("sub-r");
	});

	test("concurrent insert unique error returns existing identity", async () => {
		const db = createSqliteD1();
		const origPrepare = db.prepare.bind(db);
		let inserts = 0;
		(db as unknown as { prepare: typeof db.prepare }).prepare = (sql: string) => {
			const stmt = origPrepare(sql);
			if (sql.includes("INSERT INTO users")) {
				const origRun = stmt.run.bind(stmt);
				stmt.run = async (...args: unknown[]) => {
					inserts += 1;
					if (inserts === 1) {
						await origPrepare(
							"INSERT INTO users (id, access_iss, access_sub, email, created_at_ms) VALUES ('winner', 'iss', 'sub-c', 'c2@x.com', 1)",
						).run();
						throw new Error("UNIQUE constraint failed: users.email");
					}
					return origRun(...args);
				};
			}
			return stmt;
		};
		const user = await upsertUserByAccess(db, {
			email: "c2@x.com",
			accessIss: "iss",
			accessSub: "sub-c",
		});
		expect(user.id).toBe("winner");
	});

	test("update unique error becomes bind conflict; non-unique rethrows", async () => {
		const db = createSqliteD1();
		await upsertUserByAccess(db, { email: "u1@x.com", accessIss: "iss", accessSub: "sub-1" });
		const origPrepare = db.prepare.bind(db);
		(db as unknown as { prepare: typeof db.prepare }).prepare = (sql: string) => {
			const stmt = origPrepare(sql);
			if (sql.startsWith("UPDATE users SET email")) {
				stmt.run = async () => {
					throw new Error("UNIQUE constraint failed: users.email");
				};
			}
			return stmt;
		};
		await expect(
			upsertUserByAccess(db, { email: "taken@x.com", accessIss: "iss", accessSub: "sub-1" }),
		).rejects.toBeInstanceOf(UserBindConflictError);

		(db as unknown as { prepare: typeof db.prepare }).prepare = (sql: string) => {
			const stmt = origPrepare(sql);
			if (sql.startsWith("UPDATE users SET email")) {
				stmt.run = async () => {
					throw new Error("disk full");
				};
			}
			return stmt;
		};
		await expect(
			upsertUserByAccess(db, { email: "u2b@x.com", accessIss: "iss", accessSub: "sub-1" }),
		).rejects.toThrow(/disk full/);
	});

	test("unbound race without identity row and mismatched unique insert throw conflict", async () => {
		const db = createSqliteD1();
		await db
			.prepare("INSERT INTO users (id, email, created_at_ms) VALUES ('u-lost', 'lost@x.com', 1)")
			.run();
		const origPrepare = db.prepare.bind(db);
		(db as unknown as { prepare: typeof db.prepare }).prepare = (sql: string) => {
			const stmt = origPrepare(sql);
			if (sql.includes("SET access_iss")) {
				stmt.run = async () =>
					({ success: true, meta: { duration: 0, changes: 0, last_row_id: 0 } }) as never;
			}
			if (sql.includes("access_iss = ? AND access_sub = ?")) {
				stmt.first = async () => null;
			}
			return stmt;
		};
		await expect(
			upsertUserByAccess(db, { email: "lost@x.com", accessIss: "iss", accessSub: "sub-lost" }),
		).rejects.toBeInstanceOf(UserBindConflictError);

		const db2 = createSqliteD1();
		const orig2 = db2.prepare.bind(db2);
		(db2 as unknown as { prepare: typeof db2.prepare }).prepare = (sql: string) => {
			const stmt = orig2(sql);
			if (sql.includes("INSERT INTO users")) {
				stmt.run = async () => {
					throw new Error("UNIQUE constraint failed");
				};
			}
			if (sql.includes("access_iss = ? AND access_sub = ? OR email")) {
				stmt.first = async () =>
					({
						id: "other",
						access_iss: "other-iss",
						access_sub: "other-sub",
						email: "m2@x.com",
						name: null,
						image: null,
					}) as never;
			}
			return stmt;
		};
		await expect(
			upsertUserByAccess(db2, { email: "m2@x.com", accessIss: "iss", accessSub: "sub-m2" }),
		).rejects.toBeInstanceOf(UserBindConflictError);
	});
});
