import { z } from "zod";
export declare const UNIT_IDS: readonly ["militia", "scout", "swordsman", "spearman", "archer", "crossbowman", "knight", "siege"];
export declare const UNIT_ROLES: readonly ["infantry", "skirmisher", "ranged", "cavalry", "siege"];
export declare const RecruitSchema: z.ZodObject<{
    type: z.ZodEnum<["militia", "scout", "swordsman", "spearman", "archer", "crossbowman", "knight", "siege"]>;
    count: z.ZodNumber;
}, "strip", z.ZodTypeAny, {
    type: "militia" | "scout" | "swordsman" | "spearman" | "archer" | "crossbowman" | "knight" | "siege";
    count: number;
}, {
    type: "militia" | "scout" | "swordsman" | "spearman" | "archer" | "crossbowman" | "knight" | "siege";
    count: number;
}>;
export declare const HireMercenariesSchema: z.ZodObject<{
    type: z.ZodEnum<["militia", "scout", "swordsman", "spearman", "archer", "crossbowman", "knight", "siege"]>;
    count: z.ZodNumber;
}, "strip", z.ZodTypeAny, {
    type: "militia" | "scout" | "swordsman" | "spearman" | "archer" | "crossbowman" | "knight" | "siege";
    count: number;
}, {
    type: "militia" | "scout" | "swordsman" | "spearman" | "archer" | "crossbowman" | "knight" | "siege";
    count: number;
}>;
/**
 * March payload units: a positive-int composition of known unit types.
 * Required for ATTACK, ignored for MOVE — kept optional where one schema
 * serves both, so the service can enforce "units required" with a clear code.
 *
 * Phase 28.1: an EMPTY composition is now shape-valid. The real client sends
 * `units: {}` to mean "the whole garrison" on a MOVE, and rejecting that in
 * the schema produced a 400 before the service could apply its own
 * per-kind rules. `launchAttack` still requires a non-empty, affordable
 * composition for ATTACK via `validUnits`.
 */
export declare const UnitsPayloadSchema: z.ZodEffects<z.ZodRecord<z.ZodString, z.ZodNumber>, Record<string, number>, Record<string, number>>;
export declare const ArmyCodes: {
    readonly CAPACITY: "CAPACITY";
    readonly INSUFFICIENT_EQUIPMENT: "INSUFFICIENT_EQUIPMENT";
};
//# sourceMappingURL=army.d.ts.map