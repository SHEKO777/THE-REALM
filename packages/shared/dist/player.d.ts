import { z } from "zod";
export declare const NATION_IDS: readonly ["pyre", "mistral", "bulwark", "gilt", "keystone"];
export type NationId = (typeof NATION_IDS)[number];
/** @deprecated Previous-generation ids; still accepted for compatibility. */
export declare const ARCHETYPE_IDS: readonly ["warlord", "ranger", "warden", "steward", "architect"];
export type ArchetypeId = (typeof ARCHETYPE_IDS)[number];
/** @deprecated Legacy name kept so older imports still typecheck. */
export declare const CLASS_IDS: readonly ["warlord", "ranger", "warden", "steward", "architect"];
export type ClassId = ArchetypeId;
export declare const DisplayNameSchema: z.ZodString;
export declare const CreatePlayerSchema: z.ZodObject<{
    displayName: z.ZodString;
    classId: z.ZodEnum<["pyre", "mistral", "bulwark", "gilt", "keystone", "warlord", "ranger", "warden", "steward", "architect"]>;
}, "strip", z.ZodTypeAny, {
    displayName: string;
    classId: "pyre" | "mistral" | "bulwark" | "gilt" | "keystone" | "warlord" | "ranger" | "warden" | "steward" | "architect";
}, {
    displayName: string;
    classId: "pyre" | "mistral" | "bulwark" | "gilt" | "keystone" | "warlord" | "ranger" | "warden" | "steward" | "architect";
}>;
export type CreatePlayerInput = z.infer<typeof CreatePlayerSchema>;
export declare const PlayerCodes: {
    readonly PLAYER_EXISTS: "PLAYER_EXISTS";
    readonly NAME_TAKEN: "NAME_TAKEN";
    readonly NO_PLAYER: "NO_PLAYER";
    readonly MAX_LEVEL: "MAX_LEVEL";
};
//# sourceMappingURL=player.d.ts.map