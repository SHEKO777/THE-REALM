export declare const NATION_IDS: readonly ["pyre", "mistral", "bulwark", "gilt", "keystone"];
export type NationId = (typeof NATION_IDS)[number];
export type NationModifiers = {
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
    /** Multiplier on scouting speed (higher = faster reveals). Neutral except Mistral. */
    scoutMult: number;
};
export type StartingHeroTemplate = {
    /** Stable key, unique per nation (used for idempotent creation). */
    key: string;
    name: string;
    title: string;
    rarity: "common" | "uncommon" | "rare" | "epic" | "legendary" | "mythic";
    lore: string;
    attack: number;
    defense: number;
    vitality: number;
    abilities: {
        id: string;
        name: string;
        description: string;
    }[];
};
export type NationDef = {
    id: NationId;
    name: string;
    title: string;
    description: string;
    advantages: string[];
    disadvantages: string[];
    colors: {
        primary: string;
        secondary: string;
    };
    emblem: string;
    baseAtk: number;
    baseDef: number;
    baseVit: number;
    growthAtk: number;
    growthDef: number;
    growthVit: number;
    modifiers: NationModifiers;
    startingHero: StartingHeroTemplate;
};
export declare const NATION_DEFS: Record<NationId, NationDef>;
export declare const LEGACY_ARCHETYPE_MAP: Record<string, NationId>;
export declare function getNation(id: string): NationDef;
export declare function isNation(id: string): boolean;
/** Accepts nation ids, legacy archetype ids, and legacy class ids. */
export declare function normalizeNation(id: string): NationId;
/** Full gameplay modifiers for any id the game has ever stored. */
export declare function nationModifiers(id: string): NationModifiers;
/** Tolerant label for read paths that must never fail (rankings, profiles, map). */
export declare function nationLabel(id: string): string;
/** Public catalogue for the nation-selection screen. */
export declare function listNations(): {
    id: "pyre" | "mistral" | "bulwark" | "gilt" | "keystone";
    name: string;
    title: string;
    description: string;
    advantages: string[];
    disadvantages: string[];
    colors: {
        primary: string;
        secondary: string;
    };
    emblem: string;
}[];
//# sourceMappingURL=config.d.ts.map