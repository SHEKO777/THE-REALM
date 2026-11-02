export declare const UNIT_IDS: readonly ["militia", "scout", "swordsman", "spearman", "archer", "crossbowman", "knight", "siege"];
export type UnitId = (typeof UNIT_IDS)[number];
export type UnitRole = "infantry" | "skirmisher" | "ranged" | "cavalry" | "siege";
export type EquipmentRequirement = {
    itemId: string;
    per: number;
};
export type UnitDef = {
    id: UnitId;
    name: string;
    description: string;
    role: UnitRole;
    attack: number;
    defense: number;
    /** Relative march speed; the slowest unit in a march sets the pace. */
    speed: number;
    upkeepFoodPerHour: number;
    upkeepGoldPerHour: number;
    cost: {
        gold: number;
        food: number;
        wood: number;
    };
    /** Crafted items consumed on recruitment: ceil(count / per) of each. */
    equipment: EquipmentRequirement[];
};
export declare const UNIT_DEFS: Record<UnitId, UnitDef>;
export declare const COUNTERS: Record<UnitId, Partial<Record<UnitRole, number>>>;
export declare const ARMY_BASE_CAPACITY = 30;
export declare const STARVE_GRACE_MS: number;
export declare const STARVE_POWER_MULT = 0.75;
export declare const FAMINE_POWER_MULT = 0.5;
export declare const DESERT_EVERY_MS: number;
export declare function getUnitDef(type: string): UnitDef;
export declare function isUnitId(type: string): type is UnitId;
export type ArmyComposition = Record<string, number>;
export type ArmyStats = {
    attack: number;
    defense: number;
    upkeepFoodPerHour: number;
    upkeepGoldPerHour: number;
    count: number;
    /** Slowest unit speed in the composition (1 when empty). */
    speed: number;
    /** Counter multiplier of `attackerType` against this composition. */
    counterMultiplier: (attackerType: string) => number;
};
export declare function armyStats(units: ArmyComposition): ArmyStats;
export declare function upkeepFor(units: ArmyComposition, upkeepMult?: number): {
    foodPerHour: number;
    goldPerHour: number;
};
export declare function weakestFirst(types: string[]): string[];
//# sourceMappingURL=config.d.ts.map