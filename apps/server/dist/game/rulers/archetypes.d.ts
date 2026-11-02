import { NATION_DEFS, type NationDef, type NationId } from "../nations/config.js";
export declare const ARCHETYPE_IDS: readonly ["warlord", "ranger", "warden", "steward", "architect"];
export type ArchetypeId = (typeof ARCHETYPE_IDS)[number];
export type ArchetypeModifiers = {
    /** Multiplier on every production rate. */
    productionMult: number;
    /** Extra multiplier applied to gold production only. */
    goldMult: number;
    /** Multiplier on building construction/upgrade costs. */
    buildCostMult: number;
    /** Extra building slots on every owned tile. */
    buildSlotsBonus: number;
    /** Flat extra army capacity. */
    armyCapacityBonus: number;
    /** Multiplier on army attack power in battle. */
    armyAttackMult: number;
    /** Multiplier on army defense power in battle. */
    armyDefenseMult: number;
    /** Multiplier on army food upkeep. */
    upkeepMult: number;
    /** Multiplier on march speed (higher = faster). */
    marchSpeedMult: number;
    /** Multiplier on storage caps. */
    storageCapMult: number;
};
export type ArchetypeDef = {
    id: string;
    name: string;
    title: string;
    description: string;
    advantages: string[];
    disadvantages: string[];
    baseAtk: number;
    baseDef: number;
    baseVit: number;
    growthAtk: number;
    growthDef: number;
    growthVit: number;
    modifiers: ArchetypeModifiers;
};
export declare const ARCHETYPE_DEFS: Record<string, ArchetypeDef>;
export declare const ARCHETYPE_IDS_LIST: readonly ["warlord", "ranger", "warden", "steward", "architect"];
/**
 * Accepts nation ids, legacy archetype ids, and ancient class ids. Returns a
 * display-ready def: nation branding for nations, original branding for legacy
 * ids, so old rows read back exactly what was chosen.
 */
export declare function getArchetype(id: string): ArchetypeDef;
export declare function isArchetype(id: string): boolean;
/**
 * What a NEW character may select: a nation, or a previous-generation
 * archetype id (kept selectable so in-flight creation screens never 400).
 * Ancient pre-Phase-16 class ids ("knight", ...) are NOT selectable — they
 * resolve on read, but nobody may found a house with one.
 */
export declare function isCreatableFaction(id: string): boolean;
export declare const LEGACY_CLASS_MAP: Record<string, string>;
/**
 * Legacy normalizer. Previous-generation archetype ids and nation ids are
 * already valid stored ids and pass through untouched; only ancient
 * pre-Phase-16 class ids are rewritten (to their successor nation). Never
 * rewrites a valid id, so read paths preserve the row's original branding.
 */
export declare function normalizeArchetype(id: string): string;
export declare function archetypeLabel(id: string): string;
/** Gameplay modifiers for any id the game has ever stored (scout axis dropped). */
export declare function archetypeModifiers(id: string): ArchetypeModifiers;
export type { NationDef, NationId };
export { NATION_DEFS };
export { NATION_IDS, getNation, isNation, listNations, nationLabel, nationModifiers, normalizeNation, type StartingHeroTemplate, } from "../nations/config.js";
//# sourceMappingURL=archetypes.d.ts.map