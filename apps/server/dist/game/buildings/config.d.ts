export declare const BUILDING_IDS: readonly ["farm", "sawmill", "quarry", "mine", "gem_mine", "warehouse", "barracks", "scout_hq"];
export type BuildingId = (typeof BUILDING_IDS)[number];
export type BuildingCost = {
    gold: number;
    wood: number;
    stone: number;
};
export type BuildingDef = {
    id: BuildingId;
    name: string;
    description: string;
    maxLevel: number;
    costFor: (level: number) => BuildingCost;
    produces: "gold" | "wood" | "stone" | "food" | "gems" | null;
    basePerHourPerLevel: number;
    capBonusPerLevel: number;
    capacityPerLevel: number;
};
export declare const BUILDING_DEFS: Record<BuildingId, BuildingDef>;
export declare const BUILD_SLOTS: {
    capital: number;
    normal: number;
};
export declare function getBuildingDef(type: string): BuildingDef;
//# sourceMappingURL=config.d.ts.map