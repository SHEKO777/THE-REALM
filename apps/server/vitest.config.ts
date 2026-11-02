import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    // Phase 3.1: setup.ts forces DATABASE_URL to the_realm_test before any import.
    setupFiles: ["./tests/setup.ts"],
    // Tests share one test DB and wipe it in beforeEach.
    // Run files serially so cleanDb() cannot delete another file's fixtures.
    fileParallelism: false,
    // Several suites rebuild the full region world inside beforeEach
    // (cleanDb + seedRegionWorld ≈ 2.5-3s, plus buildApp). That legitimately
    // exceeds vitest's 10s default hook budget when the DB is under load
    // (e.g. a dev API server sweeping the same database), which surfaced as a
    // bogus "Hook timed out" failure rather than a real assertion failure.
    hookTimeout: 60_000,
    // Individual region-world tests land near ~3s; give them headroom too.
    testTimeout: 20_000,
  },
});
