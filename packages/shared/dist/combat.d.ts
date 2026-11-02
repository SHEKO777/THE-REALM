import { z } from "zod";
/** Grid (legacy world) launch payload — the exact Phase-16 shape, unchanged. */
export declare const GridAttackSchema: z.ZodObject<{
    fromX: z.ZodNumber;
    fromY: z.ZodNumber;
    toX: z.ZodNumber;
    toY: z.ZodNumber;
    kind: z.ZodDefault<z.ZodEnum<["ATTACK", "MOVE"]>>;
    units: z.ZodOptional<z.ZodEffects<z.ZodRecord<z.ZodString, z.ZodNumber>, Record<string, number>, Record<string, number>>>;
}, "strip", z.ZodTypeAny, {
    kind: "ATTACK" | "MOVE";
    fromX: number;
    fromY: number;
    toX: number;
    toY: number;
    units?: Record<string, number> | undefined;
}, {
    fromX: number;
    fromY: number;
    toX: number;
    toY: number;
    kind?: "ATTACK" | "MOVE" | undefined;
    units?: Record<string, number> | undefined;
}>;
/**
 * Map Phase 13B: POST /api/attacks accepts EITHER shape. Exactly one
 * addressing style must be complete; mixing coordinates and region ids is
 * rejected server-side (VALIDATION) before any world lookup happens.
 */
export declare const LaunchAttackSchema: z.ZodEffects<z.ZodObject<{
    fromX: z.ZodOptional<z.ZodNumber>;
    fromY: z.ZodOptional<z.ZodNumber>;
    toX: z.ZodOptional<z.ZodNumber>;
    toY: z.ZodOptional<z.ZodNumber>;
    fromRegion: z.ZodOptional<z.ZodString>;
    toRegion: z.ZodOptional<z.ZodString>;
    kind: z.ZodDefault<z.ZodEnum<["ATTACK", "MOVE"]>>;
    units: z.ZodOptional<z.ZodEffects<z.ZodRecord<z.ZodString, z.ZodNumber>, Record<string, number>, Record<string, number>>>;
}, "strip", z.ZodTypeAny, {
    kind: "ATTACK" | "MOVE";
    fromRegion?: string | undefined;
    toRegion?: string | undefined;
    units?: Record<string, number> | undefined;
    fromX?: number | undefined;
    fromY?: number | undefined;
    toX?: number | undefined;
    toY?: number | undefined;
}, {
    fromRegion?: string | undefined;
    toRegion?: string | undefined;
    kind?: "ATTACK" | "MOVE" | undefined;
    units?: Record<string, number> | undefined;
    fromX?: number | undefined;
    fromY?: number | undefined;
    toX?: number | undefined;
    toY?: number | undefined;
}>, {
    kind: "ATTACK" | "MOVE";
    fromRegion?: string | undefined;
    toRegion?: string | undefined;
    units?: Record<string, number> | undefined;
    fromX?: number | undefined;
    fromY?: number | undefined;
    toX?: number | undefined;
    toY?: number | undefined;
}, {
    fromRegion?: string | undefined;
    toRegion?: string | undefined;
    kind?: "ATTACK" | "MOVE" | undefined;
    units?: Record<string, number> | undefined;
    fromX?: number | undefined;
    fromY?: number | undefined;
    toX?: number | undefined;
    toY?: number | undefined;
}>;
/** What the service consumes after validation (one complete addressing style). */
export type LaunchAttackInput = z.infer<typeof LaunchAttackSchema>;
export declare const CombatCodes: {
    readonly OWN_TARGET: "OWN_TARGET";
    readonly CAPITAL_IMMUNE: "CAPITAL_IMMUNE";
    readonly PROTECTED: "PROTECTED";
    readonly INSUFFICIENT_UNITS: "INSUFFICIENT_UNITS";
    readonly NOT_MARCHING: "NOT_MARCHING";
    readonly NO_ROUTE: "NO_ROUTE";
    readonly NOT_ADJACENT: "NOT_ADJACENT";
    readonly BLOCKED_TERRAIN: "BLOCKED_TERRAIN";
    readonly NO_TERRITORY: "NO_TERRITORY";
};
//# sourceMappingURL=combat.d.ts.map