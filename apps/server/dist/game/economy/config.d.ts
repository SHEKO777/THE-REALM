export declare const RESOURCE_IDS: readonly ["gold", "wood", "stone", "food", "gems"];
export type ResourceId = (typeof RESOURCE_IDS)[number];
export declare const STARTING_BALANCES: Record<ResourceId, number>;
export declare const BASE_CAPS: Record<ResourceId, number>;
export declare const PRODUCTION_BUILDING: Record<ResourceId, "mine" | "sawmill" | "quarry" | "farm" | "gem_mine">;
export declare const LEVEL_PROD_BONUS_PER_LEVEL = 0.02;
export declare const CAP_SCALE_PER_LEVEL = 0.1;
export declare const GEM_LEVEL_REWARD = 5;
//# sourceMappingURL=config.d.ts.map