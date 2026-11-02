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
export declare const DEV_DB_NAME = "the_realm";
export type DevResourcePolicy = {
    enabled: boolean;
    reason: string;
};
export declare function evaluateDevResourcePolicy(input: {
    nodeEnv: string | undefined;
    databaseUrl: string | undefined;
}): DevResourcePolicy;
export declare function setDevResourcesTestOverride(value: boolean | null): void;
export declare function devResourcesPolicy(): DevResourcePolicy;
export declare function devResourcesEnabled(): boolean;
//# sourceMappingURL=devResources.d.ts.map