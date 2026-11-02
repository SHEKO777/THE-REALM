import { afterEach, describe, expect, it } from "vitest";
import {
  devResourcesPolicy,
  evaluateDevResourcePolicy,
  setDevResourcesTestOverride,
} from "../src/config/devResources.js";

const DEV_URL = "postgresql://realm:secret@localhost:5432/the_realm?schema=public";

/**
 * The policy is intentionally pure and fail-closed. These cases pin the
 * production/unknown guards without touching any database.
 */
describe("development resource policy", () => {
  afterEach(() => {
    setDevResourcesTestOverride(null);
  });

  it("enables only for an explicit development environment on the local the_realm DB", () => {
    expect(evaluateDevResourcePolicy({ nodeEnv: "development", databaseUrl: DEV_URL })).toMatchObject({
      enabled: true,
    });
    expect(
      evaluateDevResourcePolicy({
        nodeEnv: "development",
        databaseUrl: "postgresql://realm:secret@[::1]:5432/the_realm?schema=public",
      }).enabled,
    ).toBe(true);
  });

  it("fails closed for production, missing/unknown NODE_ENV, test DBs, remote hosts, bad ports and missing URLs", () => {
    const cases = [
      { nodeEnv: "production", databaseUrl: DEV_URL },
      { nodeEnv: undefined, databaseUrl: DEV_URL },
      { nodeEnv: "", databaseUrl: DEV_URL },
      { nodeEnv: "test", databaseUrl: DEV_URL },
      { nodeEnv: "staging", databaseUrl: DEV_URL },
      { nodeEnv: "development", databaseUrl: undefined },
      { nodeEnv: "development", databaseUrl: "not-a-url" },
      { nodeEnv: "development", databaseUrl: "postgresql://realm:secret@db.example.com:5432/the_realm" },
      { nodeEnv: "development", databaseUrl: "postgresql://realm:secret@localhost:5433/the_realm" },
      { nodeEnv: "development", databaseUrl: "postgresql://realm:secret@localhost:5432/the_realm_test" },
      { nodeEnv: "development", databaseUrl: "mysql://realm:secret@localhost:5432/the_realm" },
    ];
    for (const c of cases) {
      expect(evaluateDevResourcePolicy(c).enabled, JSON.stringify(c)).toBe(false);
    }
  });

  it("keeps the test-only override unreachable outside NODE_ENV=test and still fails closed in production", () => {
    setDevResourcesTestOverride(true);
    expect(devResourcesPolicy().enabled).toBe(true);

    const previous = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      expect(() => setDevResourcesTestOverride(false)).toThrow(/NODE_ENV=test/);
      expect(devResourcesPolicy().enabled).toBe(false);
    } finally {
      process.env.NODE_ENV = previous;
    }
  });
});
