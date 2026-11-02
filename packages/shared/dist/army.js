import { z } from "zod";
// Phase 16: expanded roster with roles. Mirrors
// apps/server/src/game/army/config.ts.
export const UNIT_IDS = [
    "militia",
    "scout",
    "swordsman",
    "spearman",
    "archer",
    "crossbowman",
    "knight",
    "siege",
];
export const UNIT_ROLES = ["infantry", "skirmisher", "ranged", "cavalry", "siege"];
export const RecruitSchema = z.object({
    type: z.enum(UNIT_IDS),
    count: z.number().int().min(1).max(100),
});
export const HireMercenariesSchema = z.object({
    type: z.enum(UNIT_IDS),
    count: z.number().int().min(1).max(50),
});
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
export const UnitsPayloadSchema = z
    .record(z.string(), z.number().int().min(1))
    .refine((u) => Object.keys(u).every((t) => UNIT_IDS.includes(t)), {
    message: "Invalid units.",
});
export const ArmyCodes = {
    CAPACITY: "CAPACITY",
    INSUFFICIENT_EQUIPMENT: "INSUFFICIENT_EQUIPMENT",
};
//# sourceMappingURL=army.js.map