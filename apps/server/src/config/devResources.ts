import { env, rawNodeEnv } from "./env.js";

/**
 * Development-only infinite resources.
 *
 * This is a SERVER policy, never a request option. It may only turn on when
 * BOTH signals are positive:
 *   1. NODE_ENV was explicitly loaded as exactly "development" (the Zod
 *      default is not enough: an unset environment must fail closed).
 *   2. DATABASE_URL points at a local PostgreSQL server on its default port
 *      and the database is the documented development database, `the_realm`.
 *
 * A production NODE_ENV, a missing/unknown NODE_ENV, a remote DB, a different
 * port, or the test database all leave the feature disabled.
 */
export const DEV_DB_NAME = "the_realm";
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

export type DevResourcePolicy = {
  enabled: boolean;
  reason: string;
};

export function evaluateDevResourcePolicy(input: {
  nodeEnv: string | undefined;
  databaseUrl: string | undefined;
}): DevResourcePolicy {
  if (input.nodeEnv !== "development") {
    return {
      enabled: false,
      reason: `NODE_ENV is ${input.nodeEnv ?? "<unset>"} (only explicit "development" may enable it)`,
    };
  }
  if (!input.databaseUrl) {
    return { enabled: false, reason: "DATABASE_URL is missing" };
  }
  let url: URL;
  try {
    url = new URL(input.databaseUrl);
  } catch {
    return { enabled: false, reason: "DATABASE_URL is not a valid URL" };
  }
  if (url.protocol !== "postgresql:" && url.protocol !== "postgres:") {
    return { enabled: false, reason: `DATABASE_URL protocol is ${url.protocol}` };
  }
  const host = url.hostname.toLowerCase();
  if (!LOCAL_HOSTS.has(host)) {
    return { enabled: false, reason: `DATABASE_URL host ${host} is not local` };
  }
  const port = url.port || "5432";
  if (port !== "5432") {
    return { enabled: false, reason: `DATABASE_URL port ${port} is not 5432` };
  }
  const dbName = url.pathname.replace(/^\//, "");
  if (dbName !== DEV_DB_NAME) {
    return { enabled: false, reason: `DATABASE_URL database ${dbName || "<missing>"} is not ${DEV_DB_NAME}` };
  }
  return { enabled: true, reason: "local development (NODE_ENV=development, local the_realm database)" };
}

// Test-only switch. It exists so the integration suite can exercise both the
// enabled and disabled policies in one process. It is unreachable outside
// NODE_ENV=test and is never wired to an HTTP route, header, cookie or flag.
let testOverride: boolean | null = null;

export function setDevResourcesTestOverride(value: boolean | null): void {
  if (process.env.NODE_ENV !== "test") {
    throw new Error("The dev-resource test override is only available under NODE_ENV=test.");
  }
  testOverride = value;
}

export function devResourcesPolicy(): DevResourcePolicy {
  if (process.env.NODE_ENV === "test" && testOverride !== null) {
    return {
      enabled: testOverride,
      reason: `test override (${testOverride ? "enabled" : "disabled"})`,
    };
  }
  return evaluateDevResourcePolicy({
    nodeEnv: rawNodeEnv,
    databaseUrl: env.DATABASE_URL,
  });
}

export function devResourcesEnabled(): boolean {
  return devResourcesPolicy().enabled;
}
