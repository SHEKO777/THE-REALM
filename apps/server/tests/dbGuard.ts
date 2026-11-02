// Phase 3.1: test/dev database separation.
// cleanDb must only ever run against the_realm_test. The URL itself is never
// logged here — only the parsed database name on failure.

export const TEST_DB_NAME = "the_realm_test";
export const DEV_DB_NAME = "the_realm";

export function dbNameOf(url: string): string | null {
  const m = url.match(/\/([^/?]+)(\?|$)/);
  return m ? m[1]! : null;
}

export function assertTestDb(url: string = process.env.DATABASE_URL ?? ""): void {
  const name = dbNameOf(url);
  if (name !== TEST_DB_NAME) {
    throw new Error(
      `Refusing destructive test cleanup: database is "${name ?? "<missing>"}", expected "${TEST_DB_NAME}".`,
    );
  }
}
