// Phase 3.1: runs before any test file. Forces Vitest onto the_realm_test
// and fails fast otherwise. Loaded via vitest.config.ts setupFiles.
import { config as loadEnv } from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { assertTestDb } from "./dbGuard.js";

loadEnv({ path: path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../.env.test"), override: true });
process.env.NODE_ENV = "test";

assertTestDb();
