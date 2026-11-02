import { config as loadEnv } from "dotenv";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
// The server usually starts with apps/server as its cwd (npm workspace), so
// dotenv's implicit lookup misses the repository root file. Load both
// locations explicitly. Existing process values always win (notably the test
// setup, which loads apps/server/.env.test before this module); production
// must supply its own environment and never rely on a checked-in .env.
const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../../../..");
for (const file of [path.resolve(process.cwd(), ".env"), path.join(repoRoot, ".env")]) {
    if (existsSync(file))
        loadEnv({ path: file });
}
// Captured only after explicit loading: the schema default below must not be
// mistaken for a positively identified environment (see devResources.ts).
export const rawNodeEnv = process.env.NODE_ENV;
const EnvSchema = z.object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    SERVER_PORT: z.coerce.number().int().min(1).max(65535).default(3001),
    DATABASE_URL: z.string().min(1).default("postgresql://realm:realm_dev_password@localhost:5432/the_realm?schema=public"),
    SESSION_SECRET: z.string().min(1).default("dev-only-change-me"),
    SESSION_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(7),
    RESET_TTL_HOURS: z.coerce.number().int().min(1).max(24).default(1),
    COOKIE_SECURE: z
        .string()
        .optional()
        .transform((v) => v === "true"),
});
export const env = EnvSchema.parse(process.env);
export const isProd = env.NODE_ENV === "production";
export const cookieSecure = env.COOKIE_SECURE ?? isProd;
//# sourceMappingURL=env.js.map