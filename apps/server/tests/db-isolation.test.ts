import { describe, expect, it } from "vitest";
import { prisma } from "../src/app.js";
import { assertTestDb } from "./dbGuard.js";
import { cleanDb } from "./helpers.js";

describe("test database isolation (Phase 3.1)", () => {
  it("connects to the_realm_test, never the development database", async () => {
    assertTestDb();
    const rows = await prisma.$queryRaw<{ db: string }[]>`SELECT current_database() AS "db"`;
    expect(rows[0]?.db).toBe("the_realm_test");
  });

  it("cleanDb refuses a development database URL without deleting anything", async () => {
    const real = process.env.DATABASE_URL;
    process.env.DATABASE_URL = "postgresql://realm@localhost:5432/the_realm?schema=public";
    try {
      await expect(cleanDb()).rejects.toThrow(/Refusing destructive test cleanup/);
    } finally {
      process.env.DATABASE_URL = real;
    }
    // Guard threw before any delete: still connected to the test DB.
    const rows = await prisma.$queryRaw<{ db: string }[]>`SELECT current_database() AS "db"`;
    expect(rows[0]?.db).toBe("the_realm_test");
  });
});
