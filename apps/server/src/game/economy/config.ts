// Centralized economy balancing (Phase 3, overhauled by Phase 16).
// Phase 16 removed ALL free passive production: every resource now requires a
// production building (see game/buildings/config.ts `produces`/`basePerHourPerLevel`).
export const RESOURCE_IDS = ["gold", "wood", "stone", "food", "gems"] as const;
export type ResourceId = (typeof RESOURCE_IDS)[number];

// Limited starting purse. There is no passive income until the ruler builds a
// production building, so this is the entire early-game budget.
export const STARTING_BALANCES: Record<ResourceId, number> = {
  gold: 400,
  wood: 200,
  stone: 200,
  food: 300,
  gems: 5,
};

export const BASE_CAPS: Record<ResourceId, number> = {
  gold: 5000,
  wood: 3000,
  stone: 3000,
  food: 4000,
  gems: 9999,
};

// Which building must exist (any owned tile) for a resource to be produced at all.
export const PRODUCTION_BUILDING: Record<ResourceId, "mine" | "sawmill" | "quarry" | "farm" | "gem_mine"> = {
  gold: "mine",
  wood: "sawmill",
  stone: "quarry",
  food: "farm",
  gems: "gem_mine",
};

export const LEVEL_PROD_BONUS_PER_LEVEL = 0.02;
export const CAP_SCALE_PER_LEVEL = 0.1;
export const GEM_LEVEL_REWARD = 5;
